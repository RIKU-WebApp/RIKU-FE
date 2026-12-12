// Exercise a preinstalled RIKU DEV APK on the dedicated disposable Android 35 AVD.
// Use --permissions on a fresh install to validate the Android permission dialogs.
// A fresh APK can be installed with adb -P 5057 -s emulator-5590 install -g ...apk.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const pkg = 'kr.riku.run.dev';
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const adbExe = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const port = process.env.ANDROID_ADB_SERVER_PORT ?? '5057';
const serial = 'emulator-5590';
function adb(...args) {
  return execFileSync(adbExe, ['-P', port, '-s', serial, ...args.map(String)], {
    windowsHide: true,
    timeout: 45000,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  }).trim();
}
const shell = (...args) => adb('shell', ...args);
assert.equal(shell('getprop', 'ro.boot.qemu'), '1', 'Refusing a physical device');
assert.equal(shell('getprop', 'ro.boot.qemu.avd_name'), 'RIKU_ANDROID_QA', 'Unexpected AVD');
assert.equal(shell('getprop', 'sys.boot_completed'), '1', 'Wait for boot');
assert.match(shell('pm', 'path', pkg), /^package:/, 'Install the test APK first');

const power = (awake) => {
  const state = shell('dumpsys', 'power').match(/mWakefulness=(\w+)/)?.[1];
  assert(
    awake ? state === 'Awake' : ['Dozing', 'Asleep'].includes(state),
    'Display state: ' + state
  );
  console.log('Power:', state);
};
const key = (code) => shell('input', 'keyevent', code);
async function wake() {
  key('KEYCODE_WAKEUP');
  await sleep(600);
  shell('wm', 'dismiss-keyguard');
  power(true);
}
function geo(metres) {
  const lat = 37.54 + metres / 111195;
  const result = adb('emu', 'geo', 'fix', '127.076', lat.toFixed(7), '0', '10', '6');
  assert.match(result, /OK/);
}
function service() {
  return shell('dumpsys', 'activity', 'services', pkg).includes('RunLocationService');
}
function nodes() {
  shell('uiautomator', 'dump', '/sdcard/riku-view.xml');
  const xml = adb('exec-out', 'cat', '/sdcard/riku-view.xml');
  return Array.from(xml.matchAll(/<node\s[^>]+>/g), ([tag]) => {
    const attrs = Object.fromEntries(
      Array.from(tag.matchAll(/([\w-]+)="([^"]*)"/g), ([, k, v]) => [k, v])
    );
    const [x1, y1, x2, y2] = attrs.bounds.match(/\d+/g).map(Number);
    return {
      text: attrs.text || attrs['content-desc'],
      checked: attrs.checked === 'true',
      id: attrs['resource-id'],
      pkg: attrs.package,
      enabled: attrs.enabled === 'true',
      x: Math.round((x1 + x2) / 2),
      y: Math.round((y1 + y2) / 2),
    };
  });
}
function tap(target) {
  if (
    target.pkg !== pkg &&
    target.pkg !== 'com.google.android.permissioncontroller' &&
    target.pkg !== 'com.android.permissioncontroller'
  )
    throw Error('Unexpected test window');
  shell('input', 'tap', target.x, target.y);
}

function summary(ui) {
  return ui
    .filter((n) => n.text)
    .map((n) => n.text)
    .join(' | ');
}
function action(ui, text) {
  const node = ui.find(
    (n) => n.enabled && (n.text === text || (text === '확인' && n.id === 'android:id/button1'))
  );
  assert(node, 'Missing ' + text + ': ' + summary(ui));
  tap(node);
}
async function waitFor(text) {
  let ui;
  for (let retry = 0; retry < 4; retry++) {
    await sleep(550);
    ui = nodes();
    if (ui.some((n) => n.text?.includes(text))) return ui;
  }
  throw Error('Missing ' + text + ': ' + summary(ui));
}

shell('am', 'start', '-W', '-n', pkg + '/.MainActivity');
await wake();
geo(0);
const idle = await waitFor('러닝 시작');
action(idle, '러닝 시작');
if (process.argv.includes('--permissions')) {
  const dialogs = new Set();
  for (let prompt = 0; prompt < 2; prompt++) {
    await sleep(900);
    const shown = nodes();
    const permission = shown.find(
      (n) =>
        n.id.endsWith(':id/permission_allow_foreground_only_button') ||
        n.id.endsWith(':id/permission_allow_button')
    );
    assert(permission, 'No permission prompt: ' + summary(shown));
    if (permission.id.includes('foreground_only')) {
      assert(
        shown.some((n) => n.id.endsWith('permission_location_accuracy_radio_fine') && n.checked),
        'Precise location must be selected'
      );
      dialogs.add('location');
    } else dialogs.add('notifications');
    console.log('Android permission prompt:', permission.text);
    tap(permission);
  }
  assert.deepEqual(dialogs, new Set(['location', 'notifications']));
}

for (let attempt = 0; attempt < 10 && !service(); attempt++) await sleep(1000);
assert(service(), 'Location service did not start');
console.log('Foreground service started');
geo(0);
await sleep(4500);
geo(8);
await sleep(1000);
key('KEYCODE_SLEEP');
await sleep(1100);
power(false);
console.log('Display asleep');
for (const m of [16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96]) {
  await sleep(2100);
  geo(m);
}
await sleep(4500);
power(false);
assert(service(), 'Location service stopped with screen off');
console.log('Synthetic path submitted while display off');
await wake();
await sleep(2500);
const ui = nodes();
console.log(summary(ui));
const distance = Number(ui.find((n) => /^\d+\.\d{2}$/.test(n.text))?.text);
assert(
  distance >= 0.055 && distance <= 0.14,
  'Expected most of the synthetic 96 m run: ' + distance
);
action(ui, '일시정지');
const paused = await waitFor('종료하고 저장');
assert(!service(), 'Service still running after pause');
console.log('Paused, service stopped at', distance, 'km');
action(paused, '종료하고 저장');
const confirm = await waitFor('저장할까요');
action(confirm, '확인');
const done = await waitFor('저장 완료');
assert(
  done.some((n) => n.text === distance.toFixed(2)),
  'Distance changed after saving'
);
console.log('Finished and saved');
let detail = done;
if (!detail.some((n) => n.text === '기록 삭제')) {
  shell('input', 'swipe', 530, 2030, 530, 530, 550);
  detail = await waitFor('기록 삭제');
}
action(detail, '기록 삭제');
const remove = await waitFor('삭제할까요');
action(remove, '확인');
const home = await waitFor('러닝 시작');
action(home, '내 기록');
const empty = await waitFor('저장한 러닝이 없어요');
assert(!empty.some((n) => n.text.includes('이어 달리기')));
console.log('Deleted, history empty');
action(empty, '측정 화면으로');
