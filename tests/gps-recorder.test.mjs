import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { after, test } from 'node:test';
import 'fake-indexeddb/auto';
import { createServer } from 'vite';

const server = await createServer({
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: { server: createHttpServer() } },
  appType: 'custom',
  logLevel: 'error',
});
after(() => server.close());
const { Recorder } = await server.ssrLoadModule('/src/features/gps/recorder.ts');
const { loadRun, deleteRun, listRuns } = await server.ssrLoadModule('/src/features/gps/storage.ts');

function fix(north = 0, timestamp = Date.now(), accuracy = 3) {
  return {
    timestamp,
    coords: {
      latitude: 37 + (north * 180) / (6371000 * Math.PI),
      longitude: 127,
      accuracy,
      speed: null,
    },
  };
}

// Drive the phone clock and sensor callbacks explicitly, including callbacks
// already queued when clearWatch ran. IndexedDB commits are asynchronous.
function phone(t) {
  let now = 0;
  t.mock.method(Date, 'now', () => Date.UTC(2026, 0, 1) + now);
  t.mock.method(performance, 'now', () => now);
  const timers = new Set();
  const watches = [];
  const cleared = [];
  const globals = {
    window: {
      isSecureContext: true,
      setInterval: (tick) => {
        timers.add(tick);
        return tick;
      },
      clearInterval: (tick) => timers.delete(tick),
    },
    document: { hidden: false },
    navigator: {
      geolocation: {
        watchPosition: (send, error, options) => watches.push({ send, error, options }) - 1,
        clearWatch: (id) => cleared.push(id),
      },
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const owner = t.name;
  const device = {
    watches,
    cleared,
    timers,
    authorized: true,
    advance(ms) {
      now += ms;
      timers.forEach((tick) => tick());
    },
    recorder(saved) {
      const waiters = [];
      const r = new Recorder(
        owner,
        () => device.authorized,
        () => {
          if (!r.saving) waiters.splice(0).forEach((resolve) => resolve());
        },
        saved
      );
      return {
        r,
        stored: () => loadRun(owner, r.run.id),
        settled: () =>
          r.saving ? new Promise((resolve) => waiters.push(resolve)) : Promise.resolve(),
      };
    },
  };
  return device;
}

function permission(t, state) {
  const status = Object.assign(new EventTarget(), { state });
  const once = t.mock.fn();
  const query = t.mock.fn(async () => status);
  navigator.geolocation.getCurrentPosition = once;
  navigator.permissions = { query };
  return { status, once, query };
}

test('시작 전에 센서를 읽지 않고 위치 API가 없는 웹뷰나 보안 예외에서 외부 브라우저를 안내한다', (t) => {
  const p = phone(t);
  const original = navigator.geolocation;
  const access = t.mock.fn(() => {
    throw new DOMException('Disabled', 'SecurityError');
  });
  Object.defineProperty(navigator, 'geolocation', { get: access, configurable: true });
  const { r } = p.recorder();
  assert.equal(access.mock.callCount(), 0);
  r.start();
  assert.equal(r.phase, 'idle');
  assert.match(r.notice, /Safari 또는 Chrome/);
  assert.equal(p.timers.size, 0);
  Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
  r.start();
  assert.match(r.notice, /Safari 또는 Chrome/);
  Object.defineProperty(navigator, 'geolocation', { value: original, configurable: true });
  r.start();
  assert.equal(r.phase, 'waiting');
  assert.equal(r.notice, '');
  r.pause();
});

test('센서가 응답하지 않아도 이미 거부된 권한을 감지하고 설정 변경 후 수동 재시도를 허용한다', async (t) => {
  const p = phone(t);
  const { once, query, status } = permission(t, 'denied');
  const { r } = p.recorder();
  assert.equal(query.mock.callCount(), 0);
  assert.equal(p.watches.length, 0);
  r.start();
  await Promise.resolve();
  assert.equal(query.mock.callCount(), 1);
  assert.deepEqual(query.mock.calls[0].arguments, [{ name: 'geolocation' }]);
  assert.equal(once.mock.callCount(), 0);
  assert.equal(r.phase, 'idle');
  assert.match(r.notice, /위치 권한/);
  assert.deepEqual(p.cleared, [0]);
  assert.equal(p.timers.size, 0);
  status.state = 'prompt';
  status.dispatchEvent(new Event('change'));
  assert.equal(p.watches.length, 1);
  r.start();
  await Promise.resolve();
  assert.equal(r.phase, 'waiting');
  status.state = 'granted';
  status.dispatchEvent(new Event('change'));
  assert.equal(r.phase, 'waiting');
  r.pause();
  assert.deepEqual(p.cleared, [0, 1]);
});

test('권한 상태 조회가 늦거나 지원되지 않아도 새 측정을 막지 않고 도중 철회 시 마지막 위치까지 저장한다', async (t) => {
  const p = phone(t);
  const { query, status } = permission(t, 'granted');
  const late = Promise.withResolvers();
  query.mock.mockImplementationOnce(() => late.promise);
  query.mock.mockImplementationOnce(async () => {
    throw new TypeError('Unsupported permission');
  }, 1);
  const { r, settled, stored } = p.recorder();
  r.start();
  r.pause();
  r.start();
  late.resolve({ state: 'denied' });
  await Promise.resolve();
  assert.equal(r.phase, 'waiting');
  p.watches[1].send(fix());
  r.pause();
  await settled();
  const remove = t.mock.method(status, 'removeEventListener');
  r.start();
  await Promise.resolve();
  p.watches[2].send(fix());
  p.advance(4000);
  p.watches[2].send(fix(12));
  status.state = 'prompt';
  status.dispatchEvent(new Event('change'));
  assert.equal(remove.mock.callCount(), 1);
  assert.equal(r.phase, 'paused');
  assert.match(r.notice, /위치 권한/);
  assert.deepEqual(p.cleared, [0, 1, 2]);
  p.advance(4000);
  p.watches[2].send(fix(24));
  await settled();
  assert.equal(Math.round((await stored()).distanceM), 12);
});

test('첫 위치가 오지 않으면 취소를 안내하고 1분 뒤 대기, 화면 유지와 늦은 위치를 모두 정리한다', async (t) => {
  const p = phone(t);
  const { r } = p.recorder();
  const lock = Object.assign(new EventTarget(), { release: t.mock.fn(async () => {}) });
  navigator.wakeLock = { request: async () => lock };
  r.start();
  await Promise.resolve();
  const watch = p.watches[0];
  assert.equal(watch.options.timeout, 15000);
  p.advance(15000);
  assert.match(r.notice, /취소/);
  assert.equal(r.phase, 'waiting');
  watch.send(fix(0, Date.now(), 90));
  assert.match(r.notice, /취소/);
  p.advance(45000);
  assert.equal(r.phase, 'idle');
  assert.match(r.notice, /1분/);
  assert.equal(p.timers.size, 0);
  assert.equal(lock.release.mock.callCount(), 1);
  assert.equal(r.keepingAwake, false);
  assert.deepEqual(p.cleared, [0]);
  watch.send(fix());
  assert.equal(r.run.points.length, 0);
  assert.deepEqual(await listRuns(t.name), []);
});

test('재개 중 첫 위치 대기에 실패해도 기존 운동 시간을 보존하고 다음 재개 지점으로 건너뛴다', async (t) => {
  const p = phone(t);
  const { r, settled, stored } = p.recorder();
  r.start();
  p.watches[0].send(fix());
  p.advance(3000);
  p.watches[0].send(fix(9));
  r.pause();
  await settled();
  const checkpoint = await stored();
  r.start();
  p.watches[1].error({ code: 2 });
  assert.match(r.notice, /위치 서비스/);
  p.advance(60_000);
  assert.equal(r.phase, 'paused');
  assert.equal(r.elapsedMs, 3000);
  assert.deepEqual(await stored(), checkpoint);
  r.start();
  p.watches[1].send(fix(900));
  p.watches[2].send(fix(300));
  p.advance(3000);
  p.watches[2].send(fix(309));
  r.pause();
  await settled();
  assert.equal(r.elapsedMs, 6000);
  assert.equal(Math.round((await stored()).distanceM), 18);
});

test('측정 중 수신 오류나 오래된 위치에서는 최근 페이스를 숨기고 다음 정상 신호를 기다린다', async (t) => {
  const p = phone(t);
  const { r, settled } = p.recorder();
  r.start();
  const { send, error } = p.watches[0];
  send(fix());
  p.advance(4000);
  send(fix(12));
  assert.equal(r.metrics.quality, 'ok');
  error({ code: 3 });
  assert.match(r.notice, /초과/);
  assert.notEqual(r.metrics.quality, 'ok');
  p.advance(1000);
  send(fix(15, Date.now() - 14000));
  assert.equal(r.metrics.quality, 'stale');
  p.advance(3000);
  send(fix(24));
  assert.equal(r.metrics.quality, 'ok');
  assert.equal(r.notice, '');
  error({ code: 2 });
  assert.match(r.notice, /위치 서비스/);
  p.advance(90_000);
  assert.equal(r.phase, 'running');
  assert.equal(r.signalLost, true);
  send(fix(500));
  assert.equal(r.signalLost, false);
  assert.equal(r.metrics.activeMs, 8000);
  assert.equal(Math.round(r.metrics.distanceM), 24);
  r.pause();
  await settled();
});

test('동기 거부와 이미 사라진 웹뷰의 clearWatch 예외가 취소와 새 측정을 방해하지 않는다', (t) => {
  const p = phone(t);
  const { r } = p.recorder();
  const fail = t.mock.method(navigator.geolocation, 'watchPosition', (_, error) => {
    error({ code: 1 });
    return 7;
  });
  r.start();
  assert.deepEqual(p.cleared, [7]);
  fail.mock.restore();
  t.mock.method(navigator.geolocation, 'clearWatch', () => {
    throw new DOMException('Detached', 'InvalidStateError');
  });
  r.start();
  r.pause();
  assert.equal(p.timers.size, 0);
  p.watches[0].send(fix());
  assert.equal(r.phase, 'idle');
  r.start();
  assert.equal(r.phase, 'waiting');
  r.pause();
});

test('권한 거절과 센서 예외에서 대기 상태와 타이머를 정리하고 다시 시작할 수 있다', async (t) => {
  const p = phone(t);
  const { r } = p.recorder();
  window.isSecureContext = false;
  r.start();
  assert.match(r.notice, /HTTPS/);
  assert.equal(p.watches.length, 0);
  window.isSecureContext = true;
  const fail = t.mock.method(navigator.geolocation, 'watchPosition', () => {
    throw new DOMException('Unavailable', 'SecurityError');
  });
  r.start();
  assert.equal(r.phase, 'idle');
  assert.equal(p.timers.size, 0);
  assert.ok(r.notice);
  fail.mock.restore();
  r.start();
  p.watches[0].error({ code: 1 });
  assert.equal(r.phase, 'idle');
  assert.match(r.notice, /권한/);
  assert.deepEqual(p.cleared, [0]);
  assert.equal(p.timers.size, 0);
  assert.deepEqual(await listRuns(t.name), []);
  r.start();
  p.watches[0].send(fix());
  p.watches[0].error({ code: 1 });
  assert.equal(r.phase, 'waiting');
  assert.equal(r.run.points.length, 0);
  r.pause();
  assert.deepEqual(p.cleared, [0, 1]);
});

test('취소한 요청의 화면 유지 잠금은 늦게 도착해도 새 요청에 영향을 주지 않는다', async (t) => {
  const p = phone(t);
  const { r } = p.recorder();
  const pending = Promise.withResolvers();
  const old = { release: t.mock.fn(async () => {}) };
  const current = Object.assign(new EventTarget(), { release: t.mock.fn(async () => {}) });
  navigator.wakeLock = { request: () => pending.promise };
  r.start();
  r.pause();
  navigator.wakeLock.request = async () => current;
  r.start();
  await Promise.resolve();
  assert.equal(r.keepingAwake, true);
  pending.resolve(old);
  await Promise.resolve();
  assert.equal(old.release.mock.callCount(), 1);
  assert.equal(r.keepingAwake, true);
  current.dispatchEvent(new Event('release'));
  assert.equal(r.keepingAwake, false);
  assert.equal(r.phase, 'waiting');
  r.pause();
  assert.equal(current.release.mock.callCount(), 1);
});

test('화면을 벗어난 뒤 도착한 화면 잠금은 즉시 반환하고 잠금 해제 오류에도 기록은 유지한다', async (t) => {
  const p = phone(t);
  const { r, settled, stored } = p.recorder();
  const release = t.mock.fn(() => {
    throw new DOMException('Detached', 'InvalidStateError');
  });
  navigator.wakeLock = { request: async () => Object.assign(new EventTarget(), { release }) };
  r.start();
  document.hidden = true;
  await Promise.resolve();
  assert.equal(r.phase, 'idle');
  assert.equal(release.mock.callCount(), 1);
  assert.equal(p.timers.size, 0);
  document.hidden = false;
  r.start();
  await Promise.resolve();
  assert.equal(r.keepingAwake, true);
  p.watches[1].send(fix());
  p.advance(3000);
  p.watches[1].send(fix(9));
  r.pause();
  await settled();
  assert.equal(r.phase, 'paused');
  assert.equal(release.mock.callCount(), 2);
  assert.equal((await stored()).activeMs, 3000);
});

test('화면 유지 거절 시 측정은 계속하고 위치 권한이 철회되면 마지막 정상 위치까지 저장한다', async (t) => {
  const p = phone(t);
  const { r, settled, stored } = p.recorder();
  navigator.wakeLock = {
    request: async () => {
      throw new DOMException('Power saver', 'NotAllowedError');
    },
  };
  r.start();
  const { send, error } = p.watches[0];
  send(fix());
  await settled();
  assert.equal(r.keepingAwake, false);
  assert.equal(r.phase, 'running');
  p.advance(4000);
  send(fix(12));
  error({ code: 1 });
  p.advance(4000);
  send(fix(24));
  await settled();
  assert.equal(r.phase, 'paused');
  assert.match(r.notice, /권한/);
  assert.deepEqual(p.cleared, [0]);
  assert.equal((await stored()).pointCount, 2);
  assert.equal(r.elapsedMs, 4000);
});

test('캐시, 미래, 낮은 정확도와 시간 초과를 거르고 첫 유효 위치의 마이크로초를 정규화한다', async (t) => {
  const p = phone(t);
  const { r, settled, stored } = p.recorder();
  r.start();
  r.start();
  assert.equal(p.watches.length, 1);
  const { send, error, options } = p.watches[0];
  assert.equal(options.enableHighAccuracy, true);
  assert.equal(options.maximumAge, 0);
  send(fix(0, Date.now() - 2000));
  send(fix(0, Date.now() + 2000));
  send(fix(0, NaN));
  send(fix(0, Date.now(), 100));
  error({ code: 3 });
  p.advance(16_000);
  assert.equal(r.signalLost, true);
  assert.equal(r.phase, 'waiting');
  assert.equal(r.elapsedMs, 0);
  assert.equal(r.run.points.length, 0);
  const first = Date.now();
  send(fix(0, first * 1000));
  assert.equal(r.phase, 'running');
  assert.equal(r.signalLost, false);
  assert.equal(r.run.startedAt, first);
  p.advance(3000);
  send(fix(9, Date.now() * 1000));
  error({ code: 2 });
  p.advance(120_000);
  send(fix(400, Date.now() - 13000));
  assert.equal(r.signalLost, true);
  send(fix(400));
  r.pause();
  await settled();
  const saved = await stored();
  assert.deepEqual(
    saved.points.map((point) => point.segment),
    [0, 0, 1]
  );
  assert.equal(saved.points[0].t, first);
  assert.equal(saved.elapsedMs, 123_000);
  assert.equal(saved.activeMs, 3000);
  assert.equal(Math.round(saved.distanceM), 9);
});

test('숨김과 회원 전환 시 멈추며 복원 후 직접 재개할 때만 새 구간을 만든다', async (t) => {
  const p = phone(t);
  const first = p.recorder();
  first.r.start();
  p.watches[0].send(fix());
  p.advance(4000);
  p.watches[0].send(fix(12));
  document.hidden = true;
  p.advance(500);
  assert.equal(first.r.phase, 'paused');
  assert.deepEqual(p.cleared, [0]);
  await first.settled();
  first.r.start();
  assert.equal(p.watches.length, 1);
  document.hidden = false;
  p.advance(60_000);
  const { r, settled, stored } = p.recorder(await first.stored());
  assert.equal(r.phase, 'paused');
  assert.equal(r.elapsedMs, 4500);
  r.start();
  p.watches[1].send(fix(600));
  p.advance(3000);
  p.watches[1].send(fix(609));
  p.authorized = false;
  p.watches[1].send(fix(612));
  await settled();
  r.start();
  assert.equal(r.phase, 'paused');
  assert.equal(p.watches.length, 2);
  assert.deepEqual(p.cleared, [0, 1]);
  assert.equal(p.timers.size, 0);
  const saved = await stored();
  assert.deepEqual(
    saved.points.map((point) => point.segment),
    [0, 0, 1, 1]
  );
  assert.equal(saved.elapsedMs, 7500);
  assert.equal(saved.activeMs, 7000);
  assert.equal(Math.round(saved.distanceM), 21);
});

function fullDisk(t) {
  return t.mock.method(IDBObjectStore.prototype, 'put', () => {
    throw new DOMException('Disk full', 'QuotaExceededError');
  });
}

test('첫 저장 실패 후 같은 회원만 페이지 재진입 시 미저장 경로를 복구할 수 있다', async (t) => {
  const p = phone(t);
  const initial = p.recorder();
  const failure = fullDisk(t);
  initial.r.start();
  p.watches[0].send(fix());
  p.advance(4000);
  p.watches[0].send(fix(12));
  await initial.settled();
  failure.mock.restore();
  assert.equal(await initial.stored(), null);
  assert.equal(Recorder.pending('other'), undefined);
  const { r, settled, stored } = p.recorder(Recorder.pending(t.name));
  assert.equal(r.phase, 'paused');
  assert.ok(r.saveError);
  r.retry();
  await settled();
  assert.equal(Recorder.pending(t.name), undefined);
  const saved = await stored();
  assert.equal(saved.id, initial.r.run.id);
  assert.equal(saved.pointCount, 2);
  assert.equal(Math.round(saved.distanceM), 12);
  assert.equal(saved.finished, false);
});

test('기록 중 저장 실패는 일시정지하고 종료 실패는 재시도 성공 전까지 완료로 표시하지 않는다', async (t) => {
  const p = phone(t);
  const { r, settled, stored } = p.recorder();
  r.start();
  p.watches[0].send(fix());
  await settled();
  const initial = await stored();
  const failedWrite = fullDisk(t);
  p.advance(4000);
  p.watches[0].send(fix(12));
  await settled();
  assert.equal(r.phase, 'paused');
  assert.ok(r.saveError);
  assert.deepEqual(p.cleared, [0]);
  assert.deepEqual(await stored(), initial);
  failedWrite.mock.restore();
  r.start();
  r.finish();
  assert.equal(r.phase, 'paused');
  r.retry();
  r.retry();
  await settled();
  assert.equal(r.saveError, '');
  const checkpoint = await stored();
  assert.equal(checkpoint.pointCount, 2);
  assert.equal(checkpoint.activeMs, 4000);
  assert.equal(checkpoint.finished, false);
  const failedFinish = fullDisk(t);
  r.finish();
  await settled();
  assert.ok(r.saveError);
  assert.equal(r.phase, 'paused');
  assert.deepEqual(await stored(), checkpoint);
  failedFinish.mock.restore();
  r.retry();
  assert.equal(r.phase, 'paused');
  await settled();
  r.start();
  r.finish();
  assert.equal(r.phase, 'finished');
  assert.equal(p.watches.length, 1);
  assert.deepEqual(await stored(), {
    ...checkpoint,
    finished: true,
    revision: checkpoint.revision + 1,
  });
});

test('회원이 바뀌면 종료와 재시도를 막고 원래 회원이 돌아오면 실패한 종료 요청을 복원한다', async (t) => {
  const p = phone(t);
  const first = p.recorder();
  first.r.start();
  p.watches[0].send(fix());
  p.advance(4000);
  p.watches[0].send(fix(12));
  first.r.pause();
  await first.settled();
  p.authorized = false;
  first.r.finish();
  assert.equal(first.r.saving, false);
  assert.equal(first.r.phase, 'paused');
  p.authorized = true;
  const failure = fullDisk(t);
  first.r.finish();
  await first.settled();
  failure.mock.restore();
  const { r, settled, stored } = p.recorder(Recorder.pending(t.name));
  assert.equal(r.phase, 'paused');
  assert.ok(r.saveError);
  p.authorized = false;
  r.retry();
  assert.equal(r.saving, false);
  assert.ok(r.saveError);
  assert.equal((await stored()).finished, false);
  p.authorized = true;
  r.retry();
  await settled();
  assert.equal(r.phase, 'finished');
  assert.equal((await stored()).finished, true);
  assert.equal(Recorder.pending(t.name), undefined);
});

test('다른 탭에서 삭제한 러닝은 재개 시 충돌을 알리고 강제 재저장하지 않는다', async (t) => {
  const p = phone(t);
  const { r, stored, settled } = p.recorder();
  r.start();
  p.watches[0].send(fix());
  r.pause();
  r.start();
  r.finish();
  assert.equal(r.phase, 'paused');
  await settled();
  await deleteRun(t.name, await stored());
  r.start();
  p.watches[1].send(fix(50));
  await settled();
  assert.equal(r.conflict, true);
  assert.ok(r.saveError);
  r.retry();
  r.start();
  assert.equal(r.saving, false);
  assert.equal(r.phase, 'paused');
  assert.deepEqual(p.cleared, [0, 1]);
  assert.equal(await stored(), null);
});
