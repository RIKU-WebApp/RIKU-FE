import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';
import path from 'path';

// Field test entry has no member login, API client or production data. Never
// include it in the site's production build.
const gpsPreview =
  process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'feat/gps-running';

export default defineConfig({
  build: gpsPreview ? { rollupOptions: { input: { app: 'index.html', gps: 'gps-dev.html' } } } : {},
  plugins: [
    react(),
    svgr({
      include: '**/*.svg?react',
    }),
  ],
  resolve: {
    // alias 설정 (경로 별칭 설정)
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@app': path.resolve(__dirname, './src/app'),
      '@pages': path.resolve(__dirname, './src/pages'),
      '@features': path.resolve(__dirname, './src/features'),
      '@shared': path.resolve(__dirname, './src/shared'),
      '@store': path.resolve(__dirname, './src/store'),
      '@assets': path.resolve(__dirname, './src/assets'),
      '@styles': path.resolve(__dirname, './src/styles'),
    },
  },
  css: {
    postcss: './postcss.config.js', // PostCSS 설정 파일 경로 지정
  },
  server: {
    proxy: {
      '/users': {
        target: 'https://riku-server.cloud',
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
