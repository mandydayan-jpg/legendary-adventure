/// <reference types="vitest/config" />
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

/** For hosts that hand out only text, pictures and fonts: the packs become JSON, an array of lines in base64. The loader reads both, see assets.ts. */
function textPacks(dir: string): Plugin {
  const LINE = 3 * 16384;
  return {
    name: 'text-packs',
    apply: 'build',
    closeBundle() {
      for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        const path = join(f.parentPath, f.name);
        if (f.name.endsWith('.bin')) {
          const data = readFileSync(path);
          const lines: string[] = [];
          for (let i = 0; i < data.length; i += LINE) lines.push(data.toString('base64', i, Math.min(data.length, i + LINE)));
          writeFileSync(`${path.slice(0, -3)}json`, `[\n"${lines.join('",\n"')}"\n]\n`);
          rmSync(path);
        } else if (/\.(woff|svg)$/.test(f.name)) rmSync(path);
      }
    },
  };
}

// "vite build --mode page" makes the version for the preview link: fixed names, so that a new version replaces the old files.
export default defineConfig(({ mode }) => ({
  base: './',
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
    ...(mode === 'page' ? { outDir: 'dist-page', rolldownOptions: { output: { entryFileNames: 'assets/app.js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' } } } : {}),
  },
  plugins: mode === 'page' ? [textPacks('dist-page')] : [],
  // Some tests walk through the whole village. On a busy computer that takes longer than the usual five seconds.
  test: { testTimeout: 60_000 },
}));
