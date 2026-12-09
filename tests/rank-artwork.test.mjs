import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: { server: createHttpServer() } },
  appType: 'custom', logLevel: 'error',
});
const { rankSeason } = await server.ssrLoadModule('/src/features/improvements/rankSeasons.tsx');
after(() => server.close());

test('8월 월간과 8월 31일 시작 학기는 서로 다른 시즌 디자인을 유지한다', () => {
  assert.equal(rankSeason({ kind: 'MONTH', start: '2026-08-01' }).term, '26 S1');
  assert.equal(rankSeason({ kind: 'SEMESTER', start: '2026-08-31' }).term, '26 S2');
  assert.equal(rankSeason({ kind: 'MONTH', start: '2026-09-01' }).term, '26 S2');
});

test('12월 학기 마감 후에도 다음 해 2월 월간까지 억새 디자인을 유지한다', () => {
  assert.equal(rankSeason({ kind: 'MONTH', start: '2026-12-01' }).term, '26 S2');
  assert.equal(rankSeason({ kind: 'MONTH', start: '2027-01-01' }).term, '26 S2');
  assert.equal(rankSeason({ kind: 'MONTH', start: '2027-02-01' }).term, '26 S2');
  assert.equal(rankSeason({ kind: 'MONTH', start: '2027-03-01' }).term, '27 S1');
});

test('기발급 첫 월간 배지에는 첫 여명을 적용하고 깃발 시즌은 9월부터 유지한다', () => {
  assert.equal(rankSeason({ kind: 'MONTH', start: '2025-04-01' }).term, '25 S1');
  assert.equal(rankSeason({ kind: 'MONTH', start: '2025-08-01' }).term, '25 S1');
  assert.equal(rankSeason({ kind: 'MONTH', start: '2025-09-01' }).term, '25 S2');
});
