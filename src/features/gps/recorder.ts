import { addFix, breakSegment, createMetrics } from './metrics';
import { createRun, RunConflictError, saveRun, type SavedRun } from './storage';

type Phase = 'idle' | 'waiting' | 'running' | 'paused' | 'finished';

// SPA history navigation does not fire beforeunload. Retain a failed write in
// this page's memory only, and only for recovery by the same verified owner.
const unsaved = new Map<string, { run: SavedRun; finishing: boolean }>();
const saveFailure =
  '기기에 저장하지 못했어요. 이 화면을 닫지 말고 저장 공간을 확인한 뒤 다시 시도해 주세요.';
const signalTimeout = 15_000;
const firstFixLimit = 60_000;
const permissionDenied =
  '위치 권한이 차단됐어요. 휴대폰 위치 서비스를 켜고 브라우저와 사이트의 위치 권한을 허용한 뒤 다시 시도해 주세요. 앱 안이라면 Safari 또는 Chrome에서 열어 주세요.';
const unsupported =
  '이 화면에서는 위치를 사용할 수 없어요. 주소를 복사해 Safari 또는 Chrome에서 열어 주세요.';

function locationSource() {
  try {
    return navigator.geolocation;
  } catch {
    // Some embedded browsers throw even when reading this property.
    return undefined;
  }
}

function clearLocation(source: Geolocation, id: number) {
  try {
    source.clearWatch(id);
  } catch {
    // A detached WebView may already have discarded the watch. Late fixes
    // still fail the generation check, and the clock and lock must be released.
  }
}

async function releaseScreen(lock: WakeLockSentinel) {
  try {
    await lock.release();
  } catch {
    // A failed release must never interrupt the final checkpoint.
  }
}

export class Recorder {
  static pending(owner: string) {
    return unsaved.get(owner)?.run;
  }

  discardPending() {
    if (Recorder.pending(this.owner)?.id === this.run.id) unsaved.delete(this.owner);
  }

  readonly metrics;
  readonly run: SavedRun;
  phase: Phase;
  protected message = '';
  saveError = '';
  conflict = false;
  saving = false;
  keepingAwake = false;
  private dirty = false;
  private finishing = false;
  private generation = 0;
  private stopLocation?: () => void;
  private stopPermission?: () => void;
  private lock: WakeLockSentinel | null = null;
  private timer?: number;
  private since: number | null = null;
  private waitedSince = 0;

  constructor(
    protected owner: string,
    protected authorized: () => boolean,
    protected change: () => void,
    saved?: SavedRun
  ) {
    this.run = saved ?? createRun();
    this.metrics = createMetrics(saved?.points);
    this.run.points = this.metrics.points;
    this.phase = saved?.finished ? 'finished' : saved ? 'paused' : 'idle';
    if (this.phase === 'paused')
      this.message = '이전 기록을 불러왔어요. 재개를 누르면 이어서 측정해요.';
    const pending = unsaved.get(owner);
    if (pending && pending.run === saved) {
      this.finishing = pending.finishing;
      this.saveError = saveFailure;
      this.message = '';
    }
  }

  get tracking() {
    return this.phase === 'waiting' || this.phase === 'running';
  }

  get elapsedMs() {
    return this.run.elapsedMs + (this.since === null ? 0 : performance.now() - this.since);
  }

  get signalLost() {
    return (
      this.tracking &&
      performance.now() - (this.metrics.reliable?.at ?? this.waitedSince) >= signalTimeout
    );
  }

  get notice() {
    if (this.phase === 'waiting' && this.signalLost) {
      return '위치를 찾는 데 시간이 걸려요. 휴대폰 위치 서비스와 정확한 위치를 켜 주세요. 취소 후 다시 시도할 수 있어요.';
    }
    return this.message;
  }

  // Some browsers report permission revocation without a position error.
  // Keep watchPosition in the original click and never wait for this optional query.
  private async observePermission(generation: number) {
    try {
      const status = await navigator.permissions?.query({ name: 'geolocation' });
      if (!status || !this.canRecord(generation)) return;
      const check = () => {
        if (this.canRecord(generation) && status.state !== 'granted') this.pause(permissionDenied);
      };
      if (status.state === 'denied') {
        this.pause(permissionDenied);
        return;
      }
      status.addEventListener('change', check);
      this.stopPermission = () => status.removeEventListener('change', check);
    } catch {
      // WebViews without geolocation permission queries still use watch errors.
    }
  }

  private async keepScreenOn(generation: number) {
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (!lock) return;
      if (!this.canRecord(generation)) return void releaseScreen(lock);
      this.lock = lock;
      this.keepingAwake = !lock.released;
      lock.addEventListener(
        'release',
        () => {
          if (generation === this.generation) {
            this.keepingAwake = false;
            this.change();
          }
        },
        { once: true }
      );
      this.change();
    } catch {
      // Power saving can release or reject the screen lock. Show the fallback in the UI.
    }
  }

  private canRecord(generation: number) {
    if (this.generation !== generation) return false;
    if (document.hidden || !this.authorized()) {
      this.pause('화면이 닫혔거나 로그인 상태가 변경되어 멈췄어요.');
      return false;
    }
    if (this.phase === 'waiting' && performance.now() - this.waitedSince >= firstFixLimit) {
      this.pause(
        '1분 동안 정확한 위치를 찾지 못했어요. 휴대폰 위치 서비스와 위치 권한을 확인한 뒤 탁 트인 곳에서 다시 시도해 주세요.'
      );
      return false;
    }
    return true;
  }

  start() {
    if (
      this.tracking ||
      this.phase === 'finished' ||
      this.saving ||
      this.saveError ||
      document.hidden ||
      !this.authorized()
    )
      return;
    if (!window.isSecureContext) {
      this.message =
        '위치는 보안 연결에서만 사용할 수 있어요. Safari 또는 Chrome에서 HTTPS 주소를 열어 주세요.';
      this.change();
      return;
    }
    const source = locationSource();
    if (typeof source?.watchPosition !== 'function' || typeof source.clearWatch !== 'function') {
      this.message = unsupported;
      this.change();
      return;
    }

    this.phase = 'waiting';
    this.waitedSince = performance.now();
    this.message = '';
    this.change();
    const generation = ++this.generation;
    const requested = Date.now();
    void this.keepScreenOn(generation);
    this.timer = window.setInterval(() => {
      if (this.canRecord(generation)) this.change();
    }, 500);

    try {
      const id = source.watchPosition(
        ({ coords, timestamp: rawTime }) => {
          if (!this.canRecord(generation)) return;
          // WebKit builds can deliver a microsecond epoch. Validate its age in
          // milliseconds exactly as for a standard GeolocationPosition.
          const timestamp = rawTime >= 1e15 ? rawTime / 1000 : rawTime;
          const age = Date.now() - timestamp;
          if (
            !Number.isFinite(age) ||
            age < -1000 ||
            age > 12000 ||
            (this.phase === 'waiting' && timestamp < requested)
          ) {
            this.metrics.quality = 'stale';
            this.message = '오래된 위치를 제외했어요. 새 신호를 기다리고 있어요.';
            this.change();
            return;
          }
          const now = performance.now();
          const point = addFix(
            this.metrics,
            {
              lat: coords.latitude,
              lng: coords.longitude,
              speed: coords.speed,
              accuracy: coords.accuracy,
              t: timestamp,
            },
            now
          );
          const quality = this.metrics.quality;
          this.message =
            quality === 'weak'
              ? '위치 정확도가 낮아요. 휴대폰에서 정확한 위치를 켜고 탁 트인 곳에서 기다려 주세요.'
              : quality === 'jump'
                ? '갑자기 튄 위치를 제외했어요.'
                : quality === 'stale'
                  ? '새 위치 신호를 기다리고 있어요.'
                  : '';
          if (point) {
            if (this.phase === 'waiting') {
              if (this.run.points.length === 1) this.run.startedAt = timestamp;
              this.since = now;
              this.phase = 'running';
            }
            this.checkpoint();
          }
          this.change();
        },
        (error) => {
          if (!this.canRecord(generation)) return;
          if (error.code === 1) {
            this.pause(permissionDenied);
            return;
          }
          this.metrics.quality = 'weak';
          this.message =
            error.code === 3
              ? '위치 요청 시간이 초과됐어요. 탁 트인 곳에서 잠시 기다려 주세요. 자동으로 다시 찾고 있어요.'
              : '현재 위치를 받을 수 없어요. 휴대폰 위치 서비스와 정확한 위치를 켜 주세요. 자동으로 다시 찾고 있어요.';
          this.change();
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: signalTimeout }
      );
      if (generation !== this.generation) return clearLocation(source, id);
      this.stopLocation = () => clearLocation(source, id);
      // A watch-only simulation source is independent of the phone's permissions.
      if (typeof source.getCurrentPosition === 'function') void this.observePermission(generation);
    } catch (error) {
      this.pause(
        error instanceof Error && error.name === 'SecurityError' ? permissionDenied : unsupported
      );
    }
  }

  private stop() {
    this.generation++;
    this.stopLocation?.();
    this.stopLocation = undefined;
    this.stopPermission?.();
    this.stopPermission = undefined;
    window.clearInterval(this.timer);
    if (this.lock) void releaseScreen(this.lock);
    this.lock = null;
    this.keepingAwake = false;
    this.run.elapsedMs = this.elapsedMs;
    this.since = null;
    breakSegment(this.metrics);
    this.phase = this.run.points.length ? 'paused' : 'idle';
  }

  pause(message = '') {
    if (!this.tracking) return;
    const measuring = this.phase === 'running';
    this.stop();
    this.message = message;
    if (measuring) this.checkpoint();
    this.change();
  }

  finish() {
    if (this.phase !== 'paused' || this.saving || this.saveError || !this.authorized()) return;
    this.finishing = true;
    this.message = '';
    this.checkpoint();
  }

  retry() {
    if (!this.saveError || this.conflict || this.saving || !this.authorized()) return;
    this.saveError = '';
    this.checkpoint();
  }

  // Coalesce callbacks while the previous IndexedDB transaction is committing.
  private checkpoint() {
    this.dirty = true;
    if (this.saving) return;
    this.saving = true;
    this.change();
    void this.flush();
  }

  private async flush() {
    try {
      while (this.dirty) {
        this.dirty = false;
        const summary = await saveRun(this.owner, {
          ...this.run,
          elapsedMs: this.elapsedMs,
          finished: this.finishing,
        });
        // Keep elapsedMs at the baseline from the last pause while the clock runs.
        this.run.revision = summary.revision;
        this.run.pointCount = summary.pointCount;
        this.discardPending();
        if (summary.finished) {
          Object.assign(this.run, summary);
          this.phase = 'finished';
        }
      }
    } catch (error) {
      if (this.tracking) this.stop();
      this.conflict = error instanceof RunConflictError;
      if (this.conflict) this.discardPending();
      else unsaved.set(this.owner, { run: this.run, finishing: this.finishing });
      this.saveError = this.conflict
        ? '다른 탭에서 기록을 변경했어요. 덮어쓰지 않고 멈췄어요.'
        : saveFailure;
    } finally {
      this.saving = false;
      this.change();
    }
  }
}
