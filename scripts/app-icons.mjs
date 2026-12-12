// Compile the club's existing SVG wordmark to the native asset catalogues.
import { chromium } from 'playwright-core';
import { readFile, writeFile, readdir } from 'node:fs/promises';
const logo = (await readFile('src/assets/navi-icon/rikuLogo_text.svg')).toString('base64');
const android = 'android/app/src/main/res';
const ios = 'ios/App/App/Assets.xcassets';
const browser = await chromium.launch({ channel: 'chrome' });
const p = await browser.newPage();
try {
  const render = async (size, ratio, transparent = false) => {
    const pixels = await p.evaluate(
      async ({ size, ratio, transparent, logo }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!transparent) {
          ctx.fillStyle = '#124531';
          ctx.fillRect(0, 0, size, size);
        }
        const mark = new Image();
        mark.src = 'data:image/svg+xml;base64,' + logo;
        await mark.decode();
        const w = size * ratio,
          h = w * 0.64;
        ctx.drawImage(mark, (size - w) / 2, (size - h) / 2, w, h);
        return canvas.toDataURL().split(',')[1];
      },
      { size, ratio, transparent, logo }
    );
    return Buffer.from(pixels, 'base64');
  };
  const splash = await render(1024, 0.28);
  for (const name of await readdir(android)) {
    if (name.startsWith('drawable') && (await readdir(android + '/' + name)).includes('splash.png'))
      await writeFile(android + '/' + name + '/splash.png', splash);
  }
  for (const [density, scale] of Object.entries({
    mdpi: 1,
    hdpi: 1.5,
    xhdpi: 2,
    xxhdpi: 3,
    xxxhdpi: 4,
  })) {
    const path = android + '/mipmap-' + density + '/ic_launcher';
    const old = await render(48 * scale, 0.72);
    await writeFile(path + '.png', old);
    await writeFile(path + '_round.png', old);
    await writeFile(path + '_foreground.png', await render(108 * scale, 0.52, true));
  }
  for (const name of await readdir(ios + '/Splash.imageset'))
    if (name.endsWith('.png')) await writeFile(ios + '/Splash.imageset/' + name, splash);
  await writeFile(ios + '/AppIcon.appiconset/AppIcon-512@2x.png', await render(1024, 0.75));
} finally {
  await browser.close();
}
