import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer as http } from 'node:http';
import { createServer } from 'vite';
import 'fake-indexeddb/auto';

const server = await createServer({
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: { server: http() } },
  appType: 'custom',
  logLevel: 'error',
});
after(() => server.close());
const { NativeRecorder } = await server.ssrLoadModule('/src/features/gps/native.ts');
const { loadRun, createRun } = await server.ssrLoadModule('/src/features/gps/storage.ts');
async function until(done) {
  for (let n = 0; n < 200; n++) {
    if (done()) return;
    await wait(5);
  }
  assert.fail('recorder did not settle');
}
function testPhone(t) {
  globalThis.document = { hidden: false };
  t.after(() => {
    delete globalThis.document;
  });
  const owner = t.name;
  const epoch = Date.now() - 7200000;
  const state = { id: null, active: false, points: [], failClear: false, starts: 0, denied: false };
  const mock = {
    async start(key) {
      if (state.denied) throw Error('권한 거절');
      assert.equal(key.owner, owner);
      assert.equal(state.id, null);
      state.starts++;
      state.id = key.id;
      state.active = true;
    },
    async read(key) {
      assert.equal(key.owner, owner);
      const { offset } = key;
      return {
        id: state.id,
        active: state.active,
        fixes: state.points.slice(offset, offset + 256),
        more: state.points.length > offset + 256,
      };
    },
    async stop(key) {
      assert.equal(key.id, state.id);
      state.active = false;
    },
    async clear(key) {
      assert.equal(state.active, false);
      assert.equal(key.id, state.id);
      if (state.points.length)
        assert.ok(await loadRun(owner, key.id), 'keep native data until commit');
      if (state.failClear) throw Error('storage');
      state.id = null;
      state.points = [];
    },
  };
  const fix = (i) => ({
    lat: 37.54 + (i * 9) / 111195,
    lng: 127.07,
    t: epoch + i * 3000,
    accuracy: 3,
    speed: 3,
  });
  return {
    owner,
    state,
    mock,
    fix,
    first: () => mock.read({ owner, offset: 0 }),
    recorder: (saved) =>
      new NativeRecorder(
        owner,
        () => true,
        () => {},
        saved,
        mock
      ),
  };
}
test('background samples replay across pages using sensor time, pause drains tail and resume excludes gap', async (t) => {
  const m = testPhone(t),
    r = m.recorder();
  r.start();
  await wait(10);
  document.hidden = true;
  m.state.points = Array.from({ length: 570 }, (_, i) => m.fix(i));
  r.refresh();
  assert.equal(r.run.points.length, 0);
  document.hidden = false;
  r.refresh();
  await until(() => r.run.points.length === 570);
  assert.equal(r.metrics.activeMs, 569 * 3000);
  assert.ok(Math.abs(r.metrics.distanceM - 569 * 9) < 1);
  m.state.points.push(m.fix(570));
  r.pause();
  await until(() => !r.saving);
  assert.equal(r.phase, 'paused');
  assert.equal(r.run.pointCount, 571);
  assert.equal(m.state.id, null);
  r.start();
  await wait(10);
  m.state.points = [m.fix(800), m.fix(801)];
  r.pause();
  await until(() => !r.saving);
  assert.equal(r.run.points.at(-1).segment, 1);
  assert.equal(r.metrics.activeMs, 571 * 3000);
  assert.ok(Math.abs(r.metrics.distanceM - 571 * 9) < 1);
  r.finish();
  await until(() => !r.saving);
  assert.equal((await loadRun(m.owner, r.run.id)).finished, true);
});
test('interrupted app restores from a stopped native journal without automatically starting GPS', async (t) => {
  const m = testPhone(t),
    run = createRun();
  m.state.id = run.id;
  m.state.points = [m.fix(0), m.fix(1), m.fix(2)];
  const r = m.recorder(run);
  r.restore(await m.first());
  await until(() => m.state.id === null);
  assert.equal(m.state.starts, 0);
  assert.equal(r.phase, 'paused');
  assert.equal(r.elapsedMs, 6000);
  assert.equal(r.run.pointCount, 3);
});
test('crash between commit and clear never duplicates the last segment', async (t) => {
  const m = testPhone(t),
    r = m.recorder();
  r.start();
  await wait(10);
  m.state.points = [m.fix(0), m.fix(1)];
  m.state.failClear = true;
  r.pause();
  await until(() => r.saveError);
  const previous = await loadRun(m.owner, r.run.id);
  const restored = m.recorder(previous);
  m.state.failClear = false;
  restored.restore(await m.first());
  await until(() => m.state.id === null);
  assert.equal(restored.run.pointCount, 2);
  assert.equal(restored.phase, 'paused');
  assert.equal(restored.metrics.activeMs, 3000);
});
test('native permission denial leaves no active location stream', async (t) => {
  const m = testPhone(t),
    r = m.recorder();
  m.state.denied = true;
  r.start();
  await until(() => !r.tracking);
  assert.equal(r.phase, 'idle');
  assert.match(r.notice, /권한/);
  assert.equal(m.state.id, null);
});
