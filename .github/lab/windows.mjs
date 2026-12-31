// How does a browser window without a browser look behave on a real Windows machine?
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import path from 'node:path';

mkdirSync('shots', { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const log = (...parts) => console.log(...parts);

// ---------- the screen ----------
const helper = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '.github/lab/helper.ps1'], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
async function screen(request) {
  helper.stdin.write(`${JSON.stringify(request)}\n`);
  const { value } = await answers.next();
  const { ok, answer } = JSON.parse(value);
  if (!ok) log('  helper:', request.do, answer);
  return answer;
}
let shots = 0;
async function look(title, { shot = true } = {}) {
  const windows = await screen({ do: 'windows' });
  log(`--- ${title}`);
  for (const line of windows.slice(0, 9)) log('   ', line);
  if (shot) await screen({ do: 'shot', file: path.resolve('shots', `${String(shots += 1).padStart(2, '0')}-${title.replace(/[^\w]+/g, '-').slice(0, 60)}.png`) });
}

// ---------- the browser ----------
const FILES = {
  chrome: ['ProgramFiles', 'ProgramFiles(x86)'].map((name) => path.join(process.env[name], 'Google/Chrome/Application/chrome.exe')).find(existsSync),
  edge: ['ProgramFiles(x86)', 'ProgramFiles'].map((name) => path.join(process.env[name], 'Microsoft/Edge/Application/msedge.exe')).find(existsSync),
};
function openBrowser(name, url, extra = [], profile = mkdtempSync(path.join(tmpdir(), `lab-${name}-`))) {
  const args = [`--app=${url}`, `--user-data-dir=${profile}`, '--start-fullscreen', '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--autoplay-policy=no-user-gesture-required', '--hide-crash-restore-bubble', '--remote-debugging-pipe', ...extra];
  const child = spawn(FILES[name], args, { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const waiting = new Map(); let next = 0; let buffer = '';
  const state = { child, profile, exited: null, events: [] };
  child.on('exit', (code) => { state.exited = code; });
  child.stdio[3].on('error', () => {});
  child.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split('\0'); buffer = parts.pop();
    for (const part of parts) { const message = JSON.parse(part); if (message.id) { waiting.get(message.id)?.(message); waiting.delete(message.id); } else state.events.push(message.method); }
  });
  state.send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    next += 1;
    const timer = setTimeout(() => reject(new Error(`${method}: no answer`)), 15_000);
    waiting.set(next, ({ result, error }) => { clearTimeout(timer); if (error) reject(new Error(`${method}: ${error.message}`)); else resolve(result); });
    child.stdio[3].write(`${JSON.stringify({ id: next, method, params, sessionId })}\0`);
  });
  state.page = async () => (await state.send('Target.getTargets')).targetInfos.find((target) => target.type === 'page' && target.url.startsWith(url));
  state.set = async (windowState) => { const { windowId } = await state.send('Browser.getWindowForTarget', { targetId: (await state.page()).targetId }); await state.send('Browser.setWindowBounds', { windowId, bounds: { windowState } }); };
  state.get = async () => (await state.send('Browser.getWindowForTarget', { targetId: (await state.page()).targetId })).bounds;
  state.run = async (code) => {
    state.session ??= (await state.send('Target.attachToTarget', { targetId: (await state.page()).targetId, flatten: true })).sessionId;
    const { result, exceptionDetails } = await state.send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true }, state.session);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return state;
}
const step = async (title, run) => { try { await run(); } catch (error) { log(`!!! ${title}:`, error.message); } };
const ps = (script) => spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true });
const kill = (name) => spawnSync('taskkill', ['/im', name, '/f', '/t'], { stdio: 'ignore' });

// ---------- the experiments ----------
log(ps('Set-DisplayResolution -Width 1600 -Height 900 -Force; Get-Command Set-DisplayResolution | Out-String').stderr.slice(0, 200));
log('screen', await screen({ do: 'screen' }), FILES, process.version);
for (const [name, file] of Object.entries(FILES)) if (file) log(name, ps(`(Get-Item '${file}').VersionInfo.ProductVersion`).stdout.trim());
log('default browser:', spawnSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId'], { encoding: 'utf8' }).stdout.trim() || 'not chosen');
await look('desktop');

const jarvis = spawn(process.execPath, ['jarvis/server/index.js'], { stdio: 'inherit', env: { ...process.env, JARVIS_HOME: mkdtempSync(path.join(tmpdir(), 'lab-home-')) } });
await sleep(9_000);
const URL_ = 'http://127.0.0.1:4777/';

for (const name of ['chrome', 'edge']) {
  if (!FILES[name]) continue;
  await step(name, async () => {
    log(`\n================ ${name}`);
    const began = Date.now();
    const browser = openBrowser(name, URL_);
    while (!(await browser.page().catch(() => null))) await sleep(100);
    log('page after', Date.now() - began, 'ms');
    await sleep(6_000);
    await look(`${name} opened`);
    log('state', JSON.stringify(await browser.get()));
    log('voices', JSON.stringify(await browser.run(`new Promise((done) => { const list = () => speechSynthesis.getVoices().filter((v) => /^(he|iw)/i.test(v.lang)).map((v) => v.name + ' ' + v.lang + ' local=' + v.localService); setTimeout(() => done({ hebrew: list(), all: speechSynthesis.getVoices().length }), 4000); list(); })`)));

    for (const state of ['normal', 'minimized', 'normal', 'fullscreen']) {
      const start = Date.now();
      await step(`set ${state}`, () => browser.set(state));
      log(`set ${state}:`, Date.now() - start, 'ms');
      await sleep(1_200);
      await look(`${name} after ${state}`);
    }

    // A window that the person used a moment ago is under ours. Something is opened from the background, like the server does.
    const open = (url, before = '') => ps(`${before}; Start-Process -FilePath '${url}'`);
    spawn('notepad.exe', { detached: true, stdio: 'ignore' }).unref();
    await sleep(3_000);
    await look(`${name} notepad opened from the background`);
    await browser.set('normal').catch(() => {});
    await browser.set('fullscreen').catch((error) => log(error.message));
    await sleep(1_000);
    await screen({ do: 'click', x: 800, y: 300, times: 1 });
    await sleep(700);
    await look(`${name} clicked`);
    open('https://example.com/');
    await sleep(6_000);
    await look(`${name} link opened, nothing else done`);
    await browser.set('normal'); await browser.set('minimized');
    await sleep(1_500);
    await look(`${name} then minimised`);

    // Bring it back while the person is working in another window.
    await screen({ do: 'click', x: 700, y: 500, times: 1 });
    await sleep(700);
    await look(`${name} working elsewhere`);
    await browser.set('normal');
    await sleep(1_200);
    await look(`${name} back: normal`);
    await browser.set('fullscreen');
    await sleep(1_200);
    await look(`${name} back: fullscreen`);

    // Now minimise first and then open, with and without the ALT key.
    for (const [title, before] of [['minimise then open', ''], ['minimise, ALT, open', "(New-Object -ComObject WScript.Shell).SendKeys('%')"]]) {
      kill(name === 'chrome' ? 'msedge.exe' : 'chrome.exe'); // the ordinary browser of this machine
      await browser.set('normal').catch(() => {}); await browser.set('fullscreen').catch(() => {});
      await sleep(1_200);
      await screen({ do: 'click', x: 800, y: 300, times: 1 });
      await sleep(500);
      await browser.set('normal'); await browser.set('minimized');
      open('https://example.com/', before);
      await sleep(7_000);
      await look(`${name} ${title}`);
    }

    // The ordinary exit.
    log('events', [...new Set(browser.events)].join(' '));
    await browser.set('normal').catch(() => {});
    await browser.run('setTimeout(() => window.close(), 50), history.length').then((length) => log('history length', length));
    const closing = Date.now();
    while (browser.exited === null && Date.now() - closing < 15_000) await sleep(100);
    log('exit code', browser.exited, 'after', Date.now() - closing, 'ms');

    // The pipe breaks, for example because the server was stopped.
    const second = openBrowser(name, URL_, [], browser.profile);
    await sleep(5_000);
    await look(`${name} second start`);
    second.child.stdio[3].destroy(); second.child.stdio[4].destroy();
    const breaking = Date.now();
    while (second.exited === null && Date.now() - breaking < 15_000) await sleep(100);
    log('after the pipe broke: exit code', second.exited, 'after', Date.now() - breaking, 'ms');
    spawnSync('taskkill', ['/pid', String(second.child.pid), '/t', '/f'], { stdio: 'ignore' });
    kill('notepad.exe'); kill('chrome.exe'); kill('msedge.exe');
    await sleep(2_000);
  });
}

// ---------- Hebrew speech, with the browser's real service ----------
await step('speech', async () => {
  log('\n================ speech');
  mkdirSync('fleurs', { recursive: true });
  const source = 'https://huggingface.co/datasets/google/fleurs/resolve/main/data/he_il';
  spawnSync('curl.exe', ['-sSfL', '-o', 'fleurs/dev.tsv', `${source}/dev.tsv`], { stdio: 'inherit' });
  spawnSync('curl.exe', ['-sSfL', '-o', 'fleurs/dev.tar.gz', `${source}/audio/dev.tar.gz`], { stdio: 'inherit' });
  spawnSync('tar.exe', ['-xzf', 'fleurs/dev.tar.gz', '-C', 'fleurs'], { stdio: 'inherit' });
  const { readFileSync, writeFileSync } = await import('node:fs');
  const rows = readFileSync('fleurs/dev.tsv', 'utf8').trim().split('\n').map((line) => line.split('\t')).filter((row) => Number(row[5]) < 8 * 16_000).slice(0, 3);
  const { scene, wav } = await import('../../jarvis/test/sounds.js');
  for (const name of ['chrome', 'edge']) {
    if (!FILES[name]) continue;
    for (const [, file, said] of rows.slice(0, 2)) {
      const bytes = readFileSync(path.join('fleurs/dev', file));
      // The files are 32-bit float or 16-bit. Find the data part and read it.
      const format = bytes.readUInt16LE(20); const bits = bytes.readUInt16LE(34); const at = bytes.indexOf('data') + 8;
      const samples = Float32Array.from({ length: Math.floor((bytes.length - at) / (bits / 8)) }, (_, i) => (format === 3 ? bytes.readFloatLE(at + i * 4) : bytes.readInt16LE(at + i * 2) / 32_768));
      const loudest = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
      const up = Float32Array.from({ length: samples.length * 3 }, (_, i) => { const k = Math.floor(i / 3); const f = (i % 3) / 3; return ((samples[k] ?? 0) * (1 - f) + (samples[k + 1] ?? 0) * f) * (0.5 / loudest); });
      writeFileSync('speech.wav', wav(scene([{ at: 2.5, wave: up }], { seconds: 16, rate: 48_000 }), 48_000));
      for (const how of ['microphone', 'track']) await step(`${name} ${how}`, async () => {
        const browser = openBrowser(name, URL_, ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path.resolve('speech.wav')}%noloop`]);
        while (!(await browser.page().catch(() => null))) await sleep(100);
        await sleep(1_500);
        const result = await browser.run(`(async () => { const log = []; const began = performance.now(); const note = (text) => log.push(Math.round(performance.now() - began) + ' ' + text);
          const track = ${how === 'track'} ? (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks()[0] : null;
          const r = new (window.SpeechRecognition ?? window.webkitSpeechRecognition)(); r.lang = 'he-IL'; r.interimResults = true;
          r.onstart = () => note('start'); r.onspeechstart = () => note('speech'); r.onerror = (e) => note('error ' + e.error + ' ' + e.message);
          r.onresult = (e) => { const x = e.results[e.results.length - 1]; if (x.isFinal) note('FINAL ' + x[0].transcript); else if (log.length < 6) note('… ' + x[0].transcript); };
          await new Promise((done) => { r.onend = () => { note('end'); done(); }; if (track) r.start(track); else r.start(); setTimeout(() => { note('gave up'); done(); }, 20000); });
          return log; })()`);
        log(`${name}, ${how}. said: ${said}\n   ${result.join('\n   ')}`);
        browser.child.stdio[3].destroy();
        await sleep(1_500);
        spawnSync('taskkill', ['/pid', String(browser.child.pid), '/t', '/f'], { stdio: 'ignore' });
      });
    }
  }
});
jarvis.kill();
helper.stdin.end();
process.exit(0);
