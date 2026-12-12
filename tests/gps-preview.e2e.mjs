import assert from 'node:assert/strict';
import { chromium, webkit, devices } from 'playwright-core';
import { setTimeout as delay } from 'node:timers/promises';

// No application credentials or live coordinates are used, even on a hosted preview.
const fieldPage = 'https://riku-webapp.github.io/RIKU-DEV/';
const target =
  process.env.GPS_PREVIEW === fieldPage
    ? new URL(fieldPage)
    : new URL('/gps-dev.html', process.env.GPS_PREVIEW || 'http://127.0.0.1:4173');
assert(
  target.origin === 'http://127.0.0.1:4173' ||
    target.href === fieldPage ||
    (target.protocol === 'https:' && target.hostname.endsWith('.vercel.app'))
);
const apple = process.env.GPS_BROWSER === 'webkit';
const browser = await (apple ? webkit : chromium).launch({
  channel: apple || process.env.GPS_BROWSER_PATH ? undefined : 'chrome',
  executablePath: process.env.GPS_BROWSER_PATH || undefined,
  headless: true,
});
const point = (metres) => ({
  latitude: 37.54 + metres / 111195,
  longitude: 127.076,
  accuracy: 3,
});
try {
  const context = await browser.newContext({
    ...devices[apple ? 'iPhone 13' : 'Pixel 5'],
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    permissions: ['geolocation'],
    geolocation: point(0),
    serviceWorkers: 'block',
  });
  const errors = [];
  let tiles = 0;
  await context.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      url.origin === target.origin &&
      request.method() === 'GET' &&
      !['fetch', 'xhr'].includes(request.resourceType())
    )
      return route.continue();
    if (url.hostname === 'tile.openstreetmap.org') tiles++;
    else if (request.resourceType() !== 'font') errors.push(url.hostname);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const distance = page.getByTestId('gps-distance');
  const shot = async (name) => {
    if (process.env.GPS_SCREENSHOTS)
      await page.screenshot({
        path:
          process.env.GPS_SCREENSHOTS + '/' + (apple ? 'webkit' : 'chrome') + '-' + name + '.png',
        fullPage: true,
      });
  };
  // Do not replace the native sensor. Count watch registrations to detect
  // accidental requests on page load or an automatic background restart.
  await page.addInitScript(() => {
    window.runningWatches = 0;
    const source = navigator.geolocation;
    const watch = source.watchPosition.bind(source);
    source.watchPosition = (...args) => {
      window.runningWatches++;
      return watch(...args);
    };
  });
  const response = await page.goto(target.href);
  assert.equal(response.status(), 200);
  assert.equal(await page.title(), 'RIKU DEV | GPS 러닝 테스트');
  await button('러닝 시작').waitFor();
  await page
    .getByText(/시작할 때 위치를 허용|위치 권한이 허용|설치 없이 바로/)
    .first()
    .waitFor();
  assert.equal(await page.evaluate(() => window.runningWatches), 0);
  await shot('ready');
  async function start(label, metres) {
    await button(label).click();
    await context.setGeolocation(point(metres));
    await button('일시정지').waitFor();
  }
  await start('러닝 시작', 0);
  assert.equal(await page.evaluate(() => window.runningWatches), 1);
  for (const metres of [9, 18]) {
    await delay(2500);
    await context.setGeolocation(point(metres));
    await distance.filter({ hasText: (metres / 1000).toFixed(2) }).waitFor();
  }
  await shot('live');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await button('재개').waitFor();
  await page.waitForFunction(() => !document.querySelector('.gps-primary')?.disabled);
  // Move while the subscription is stopped, then supply a fresh reading on resume.
  await context.setGeolocation(point(120));
  await page.reload();
  await button('재개').waitFor();
  assert.equal(await page.evaluate(() => window.runningWatches), 0);
  assert.equal(await distance.textContent(), '0.02');
  await start('재개', 120);
  await delay(2500);
  await context.setGeolocation(point(129));
  await distance.filter({ hasText: '0.03' }).waitFor();
  assert.equal(tiles, 0);
  page.once('dialog', (d) => d.dismiss());
  await button('지도 켜기').click();
  assert.equal(tiles, 0);
  page.on('dialog', (d) => d.accept());
  await button('지도 켜기').click();
  await page.getByText('지도를 불러오지 못해 경로만 표시합니다.').waitFor();
  assert(tiles > 0);
  await button('일시정지').click();
  await button('종료하고 저장').click();
  await button('새 러닝').waitFor();
  await page.reload();
  await button('내 기록').click();
  await page.getByTestId('gps-history-item').click();
  assert.equal(await distance.textContent(), '0.03');
  await page.getByRole('group', { name: '러닝 경로' }).waitFor();
  assert.equal(await page.locator('.leaflet-overlay-pane path[fill="none"]').count(), 2);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot('saved');
  await button('기록 삭제').click();
  await button('러닝 시작').waitFor();
  if (!apple) {
    await context.grantPermissions([], { origin: target.origin });
    await page.getByText('위치 접근이 꺼져 있어요').waitFor();
    await button('러닝 시작').click();
    await page.getByText(/위치 권한이 차단됐어요/).waitFor();
    assert.equal(await distance.textContent(), '0.00');
    await context.grantPermissions(['geolocation'], { origin: target.origin });
    await page.getByText('위치 권한이 허용됐어요').waitFor();
    await start('러닝 시작', 0);
    // Playwright merges repeated grants for the same origin. Revoke them
    // first and verify the engine really switched to denied.
    await context.clearPermissions();
    await context.grantPermissions([], { origin: target.origin });
    assert.equal(
      await page.evaluate(
        async () => (await navigator.permissions.query({ name: 'geolocation' })).state
      ),
      'denied'
    );
    await button('재개').waitFor();
    await page.getByText(/위치 권한이 차단됐어요/).waitFor();
    await button('기록 삭제').click();
    await button('러닝 시작').waitFor();
  }
  assert.deepEqual(errors, []);
  console.log({
    engine: apple ? 'webkit' : 'chrome',
    host: target.hostname,
    pausedGapExcluded: true,
    restored: true,
    deleted: true,
    tilesIntercepted: tiles,
  });
} finally {
  await browser.close();
}
