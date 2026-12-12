// Disposable local Spring H2 server only. Two independent browser profiles.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright-core';

const app = 'http://127.0.0.1:4175';
const server = 'http://127.0.0.1:18089';
const { GPS_TEST_ID, GPS_TEST_PASSWORD, GPS_BROWSER_PATH } = process.env;
assert.ok(GPS_TEST_ID && GPS_TEST_PASSWORD && GPS_BROWSER_PATH);
const position = (i) => ({ latitude: 37.54 + (9 * i) / 111195, longitude: 127.076, accuracy: 3 });
const sessions = [];
const requests = [];
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function login(second) {
  const browser = await (second ? webkit : chromium).launch(
    second ? { executablePath: GPS_BROWSER_PATH } : { channel: 'chrome' }
  );
  sessions.push(browser);
  const context = await browser.newContext({
    viewport: { width: second ? 390 : 360, height: 790 },
    permissions: ['geolocation'],
    geolocation: position(0),
    locale: 'ko-KR',
  });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === app || url.origin === server) return route.continue();
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/user/gps-runs') && r.request().method() !== 'OPTIONS') {
      requests.push([r.request().method(), r.status()]);
      console.log(requests.at(-1));
    }
  });
  page.on('pageerror', (error) => console.error('page exception', error.name));
  page.on('dialog', (d) => d.accept());
  await page.goto(app + '/tab/my-page');
  await page.locator('#student-id').fill(GPS_TEST_ID);
  await page.locator('#password').fill(GPS_TEST_PASSWORD);
  await button(page, '로그인').click();
  await page.waitForURL(app + '/tab/my-page');
  await page.getByRole('link', { name: /내 GPS 러닝 기록/ }).waitFor();
  return page;
}
if (process.argv[2] === 'verify-device') {
  try {
    const viewer = await login(true);
    await viewer.getByRole('link', { name: /내 GPS 러닝 기록/ }).click();
    await button(viewer, '계정 기록 보기').click();
    const remote = viewer.getByTestId('gps-cloud-item');
    await remote.first().waitFor();
    assert.equal(await viewer.getByTestId('gps-history-item').count(), 0);
    await remote.first().click();
    await viewer.getByRole('group', { name: '러닝 경로' }).waitFor();
    await viewer.setViewportSize({ width: 390, height: 942 });
    await viewer.evaluate(() => window.scrollTo(0, 0));
    await button(viewer, '계정 기록 삭제').click({ trial: true });
    console.log('PASS Android to WebKit', await viewer.locator('.gps-stats').innerText());
    if (process.env.GPS_SCREENSHOTS)
      await viewer.screenshot({
        path: process.env.GPS_SCREENSHOTS + '/mobile-to-web.png',
        fullPage: false,
      });
  } finally {
    await Promise.all(sessions.map((s) => s.close()));
  }
  process.exit(0);
}
try {
  const phone = await login(false);
  await button(phone, 'GPS 러닝').click();
  await button(phone, '러닝 시작').click();
  await phone.context().setGeolocation(position(0));
  await button(phone, '일시정지').waitFor();
  for (let i = 1; i <= 3; i++) {
    await wait(2600);
    await phone.context().setGeolocation(position(i));
    await phone
      .getByTestId('gps-distance')
      .filter({ hasText: '0.0' + i })
      .waitFor();
  }
  await button(phone, '일시정지').click();
  await button(phone, '종료하고 저장').click();
  await button(phone, '계정에 저장').waitFor();
  assert.equal(requests.length, 0);
  await button(phone, '계정에 저장').click();
  await phone.getByText('계정에 저장했어요.', { exact: true }).waitFor();
  const viewer = await login(true);
  await viewer.getByRole('link', { name: /내 GPS 러닝 기록/ }).click();
  await button(viewer, '계정 기록 보기').click();
  const remote = viewer.getByTestId('gps-cloud-item');
  await remote.first().waitFor();
  assert.match(await remote.first().innerText(), /0.03 km/);
  assert.equal(await viewer.getByTestId('gps-history-item').count(), 0);
  await remote.first().click();
  await viewer.getByRole('group', { name: '러닝 경로' }).waitFor();
  assert(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button(viewer, '계정 경로만 삭제').click();
  await viewer.getByText('계정의 경로와 구간별 페이스를 삭제했어요.').waitFor();
  assert.equal(await viewer.getByRole('group', { name: '러닝 경로' }).count(), 0);
  await button(viewer, '계정 기록 삭제').click();
  await viewer.getByText('계정 기록을 삭제했어요.').waitFor();
  assert(await phone.getByRole('group', { name: '러닝 경로' }).isVisible());
  assert(requests.every(([, code]) => code === 200));
  console.log(
    'PASS local storage -> explicit account save -> fresh WebKit member -> map, partial deletion, full deletion, preserved device copy'
  );
} finally {
  await Promise.all(sessions.map((s) => s.close()));
}
