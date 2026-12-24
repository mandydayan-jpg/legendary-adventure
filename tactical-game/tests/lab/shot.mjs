// Pictures of the lab page, needs `npx vite --port 5199 --strictPort`: node tests/lab/shot.mjs 'name|query|width|height' ... -> tests/lab/shots/<name>.png
// DSF=2 doubles the resolution. Errors and warnings of the browser console are printed.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/usr/lib/node_modules/')('playwright');
const out = new URL('./shots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const j of process.argv.slice(2)) {
  const [name, query, w = 1280, h = 720] = j.split('|');
  const p = await b.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
  let n = 0;
  p.on('pageerror', (e) => console.log(name, 'ERR', e.message.slice(0, 600)));
  p.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && n++ < 6) console.log(name, m.type(), m.text().slice(0, 1500)); });
  const t = Date.now();
  await p.goto(`http://localhost:${process.env.PORT ?? 5199}/tests/lab/index.html?` + query);
  await p.waitForFunction(() => window.ready, null, { timeout: 280000 }).catch(() => console.log(name, 'timeout'));
  console.log(name, Date.now() - t, 'ms', JSON.stringify(await p.evaluate(() => window.info)));
  await p.screenshot({ path: `${out}${name}.png` });
  await p.close();
}
await b.close();
