import { chromium, webkit, devices } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join, sep } from 'node:path';
import assert from 'node:assert/strict';

const remote = process.argv[2] === 'public';
const docs = resolve(process.env.DEV_SITE || '../RIKU-DEV/docs');
const expected = createHash('sha256')
  .update(await readFile(join(docs, 'install/RIKU-DEV-0.1.0.apk')))
  .digest('hex');
let server;
if (!remote) {
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const file = resolve(
        docs,
        url.pathname.slice(1) + (url.pathname.endsWith('/') ? 'index.html' : '')
      );
      if (!file.startsWith(docs + sep)) throw Error();
      res.setHeader(
        'Content-Type',
        {
          js: 'text/javascript',
          css: 'text/css',
          html: 'text/html',
          apk: 'application/vnd.android.package-archive',
          png: 'image/png',
        }[file.split('.').pop()] || 'text/plain'
      );
      res.end(await readFile(file));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}
const root = remote
  ? 'https://riku-webapp.github.io/RIKU-DEV/'
  : 'http://127.0.0.1:' + server.address().port + '/';
try {
  for (const apple of [false, true]) {
    const browser = await (apple ? webkit : chromium).launch(
      apple ? { executablePath: process.env.GPS_BROWSER_PATH } : { channel: 'chrome' }
    );
    try {
      const page = await browser.newPage({
        ...devices[apple ? 'iPhone 13' : 'Pixel 5'],
        viewport: { width: apple ? 390 : 360, height: 812 },
        locale: 'ko-KR',
        acceptDownloads: true,
      });
      page.setDefaultTimeout(15000);
      await page.route('**/*', (r) =>
        r.request().url().startsWith(root) ? r.continue() : r.abort()
      );
      const response = await page.goto(root);
      assert.equal(response.status(), 200);
      await page.getByRole('button', { name: '러닝 시작' }).waitFor();
      await page.locator('.apk-entry').click();
      await page.waitForURL(root + 'install/');
      assert.equal(await page.locator('#hash').textContent(), expected);
      for (const width of [320, 360, 390, 430]) {
        await page.setViewportSize({ width, height: 830 });
        assert(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              [...document.images].every((img) => img.naturalWidth)
          )
        );
      }
      await page.setViewportSize({ width: apple ? 390 : 360, height: 812 });
      if (process.env.GPS_SCREENSHOTS)
        await page.screenshot({
          path: join(process.env.GPS_SCREENSHOTS, apple ? 'ios-guide.png' : 'android-guide.png'),
          fullPage: true,
          scale: 'css',
        });
      const apk = page.locator('a[download]');
      assert.equal(await apk.isVisible(), !apple);
      if (!apple) {
        const next = page.waitForEvent('download', { timeout: 35000 });
        await apk.click();
        const item = await next;
        assert.equal(
          createHash('sha256')
            .update(await readFile(await item.path()))
            .digest('hex'),
          expected
        );
      }
      await page.locator('a.web').click();
      await page.getByRole('button', { name: '러닝 시작' }).waitFor();
      console.log('PASS', apple ? 'iPhone web guide' : 'Android download + SHA256', root);
    } finally {
      await browser.close();
    }
  }
} finally {
  server?.close();
}
