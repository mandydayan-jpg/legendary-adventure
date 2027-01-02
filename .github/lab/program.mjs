// The program on a real machine, the way a person uses it: from the icon, with real windows around it.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { askRunning, ping } from '../../jarvis/server/running.js';
import { clap, scene, wav } from '../../jarvis/test/sounds.js';

const isWindows = process.platform === 'win32';
const root = path.resolve('jarvis');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (...parts) => console.log(...parts);
const sh = (command, ...args) => { const r = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000, windowsHide: true }); return `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? ` (${r.error.code})` : ''}`.trim(); };
const ps = (script) => sh('powershell.exe', '-NoProfile', '-Command', script);
const step = async (title, run) => { const began = Date.now(); log(`\n=== ${title}`); try { await run(); } catch (error) { log(`!!! ${title}:`, error.stack); } log(`    (${Date.now() - began} ms)`); };
const URL_ = 'http://127.0.0.1:4777';
const home = mkdtempSync(path.join(tmpdir(), 'lab-home-'));
const PORT = 9444;
const env = { ...process.env, JARVIS_HOME: home, NODE_OPTIONS: `--import=${new URL('../../jarvis/test/fixtures/offline.mjs', import.meta.url)}` };

// ---------- what is on the screen ----------
let helper; let answers;
async function screen(request) {
  helper.stdin.write(`${JSON.stringify(request)}\n`);
  const { ok, answer } = JSON.parse((await answers.next()).value);
  if (!ok) log('  helper:', request.do, answer);
  return answer;
}
if (isWindows) {
  helper = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '.github/lab/helper.ps1'], { stdio: ['pipe', 'pipe', 'inherit'] });
  answers = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
}
let shots = 0;
async function look(title, shot = false) {
  log(`--- ${title}`);
  if (isWindows) for (const line of (await screen({ do: 'windows' })).slice(0, 5)) log('   ', line);
  else log('    front:', sh('/bin/sh', '-c', 'lsappinfo info -only name,pid "$(lsappinfo front)"').replace(/\s+/g, ' '));
  if (!shot) return;
  shots += 1;
  const name = `${isWindows ? 'win' : 'mac'}-${String(shots).padStart(2, '0')}-${title.replace(/[^\w]+/g, '-')}`;
  if (isWindows) { log(`SHOT ${name} ${await screen({ do: 'shot', scale: 0.5 })}`); return; }
  sh('/usr/sbin/screencapture', '-x', '-t', 'jpg', '/tmp/shot.jpg'); sh('/usr/bin/sips', '-Z', '900', '-s', 'formatOptions', '50', '/tmp/shot.jpg');
  log(`SHOT ${name} ${readFileSync('/tmp/shot.jpg').toString('base64')}`);
}
/** What is left of the program: its server, and the browser that runs its window. */
const left = () => (isWindows
  ? ps(`Get-CimInstance Win32_Process | Where-Object { ($_.CommandLine -like '*--program*' -or $_.CommandLine -like '*lab-home-*') -and $_.CommandLine -notlike '*--type=*' -and $_.Name -ne 'powershell.exe' } | ForEach-Object { "$($_.ProcessId) $($_.Name) $($_.CommandLine.Substring(0, [Math]::Min(110, $_.CommandLine.Length)))" }`)
  : sh('/bin/sh', '-c', 'ps -axo pid,command | grep -E "index.js --program|lab-home-" | grep -v -- "--type=" | grep -v grep | cut -c1-150')) || 'nothing';

// ---------- the page ----------
async function control() {
  for (let i = 0; i < 150; i += 1) {
    const page = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).then((list) => list.find((t) => t.type === 'page' && t.url.startsWith(URL_))).catch(() => null);
    if (page) {
      const socket = new WebSocket(page.webSocketDebuggerUrl); const waiting = new Map(); let next = 0;
      await new Promise((done, bad) => { socket.onopen = done; socket.onerror = bad; });
      socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); };
      const send = (method, params = {}) => new Promise((done, bad) => { next += 1; const timer = setTimeout(() => bad(new Error(`${method}: no answer`)), 15_000); waiting.set(next, (m) => { clearTimeout(timer); if (m.error) bad(new Error(m.error.message)); else done(m.result); }); socket.send(JSON.stringify({ id: next, method, params })); });
      const run = async (code) => { const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }); if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text); return result.value; };
      const click = async (code) => {
        const [x, y] = await run(`(() => { const e = ${code}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      };
      for (let k = 0; k < 100 && !(await run('document.readyState === "complete" && document.querySelectorAll(".window-buttons button").length > 0').catch(() => false)); k += 1) await sleep(100);
      return { send, run, click, close: () => socket.close() };
    }
    await sleep(200);
  }
  throw new Error('no page');
}
const button = (place, text) => `[...document.querySelectorAll(${JSON.stringify(place)})].find((b) => b.textContent.includes(${JSON.stringify(text)}))`;
const SIZE = 'JSON.stringify({ inner: innerWidth + "x" + innerHeight, screen: screen.width + "x" + screen.height, full: matchMedia("(display-mode: fullscreen)").matches, seen: document.visibilityState, focus: document.hasFocus(), stage: document.body.dataset.stage })';
async function api(method, url, body) {
  const cookie = (await fetch(URL_)).headers.get('set-cookie').split(';')[0];
  const response = await fetch(URL_ + url, { method, headers: { cookie, origin: URL_, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return response.json();
}
const until = async (what, seconds = 40) => { const began = Date.now(); while (Boolean(await ping(4777)) !== (what === 'open')) { if (Date.now() - began > seconds * 1_000) throw new Error(`still not ${what}`); await sleep(200); } return Date.now() - began; };

/** Starts a file the way a double click does, until its own window is closed. */
const start = (...args) => new Promise((done) => {
  const began = Date.now();
  const child = isWindows ? spawn('cmd.exe', ['/d', '/c', 'start-windows.bat', ...args], { cwd: root, env }) : spawn('./start-mac.command', args, { cwd: root, env });
  let out = ''; for (const s of [child.stdout, child.stderr]) s.on('data', (c) => { out += c; });
  child.on('close', (code) => { log(`start ${args}: code ${code} after ${Date.now() - began} ms:`, out.trim().replace(/\s*\n\s*/g, ' / ').slice(0, 400)); done(code); });
});

/** The windows of Jarvis on a Mac, also hidden ones. */
const macWindows = () => (isWindows ? '' : sh('/usr/bin/osascript', '-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); const pids = [${sh('/usr/bin/pgrep', '-f', '--', '--jarvis-window=').split('\n').filter(Boolean).join()}];
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(0, 0))).filter((w) => pids.includes(w.kCGWindowOwnerPID));
  pids.join() + ' -> ' + all.map((w) => 'layer ' + w.kCGWindowLayer + ' ' + w.kCGWindowBounds.Width + 'x' + w.kCGWindowBounds.Height + ' alpha ' + w.kCGWindowAlpha + (w.kCGWindowIsOnscreen ? ' ON' : '')).join(' | ')`));
/** Closes the browsers that are not Jarvis, and questions of the system that nobody answers here. */
const tidy = async () => {
  if (isWindows) log('closed:', ps(`Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(chrome|msedge)' -and $_.CommandLine -notlike '*--type=*' -and $_.CommandLine -notlike '*lab-home-*' } | ForEach-Object { taskkill /T /F /PID $_.ProcessId | Out-Null; $_.ProcessId }`).replace(/\s+/g, ' '));
  else for (const name of ['UserNotificationCenter', 'Safari']) sh('/usr/bin/pkill', '-x', name);
  await sleep(1_500);
};

log(process.version, process.platform, process.arch);
// For this trial only: a way to look into the page, and a microphone that claps twice every 14 seconds.
const sound = path.join(home, 'claps.wav');
writeFileSync(sound, wav(scene([{ at: 11, wave: clap() }, { at: 11.4, wave: clap() }], { seconds: 14, rate: 48_000 }), 48_000));
const engine = path.join(root, 'server', 'window.js');
// What the program sees while its screen is not connected.
const logic = path.join(root, 'server', 'program.js');
const before = readFileSync(logic, 'utf8');
const MARK = '    if (this.#ending || ticks !== this.#ticks) return;\n';
if (before.split(MARK).length !== 2) throw new Error('program.js has changed');
writeFileSync(logic, before.replace(MARK, () => `    console.log('tick', ticks, 'left', this.#hub.left, 'isOpen', isOpen, 'seen', this.#seen);\n${MARK}`));
const original = readFileSync(engine, 'utf8');
const withFlags = (...flags) => writeFileSync(engine, original.replace("  '--no-first-run',", `  '--no-first-run', ${flags.map((flag) => JSON.stringify(flag)).join(', ')},`));
withFlags(`--remote-debugging-port=${PORT}`);

if (isWindows) {
  ps('Set-DisplayResolution -Width 1600 -Height 900 -Force');
  log('foreground lock', await screen({ do: 'lock', ms: 200_000 }));
  ps('(New-Object -ComObject Shell.Application).MinimizeAll()');
  await sleep(1_000);
} else for (const app of ['Google Chrome', 'Microsoft Edge']) log(app, sh('/usr/bin/xattr', '-dr', 'com.apple.quarantine', `/Applications/${app}.app`) || 'ready');
await look('desktop', true);

await step('first start', async () => {
  await start();
  await sleep(6_000);
  await look('first start', true);
  log('window:', JSON.stringify((await api('GET', '/api/state')).window), '\n' + left());
  const page = await control();
  log(await page.run(SIZE));
  log('voices:', await page.run('new Promise((done) => setTimeout(() => done(speechSynthesis.getVoices().filter((v) => /^(he|iw)/i.test(v.lang)).map((v) => v.name + " local=" + v.localService).join()), 2500))'));
  log('microphone card:', await page.run('document.getElementById("mic-card").innerText'));
  log('runs with:', await page.run('navigator.userAgent'));
  page.close();
});

await step('minimise with the button, and come back with the icon', async () => {
  const page = await control();
  await page.click('document.getElementById("wake")'); await sleep(5_000);
  await look('awake', true);
  await page.click(button('#topbar button', 'מזעור')); await sleep(2_500);
  await look('minimised', true); log(await page.run(SIZE), macWindows());
  await start('min'); await sleep(2_500);
  await look('back with the icon', true); log(await page.run(SIZE), macWindows());
  page.close();
});

await step('a link from the screen opens in the regular browser', async () => {
  const page = await control();
  await page.click('document.getElementById("open-settings")'); await sleep(800);
  await page.click(button('#drawer button', 'AI')); await sleep(800);
  log('link:', await page.run('document.querySelector("#drawer a[target=_blank]")?.href'));
  await page.click('document.querySelector("#drawer a[target=_blank]")'); await sleep(8_000);
  await look('link opened', true); log(await page.run(SIZE));
  await start('min'); await sleep(2_500);
  await look('back after the link'); log(await page.run(SIZE));
  page.close();
});

await step('closing the regular browser does not close Jarvis', async () => {
  const { window: { browser } } = await api('GET', '/api/state');
  // The regular browser is now the same program that runs the window.
  const file = isWindows ? { chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' }[browser] : { chrome: 'Google Chrome', edge: 'Microsoft Edge' }[browser];
  if (isWindows) spawn(file, ['--no-first-run', 'https://example.com/'], { detached: true, stdio: 'ignore' }).unref(); else sh('/usr/bin/open', '-n', '-a', file, '--args', '--no-first-run', 'https://example.com/');
  await sleep(7_000); await look('a regular window of the same browser', true);
  for (const words of [`פתח ${browser === 'chrome' ? 'כרום' : 'אדג׳'}`, `סגור את ${browser === 'chrome' ? 'כרום' : 'אדג׳'}`]) {
    const answer = await api('POST', '/api/command', { text: words });
    log(words, '->', JSON.stringify(answer.segments ?? answer).slice(0, 200), answer.approval?.state ?? '');
    if (answer.approval?.state === 'awaiting_first') { const { approval } = await api('POST', `/api/approvals/${answer.approval.id}/first`, { digest: answer.approval.digest }); log('  ', approval.state, approval.result?.message); }
    await sleep(5_000); await look(words.startsWith('פתח') ? 'asked to open the same browser' : 'asked to close the same browser', true);
  }
  log(left(), '\nstill running:', JSON.stringify(await ping(4777)));
});

await step('asking about the microphone again', async () => {
  await start('min'); await sleep(2_000);
  await askRunning(URL_, 'askAgain'); await sleep(1_500);
  const page = await control(); await sleep(4_000);
  await look('opened again', true); log(await page.run(SIZE), 'permission:', await page.run('navigator.permissions.query({ name: "microphone" }).then((p) => p.state)'));
  page.close();
});

await step('the other browser', async () => {
  const { window: { others } } = await api('GET', '/api/state');
  log('others:', others.join());
  if (!others.length) return;
  log(JSON.stringify(await api('POST', '/api/window', { do: 'switch', browser: others[0] }))); await sleep(1_500);
  const page = await control(); await sleep(5_000);
  await look(`changed to ${others[0]}`, true); log(macWindows()); log(await page.run(SIZE), JSON.stringify((await api('GET', '/api/state')).window));
  log('voices:', await page.run('new Promise((done) => setTimeout(() => done(speechSynthesis.getVoices().filter((v) => /^(he|iw)/i.test(v.lang)).map((v) => v.name + " local=" + v.localService).join()), 2500))'));
  // The browser's own question, in the window of the program.
  await page.click(button('#mic-card button', 'להפעיל מיקרופון')); await sleep(3_000);
  await look('the microphone question', true);
  page.close();
  await tidy(); await look('after tidying', true);
});

await step('the person closes the window', async () => {
  await start('min'); await sleep(2_000);
  const began = Date.now();
  if (isWindows) {
    await look('before closing');
    await screen({ do: 'combo', first: 0x12, vk: 0x73 }); await sleep(3_000);
    await look('after the keys'); log(left());
  } else { const page = await control(); await page.run('setTimeout(() => window.close(), 50), 1'); page.close(); }
  for (let i = 0; i < 4; i += 1) { await sleep(1_500); log(macWindows(), Boolean(await ping(4777))); }
  await until('closed'); log('the server ended after', Date.now() - began, 'ms'); await sleep(1_500);
  log('left:', left()); await look('closed', true);
});

if (!isWindows) await step('the person quits with Cmd+Q', async () => {
  await start('min'); await sleep(3_000);
  log(macWindows());
  const began = Date.now();
  log(sh('/usr/bin/osascript', '-l', 'JavaScript', '-e', `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${sh('/usr/bin/pgrep', '-f', '--', '--jarvis-window=').split('\n')[0]}).terminate`));
  await until('closed'); log('the server ended after', Date.now() - began, 'ms'); await sleep(1_000);
  log('left:', left()); await look('quit', true);
});

await step('two claps: wake, and come back from minimised', async () => {
  await start('close');
  withFlags(`--remote-debugging-port=${PORT}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${sound}`, ...(isWindows ? [] : ['--no-sandbox'])); // on a Mac the sandbox hides the sound file
  await start('min');
  const page = await control();
  await page.send('Browser.grantPermissions', { origin: URL_, permissions: ['audioCapture'] }).catch((error) => log('grant:', error.message));
  await page.run('navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return "ok"; }, (e) => e.name)').then((answer) => log('microphone:', answer));
  for (let i = 0; i < 60 && (await page.run('document.body.dataset.stage')) !== 'active'; i += 1) await sleep(500);
  log('after claps:', await page.run(SIZE), await page.run('document.getElementById("mic-card").innerText'));
  await sleep(3_000);
  await page.click(button('#topbar button', 'מזעור')); await sleep(1_500);
  for (let i = 0; i < 60 && (await page.run('document.visibilityState')) !== 'hidden'; i += 1) await sleep(100);
  log('minimised:', await page.run(SIZE), macWindows()); await look('minimised and waiting for claps', true);
  const began = Date.now();
  for (let i = 0; i < 90 && (await page.run('document.visibilityState')) !== 'visible'; i += 1) await sleep(500);
  await sleep(1_500); log('back after', Date.now() - began, 'ms:', await page.run(SIZE)); await look('back with claps', true);
  page.close();
  await start('close'); log('left:', left());
});

await step('from the icon on the desktop', async () => {
  writeFileSync(engine, original); await tidy();
  if (isWindows) {
    // As the installation makes it, without the change that start.cjs adds.
    ps(`$folder = [Environment]::GetFolderPath('Desktop'); [IO.File]::Create("$folder\\Jarvis.lnk").Close(); $link = (New-Object -ComObject Shell.Application).NameSpace($folder).ParseName('Jarvis.lnk').GetLink; $link.Path = '${path.join(root, 'start-windows.bat')}'; $link.WorkingDirectory = '${root}'; $link.SetIconLocation('${path.join(root, 'install', 'jarvis.ico')}', 0); $link.Save()`);
    process.env.JARVIS_HOME = home; await start(); await start('close');
    log('icon:', ps("$link = (New-Object -ComObject Shell.Application).NameSpace([Environment]::GetFolderPath('Desktop')).ParseName('Jarvis.lnk').GetLink; \"$($link.Path) | $($link.Arguments) | $($link.ShowCommand)\""));
    ps('(New-Object -ComObject Shell.Application).MinimizeAll()'); await sleep(1_000);
    await screen({ do: 'click', x: 1300, y: 650, times: 1 }); await sleep(500);
    await screen({ do: 'type', text: 'jarvis' }); await sleep(800); await look('icon chosen', true);
    await screen({ do: 'key', vk: 13 });
  } else {
    const installed = path.join(homedir(), 'Applications', 'Jarvis'); mkdirSync(installed, { recursive: true });
    if (!existsSync(path.join(installed, 'app'))) { symlinkSync(root, path.join(installed, 'app')); symlinkSync(path.dirname(path.dirname(process.execPath)), path.join(installed, 'node')); }
    const icon = path.join(homedir(), 'Desktop', 'Jarvis.app');
    log(sh('/bin/cp', '-R', path.join(root, 'install', 'Jarvis.app'), icon) || 'copied', '|', sh('/usr/bin/codesign', '--force', '--sign', '-', icon) || 'signed', '|', sh('/usr/bin/codesign', '--verify', '--verbose', icon));
    await sleep(2_000); await look('icon on the desktop', true);
    log('open:', sh('/usr/bin/open', icon) || 'ok');
  }
  for (let i = 0; i < 9; i += 1) { await sleep(i < 5 ? 500 : 1_500); await look(`icon ${i}`, i === 2 || i === 4 || i === 8); }
  log('window:', JSON.stringify((await api('GET', '/api/state')).window), '\n' + left());
  log(isWindows ? '' : sh('/usr/bin/pgrep', '-lf', 'Terminal') || 'Terminal is not running');
  await askRunning(URL_, 'exit'); log('closed after', await until('closed'), 'ms');
});

log('\n--- jarvis.log\n' + (existsSync(path.join(home, 'jarvis.log')) ? readFileSync(path.join(home, 'jarvis.log'), 'utf8').slice(-6_000) : 'none'));
process.exit(0);
