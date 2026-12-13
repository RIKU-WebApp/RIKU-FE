import datetime as dt
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("release", Path(__file__).with_name("release.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseTests(unittest.TestCase):
    def test_korean_midnight_is_exclusive_cutoff(self):
        self.assertEqual("before", release.phase(release.START - dt.timedelta(microseconds=1)))
        self.assertEqual("release", release.phase(release.START))
        self.assertEqual("release", release.phase(release.EXPIRES - dt.timedelta(microseconds=1)))
        self.assertEqual("expired", release.phase(release.EXPIRES))
        self.assertEqual("expired", release.phase(release.START.replace(year=2027)))

    def test_gate_requires_actual_complete_matching_ledger(self):
        good = dict(release="2026-autumn-honors", endsBefore="2026-12-18", settled=True, issuedCount=3)
        self.assertTrue(release.backend_ready(good))
        for field, value in [("release", "old"), ("endsBefore", "2027-03-01"), ("settled", False), ("issuedCount", 0)]:
            self.assertFalse(release.backend_ready(dict(good, **{field: value})))

    def test_changed_revision_base_or_failed_check_prevents_merge(self):
        config = dict(head="approved", requiredChecks=["test", "Vercel"])
        good = dict(headRefOid="approved", baseRefName="main", state="OPEN", mergeable="MERGEABLE",
                    statusCheckRollup=[dict(name="test", conclusion="SUCCESS"), dict(context="Vercel", state="SUCCESS")])
        release.validate(good, config)
        for field, value in [("headRefOid", "new"), ("baseRefName", "develop"), ("state", "CLOSED"), ("mergeable", "CONFLICTING")]:
            with self.assertRaises(RuntimeError):
                release.validate(dict(good, **{field: value}), config)
        for result in ["FAILURE", "SKIPPED", "NEUTRAL", ""]:
            with self.assertRaises(RuntimeError):
                release.validate(dict(good, statusCheckRollup=[dict(name="test", conclusion=result)]), config)

    def test_already_merged_is_idempotent_but_revision_must_match(self):
        release.validate(dict(headRefOid="approved", baseRefName="main", state="MERGED"), dict(head="approved"))
        with self.assertRaises(RuntimeError):
            release.validate(dict(headRefOid="other", baseRefName="main", state="MERGED"), dict(head="approved"))

    def test_dry_run_never_merges_or_deploys(self):
        config = '{"component":"backend","head":"approved"}'
        pr = dict(headRefOid="approved", baseRefName="main", state="MERGED")
        with patch.object(Path, "read_text", return_value=config), patch.object(release, "read_pr", return_value=pr), patch.object(release, "gh") as gh:
            release.run(True)
            gh.assert_not_called()

    def test_before_release_never_calls_github(self):
        config = '{"component":"backend"}'
        with patch.object(Path, "read_text", return_value=config), patch.object(release, "phase", return_value="before"), patch.object(release, "gh") as gh:
            release.run(False)
            gh.assert_not_called()

    def test_failed_issuance_blocks_frontend_merge(self):
        config = '{"component":"frontend","head":"approved"}'
        pr = dict(headRefOid="approved", baseRefName="main", state="MERGED")
        with patch.object(Path, "read_text", return_value=config), patch.object(release, "phase", return_value="release"), patch.object(release, "read_pr", return_value=pr), patch.object(release, "wait_for", side_effect=TimeoutError), patch.object(release, "gh") as gh:
            with self.assertRaises(TimeoutError):
                release.run(False)
            gh.assert_not_called()

    def test_expired_release_only_removes_credential_and_disables_schedule(self):
        config = '{"component":"frontend"}'
        with patch.object(Path, "read_text", return_value=config), patch.object(release, "phase", return_value="expired"), patch.object(release, "cleanup") as cleanup, patch.object(release, "gh") as gh:
            with self.assertRaises(RuntimeError):
                release.run(False)
            cleanup.assert_called_once()
            gh.assert_not_called()

    def test_cleanup_can_run_after_secret_was_already_removed(self):
        with patch.dict(release.os.environ, {release.SECRET: "test-value"}), patch.object(release, "gh", side_effect=[[], None]) as gh:
            release.cleanup(dict(component="frontend", repo="owner/repo"))
            self.assertEqual(2, gh.call_count)
            self.assertEqual("list", gh.call_args_list[0].args[1])
            self.assertEqual("disable", gh.call_args_list[1].args[1])


if __name__ == "__main__":
    unittest.main()
