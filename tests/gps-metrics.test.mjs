import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: { server: createHttpServer() } },
  appType: 'custom',
  logLevel: 'error',
});
after(() => server.close());
const { addFix, breakSegment, createMetrics, kmSplits, paceSeconds, recentPaceSeconds } =
  await server.ssrLoadModule('/src/features/gps/metrics.ts');

const epoch = Date.UTC(2026, 0, 1);
const fix = (northM, second, overrides) => ({
  lat: 37.54 + (northM * 180) / (6_371_000 * Math.PI),
  lng: 127.076,
  accuracy: 5,
  t: epoch + second * 1000,
  ...overrides,
});
const send = (run, northM, second, overrides) =>
  addFix(run, fix(northM, second, overrides), second * 1000);
const close = (actual, expected, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≈ ${expected}`);

test('좌표 범위, 정확도, 중복, 순서와 단조 시계를 검사한다', () => {
  const run = createMetrics();
  const invalid = [
    { lat: NaN },
    { lng: Infinity },
    { lat: 91 },
    { lng: -181 },
    { accuracy: 0 },
    { accuracy: 36 },
  ];
  invalid.forEach((overrides, i) => {
    assert.equal(send(run, 0, i, overrides), null);
    assert.equal(run.quality, 'weak');
  });
  assert.equal(run.points.length, 0);
  assert.equal(send(run, 0, 6, { accuracy: 3 }).segment, 0);
  for (const t of [NaN, epoch + 6000, epoch + 5999]) {
    assert.equal(send(run, 8, 7, { t }), null);
    assert.equal(run.quality, 'stale');
  }
  for (const now of [5999, 6000, NaN]) {
    assert.equal(addFix(run, fix(8, 7), now), null);
  }
  assert.equal(send(run, 8, 8, { accuracy: 3 }).activeMs, 2000);
  close(run.distanceM, 8);
});

test('정지 신호가 흔들려도 거리를 늘리지 않고 느린 보행은 누적한다', () => {
  const run = createMetrics();
  send(run, 0, 0);
  for (let i = 1; i <= 60; i++) {
    send(run, 3 * Math.sin(i), i, { speed: null });
  }
  assert.equal(run.distanceM, 0);
  assert.equal(run.activeMs, 60_000);
  assert.equal(run.points.length, 7);
  assert.equal(recentPaceSeconds(run), null);
  for (let i = 1; i <= 60; i++) send(run, i, i + 60);
  close(run.distanceM, 60, 6);
  assert.equal(paceSeconds(run.activeMs - 60_000, run.distanceM), 1000);
  assert.equal(recentPaceSeconds(run), 1000);
});

test('기기가 정지 속도를 보고하면 작은 위치 표류를 거리로 세지 않는다', () => {
  const run = createMetrics();
  send(run, 0, 0);
  for (let i = 1; i <= 30; i++) send(run, 8 * Math.sin(i), i, { speed: 0 });
  assert.equal(run.distanceM, 0);
  assert.equal(run.activeMs, 30_000);
});

test('속도 정보가 없어도 정지 중 남북으로 3 m씩 번갈아 흔들리는 신호는 거리에 포함하지 않는다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 60; i++) send(run, i % 2 ? 3 : -3, i, { speed: null });
  assert.equal(run.distanceM, 0);
  assert.equal(run.activeMs, 60_000);
});

test('정지 중 정확도 경계에서 왕복하거나 속도 0인 기기가 서서히 표류해도 합산하지 않는다', () => {
  for (const [radius, interval, speed] of [
    [5, 1, null],
    [5.8, 1, 0],
    [9, 2, 0],
  ]) {
    const run = createMetrics();
    for (let i = 0; i <= 60; i += interval) {
      send(run, (i / interval) % 2 ? radius : -radius, i, { speed });
    }
    breakSegment(run);
    assert.equal(run.distanceM, 0);
    assert.equal(run.activeMs, 60_000);
  }
  const run = createMetrics();
  for (let i = 0; i <= 60; i++) send(run, i / 2, i, { speed: 0 });
  assert.equal(run.distanceM, 0);
  assert.equal(send(run, 33, 61, { speed: 3 }).segment, 1);
  send(run, 45, 65, { speed: 3 });
  close(run.distanceM, 12);
});

test('기기가 달리는 내내 속도 0을 보고해도 같은 방향으로 계속 움직이면 측정한다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 60; i++) send(run, 3 * i, i, { speed: 0 });
  close(run.distanceM, 180);
  assert.equal(run.activeMs, 60_000);
});

test('반경 5 m 내 원판 잡음을 더한 정지, 보행, 달리기에서 거리를 과대 합산하지 않는다', () => {
  for (const speed of [0, 1, 3]) {
    let seed = 17;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const run = createMetrics();
    for (let i = 0; i <= 60; i++) {
      const angle = random() * 2 * Math.PI;
      const radius = Math.sqrt(random()) * 5;
      const north = speed * i + radius * Math.cos(angle);
      const east = radius * Math.sin(angle);
      const lng =
        127.076 + (east * 180) / (6_371_000 * Math.PI * Math.cos((37.54 * Math.PI) / 180));
      send(run, north, i, { speed: null, lng });
    }
    breakSegment(run);
    assert.equal(run.activeMs, 60_000);
    if (speed === 0) assert.equal(run.distanceM, 0);
    else close(run.distanceM, 60 * speed, 10);
  }
});

test('정확도 3 m로 3초마다 9 m 이동하면 매번 거리를 갱신한다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 4; i++) {
    const point = send(run, i * 9, i * 3, { accuracy: 3, speed: null });
    close(point.distanceM, i * 9);
    assert.equal(point.activeMs, i * 3000);
  }
});

test('정확도 반경을 벗어나는 데 10초 이상 걸려도 보행을 점프로 오인하지 않는다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 120; i++) send(run, i, i, { accuracy: 18 });
  assert.equal(run.points.at(-1).segment, 0);
  close(run.distanceM, 120, 19);
  assert.ok(run.activeMs >= 110_000);
});

test('지속적인 과속 신호는 구간 이동으로 합산하지 않는다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 60; i++) send(run, i * 25, i);
  assert.equal(run.distanceM, 0);
  assert.equal(run.activeMs, 0);
});

test('표본마다 허용한 위치 오차가 누적되어 고빈도 과속을 정상 러닝으로 인정하지 않는다', () => {
  for (const [step, interval] of [
    [3, 0.25],
    [11, 1],
  ]) {
    const run = createMetrics();
    for (let i = 0; i <= 60 / interval; i++) send(run, step * i, interval * i, { accuracy: 1 });
    assert.equal(run.distanceM, 0);
    assert.equal(run.activeMs, 0);
  }
});

test('10초간 정확도가 떨어졌다가 80 m 밖에서 복구된 신호는 이전 경로에 연결하지 않는다', () => {
  const run = createMetrics();
  send(run, 0, 0);
  for (let i = 1; i <= 10; i++) send(run, 8 * i, i, { accuracy: 50 });
  assert.equal(send(run, 80, 10.5, { t: epoch + 10_000 }), null);
  assert.equal(run.quality, 'stale');
  const recovered = send(run, 80, 11);
  assert.equal(recovered.segment, 1);
  assert.equal(recovered.distanceM, 0);
  assert.equal(recovered.activeMs, 0);
  send(run, 95, 16);
  close(run.distanceM, 15);
  assert.equal(run.activeMs, 5000);
});

test('반복된 점프로 허용 거리가 커지지 않으며 재획득한 위치에서 이어진다', () => {
  const run = createMetrics();
  send(run, 0, 0);
  assert.equal(send(run, 20, 1), null);
  assert.equal(run.quality, 'jump');
  assert.equal(send(run, 20, 2).segment, 1);
  for (let i = 3; i <= 10; i++) send(run, 20, i);
  assert.equal(run.distanceM, 0);
  assert.equal(send(run, 0, 11), null);
  assert.equal(send(run, 0, 12).segment, 2);
  assert.equal(run.distanceM, 0);
  assert.equal(run.activeMs, 8000);
  assert.equal(send(run, 11, 14).activeMs, 10_000);
  close(run.distanceM, 11);
});

test('정지 직후 갑자기 튄 값은 버리고 원래 경로로 돌아오면 정상 측정한다', () => {
  const run = createMetrics();
  for (let i = 0; i < 10; i++) send(run, 0, i);
  assert.equal(send(run, 70, 10), null);
  assert.equal(send(run, 11, 11).segment, 0);
  close(run.distanceM, 11);
  assert.equal(run.activeMs, 11_000);
});

test('2분간 신호가 없거나 부정확하면 시간과 거리를 모두 제외한다', () => {
  for (const weak of [false, true]) {
    const run = createMetrics();
    send(run, 0, 0);
    send(run, 20, 5);
    if (weak) {
      for (let i = 6; i < 125; i++) send(run, 50, i, { accuracy: 60 });
    }
    const recovered = send(run, 500, 125);
    assert.equal(recovered.segment, 1);
    assert.equal(recovered.activeMs, 5000);
    assert.equal(recentPaceSeconds(run), null);
    send(run, 520, 130);
    close(run.distanceM, 40);
    assert.equal(run.activeMs, 10_000);
    assert.equal(paceSeconds(run.activeMs, run.distanceM), 250);
  }
});

test('정지 후 일시정지 또는 신호 단절 시 마지막 신뢰 표본까지 보존하고 중복 합산하지 않는다', () => {
  for (const pause of [false, true]) {
    const run = createMetrics();
    send(run, 0, 0);
    for (let i = 1; i <= 17; i++) send(run, 1, i);
    assert.equal(run.activeMs, 10_000);
    send(run, 100, 18, { accuracy: 90 });
    if (pause) {
      breakSegment(run);
      breakSegment(run);
      assert.equal(run.activeMs, 17_000);
    }
    const next = send(run, 500, 120);
    assert.equal(next.segment, 1);
    assert.equal(next.activeMs, 17_000);
    assert.equal(next.distanceM, 0);
    assert.equal(run.points.length, 4);
    const closed = run.points.at(-2);
    assert.equal(closed.segment, 0);
    assert.equal(closed.t, epoch + 17_000);
    assert.equal(closed.activeMs, 17_000);
    assert.equal(closed.lat, run.points[0].lat);
    assert.equal(send(run, 515, 125).activeMs, 22_000);
    close(run.distanceM, 15);
  }
});

test('일시정지, 새 탭 복원 후에는 다음 위치를 새 구간의 원점으로 삼는다', () => {
  const run = createMetrics();
  send(run, 0, 0);
  send(run, 12, 4);
  breakSegment(run);
  assert.equal(send(run, 300, 5).segment, 1);
  close(run.distanceM, 12);
  assert.equal(run.activeMs, 4000);
  const restored = createMetrics(run.points);
  assert.equal(send(restored, 800, 0).segment, 2);
  send(restored, 815, 5);
  assert.equal(run.points.length, 3);
  close(restored.distanceM, 27);
  assert.equal(restored.activeMs, 9000);
  assert.equal(restored.activeMs, restored.points.at(-1).activeMs);
  assert.equal(restored.distanceM, restored.points.at(-1).distanceM);
});

test('기기 시계를 한 시간 앞뒤로 변경해도 유효 시간은 단조 시계로 계산한다', () => {
  const run = createMetrics();
  send(run, 0, 0);
  send(run, 15, 5, { t: epoch + 3_605_000 });
  send(run, 30, 10, { t: epoch + 10_000 });
  close(run.distanceM, 30);
  assert.equal(run.activeMs, 10_000);
  assert.equal(paceSeconds(run.activeMs, run.distanceM), 333);
});

test('최근 페이스는 최근 구간의 마지막 30초를 선형 보간한다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 20; i += 10) send(run, i * 2, i);
  for (let i = 30; i <= 50; i += 10) send(run, 40 + (i - 20) * 4, i);
  send(run, 170, 55);
  assert.equal(recentPaceSeconds(run), 273);
  assert.equal(paceSeconds(run.activeMs, run.distanceM), 324);
  assert.equal(paceSeconds(5000, 9), null);
  assert.equal(paceSeconds(0, 1000), null);
  assert.equal(paceSeconds(Infinity, 1000), null);
  assert.equal(paceSeconds(5000, Infinity), null);
});

test('정지 직후 최신 신뢰 신호까지 최근 페이스에 반영하고 일시정지 후 초기화한다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 30; i++) send(run, i * 3.5, i, { speed: 3.5 });
  assert.equal(recentPaceSeconds(run), 286);
  for (let i = 31; i <= 39; i++) send(run, 105, i, { speed: 0 });
  assert.equal(recentPaceSeconds(run), 408);
  breakSegment(run);
  assert.equal(recentPaceSeconds(run), null);
  assert.equal(recentPaceSeconds(createMetrics(run.points)), null);
});

test('고도 오차를 수평 거리에 포함하지 않고 일시정지 전후의 1 km 경계를 보간한다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 99; i++) send(run, i * 10, i * 3, { altitude: i % 2 ? 500 : -50 });
  close(run.distanceM, 990);
  breakSegment(run);
  send(run, 5000, 600);
  send(run, 5020, 608);
  close(run.distanceM, 1010);
  assert.deepEqual(kmSplits(run.points), [301]);
  assert.equal(recentPaceSeconds(run), 400);
});

test('정확히 10 m와 5 km에 도달했을 때 부동소수점 오차로 결과가 빠지지 않는다', () => {
  const run = createMetrics();
  send(run, 0, 0);
  send(run, 10, 3);
  assert.equal(paceSeconds(run.activeMs, run.distanceM), 300);
  for (let i = 2; i <= 500; i++) send(run, i * 10, i * 3);
  assert.deepEqual(kmSplits(run.points), Array(5).fill(300));
});

test('장시간 합성 경로에서 km 경계별 통과 시각을 보간하고 마지막 미완주 구간은 제외한다', () => {
  const run = createMetrics();
  for (let i = 0; i <= 10_800; i++) send(run, i * 3, i);
  close(run.distanceM, 32_400);
  assert.equal(run.activeMs, 10_800_000);
  assert.deepEqual(kmSplits(run.points), Array(32).fill(333));
  assert.equal(recentPaceSeconds(run), 333);
});
