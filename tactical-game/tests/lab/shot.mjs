// Pictures of the lab page: node tests/lab/shot.mjs 'name|query|width|height' ... -> tests/lab/shots/<name>.png
// Starts its own server and closes it at the end, PORT=... uses one that runs already. DSF=2 doubles the resolution, JOBS=1 takes one picture after the other.
// Errors and warnings of the browser console are printed. PAGE=dials.html shows another page of the folder.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(process.env.PLAYWRIGHT_ROOT ?? '/usr/lib/node_modules/')('playwright');
const out = new URL('./shots/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
let port = process.env.PORT;
let server = null;
if (!port) {
  server = await createServer({ root: new URL('../../', import.meta.url).pathname, logLevel: 'error', server: { host: '127.0.0.1', port: 5300 + Math.floor(Math.random() * 400), hmr: false, watch: null, proxy: {} } });
  await server.listen();
  port = server.httpServer.address().port;
}
const jobs = process.argv.slice(2);
let failed = 0;
async function worker() {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const [name, query, w = 1280, h = 720] = j.split('|');
    const p = await b.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    let n = 0;
    p.on('pageerror', (e) => { failed++; console.log(name, 'ERR', e.message.slice(0, 600)); });
    p.on('console', (m) => {
      // Reading the picture back is slow, that says nothing about the game.
      if ((m.type() !== 'error' && m.type() !== 'warning') || m.text().includes('GPU stall due to ReadPixels') || n++ > 5) return;
      failed++;
      console.log(name, m.type(), m.text().slice(0, 1500));
    });
    const t = Date.now();
    await p.goto(`http://127.0.0.1:${port}/tests/lab/${process.env.PAGE ?? 'index.html'}?${query}&png`);
    await p.waitForFunction(() => window.ready, null, { timeout: 280000 }).catch(() => { failed++; console.log(name, 'timeout'); });
    console.log(name, Date.now() - t, 'ms', JSON.stringify(await p.evaluate(() => window.info)));
    const png = await p.evaluate(() => window.png);
    if (png) writeFileSync(`${out}${name}.png`, Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));
    else await p.screenshot({ path: `${out}${name}.png` });
    await p.close();
  }
  await b.close();
}
await Promise.all(Array.from({ length: Math.min(Number(process.env.JOBS ?? 2), jobs.length) }, worker));
await server?.close();
console.log(failed ? `${failed} errors or warnings` : 'console clean');
process.exit(failed ? 1 : 0);
