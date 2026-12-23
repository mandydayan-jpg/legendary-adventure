import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/server/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/engine/**', 'src/geo/**', 'src/state/**', 'server/**'],
      exclude: ['server/main.ts'],
      reporter: ['text', 'json-summary'],
    },
  },
});
