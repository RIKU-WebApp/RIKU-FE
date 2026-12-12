import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'kr.riku.run.dev',
  appName: 'RIKU DEV',
  webDir: 'dist/mobile',
  loggingBehavior: 'none',
  plugins: { SystemBars: { insetsHandling: 'native', style: 'LIGHT' } },
  android: { allowMixedContent: false, webContentsDebuggingEnabled: false },
  ios: { contentInset: 'automatic', webContentsDebuggingEnabled: false },
};

export default config;
