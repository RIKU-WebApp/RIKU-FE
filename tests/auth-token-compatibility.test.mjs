import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { after, beforeEach, test } from 'node:test';
import { createServer } from 'vite';

let refreshStatus = 200;
let refreshCalls = 0;
const endpoint = createHttpServer((req, res) => {
  req.resume();
  refreshCalls++;
  res.writeHead(refreshStatus, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ isSuccess: refreshStatus === 200, result: {
    userId: 1, jwtInfo: { accessToken: 'Bearer renewed', refreshToken: 'next-refresh' },
  } }));
});
await new Promise(resolve => endpoint.listen(0, '127.0.0.1', resolve));
process.env.VITE_API_BASE_URL = 'http://127.0.0.1:' + endpoint.address().port;
const server = await createServer({ optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: { server: createHttpServer() } },
  appType: 'custom',
  logLevel: 'error',
});
const auth = await server.ssrLoadModule('/src/features/auth/api/tokenAuth.ts');
const { default: customAxios } = await server.ssrLoadModule('/src/shared/lib/customAxios.ts');
const storedValues = new Map();
let sentAuthorization;

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => storedValues.get(key) ?? null,
    setItem: (key, value) => storedValues.set(key, String(value)),
    removeItem: (key) => storedValues.delete(key),
  },
});

customAxios.defaults.adapter = async (config) => {
  sentAuthorization = config.headers.get('Authorization');
  return { config, data: {}, headers: {}, status: 200, statusText: 'OK' };
};

beforeEach(() => {
  storedValues.clear();
  sentAuthorization = undefined;
});
after(async () => {
  await server.close();
  await new Promise(resolve => endpoint.close(resolve));
});


test('기존 운영 앱의 JSON 토큰을 읽으면 현재 저장 형식으로 변환한다', () => {
  storedValues.set('accessToken', JSON.stringify('Bearer legacy-token'));

  assert.equal(auth.getAccessToken(), 'Bearer legacy-token');
  assert.equal(storedValues.get('accessToken'), 'Bearer legacy-token');
  assert.equal(auth.getAccessToken(), 'Bearer legacy-token');
});

test('새 로그인에서 저장한 일반 문자열 토큰도 그대로 읽는다', () => {
  storedValues.set('accessToken', 'Bearer current-token');
  assert.equal(auth.getAccessToken(), 'Bearer current-token');
});

test('이전 형식의 refresh token도 Bearer를 추가하지 않고 읽는다', () => {
  storedValues.set('refreshToken', JSON.stringify('refresh-token'));
  assert.equal(auth.getRefreshToken(), 'refresh-token');
  assert.equal(storedValues.get('refreshToken'), 'refresh-token');
});

test('빈 값이나 잘못된 JSON 값은 로그인 토큰으로 취급하지 않는다', () => {
  for (const value of ['', 'null', 'undefined', '{}', '123', '""', '"null"', '"broken']) {
    storedValues.set('accessToken', value);
    assert.equal(auth.getAccessToken(), null, value);
    assert.equal(storedValues.has('accessToken'), false, value);
  }
});

test('호출부에서 이전 토큰을 먼저 읽어 헤더에 넣어도 따옴표 없이 전송한다', async () => {
  const legacyToken = JSON.stringify('Bearer legacy-token');
  storedValues.set('accessToken', legacyToken);

  await customAxios.get('/run', { headers: { Authorization: legacyToken } });

  assert.equal(sentAuthorization, 'Bearer legacy-token');
  assert.equal(storedValues.get('accessToken'), 'Bearer legacy-token');
});

test('인증 헤더를 직접 지정하지 않은 요청에도 호환된 토큰을 붙인다', async () => {
  storedValues.set('accessToken', JSON.stringify('Bearer legacy-token'));
  await customAxios.get('/calendar/monthly');
  assert.equal(sentAuthorization, 'Bearer legacy-token');
});

test('저장된 토큰이 없으면 인증 헤더를 만들지 않는다', async () => {
  await customAxios.get('/run');
  assert.equal(sentAuthorization, undefined);
});

test('갱신 서버의 일시적인 장애 이후 같은 세션으로 다시 갱신한다', async () => {
  storedValues.set('refreshToken', 'current-refresh');
  storedValues.set('MyId', '1');
  refreshStatus = 503;
  assert.equal(await auth.reissueToken(), false);
  assert.equal(auth.getRefreshToken(), 'current-refresh');
  assert.equal(auth.getSignedInUserId(), '1');
  refreshStatus = 200;
  assert.equal(await auth.reissueToken(), true);
  assert.equal(auth.getAccessToken(), 'Bearer renewed');
});

test('서버에서 거절한 갱신 토큰은 제거한다', async () => {
  storedValues.set('refreshToken', 'expired-refresh');
  refreshStatus = 401;
  assert.equal(await auth.reissueToken(), false);
  assert.equal(auth.getRefreshToken(), null);
});

test('이전 계정 요청의 401은 새 계정으로 재전송하지 않는다', async () => {
  auth.saveAuthResult({ userId: 1, jwtInfo: { accessToken: 'Bearer old', refreshToken: 'old-refresh' } });
  const before = refreshCalls;
  let requests = 0;
  const adapter = async config => {
    requests++;
    auth.saveAuthResult({ userId: 2, jwtInfo: { accessToken: 'Bearer other', refreshToken: 'other-refresh' } });
    throw { config, response: { status: 401 } };
  };
  await assert.rejects(customAxios.patch('/record', {}, { adapter }), error => error.status === 401);
  assert.equal(requests, 1);
  assert.equal(refreshCalls, before);
  assert.equal(auth.getRefreshToken(), 'other-refresh');
});
