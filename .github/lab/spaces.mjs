// How to go back from the full screen of Jarvis to the regular desktop of a Mac. Several ways, one run.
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
log('before:', await tab.run('document.visibilityState'), front(), '\n ', onScreen());

const window_ = (policy, { style = 0, size = '0, 0, 1, 1', behavior = null, alpha = null, first = '', wait = 0.8, order = 'spot.makeKeyAndOrderFront(null); me.activateIgnoringOtherApps(true);' } = {}) => `const me = $.NSApplication.sharedApplication;
  me.setActivationPolicy(${policy}); ${first}
  const spot = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(${size}), ${style}, 2, false);
  ${behavior === null ? '' : `spot.setCollectionBehavior(${behavior});`} ${alpha === null ? '' : `spot.setAlphaValue(${alpha});`}
  ${order}
  $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(${wait}));`;
const hide = () => `$.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid()}).hide`;
const ways = {
  'as now (accessory)': () => `${window_(1)} ${hide()}`,
  'regular, borderless': () => `${window_(0)} ${hide()}`,
  'regular, titled': () => `${window_(0, { style: 1, size: '0, 0, 120, 30' })} ${hide()}`,
  'regular, titled, launched first': () => `${window_(0, { style: 1, size: '0, 0, 120, 30', first: 'me.finishLaunching; $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.2));' })} ${hide()}`,
  'regular, active before the window': () => `${window_(0, { style: 1, size: '0, 0, 120, 30', order: 'me.activateIgnoringOtherApps(true); $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.3)); spot.makeKeyAndOrderFront(null);' })} ${hide()}`,
  'accessory, not in a full screen': () => `${window_(1, { behavior: '(1 << 9) | (1 << 2)' })} ${hide()}`,
  'accessory, titled, not in a full screen': () => `${window_(1, { style: 1, size: '0, 0, 120, 30', behavior: '(1 << 9) | (1 << 2)' })} ${hide()}`,
  'regular, not in a full screen, invisible': () => `${window_(0, { behavior: '(1 << 9) | (1 << 2)', alpha: 0 })} ${hide()}`,
  'only hide': () => hide(),
  'Finder first, then hide': () => `$.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.apple.finder').objectAtIndex(0).activateWithOptions(3); $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.8)); ${hide()}`,
};
let count = 0;
for (const [name, script] of Object.entries(ways)) {
  count += 1;
  await askRunning(URL_, 'show'); await sleep(2_000);
  const before = await tab.run('document.visibilityState');
  log(`\n=== ${count}. ${name}\n  before: ${before}, front ${front()}`);
  const running = jxa(script());
  await sleep(700); shot(`${String(count).padStart(2, '0')}-during`);
  log('  script:', await running);
  await sleep(1_500);
  log('  after:', await tab.run('document.visibilityState'), ', front', front(), '\n  on the screen:', onScreen());
  shot(`${String(count).padStart(2, '0')}-after`);
}
await askRunning(URL_, 'show'); await sleep(2_000);
log('\nback at the end:', await tab.run('document.visibilityState'), front());

log('\n=== what the browser offers to scripts');
log(await jxa(`const app = Application(${pid()}); const w = app.windows[0]; JSON.stringify(w.properties())`));
tab.close();

log('\n=== the claps, with and without the sandbox of the sound');
const sound = path.join(home, 'claps.wav');
writeFileSync(sound, wav(scene([{ at: 11, wave: clap() }, { at: 11.4, wave: clap() }], { seconds: 14, rate: 48_000 }), 48_000));
for (const more of [[], ['--no-sandbox']]) {
  await askRunning(URL_, 'exit').catch((error) => log(error.message)); while (await ping(4777)) await sleep(200);
  withFlags(`--remote-debugging-port=${PORT}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${sound}`, ...more);
  await start('min'); tab = await page(); await sleep(1_500);
  await tab.send('Browser.grantPermissions', { origin: URL_, permissions: ['audioCapture'] }).catch((error) => log('grant:', error.message));
  await tab.run('navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return "ok"; }, (e) => e.name)');
  for (let i = 0; i < 50 && (await tab.run('document.body.dataset.stage')) !== 'active'; i += 1) await sleep(500);
  log(`flags ${more.join()}:`, await tab.run('document.body.dataset.stage'), '|', (await tab.run('document.getElementById("mic-card").innerText')).slice(0, 90));
  tab.close();
}
await askRunning(URL_, 'exit');
process.exit(0);
