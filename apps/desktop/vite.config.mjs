import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { themeScript } from '../frontend/src/lib/look.ts';
// Puts the theme on the page before it is painted. A file, because the app allows no scripts inside its page.
const look = { name: 'look', generateBundle() { this.emitFile({ type: 'asset', fileName: 'look.js', source: themeScript }); } };
export default defineConfig({
  root: 'renderer',
  plugins: [react(), look],
  publicDir: '../../frontend/public',
  resolve: { alias: { '@': fileURLToPath(new URL('../frontend/src', import.meta.url)) } },
  define: {
    'process.env.NEXT_PUBLIC_API_BASE_URL': JSON.stringify(''),
    'process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL': JSON.stringify(''),
  },
  build: { target: 'esnext', outDir: '../dist', emptyOutDir: true },
  css: { postcss: fileURLToPath(new URL('../frontend', import.meta.url)) },
});
