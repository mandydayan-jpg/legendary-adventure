import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { host: true, port: 5173, proxy: { '/ws': { target: 'ws://localhost:8787', ws: true }, '/health': 'http://localhost:8787' } },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1200 },
});
