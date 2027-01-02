// Going to the desktop of a Mac and back, many times, with the code of the next version.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { askRunning, ping } from '../../jarvis/server/running.js';
import { clap, scene, wav } from '../../jarvis/test/sounds.js';

const root = path.resolve('jarvis');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (...parts) => console.log(...parts);
const sh = (command, ...args) => { const r = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000 }); return `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(); };
const URL_ = 'http://127.0.0.1:4777';
const PORT = 9444;
const home = mkdtempSync(path.join(tmpdir(), 'lab-home-'));
const env = { ...process.env, JARVIS_HOME: home, NODE_OPTIONS: `--import=${new URL('../../jarvis/test/fixtures/offline.mjs', import.meta.url)}` };
const engine = path.join(root, 'server', 'window.js');
const original = readFileSync(engine, 'utf8');
const withFlags = (...flags) => writeFileSync(engine, original.replace("  '--no-first-run',", `  '--no-first-run', ${flags.map((flag) => JSON.stringify(flag)).join(', ')},`));
const start = (...args) => new Promise((done) => { const child = spawn('./start-mac.command', args, { cwd: root, env, stdio: 'ignore' }); child.on('close', done); });
function shot(name) { sh('/usr/sbin/screencapture', '-x', '-t', 'jpg', '/tmp/shot.jpg'); sh('/usr/bin/sips', '-Z', '640', '-s', 'formatOptions', '40', '/tmp/shot.jpg'); log(`SHOT ${name} ${readFileSync('/tmp/shot.jpg').toString('base64')}`); }

async function page() {
  for (let i = 0; i < 100; i += 1) {
    const found = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).then((list) => list.find((t) => t.type === 'page' && t.url.startsWith(URL_))).catch(() => null);
    if (found) {
      const socket = new WebSocket(found.webSocketDebuggerUrl); const waiting = new Map(); let next = 0;
      await new Promise((done, bad) => { socket.onopen = done; socket.onerror = bad; });
      socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); };
      const send = (method, params = {}) => new Promise((done, bad) => { next += 1; waiting.set(next, (m) => (m.error ? bad(new Error(m.error.message)) : done(m.result))); socket.send(JSON.stringify({ id: next, method, params })); });
      const run = async (code) => (await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true })).result.value;
      return { run, send, close: () => socket.close() };
    }
    await sleep(200);
  }
  throw new Error('no page');
}
const pid = () => Number(sh('/usr/bin/pgrep', '-f', '--', '--jarvis-window=').split('\n')[0]);
const jxa = (script) => new Promise((done) => {
  const began = Date.now(); const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); ${script}`]);
  let out = ''; for (const s of [child.stdout, child.stderr]) s.on('data', (c) => { out += c; });
  const timer = setTimeout(() => child.kill(), 12_000);
  child.on('close', (code) => { clearTimeout(timer); done(`${out.trim().slice(0, 500)} (code ${code}, ${Date.now() - began} ms)`); });
});
/** Which windows are really on the screen: owner, size. */
const onScreen = () => sh('/usr/bin/osascript', '-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics');
  ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).filter((w) => w.kCGWindowLayer < 30 && w.kCGWindowAlpha > 0).map((w) => w.kCGWindowOwnerName + ':' + w.kCGWindowLayer + ' ' + w.kCGWindowBounds.Width + 'x' + w.kCGWindowBounds.Height).join(' | ')`);
const front = () => sh('/bin/sh', '-c', 'lsappinfo info -only name "$(lsappinfo front)"').replace(/.*=/, '');

log(process.version, sh('/usr/bin/sw_vers', '-productVersion'));
for (const app of ['Google Chrome', 'Microsoft Edge']) sh('/usr/bin/xattr', '-dr', 'com.apple.quarantine', `/Applications/${app}.app`);
withFlags(`--remote-debugging-port=${PORT}`);
await start(); await sleep(4_000);
let tab = await page();
const box = await tab.run('(() => { const r = [...document.querySelectorAll("#standby button")].find((b) => b.textContent.includes("מזעור")).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()');
const click = async () => { for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: box[0], y: box[1], button: 'left', clickCount: 1 }); };
const state = () => tab.run('document.visibilityState');
const mine = () => sh('/usr/bin/osascript', '-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics');
  ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).filter((w) => w.kCGWindowOwnerPID === ${pid()} && w.kCGWindowAlpha > 0).map((w) => w.kCGWindowLayer + ' ' + w.kCGWindowBounds.Width + 'x' + w.kCGWindowBounds.Height).join(' | ') || 'nothing'`);
const until = async (wanted, ms) => { const began = Date.now(); while ((await state()) !== wanted && Date.now() - began < ms) await sleep(50); return Date.now() - began; };
const show = async () => { const began = Date.now(); const ok = await askRunning(URL_, 'show').then(() => true, (error) => error.message); return `${ok} ${Date.now() - began} ms`; };
const results = {};
const count = (name, good) => { results[name] ??= [0, 0]; results[name][good ? 0 : 1] += 1; };
const note = async (name, more) => { await sleep(700); const good = (await state()) === 'visible' && /\b0 1024x/.test(mine()); count(name, good); log(`${good ? 'OK  ' : 'FAIL'} ${name}: ${more} -> ${await state()} ${front()} ${mine()}`); if (!good) shot(`fail-${name.replaceAll(' ', '-')}-${results[name].join('-')}`); };
const away = async () => { await click(); const ms = await until('hidden', 5_000); count('gone to the desktop', (await state()) === 'hidden'); return `hidden after ${ms} ms, front ${front()}`; };

for (let i = 0; i < 10; i += 1) { const gone = await away(); await sleep(i % 2 ? 1_500 : 200); await note('button and back', `${gone}; ${await show()}`); }
for (let i = 0; i < 5; i += 1) {
  const gone = await away(); await sleep(500);
  await jxa(`$.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid()}).activateWithOptions(3)`); await sleep(1_500); // the way that used to fail
  await note('back after a failed return', `${gone}; the old way: ${await state()}; ${await show()}`);
}
await note('already here', await show());
sh('/usr/bin/open', '-a', 'Safari', 'https://example.com/'); await sleep(4_000); log('Safari in front:', await state(), front()); await note('from a link', await show());
log('with a window of another program on the desktop:', await away()); shot('01-desktop-with-safari'); log(onScreen()); await note('from a link', await show());
await askRunning(URL_, 'exit'); await sleep(2_000);

// Closing the window ends everything, in both browsers. Right after coming back, in the middle of it, and after a while.
for (const browser of ['edge', 'chrome']) {
  writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ window: { browser } }));
  for (const wait of [0, 400, 2_500]) {
    await start('min'); await sleep(1_500); tab = await page(); await show(); await sleep(wait);
    const mine_ = pid(); const began = Date.now();
    await tab.run('setTimeout(() => window.close(), 50), 1').catch(() => {}); tab.close();
    while ((await ping(4777)) && Date.now() - began < 25_000) await sleep(200);
    const gone = !(await ping(4777)); const ms = Date.now() - began; await sleep(500);
    const left = sh('/usr/bin/pgrep', '-f', '--', '--jarvis-window='); count(`closing ${browser}`, gone && !left);
    log(`${gone && !left ? 'OK  ' : 'FAIL'} closing ${browser} ${wait} ms after coming back: server ${gone ? 'ended' : 'still there'} after ${ms} ms, browser left: ${left || 'nothing'} (was ${mine_})`);
    if (!gone) { shot(`not-closed-${browser}-${wait}`); await askRunning(URL_, 'exit').catch(() => {}); await sleep(2_000); }
  }
}
log('\nRESULTS', JSON.stringify(results));
process.exit(0);
