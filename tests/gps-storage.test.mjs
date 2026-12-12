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
const { createRun, listRuns, loadRun, saveRun, removeRoute, deleteRun, RunConflictError } =
  await server.ssrLoadModule('/src/features/gps/storage.ts');

function point(i) {
  return {
    lat: 37 + i * 0.00003,
    lng: 127,
    accuracy: 5,
    t: 100000 + i * 1000,
    segment: 0,
    distanceM: i * 3.3,
    activeMs: i * 1000,
  };
}

test('서로 다른 계정의 진행 중인 기록과 완료 이력을 구분하고 삭제한다', async () => {
  const run = createRun(100);
  run.points.push(point(0));
  const draft = await saveRun('a', run);
  assert.deepEqual(await listRuns('b'), []);
  assert.equal(await loadRun('b', run.id), null);
  await assert.rejects(deleteRun('b', draft), RunConflictError);
  const other = await saveRun('b', { ...run, points: [point(1)] });
  const restored = await loadRun('a', run.id);
  assert.deepEqual(restored, { ...draft, points: run.points });
  const finished = await saveRun('a', { ...restored, finished: true });
  const next = await saveRun('a', createRun(200));
  assert.deepEqual(await listRuns('a'), [next, finished]);
  await assert.rejects(saveRun('a', { ...restored, ...finished }), RunConflictError);
  await deleteRun('a', finished);
  assert.equal(await loadRun('a', run.id), null);
  assert.deepEqual(await listRuns('a'), [next]);
  assert.deepEqual(await loadRun('b', run.id), { ...other, points: [point(1)] });
  await assert.rejects(listRuns('  '));
});

test('완료한 기록에서만 모든 경로를 지우고 시간과 거리를 보존한다', async () => {
  const run = { ...createRun(), points: [point(0)] };
  const draft = await saveRun('g', run);
  await assert.rejects(removeRoute('g', { ...draft, finished: true }), RunConflictError);
  run.points.push(point(1), point(2));
  const finished = await saveRun('g', { ...run, ...draft, finished: true, elapsedMs: 3000 });
  await assert.rejects(removeRoute('h', finished), RunConflictError);
  await assert.rejects(removeRoute('g', draft), RunConflictError);
  const attempts = await Promise.allSettled([
    removeRoute('g', finished),
    removeRoute('g', finished),
  ]);
  assert.equal(attempts.filter((s) => s.status === 'fulfilled').length, 1);
  assert.ok(attempts.find((s) => s.status === 'rejected').reason instanceof RunConflictError);
  const summary = { ...finished, pointCount: 0, revision: finished.revision + 1 };
  assert.deepEqual(await listRuns('g'), [summary]);
  assert.deepEqual(await loadRun('g', run.id), { ...summary, points: [] });
  await assert.rejects(deleteRun('g', finished), RunConflictError);
  await deleteRun('g', summary);
  assert.equal(await loadRun('g', run.id), null);
});

test('동시 시작과 중복 저장, 오래된 탭의 삭제 및 삭제 후 복원을 막는다', async () => {
  const run = createRun();
  run.points.push(point(0));
  const other = { ...createRun(), points: [point(1)] };
  const starts = await Promise.allSettled([saveRun('c', run), saveRun('c', other)]);
  assert.equal(starts.filter((s) => s.status === 'fulfilled').length, 1);
  assert.ok(starts.find((s) => s.status === 'rejected').reason instanceof RunConflictError);
  const [first] = await listRuns('c');
  const draft = await loadRun('c', first.id);
  draft.points.push(point(2));
  const writes = await Promise.allSettled([saveRun('c', draft), saveRun('c', draft)]);
  assert.equal(writes.filter((s) => s.status === 'fulfilled').length, 1);
  assert.ok(writes.find((s) => s.status === 'rejected').reason instanceof RunConflictError);
  await assert.rejects(deleteRun('c', first), RunConflictError);
  const saved = await loadRun('c', draft.id);
  assert.deepEqual(saved.points, draft.points);
  await deleteRun('c', saved);
  await assert.rejects(saveRun('c', saved), RunConflictError);
  assert.deepEqual(await listRuns('c'), []);
  // An aborted second start must not leave orphan chunks behind.
  const loser = first.id === run.id ? other : run;
  await saveRun('c', loser);
  assert.deepEqual((await loadRun('c', loser.id)).points, loser.points);
});

test('체크포인트 실패 시 경로와 요약을 함께 롤백하고 재시도한다', async (t) => {
  const run = createRun();
  run.points.push(point(0));
  Object.assign(run, await saveRun('d', run));
  const checkpoint = await loadRun('d', run.id);
  run.points.push(point(1));
  run.finished = true;
  const put = IDBObjectStore.prototype.put;
  const failure = t.mock.method(IDBObjectStore.prototype, 'put', function (...args) {
    const result = put.apply(this, args);
    this.transaction.abort();
    return result;
  });
  await assert.rejects(saveRun('d', run));
  failure.mock.restore();
  assert.deepEqual(await loadRun('d', run.id), checkpoint);
  const summary = await saveRun('d', run);
  assert.equal(summary.finished, true);
  assert.equal(summary.revision, 2);
  assert.deepEqual(await loadRun('d', run.id), { ...summary, points: run.points });
});

test('저장소 접근 제한과 용량 초과를 완료로 표시하지 않고 동일한 기록으로 재시도한다', async (t) => {
  const run = { ...createRun(), points: [point(0)], finished: true };
  const denied = t.mock.method(indexedDB, 'open', () => {
    throw new DOMException('Access denied', 'SecurityError');
  });
  await assert.rejects(listRuns('f'), { name: 'SecurityError' });
  await assert.rejects(saveRun('f', run), { name: 'SecurityError' });
  denied.mock.restore();
  const full = t.mock.method(IDBObjectStore.prototype, 'put', () => {
    throw new DOMException('Quota exceeded', 'QuotaExceededError');
  });
  await assert.rejects(saveRun('f', run), { name: 'QuotaExceededError' });
  full.mock.restore();
  assert.deepEqual(await listRuns('f'), []);
  const summary = await saveRun('f', run);
  assert.deepEqual(await loadRun('f', run.id), { ...summary, points: run.points });
});

test('저장소가 차단되거나 열리지 않아도 대기를 끝내고 뒤늦게 열린 연결을 닫는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = { ...createRun(), points: [point(0)] };
  for (const blocked of [true, false]) {
    const db = { close: t.mock.fn(), transaction: t.mock.fn() };
    const opening = { result: db, transaction: { abort: t.mock.fn() } };
    const stalled = t.mock.method(indexedDB, 'open', () => opening);
    const saving = saveRun(t.name, run);
    if (blocked) opening.onblocked();
    else t.mock.timers.tick(15_000);
    await assert.rejects(saving, { name: blocked ? 'InvalidStateError' : 'TimeoutError' });
    opening.onupgradeneeded();
    assert.equal(opening.transaction.abort.mock.callCount(), 1);
    opening.onsuccess();
    assert.equal(db.close.mock.callCount(), 1);
    assert.equal(db.transaction.mock.callCount(), 0);
    stalled.mock.restore();
  }
  assert.deepEqual(await listRuns(t.name), []);
  const saved = await saveRun(t.name, run);
  assert.deepEqual(await loadRun(t.name, run.id), { ...saved, points: run.points });
});

test('조회 또는 커밋이 지연되면 트랜잭션을 취소하고 직전 경로를 보존한다', async (t) => {
  const run = { ...createRun(), points: [point(0)] };
  Object.assign(run, await saveRun(t.name, run));
  const previous = await loadRun(t.name, run.id);
  run.points.push(point(1));
  for (const method of ['get', 'put']) {
    // Exercise the transaction deadline at the exact point where IndexedDB has
    // queued the request. Do not advance unrelated timers used by the runner.
    const schedule = globalThis.setTimeout;
    const deadlines = [];
    const timer = t.mock.method(globalThis, 'setTimeout', (fn, delay, ...args) => {
      if (delay === 15_000) deadlines.push(fn);
      return schedule(fn, delay, ...args);
    });
    const original = IDBObjectStore.prototype[method];
    const intercept = t.mock.method(IDBObjectStore.prototype, method, function (...args) {
      const request = original.apply(this, args);
      assert.equal(deadlines.length, 2, 'database open and transaction deadlines');
      deadlines[1]();
      return request;
    });
    await assert.rejects(saveRun(t.name, run), { name: 'TimeoutError' });
    assert.equal(intercept.mock.callCount(), 1);
    timer.mock.restore();
    intercept.mock.restore();
    assert.deepEqual(await loadRun(t.name, run.id), previous);
  }
  const saved = await saveRun(t.name, run);
  assert.deepEqual(await loadRun(t.name, run.id), { ...saved, points: run.points });
});

test('경로만 삭제하다가 저장 공간이 부족해도 원래 경로가 남고 다시 삭제할 수 있다', async (t) => {
  const run = { ...createRun(), points: [point(0), point(1)], finished: true };
  const saved = await saveRun(t.name, run);
  const full = t.mock.method(IDBObjectStore.prototype, 'put', () => {
    throw new DOMException('Quota exceeded', 'QuotaExceededError');
  });
  await assert.rejects(removeRoute(t.name, saved), { name: 'QuotaExceededError' });
  full.mock.restore();
  assert.deepEqual(await loadRun(t.name, run.id), { ...saved, points: run.points });
  await removeRoute(t.name, saved);
  const restored = await loadRun(t.name, run.id);
  assert.deepEqual(restored.points, []);
  assert.equal(restored.distanceM, saved.distanceM);
  await deleteRun(t.name, restored);
  assert.equal(await loadRun(t.name, run.id), null);
});

test('장시간 측정 중 호출 시점까지의 새 좌표만 증분 저장한다', async (t) => {
  const run = createRun();
  run.points = Array.from({ length: 10800 }, (_, i) => point(i));
  const add = t.mock.method(IDBObjectStore.prototype, 'add');
  const first = saveRun('e', run);
  run.points.push(point(10800));
  Object.assign(run, await first);
  assert.equal(run.pointCount, 10800);
  Object.assign(run, await saveRun('e', run));
  const summary = await saveRun('e', { ...run, finished: true });
  assert.deepEqual(
    add.mock.calls.map((call) => call.arguments[0].length),
    [10800, 1]
  );
  assert.equal(summary.activeMs, 10800000);
  assert.equal(summary.distanceM, point(10800).distanceM);
  assert.deepEqual(await loadRun('e', run.id), { ...summary, points: run.points });
});
