import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: { server: createHttpServer() } }, appType: 'custom', logLevel: 'error' });
after(() => server.close());
const { toggleAttendance, writeAttendance } = await server.ssrLoadModule('/src/shared/lib/attendance.ts');
const { default: client } = await server.ssrLoadModule('/src/shared/lib/customAxios.ts');
globalThis.localStorage = { getItem: () => null };

test('수정한 회원만 마감 요청에 포함하고 실패 응답을 전달한다', async () => {
  const changes = toggleAttendance(toggleAttendance({ 7: true }, 11, true), 11, true);
  let requests = 0;
  client.defaults.adapter = async (config) => {
    requests++;
    assert.equal(config.url, '/run/event/post/1/close-with-attendance');
    assert.deepEqual(JSON.parse(config.data), [{ userId: 7, isAttend: true, previouslyAttended: false }]);
    return { config, data: { isSuccess: false, responseMessage: '변경 실패' }, headers: {}, status: 200, statusText: 'OK' };
  };
  await assert.rejects(writeAttendance('/run/event/post/1', changes, 'close'), /변경 실패/);
  await writeAttendance('/run/event/post/1', {}, 'save');
  assert.equal(requests, 1);
});

test('명시된 UTC 오프셋과 서버 기본 UTC 시각에서 출석을 같은 순간에 연다', async () => {
  const { utcDate } = await server.ssrLoadModule('/src/features/improvements/shared.tsx');
  const instant = utcDate('2026-12-02T09:00:00').getTime();
  assert.equal(instant, Date.parse('2026-12-02T09:00:00Z'));
  assert.equal(instant, utcDate('2026-12-02T18:00:00+09:00').getTime());
});
