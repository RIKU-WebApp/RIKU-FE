import { useSyncExternalStore } from 'react';

const midnight = Date.parse('2026-12-16T00:00:00+09:00');
const key = 'riku:autumn-honors:2026-12-16';
const listeners = new Set<() => void>();
function previouslyIssued() {
  try { return Date.now() >= midnight && localStorage.getItem(key) === 'issued'; }
  catch { return false; }
}
let released = previouslyIssued();
let timer: number | undefined;
let pending = false;
let retries = 0;

export function isIssued(status: { release?: string; endsBefore?: string; settled?: boolean; issuedCount?: number }) {
  return status?.release === '2026-autumn-honors' && status.endsBefore === '2026-12-16'
    && status.settled === true && (status.issuedCount ?? 0) > 0;
}

function publish() {
  released = true;
  try { localStorage.setItem(key, 'issued'); } catch { /* Storage is optional. */ }
  listeners.forEach(listener => listener());
}

// One shared check even when a profile contains dozens of patches. The clock only
// wakes the page. The committed award ledger is the authority for the reveal.
async function check() {
  window.clearTimeout(timer);
  if (released || pending || !listeners.size || document.hidden) return;
  const remaining = midnight - Date.now();
  if (remaining > 0) {
    timer = window.setTimeout(check, Math.min(remaining, 86_400_000));
    return;
  }
  if (previouslyIssued()) return publish();
  pending = true;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
    const result = await fetch(base + '/public/releases/2026-autumn-honors', {
      cache: 'no-store', signal: controller.signal,
    });
    if (result.ok && isIssued(await result.json())) publish();
  } catch { /* Keep the current collection visible and retry after reconnecting. */ }
  finally {
    pending = false;
    window.clearTimeout(timeout);
    if (!released && listeners.size && !document.hidden && retries < 14) {
      const delay = Math.min(30_000, 350 * 2 ** retries++);
      timer = window.setTimeout(check, delay * (1 + Math.random() / 4));
    }
  }
}

function wake() {
  if (released || pending || document.hidden) return;
  window.clearTimeout(timer);
  retries = 0;
  timer = window.setTimeout(check, Math.random() * 150);
}

function subscribe(listener: () => void) {
  if (released) return () => {};
  listeners.add(listener);
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    retries = 0;
    void check();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    }
  };
}

const snapshot = () => released;
export function useHonorRelease() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
