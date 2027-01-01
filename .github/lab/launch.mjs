// icon -> bat -> this -> a detached process without a console -> the browser. Who is in front at the end?
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openBrowser, sleep } from './browser.mjs';

if (process.argv[2] === 'child') {
  const browser = openBrowser(process.env.LAB_BROWSER, 'http://127.0.0.1:4777/');
  await browser.ready();
  process.send?.('open'); process.disconnect?.();
  await sleep(60_000);
} else {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'child'], { detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  await new Promise((done) => { child.once('message', done); setTimeout(done, 20_000); });
  child.disconnect?.(); child.unref();
}
process.exit(0);
