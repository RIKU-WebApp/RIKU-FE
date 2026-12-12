export type GpsFix = {
  lat: number;
  lng: number;
  accuracy: number;
  t: number;
  speed?: number | null;
};

export type TrackPoint = GpsFix & {
  segment: number;
  distanceM: number;
  activeMs: number;
};

type Sample = { fix: GpsFix; at: number };

export type Metrics = {
  points: TrackPoint[];
  distanceM: number;
  activeMs: number;
  quality: 'waiting' | 'ok' | 'weak' | 'jump' | 'stale';
  received: Sample | null;
  reliable: Sample | null;
  suspect: Sample | null;
  recordedAt: number;
  originAt: number;
};

const MAX_ACCURACY_M = 35;
const MAX_GAP_MS = 15_000;
const MAX_SPEED_MPS = 10;
const STATIONARY_INTERVAL_MS = 10_000;
const PACE_WINDOW_MS = 30_000;

// Compensate for sub-micrometre floating point errors at exact distance boundaries.
const reached = (metres: number, threshold: number) => metres + 1e-6 >= threshold;

// Monotonic clock readings are valid only for the current page and continuous segment.
export function createMetrics(points: TrackPoint[] = []): Metrics {
  const last = points[points.length - 1];
  return {
    points: points.slice(),
    distanceM: last?.distanceM ?? 0,
    activeMs: last?.activeMs ?? 0,
    quality: 'waiting',
    received: null,
    reliable: null,
    suspect: null,
    recordedAt: 0,
    originAt: 0,
  };
}

export function breakSegment(metrics: Metrics) {
  checkpointStationary(metrics);
  metrics.received = null;
  metrics.reliable = null;
  metrics.suspect = null;
  metrics.recordedAt = 0;
  metrics.originAt = 0;
  metrics.quality = 'waiting';
}

// A stationary checkpoint advances time only. Keep the same origin, accuracy
// and monotonic start so slow movement can still clear the uncertainty radius.
function checkpointStationary(metrics: Metrics): TrackPoint | null {
  const { reliable, recordedAt, points } = metrics;
  if (!reliable || reliable.at <= recordedAt) return null;
  metrics.activeMs += reliable.at - recordedAt;
  metrics.recordedAt = reliable.at;
  const point = {
    ...points[points.length - 1],
    t: reliable.fix.t,
    speed: reliable.fix.speed,
    activeMs: metrics.activeMs,
  };
  points.push(point);
  return point;
}

function metres(a: GpsFix, b: GpsFix) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function plausible(from: Sample, to: Sample) {
  return metres(from.fix, to.fix) <= (MAX_SPEED_MPS * (to.at - from.at)) / 1000 + 2;
}

// The caller rejects cached positions against the current wall clock. Exercise time
// and speed limits use performance.now(), never differences of position.timestamp.
export function addFix(metrics: Metrics, fix: GpsFix, nowMs: number): TrackPoint | null {
  const { received, reliable, suspect, recordedAt, points } = metrics;
  if (
    !Number.isFinite(nowMs) ||
    nowMs < 0 ||
    !Number.isFinite(fix.t) ||
    fix.t < 0 ||
    (received && nowMs <= received.at) ||
    (received && fix.t <= received.fix.t && received.fix.t - fix.t < MAX_GAP_MS)
  ) {
    metrics.quality = 'stale';
    return null;
  }
  const sample = { fix, at: nowMs };
  metrics.received = sample;
  if (
    ![fix.lat, fix.lng, fix.accuracy].every(Number.isFinite) ||
    Math.abs(fix.lat) > 90 ||
    Math.abs(fix.lng) > 180 ||
    fix.accuracy <= 0 ||
    fix.accuracy > MAX_ACCURACY_M
  ) {
    metrics.quality = 'weak';
    return null;
  }

  const last = points[points.length - 1];
  // A cluster around a rejected jump is a new origin. Waiting for the speed
  // allowance from the old origin to grow would eventually count the jump.
  const relocated =
    reliable &&
    suspect &&
    plausible(suspect, sample) &&
    metres(suspect.fix, fix) < metres(reliable.fix, fix);
  const continuous = reliable && nowMs - reliable.at <= MAX_GAP_MS && !relocated;
  if (
    continuous &&
    (!plausible(reliable, sample) || !plausible({ fix: last, at: metrics.originAt }, sample))
  ) {
    metrics.suspect = sample;
    metrics.quality = 'jump';
    return null;
  }
  // Close the previous segment up to the last reliable fix, excluding the gap.
  if (!continuous) checkpointStationary(metrics);
  metrics.reliable = sample;
  metrics.quality = 'ok';
  metrics.suspect = null;
  let segment = last ? last.segment + 1 : 0;
  if (continuous) {
    segment = last.segment;
    const distance = metres(last, fix);
    // Overlapping accuracy discs can represent a stationary phone even when
    // opposite-edge fixes alternate and the device reports no speed.
    const uncertainty = Math.max(3, last.accuracy + fix.accuracy);
    const still = fix.speed != null && fix.speed >= 0 && fix.speed < 0.4;
    if (!reached(distance, still ? Math.max(10, uncertainty) : uncertainty)) {
      return nowMs - recordedAt < STATIONARY_INTERVAL_MS ? null : checkpointStationary(metrics);
    }
    metrics.distanceM += distance;
    metrics.activeMs += nowMs - recordedAt;
  }
  metrics.originAt = nowMs;
  metrics.recordedAt = nowMs;
  const point = { ...fix, segment, distanceM: metrics.distanceM, activeMs: metrics.activeMs };
  points.push(point);
  return point;
}

export function paceSeconds(activeMs: number, distanceM: number): number | null {
  return activeMs > 0 && reached(distanceM, 10) ? Math.round(activeMs / distanceM) : null;
}

export function recentPaceSeconds({ points }: Metrics): number | null {
  const end = points[points.length - 1];
  if (!end) return null;
  const cutoff = end.activeMs - PACE_WINDOW_MS;
  let start = end;
  for (let i = points.length - 2; i >= 0; i--) {
    const point = points[i];
    if (point.segment !== end.segment) break;
    if (point.activeMs <= cutoff) {
      const ratio = (cutoff - point.activeMs) / (start.activeMs - point.activeMs);
      const distance = point.distanceM + ratio * (start.distanceM - point.distanceM);
      return paceSeconds(PACE_WINDOW_MS, end.distanceM - distance);
    }
    start = point;
  }
  return paceSeconds(end.activeMs - start.activeMs, end.distanceM - start.distanceM);
}

// Interpolate the crossing between fixes. Pauses and signal gaps add neither
// distance nor active time to the first point in a new segment.
export function kmSplits(points: readonly TrackPoint[]): number[] {
  const splits: number[] = [];
  let lastCrossingMs = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const nextM = (splits.length + 1) * 1000;
    if (a.segment !== b.segment || !reached(b.distanceM, nextM) || b.distanceM <= a.distanceM)
      continue;
    const ratio = Math.min(1, (nextM - a.distanceM) / (b.distanceM - a.distanceM));
    const crossingMs = a.activeMs + ratio * (b.activeMs - a.activeMs);
    splits.push(Math.round((crossingMs - lastCrossingMs) / 1000));
    lastCrossingMs = crossingMs;
  }
  return splits;
}
