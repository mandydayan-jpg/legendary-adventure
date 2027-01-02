// Coming back to Jarvis from the desktop of a Mac: what stops it, and what works every time.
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
log('button at', box.join(), '\n ', onScreen());
const click = async () => { for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: box[0], y: box[1], button: 'left', clickCount: 1 }); };
const title = (on) => tab.run(`[...document.querySelectorAll('.window-buttons button')].forEach((b) => { b.dataset.t ??= b.title; if (${on}) b.title = b.dataset.t; else b.removeAttribute('title'); }), 1`);
const point = (x, y) => jxa(`ObjC.import('CoreGraphics'); $.CGWarpMouseCursorPosition($.CGPointMake(${x}, ${y}))`);
const mine = () => sh('/usr/bin/osascript', '-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics');
  ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).filter((w) => w.kCGWindowOwnerPID === ${pid()} && w.kCGWindowAlpha > 0).map((w) => w.kCGWindowLayer + ' ' + w.kCGWindowBounds.Width + 'x' + w.kCGWindowBounds.Height).join(' | ') || 'nothing'`);
const app = () => `const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid()});
  const wait = (s) => $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(s)); ObjC.import('CoreGraphics');
  const seen = () => ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).some((w) => w.kCGWindowOwnerPID === ${pid()} && w.kCGWindowLayer === 0 && w.kCGWindowBounds.Height > 200);`;
const shows = {
  'as now': () => askRunning(URL_, 'show'),
  'unhide, wait, activate': () => jxa(`${app()} app.unhide; wait(0.4); app.activateWithOptions(3); wait(0.6); seen()`),
  'again until it is seen': () => jxa(`${app()} app.activateWithOptions(3); wait(1); let tries = 1; while (!seen() && tries < 5) { tries += 1; app.hide; wait(0.3); app.activateWithOptions(3); wait(1); } tries + ' ' + seen()`),
};
const rounds = [
  ['the explanation of the button, real pointer on it', { title: true, pointer: box }, 'as now'],
  ['no explanation, real pointer on it', { title: false, pointer: box }, 'as now'],
  ['the explanation, pointer far away', { title: true, pointer: [500, 500] }, 'as now'],
  ['no explanation, pointer far away', { title: false, pointer: [500, 500] }, 'as now'],
  ['the explanation', { title: true, pointer: box }, 'unhide, wait, activate'],
  ['the explanation', { title: true, pointer: box }, 'again until it is seen'],
];
for (const [name, options, way] of rounds) {
  for (let round = 1; round <= 3; round += 1) {
    await title(options.title); await point(...options.pointer); await sleep(300);
    await click(); await sleep(2_500);
    const away = [await tab.run('document.visibilityState'), front(), mine()].join(' / ');
    const answer = await shows[way](); await sleep(1_800);
    const state = await tab.run('document.visibilityState');
    log(`${state === 'visible' ? 'OK  ' : 'FAIL'} ${name} | ${way} | ${round}: away ${away} -> back ${state} ${front()} ${mine()} ${answer ?? ''}`);
    if (state !== 'visible') { shot(`fail-${rounds.findIndex((r) => r[0] === name && r[2] === way) + 1}-${round}`); await jxa(`${app()} app.hide; wait(0.5); app.activateWithOptions(3)`); await sleep(1_500); log('     after another hide and activate:', await tab.run('document.visibilityState')); }
    for (let i = 0; i < 3 && (await tab.run('document.visibilityState')) !== 'visible'; i += 1) { sh('/usr/bin/open', '-a', 'Safari', 'https://example.com/'); await sleep(2_500); await askRunning(URL_, 'show'); await sleep(1_500); log('     through Safari:', await tab.run('document.visibilityState')); }
  }
}
await askRunning(URL_, 'exit');
process.exit(0);
