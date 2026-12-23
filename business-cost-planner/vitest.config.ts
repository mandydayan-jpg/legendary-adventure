import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/server/**/*.test.ts'],
    // Some tests go through every country or thousands of random inputs, which takes a while on a busy machine.
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/engine/**', 'src/geo/**', 'src/state/**', 'server/**'],
      exclude: ['server/main.ts'],
      reporter: ['text', 'json-summary'],
    },
  },
});
