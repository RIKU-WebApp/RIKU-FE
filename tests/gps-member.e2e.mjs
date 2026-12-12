// Run against a local production build and a disposable Spring test database only.
// Set GPS_TEST_ID and GPS_TEST_PASSWORD. GPS_BROWSER accepts chromium, chrome or webkit.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, devices, webkit } from 'playwright-core';

const app = 'http://127.0.0.1:4173';
const api = 'http://127.0.0.1:18088';
const { GPS_TEST_ID, GPS_TEST_PASSWORD, GPS_BROWSER = 'chromium', GPS_BROWSER_PATH } = process.env;
assert(
  GPS_TEST_ID && GPS_TEST_PASSWORD,
  'Set GPS_TEST_ID and GPS_TEST_PASSWORD for a local member'
);
assert(['chromium', 'chrome', 'webkit'].includes(GPS_BROWSER));

const useWebKit = GPS_BROWSER === 'webkit';
const browser = await (useWebKit ? webkit : chromium).launch({
  headless: true,
  channel: GPS_BROWSER === 'chrome' && !GPS_BROWSER_PATH ? 'chrome' : undefined,
  executablePath: GPS_BROWSER_PATH || undefined,
});

function position(step) {
  return { latitude: 37.54 + (step * 9) / 111195, longitude: 127.076, accuracy: 3 };
}

function seconds(value) {
  assert.match(value, /^\d{2}:\d{2}$/);
  const [minutes, remainder] = value.split(':').map(Number);
  return minutes * 60 + remainder;
}

try {
  const context = await browser.newContext({
    ...devices[useWebKit ? 'iPhone 13' : 'Pixel 5'],
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    serviceWorkers: 'block',
    geolocation: position(0),
  });
  await context.grantPermissions(['geolocation'], { origin: app });
  const failures = [];
  let profileMode = 'normal';
  let confirmations = 0;
  await context.route('**/*', (route) => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin === app && request.method() === 'GET') return route.continue();
    if (origin === api) {
      if (request.method() === 'OPTIONS') return route.continue();
      if (pathname === '/user/profile' && profileMode === 'offline')
        return route.abort('internetdisconnected');
      if (pathname === '/user/profile' && profileMode === 'rejected') {
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': app },
          body: '{"isSuccess":false}',
        });
      }
      if (request.method() === 'POST' && pathname === '/user/login') return route.continue();
      if (request.method() === 'GET' && pathname.startsWith('/user/')) return route.continue();
    }
    // Existing styles may reference remote fonts. Never send requests to external origins.
    if (request.resourceType() !== 'font') failures.push('Unexpected request to ' + origin);
    return route.abort();
  });

  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('dialog', async (dialog) => {
    if (dialog.type() === 'confirm') {
      confirmations++;
      await dialog.accept();
    } else {
      failures.push('Unexpected dialog of type ' + dialog.type());
      await dialog.dismiss();
    }
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const read = async (name) => (await page.getByTestId(name).innerText()).trim();
  async function authenticated(path) {
    const response = await page.waitForResponse((res) => {
      const { origin, pathname } = new URL(res.url());
      return origin === api && pathname === path && res.request().method() !== 'OPTIONS';
    });
    assert.equal(response.status(), 200, path);
    const data = await response.json();
    assert.equal(data.isSuccess, true, path);
    assert.equal(data.result.studentId, GPS_TEST_ID, 'Profile must match the local account');
  }

  await page.goto(app + '/tab/my-page');
  await page.locator('#student-id').fill(GPS_TEST_ID);
  await page.locator('#password').fill(GPS_TEST_PASSWORD);
  await Promise.all([
    authenticated('/user/login'),
    authenticated('/user/profile'),
    button('로그인').click(),
  ]);
  await page.waitForURL(app + '/tab/my-page');
  const tabs = page.getByRole('navigation', { name: '하단 메뉴' });
  assert.deepEqual(await tabs.getByRole('button').allTextContents(), [
    '홈',
    '일정',
    'GPS 러닝',
    '순위',
    '마이페이지',
  ]);
  await page.getByRole('link', { name: /내 GPS 러닝 기록/ }).click();
  await page.waitForURL(app + '/record/gps?view=history');
  await page.getByText('이 브라우저에 저장한 러닝이 없어요.').waitFor();
  await button('뒤로가기').click();
  await page.waitForURL(app + '/tab/my-page');
  await page.getByRole('link', { name: /내 GPS 러닝 기록/ }).waitFor();
  await Promise.all([authenticated('/user/profile'), button('GPS 러닝').click()]);
  await page.waitForURL(app + '/record/gps');
  await button('러닝 시작').waitFor();
  assert.equal(await button('GPS 러닝').getAttribute('aria-current'), 'page');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('러닝 시작').click();
  // The initial context position may have been sampled before login.
  await context.setGeolocation(position(0));
  await button('일시정지').waitFor();
  assert.equal(await tabs.count(), 0, 'No accidental tab switching while recording');
  // Keep real browser timestamps and the native watchPosition callback.
  for (let step = 1; step <= 4; step++) {
    await delay(3000);
    await context.setGeolocation(position(step));
    await page
      .getByTestId('gps-distance')
      .filter({ hasText: (step / 100).toFixed(2) })
      .waitFor();
  }

  await button('일시정지').click();
  await button('GPS 러닝').waitFor();
  // Return from a background transition with a verified, unexpired session.
  // A transport failure can reuse it. An explicit rejection must hide the run.
  const restorePage = () =>
    page.evaluate(() => {
      const event = new Event('pageshow');
      Object.defineProperty(event, 'persisted', { value: true });
      window.dispatchEvent(event);
    });
  profileMode = 'offline';
  await restorePage();
  await page.getByText(/네트워크가 불안정해요/).waitFor();
  await button('재개').waitFor();
  profileMode = 'rejected';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await button('다시 확인').waitFor();
  assert.equal(await page.getByTestId('gps-distance').isVisible(), false);
  profileMode = 'normal';
  await Promise.all([authenticated('/user/profile'), button('다시 확인').click()]);
  await button('재개').waitFor();
  await button('종료하고 저장').click();
  await button('기록증 만들기').waitFor();
  assert.equal(confirmations, 1);
  const route = page.getByRole('group', { name: '러닝 경로' });
  const line = route.locator('.leaflet-overlay-pane path[fill="none"][d*="L"]').first();
  await line.waitFor({ state: 'attached' });
  const km = Number(await read('gps-distance'));
  const duration = seconds(await read('gps-active'));
  const pace = seconds(await read('gps-pace'));
  assert.equal(km, 0.04);
  assert(duration >= 11 && duration <= 20, 'Expected about 12 seconds of movement');
  assert(Math.abs(pace * 0.036 - duration) <= 1.1, 'Pace must use the unrounded 36 m distance');

  const certificates = ['/user/certificates/count', '/user/certificates'].map((path) =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path && response.request().method() === 'GET'
    )
  );
  await button('기록증 만들기').click();
  await page.waitForURL(app + '/record');
  for (const response of await Promise.all(certificates)) {
    assert.equal(response.status(), 200);
    await response.finished();
  }
  const distance = page.getByPlaceholder('0.00', { exact: true });
  assert.equal(Number(await distance.inputValue()), km);
  const fields = await page
    .getByPlaceholder('00', { exact: true })
    .evaluateAll((inputs) => inputs.map((input) => input.value));
  assert.equal(fields.length, 5);
  assert(fields.every((value) => /^\d+$/.test(value)));
  const [hh, mm, ss, paceMM, paceSS] = fields.map(Number);
  assert.equal(hh * 3600 + mm * 60 + ss, duration);
  assert.equal(paceMM * 60 + paceSS, pace);

  const saved = page.getByTestId('gps-history-item');
  async function openSavedRun() {
    await page.goto(app + '/record/gps');
    await button('내 기록').click();
    await saved.click();
    await button('기록 삭제').waitFor();
    assert.equal(Number(await read('gps-distance')), km);
    assert.equal(seconds(await read('gps-active')), duration);
    assert.equal(seconds(await read('gps-pace')), pace);
  }
  await openSavedRun();
  await line.waitFor({ state: 'attached' });
  await button('경로만 삭제').click();
  await page.getByText('경로를 삭제한 기록이에요.').waitFor();
  assert.equal(confirmations, 2);
  await openSavedRun();
  assert.equal(await route.count(), 0);
  assert.equal(await button('경로만 삭제').count(), 0);
  await button('기록 삭제').click();
  await button('러닝 시작').waitFor();
  assert.equal(confirmations, 3);
  await page.reload();
  await button('내 기록').click();
  await page.getByText('이 브라우저에 저장한 러닝이 없어요.').waitFor();
  assert.equal(await saved.count(), 0);
  assert.deepEqual(failures, []);
  console.log({ browser: GPS_BROWSER, km, duration, pace, deleted: true });
} finally {
  await browser.close();
}
