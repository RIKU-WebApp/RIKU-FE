import { build } from 'vite';
import { rename, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const member = process.argv[2] === 'member';
const api = process.env.VITE_API_BASE_URL;
if (member && (!api || (!/^https:\/\/[^/]+/.test(api) && api !== 'http://localhost:18089'))) {
  throw Error('Set a development HTTPS API or the emulator test endpoint.');
}
const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = resolve(root, 'dist/mobile');
const base = { outDir, emptyOutDir: true };
if (member) {
  process.env.VITE_GPS_SYNC = 'true';
  await build({ root, envFile: false, build: base });
  await writeFile(join(outDir, 'member-client.json'), '{"member":true}');
} else {
  // Distribute only the independent GPS entry, without the member client or its assets.
  const result = await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    resolve: { alias: { '@styles': join(root, 'src/styles') } },
    plugins: [
      {
        name: 'field-styles',
        load(id) {
          if (id.endsWith('/src/styles/index.css')) return '@tailwind base; @tailwind utilities;';
        },
      },
    ],
    build: { ...base, rollupOptions: { input: join(root, 'gps-dev.html') } },
  });
  for (const item of result.output) {
    const data = String(item.type === 'chunk' ? item.code : item.source);
    if (
      /riku-server|\/user\/(login|profile)|accessToken|refreshToken|VITE_API_|https:\/\/cdn.jsdelivr/i.test(
        data
      )
    ) {
      throw Error('Unexpected member dependency in ' + item.fileName);
    }
  }
  await rename(join(outDir, 'gps-dev.html'), join(outDir, 'index.html'));
  const licenses = [];
  for (const pkg of [
    'react',
    'react-dom',
    'scheduler',
    'lucide-react',
    'date-fns',
    'leaflet',
    'tailwindcss',
    '@capacitor/core',
  ]) {
    const file = pkg === 'date-fns' ? 'LICENSE.md' : 'LICENSE';
    licenses.push(pkg + '\n' + (await readFile(join(root, 'node_modules', pkg, file), 'utf8')));
  }
  await writeFile(join(outDir, 'NOTICE.txt'), licenses.join('\n\n'));
}
