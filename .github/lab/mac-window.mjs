// How does a browser window without a browser look behave on a real Mac?
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (...parts) => console.log(...parts);
const sh = (command, ...args) => { const r = spawnSync(command, args, { encoding: 'utf8', timeout: 25_000, killSignal: 'SIGKILL' }); return `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? ` (${r.error.code})` : ''}`.trim(); };
const step = async (title, run) => { try { await run(); } catch (error) { log(`!!! ${title}:`, error.message); } };
const front = () => sh('/bin/sh', '-c', 'lsappinfo info -only name,pid "$(lsappinfo front)"').replace(/\s+/g, ' ');
const pids = (profile) => sh('/usr/bin/pgrep', '-f', '--', `--user-data-dir=${profile}`).split('\n').filter(Boolean);
const main = (profile) => pids(profile).filter((pid) => !/--type=/.test(sh('/bin/ps', '-o', 'command=', '-p', pid)));
const shot = (title) => { sh('/usr/sbin/screencapture', '-x', '-t', 'jpg', '/tmp/shot.jpg'); sh('/usr/bin/sips', '-Z', '900', '-s', 'formatOptions', '50', '/tmp/shot.jpg'); if (existsSync('/tmp/shot.jpg')) log(`SHOT mac-${title} ${readFileSync('/tmp/shot.jpg').toString('base64')}`); else log('no screenshot'); };
const URL_ = 'http://127.0.0.1:4777/';

async function control(port) {
  for (let i = 0; i < 200; i += 1) {
    const page = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((list) => list.find((t) => t.type === 'page' && t.url.startsWith(URL_))).catch(() => null);
    if (page) {
      const socket = new WebSocket(page.webSocketDebuggerUrl); const waiting = new Map(); let next = 0;
      await new Promise((done, bad) => { socket.onopen = done; socket.onerror = bad; });
      socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); };
      const send = (method, params = {}) => new Promise((done, bad) => { next += 1; const timer = setTimeout(() => bad(new Error(`${method}: no answer`)), 15_000); waiting.set(next, (m) => { clearTimeout(timer); if (m.error) bad(new Error(m.error.message)); else done(m.result); }); socket.send(JSON.stringify({ id: next, method, params })); });
      const run = async (code) => { const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true }); if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text); return result.value; };
      for (let k = 0; k < 100 && !(await run('document.readyState === "complete" && location.href').catch(() => '')).toString().startsWith(URL_); k += 1) await sleep(100);
      return { send, run };
    }
    await sleep(100);
  }
  throw new Error('no page');
}
const SIZE = 'JSON.stringify({ inner: innerWidth + "x" + innerHeight, screen: screen.width + "x" + screen.height, full: matchMedia("(display-mode: fullscreen)").matches, alone: matchMedia("(display-mode: standalone)").matches, element: !!document.fullscreenElement, seen: document.visibilityState, focus: document.hasFocus() })';

log(process.version, process.arch, sh('sw_vers'));
log('default browser:', sh('/usr/bin/plutil', '-p', `${homedir()}/Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist`).split('\n').filter((line) => /https|RoleAll/.test(line)).slice(0, 6).join(' ') || 'nothing chosen');
const jarvis = spawn(process.execPath, ['jarvis/server/index.js'], { stdio: 'inherit', env: { ...process.env, JARVIS_HOME: mkdtempSync(path.join(tmpdir(), 'lab-home-')) } });
await sleep(6_000);
shot('desktop');

let port = 9333;
for (const [name, app] of [['chrome', 'Google Chrome'], ['edge', 'Microsoft Edge']]) {
  const where = `/Applications/${app}.app`;
  if (!existsSync(where)) { log(name, 'is not installed'); continue; }
  await step(name, async () => {
    log(`\n================ ${name} ${sh('/usr/bin/defaults', 'read', `${where}/Contents/Info`, 'CFBundleShortVersionString')}`);
    const profile = mkdtempSync(path.join(tmpdir(), `lab-${name}-`)); port += 1;
    const args = [`--app=${URL_}`, `--user-data-dir=${profile}`, '--start-fullscreen', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--hide-crash-restore-bubble', '--disable-component-update', `--remote-debugging-port=${port}`];
    // This machine never opened the browser, and the first check of a new program takes minutes here.
    log('quarantine:', sh('/usr/bin/xattr', '-dr', 'com.apple.quarantine', where) || 'removed');
    const opening = Date.now(); log('open:', sh('/usr/bin/open', '-n', '-a', where, '--args', ...args) || 'ok', Date.now() - opening, 'ms'); await sleep(4_000); log('processes:', main(profile).join() || 'none', '| front:', front()); shot(`${name}-started`);
    const page = await control(port);
    await sleep(6_000);
    log('front:', front(), '| ours:', main(profile).join());
    log(await page.run(SIZE)); shot(`${name}-open`);
    log('voices', await page.run('new Promise((done) => setTimeout(() => done(speechSynthesis.getVoices().filter((v) => /^(he|iw)/i.test(v.lang)).map((v) => v.name + " " + v.lang + " local=" + v.localService).join()), 2500))'));
    await step('fullscreen by the page', async () => { log('asks for full screen:', await page.run('document.documentElement.requestFullscreen().then(() => "yes", (e) => e.message)')); await sleep(2_500); log(await page.run(SIZE)); await page.run('document.exitFullscreen().catch(() => {})'); await sleep(1_500); log('after leaving', await page.run(SIZE)); });
    await step('window states', async () => { const { windowId, bounds } = await page.send('Browser.getWindowForTarget'); log(JSON.stringify(bounds)); for (const windowState of ['fullscreen', 'normal', 'minimized', 'normal', 'fullscreen']) { const began = Date.now(); await step(windowState, () => page.send('Browser.setWindowBounds', { windowId, bounds: { windowState } })); await sleep(2_500); log(windowState, Date.now() - began, JSON.stringify((await page.send('Browser.getWindowForTarget')).bounds), await page.run(SIZE)); } });
    // A link that the server opens, and the way back.
    sh('/usr/bin/open', 'https://example.com/'); await sleep(5_000);
    log('after a link was opened, front:', front(), await page.run(SIZE)); shot(`${name}-link`);
    const back = (pid) => sh('/usr/bin/osascript', '-l', 'JavaScript', '-e', `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid}).activateWithOptions(3)`);
    log('back:', back(main(profile)[0])); await sleep(3_000);
    log('front:', front(), await page.run(SIZE)); shot(`${name}-back`);
    // Closing.
    await page.run('setTimeout(() => window.close(), 50), 1'); await sleep(3_000);
    const left = main(profile); log('processes after the window was closed:', left.join() || 'none');
    if (left.length) { const began = Date.now(); process.kill(Number(left[0]), 'SIGTERM'); while (main(profile).length && Date.now() - began < 15_000) await sleep(100); log('left after TERM:', main(profile).join() || 'none', Date.now() - began, 'ms'); }
    sh('/usr/bin/osascript', '-e', 'tell application "Safari" to quit');
  });
}

// A program folder of our own instead of a Terminal window.
await step('own app', async () => {
  log('\n================ own app');
  const app = path.join(homedir(), 'Desktop', 'Lab.app'); mkdirSync(path.join(app, 'Contents/MacOS'), { recursive: true });
  writeFileSync(path.join(app, 'Contents/Info.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Lab</string><key>CFBundleIdentifier</key><string>local.lab.start</string><key>CFBundleName</key><string>Lab</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>\n');
  writeFileSync(path.join(app, 'Contents/MacOS/Lab'), '#!/bin/sh\necho "started with PATH=$PATH HOME=$HOME" > /tmp/lab-app.txt\nls "$HOME/Desktop" >> /tmp/lab-app.txt 2>&1\nsleep 4\necho finished >> /tmp/lab-app.txt\n'); chmodSync(path.join(app, 'Contents/MacOS/Lab'), 0o755);
  log('sign:', sh('/usr/bin/codesign', '-s', '-', '--force', app) || 'ok');
  log('open:', sh('/usr/bin/open', app) || 'ok'); await sleep(2_000);
  log('front:', front(), '| Terminal:', sh('/usr/bin/pgrep', '-x', 'Terminal') || 'not running'); shot('own-app'); await sleep(4_000);
  log(readFileSync('/tmp/lab-app.txt', 'utf8'));
  log('icon tools:', sh('/usr/bin/which', 'sips', 'iconutil', 'osacompile', 'codesign'));
});
jarvis.kill();
process.exit(0);
