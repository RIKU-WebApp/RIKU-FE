"""One approved, pinned release. No deployment before the Korean closing boundary."""
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.request

UTC = dt.timezone.utc
START = dt.datetime(2026, 12, 17, 15, 0, tzinfo=UTC)
EXPIRES = dt.datetime(2026, 12, 18, 0, 0, tzinfo=UTC)
STATUS_URL = "https://riku-server.cloud/public/releases/2026-autumn-honors"
WORKFLOW = "scheduled-rank-release.yml"
SECRET = "RELEASE_20261218_ADMIN_TOKEN"
ENVIRONMENT = "scheduled-release-20261218"


def phase(now):
    if now < START:
        return "before"
    return "release" if now < EXPIRES else "expired"


def gh(*args, admin=False, raw=False):
    env = os.environ.copy()
    if admin:
        token = env.get(SECRET)
        if not token:
            raise RuntimeError("The temporary release credential is missing")
        env["GH_TOKEN"] = token
    result = subprocess.run(["gh", *args], env=env, check=True, text=True, capture_output=True, timeout=90)
    return result.stdout.strip() if raw else json.loads(result.stdout or "null")


def public(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Cache-Control": "no-cache"}), timeout=20) as response:
        return response.read().decode("utf-8")


def backend_ready(data):
    return (data.get("release") == "2026-autumn-honors"
            and data.get("endsBefore") == "2026-12-18"
            and data.get("settled") is True
            and isinstance(data.get("issuedCount"), int) and data["issuedCount"] > 0)


def backend_is_ready():
    try:
        return backend_ready(json.loads(public(STATUS_URL)))
    except (urllib.error.URLError, TimeoutError, ValueError):
        return False


def wait_for(check, label, timeout=1500):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if check():
                print(label + " confirmed", flush=True)
                return
        except (urllib.error.URLError, TimeoutError, ValueError, subprocess.CalledProcessError):
            pass
        print("Waiting for " + label, flush=True)
        time.sleep(30)
    raise TimeoutError(label + " was not confirmed")


def validate(pr, spec):
    if pr["headRefOid"] != spec["head"] or pr["baseRefName"] != "main":
        raise RuntimeError("PR revision or base changed; manual review is required")
    if pr["state"] == "MERGED":
        return
    if pr["state"] != "OPEN" or pr["mergeable"] != "MERGEABLE":
        raise RuntimeError("PR is not open and mergeable")
    checks = pr["statusCheckRollup"]
    passed = set()
    for check in checks:
        name = check.get("name", check.get("context"))
        result = check.get("conclusion", check.get("state"))
        if result not in ("SUCCESS", "NEUTRAL", "SKIPPED"):
            raise RuntimeError("PR check is incomplete or failed: " + str(name))
        if result == "SUCCESS":
            passed.add(name)
    if not set(spec["requiredChecks"]).issubset(passed):
        raise RuntimeError("Required checks are missing")


def read_pr(spec):
    return gh("pr", "view", str(spec["pr"]), "--repo", spec["repo"], "--json",
              "state,baseRefName,headRefOid,isDraft,mergeable,statusCheckRollup,mergeCommit")


def cleanup(spec):
    # Frontend uses the user's explicitly approved administrator bypass for this release only.
    # Remove the temporary repository credential after use; do not change review rules.
    if spec["component"] == "frontend" and os.environ.get(SECRET):
        names = gh("secret", "list", "--repo", spec["repo"], "--env", ENVIRONMENT,
                   "--json", "name", admin=True)
        if any(item["name"] == SECRET for item in names):
            gh("secret", "delete", SECRET, "--repo", spec["repo"], "--env", ENVIRONMENT, admin=True, raw=True)
    gh("workflow", "disable", WORKFLOW, "--repo", spec["repo"], raw=True)


def deploy_backend(spec):
    head = gh("api", f"repos/{spec['repo']}/commits/main")["sha"]
    runs = gh("run", "list", "--repo", spec["repo"], "--workflow", "ci-cd.yml", "--branch", "main",
              "--limit", "30", "--json", "databaseId,headSha,event,status,conclusion")
    candidates = [r for r in runs if r["headSha"] == head and r["event"] in ("push", "workflow_dispatch")]
    run = next((r for r in candidates if r["status"] != "completed" or r["conclusion"] == "success"), None)
    if run is None:
        gh("workflow", "run", "ci-cd.yml", "--repo", spec["repo"], "--ref", "main", raw=True)

    def deployment_done():
        latest = gh("run", "list", "--repo", spec["repo"], "--workflow", "ci-cd.yml", "--branch", "main",
                    "--limit", "30", "--json", "databaseId,headSha,event,status,conclusion")
        matching = [r for r in latest if r["headSha"] == head and r["event"] in ("push", "workflow_dispatch")]
        if not matching or matching[0]["status"] != "completed":
            return False
        if matching[0]["conclusion"] != "success":
            raise RuntimeError("Backend deployment workflow failed; frontend must remain held")
        details = gh("run", "view", str(matching[0]["databaseId"]), "--repo", spec["repo"], "--json", "jobs")
        return any(job["name"] == "deploy" and job["conclusion"] == "success" for job in details["jobs"])

    wait_for(deployment_done, "backend deployment workflow", timeout=2400)


def run(dry_run):
    spec = json.loads(Path(__file__).with_name("release.json").read_text())
    now = dt.datetime.now(UTC)
    window = phase(now)
    print(f"Release phase: {window}; component: {spec['component']}; UTC time: {now.isoformat()}")
    if dry_run:
        validate(read_pr(spec), spec)
        if spec["component"] == "frontend":
            access = gh("api", f"repos/{spec['repo']}", admin=True)
            if access.get("permissions", {}).get("admin") is not True:
                raise RuntimeError("The temporary credential cannot perform the approved administrator bypass")
        print("Dry run passed: pinned PR checks verified. No merge, deployment or issuance performed.")
        return
    if window == "before":
        print("The release window has not opened. No mutation performed.")
        return
    if window == "expired":
        cleanup(spec)
        raise RuntimeError("Release window expired. Automatic retries and temporary credential removed.")

    pr = read_pr(spec)
    validate(pr, spec)
    if spec["component"] == "frontend":
        wait_for(backend_is_ready, "backend semester issuance")
    # Recheck the clock and PR after the cross-repository wait, immediately before merging.
    if phase(dt.datetime.now(UTC)) != "release":
        raise RuntimeError("Release window closed while waiting")
    pr = read_pr(spec)
    validate(pr, spec)
    if pr["state"] != "MERGED":
        admin = spec["component"] == "frontend"
        if pr["isDraft"]:
            gh("pr", "ready", str(spec["pr"]), "--repo", spec["repo"], admin=admin, raw=True)
        args = ["pr", "merge", str(spec["pr"]), "--repo", spec["repo"], "--merge", "--match-head-commit", spec["head"]]
        if admin:
            args.append("--admin")
        gh(*args, admin=admin, raw=True)
        print("Approved PR merged", flush=True)

    if spec["component"] == "backend":
        # GITHUB_TOKEN merges do not trigger push workflows. Dispatch the existing tested
        # deployment workflow explicitly, retaining its OIDC role, environment and SSM limits.
        deploy_backend(spec)
        wait_for(backend_is_ready, "backend deployment and semester issuance")
    else:
        # The approved administrator merge triggers the existing Vercel Git integration.
        wait_for(lambda: 'name="riku-release" content="rank-honors-20261218"' in public("https://www.riku.run/"),
                 "frontend production artwork")
    cleanup(spec)
    print("Release completed. Scheduled workflow disabled.")


if __name__ == "__main__":
    run("--dry-run" in sys.argv)
