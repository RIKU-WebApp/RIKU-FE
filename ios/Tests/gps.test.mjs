// Run after npm ci and cap sync ios. macOS also exercises the real Swift journal.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import plist from 'plist';
import xcode from 'xcode';
import { parseStringPromise } from 'xml2js';

const path = (value) => fileURLToPath(new URL('../App/' + value, import.meta.url));
const read = (value) => readFileSync(path('App/' + value), 'utf8');

test('App builds the plugin and both launch paths register it', async () => {
  const project = xcode.project(path('App.xcodeproj/project.pbxproj'));
  project.parseSync();
  const sources = project.pbxSourcesBuildPhaseObj(project.getFirstTarget().uuid);
  for (const name of ['SceneDelegate', 'RikuGpsPlugin', 'GpsJournal']) {
    assert.ok(sources.files.some(({ comment }) => comment === name + '.swift in Sources'));
  }
  const { document } = await parseStringPromise(read('Base.lproj/Main.storyboard'));
  const root = document.scenes[0].scene[0].objects[0].viewController[0].$;
  assert.equal(root.id, document.$.initialViewController);
  assert.equal(root.customClass, 'RikuViewController');
  assert.equal(root.customModule, 'App');
  assert.match(read('SceneDelegate.swift'), /rootViewController = RikuViewController\(\)/);
  const plugin = read('RikuGpsPlugin.swift');
  assert.ok(plugin.includes('bridge?.registerPluginInstance(RikuGpsPlugin())'));
  assert.ok(plugin.includes('jsName = "RikuGps"'));
  for (const name of ['start', 'stop', 'read', 'clear']) {
    assert.ok(
      plugin.includes('CAPPluginMethod(name: "' + name + '", returnType: CAPPluginReturnPromise)')
    );
    assert.ok(plugin.includes('@objc func ' + name + '(_ call: CAPPluginCall)'));
  }
});

test('Only foreground-started location recording is enabled without bridge logging', () => {
  const info = plist.parse(read('Info.plist'));
  assert.deepEqual(info.UIBackgroundModes, ['location']);
  assert.ok(info.NSLocationWhenInUseUsageDescription);
  assert.equal(info.NSLocationAlwaysAndWhenInUseUsageDescription, undefined);
  const config = JSON.parse(read('capacitor.config.json'));
  assert.equal(config.appId, 'kr.riku.run.dev');
  assert.equal(config.loggingBehavior, 'none');
  const plugin = read('RikuGpsPlugin.swift');
  assert.doesNotMatch(
    plugin,
    /requestAlwaysAuthorization|startMonitoringSignificantLocationChanges/
  );
  assert.match(plugin, /allowsBackgroundLocationUpdates = true/);
  assert.match(plugin, /showsBackgroundLocationIndicator = true/);
});

test(
  'Swift replays a torn segment and isolates owner, pagination and cleanup',
  {
    skip: process.platform !== 'darwin' && 'Requires macOS Foundation and Xcode',
  },
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'riku-journal-'));
    try {
      const binary = join(dir, 'test');
      execFileSync('xcrun', [
        'swiftc',
        path('App/GpsJournal.swift'),
        path('../Tests/JournalSmoke.swift'),
        '-o',
        binary,
      ]);
      execFileSync(binary);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
