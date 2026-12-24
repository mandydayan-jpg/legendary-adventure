// Opens the built page in a real browser with its own short-lived server. Graphics are drawn in software here, so pictures take seconds.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const require = createRequire(import.meta.url);
/** Playwright is not a dependency of the game. It is found in the global modules or by NODE_PATH. */
function playwright() {
  for (const name of ['playwright', '@playwright/test', '/opt/node22/lib/node_modules/playwright']) {
    try {
      return require(name);
    } catch {
      // Try the next place.
    }
  }
  throw new Error('Playwright was not found, install it to run these tests');
}

/** dist: 'dist' or 'dist-page', whatever was built before. */
export async function open({ width = 640, height = 360, touch = false, tier = 0, scale = 1, query = '', dist = 'dist' } = {}) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const server = await preview({ root, build: { outDir: dist }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
  const address = server.httpServer.address();
  const { chromium } = playwright();
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch, locale: 'he-IL' });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`exception: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()}: ${r.url()}`));
  await page.goto(`http://127.0.0.1:${address.port}/?tier=${tier}${query}`);
  const close = async () => {
    await browser.close();
    await new Promise((done) => server.httpServer.close(done));
  };
  return { page, problems, close };
}
