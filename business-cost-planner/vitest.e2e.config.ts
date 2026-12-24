import { defineConfig } from 'vitest/config';

/** Drives the built page in a real browser, so run `npm run build` first. */
export default defineConfig({
  test: {
    include: ['tests/e2e/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    maxWorkers: 5,
  },
});
