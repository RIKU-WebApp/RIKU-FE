import { Capacitor, registerPlugin } from '@capacitor/core';
import { addFix, breakSegment, type GpsFix } from './metrics';
import { Recorder } from './recorder';
import { createRun, loadRun, RunConflictError, saveRun, type SavedRun } from './storage';

type Segment = { owner: string; id: string };
export type Batch = {
  id: string | null;
  active: boolean;
  fixes: GpsFix[];
  more: boolean;
  error?: string;
};
export type GpsBridge = {
  start(key: Segment): Promise<void>;
  stop(key: Segment): Promise<void>;
  read(request: { owner: string; offset: number }): Promise<Batch>;
  clear(key: Segment): Promise<void>;
};

export const installed = Capacitor.isNativePlatform();
const bridge = registerPlugin<GpsBridge>('RikuGps');

export async function recoverSegment(owner: string) {
  const first = await bridge.read({ owner, offset: 0 });
  if (!first.id) return;
  try {
    const existing = await loadRun(owner, first.id);
    if (existing?.finished) throw Error('finished run still active');
    return { first, saved: existing ?? { ...createRun(), id: first.id } };
  } catch (error) {
    // No usable controls until recovery succeeds. Keep the journal for retry.
    if (first.active) await bridge.stop({ owner, id: first.id });
    throw error;
  }
}

// The native writer owns the open segment while the WebView sleeps. Never
// count a callback twice or substitute the JS wake-up time for sensor time.
// Completed segments go into the same IndexedDB as browser-only runs.
export class NativeRecorder extends Recorder {
  private sensor: GpsBridge;
  private offset = 0;
  private previousEnd = 0;
  private firstTime = 0;
  private pollTimer?: ReturnType<typeof setInterval>;
  private operation: Promise<void> = Promise.resolve();
  private requestedAt = 0;
  private stopping = false;
  private retryPending = false;
  private pausedAt = 0;
  private frozen = false;

  constructor(
    owner: string,
    authorized: () => boolean,
    change: () => void,
    saved?: SavedRun,
    sensor = bridge
  ) {
    super(owner, authorized, change, saved);
    this.sensor = sensor;
  }

  private get key() {
    return { owner: this.owner, id: this.run.id };
  }

  get elapsedMs() {
    const end = this.pausedAt || Date.now();
    return Math.max(
      this.metrics.activeMs,
      this.run.elapsedMs + (this.firstTime ? Math.max(0, end - this.firstTime) : 0)
    );
  }

  get signalLost() {
    return this.tracking && Date.now() - (this.metrics.reliable?.fix.t ?? this.requestedAt) > 15000;
  }

  private resetSegment() {
    this.offset = 0;
    this.previousEnd = this.run.points[this.run.points.length - 1]?.t ?? 0;
    this.firstTime = 0;
    this.pausedAt = 0;
    this.frozen = false;
    this.requestedAt = Date.now();
    this.message = '';
    this.phase = 'waiting';
  }

  private watch() {
    if (this.stopping) return;
    this.pollTimer = setInterval(() => this.refresh(), 1000);
    this.refresh();
  }

  start() {
    if (
      this.tracking ||
      this.saving ||
      this.saveError ||
      this.phase === 'finished' ||
      document.hidden ||
      !this.authorized()
    )
      return;
    this.resetSegment();
    this.change();
    this.operation = this.sensor.start(this.key).then(
      () => {
        if (!this.authorized()) this.pause('계정을 다시 확인해 주세요.');
        else this.watch();
      },
      (error) => {
        this.phase = this.run.points.length ? 'paused' : 'idle';
        this.message = error?.message || '위치 권한과 휴대폰의 위치 서비스를 확인해 주세요.';
        this.change();
      }
    );
  }

  restore(first: Batch) {
    this.resetSegment();
    this.message = '기기에서 러닝을 불러왔어요.';
    this.operation = Promise.resolve()
      .then(() => this.drain(first))
      .catch(() => this.handleError());
    void this.operation.then(() => {
      if (this.tracking && !this.retryPending) this.watch();
    });
  }

  private reading = false;
  refresh() {
    if (
      this.reading ||
      this.stopping ||
      this.retryPending ||
      !this.tracking ||
      document.hidden ||
      !this.authorized()
    )
      return;
    this.reading = true;
    this.operation = this.operation
      .then(() => this.drain())
      .catch(() => {
        this.message = '기기에서 위치를 읽지 못했어요. 다시 연결하고 있어요.';
      })
      .finally(() => {
        this.reading = false;
        this.change();
      });
  }

  private async drain(first?: Batch, closing = false) {
    let batch = first ?? (await this.sensor.read({ owner: this.owner, offset: this.offset }));
    for (;;) {
      if (batch.id !== this.run.id || (batch.more && !batch.fixes.length))
        throw Error('segment mismatch');
      for (const fix of batch.fixes) {
        this.offset++;
        // A crash after committing to IndexedDB but before native clear()
        // leaves a duplicate stopped segment. Never append it on recovery.
        // The native writer already checked sensor freshness at capture time.
        // A manual wall-clock adjustment before recovery must not erase a run.
        if (fix.t <= this.previousEnd) continue;
        const point = addFix(this.metrics, fix, fix.t);
        if (point && !this.firstTime) {
          this.firstTime = point.t;
          if (this.run.points.length === 1) this.run.startedAt = point.t;
          this.phase = 'running';
        }
      }
      if (!batch.more) break;
      batch = await this.sensor.read({ owner: this.owner, offset: this.offset });
    }
    if (batch.error) this.message = batch.error;
    else if (this.metrics.quality === 'weak')
      this.message = '신호가 약해요. 탁 트인 곳에서 정확한 위치를 확인하세요.';
    else if (this.metrics.quality === 'ok') this.message = '';
    if (closing && batch.active) throw Error('stop pending');
    if (!batch.active && !this.stopping) {
      this.pausedAt = this.metrics.reliable?.fix.t ?? Date.now();
      this.end(batch.error || '기기에서 측정을 멈췄어요. 재개하면 이어서 측정해요.', false);
    }
    this.change();
  }

  pause(message = '') {
    if (!this.tracking || this.stopping) return;
    this.end(message, true);
  }

  private end(message: string, requestStop: boolean) {
    clearInterval(this.pollTimer);
    this.stopping = true;
    this.saving = true;
    this.pausedAt ||= Date.now();
    this.change();
    this.operation = this.operation
      .then(async () => {
        if (this.tracking) {
          if (requestStop) await this.sensor.stop(this.key);
          await this.drain(undefined, true);
          if (!this.frozen) {
            breakSegment(this.metrics);
            this.run.elapsedMs = this.elapsedMs;
            this.firstTime = 0;
            this.frozen = true;
          }
          if (this.run.points.length > this.run.pointCount) {
            const summary = await saveRun(this.owner, this.run);
            Object.assign(this.run, summary);
          }
          await this.sensor.clear(this.key);
          this.phase = this.run.points.length ? 'paused' : 'idle';
          this.message = message || this.message;
        }
        this.retryPending = false;
        this.saving = false;
        this.stopping = false;
        this.change();
      })
      .catch((error) => this.handleError(error));
  }

  private handleError(error?: unknown) {
    this.conflict = error instanceof RunConflictError;
    this.saveError =
      '기기 기록 정리를 완료하지 못했어요. 위치 표시가 남아 있으면 측정을 중지하고 다시 시도해 주세요.';
    this.saving = false;
    this.stopping = false;
    this.retryPending = true;
    this.change();
  }

  retry() {
    if (!this.retryPending) return super.retry();
    if (this.saving || !this.authorized()) return;
    this.saveError = '';
    this.end('', true);
  }
}
