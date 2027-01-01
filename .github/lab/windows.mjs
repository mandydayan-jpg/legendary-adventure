// How does a browser window without a browser look behave on a real Windows machine? Second round.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FILES, openBrowser, sleep } from './browser.mjs';

const log = (...parts) => console.log(...parts);
const helper = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '.github/lab/helper.ps1'], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
async function screen(request) {
  helper.stdin.write(`${JSON.stringify(request)}\n`);
  const { value } = await answers.next();
  const { ok, answer } = JSON.parse(value);
  if (!ok) log('  helper:', request.do, answer);
  return answer;
}
async function look(title, shot = false) {
  const windows = await screen({ do: 'windows' });
  log(`--- ${title}`);
  for (const line of windows.slice(0, 7)) log('   ', line);
  if (shot) log(`SHOT ${title.replace(/[^\w]+/g, '-')} ${await screen({ do: 'shot', scale: 0.5 })}`);
}
const step = async (title, run) => { try { await run(); } catch (error) { log(`!!! ${title}:`, error.message); } };
const ps = (script) => spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true });
const kill = (name) => spawnSync('taskkill', ['/im', name, '/f', '/t'], { stdio: 'ignore' });
const URL_ = 'http://127.0.0.1:4777/';

ps('Set-DisplayResolution -Width 1600 -Height 900 -Force');
log('screen', await screen({ do: 'screen' }), FILES, process.version);
log('foreground lock', await screen({ do: 'lock', ms: 200_000 }));
// Put the runner's own console away.
ps("(New-Object -ComObject Shell.Application).MinimizeAll()");
await sleep(1_000);
await look('desktop', true);

const jarvis = spawn(process.execPath, ['jarvis/server/index.js'], { stdio: 'inherit', env: { ...process.env, JARVIS_HOME: mkdtempSync(path.join(tmpdir(), 'lab-home-')) } });
await sleep(8_000);

// ---------- from the icon on the desktop ----------
await step('icon', async () => {
  const folder = process.cwd();
  for (const name of ['chrome', 'edge']) {
    writeFileSync('lab-start.bat', `@echo off\r\ncd /d "${folder}"\r\necho Jarvis is starting...\r\nset LAB_BROWSER=${name}\r\n"${process.execPath}" .github\\lab\\launch.mjs\r\nexit /b\r\n`);
    ps(`$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\Lab ${name}.lnk'); $s.TargetPath = '${folder}\\lab-start.bat'; $s.WorkingDirectory = '${folder}'; $s.WindowStyle = 7; $s.Save()`);
    await sleep(1_500);
    ps("(New-Object -ComObject Shell.Application).MinimizeAll()");
    await sleep(1_000);
    await screen({ do: 'click', x: 800, y: 400, times: 1 });
    await sleep(500);
    await screen({ do: 'type', text: `lab ${name}` });
    await sleep(800);
    await look(`icon ${name} chosen`, name === 'chrome');
    await screen({ do: 'key', vk: 13 });
    for (let i = 0; i < 8; i += 1) { await sleep(i < 4 ? 400 : 1_500); await look(`icon ${name} ${i}`, i === 7); }
    kill('chrome.exe'); kill('msedge.exe');
    await sleep(1_500);
  }
});

for (const name of ['chrome', 'edge']) {
  await step(name, async () => {
    log(`\n================ ${name}`);
    const browser = openBrowser(name, URL_);
    await browser.ready(); await sleep(5_000);
    await look(`${name} opened with notranslate`, true);
    const front = async () => { await browser.set('normal').catch(() => {}); await browser.set('fullscreen').catch(() => {}); await sleep(900); await screen({ do: 'click', x: 800, y: 560, times: 1 }); await sleep(600); };
    const open = () => ps("Start-Process -FilePath 'https://example.com/'");
    for (const running of [false, true]) {
      if (!running) kill(name === 'chrome' ? 'msedge.exe' : 'notepad.exe');
      await front(); await look(`${name} clicked (other browser running: ${running})`);
      open(); await sleep(6_000); await look(`${name} link opened with nothing else (running: ${running})`);
      await front();
      await browser.set('normal'); await browser.set('minimized'); open(); await sleep(6_000);
      await look(`${name} minimised and then opened (running: ${running})`);
    }
    // The person works in the other window, and two claps should bring Jarvis back.
    await screen({ do: 'click', x: 700, y: 500, times: 1 }); await sleep(800);
    await look(`${name} working elsewhere`);
    await browser.set('normal'); await sleep(900); await look(`${name} back: normal`);
    await browser.set('fullscreen'); await sleep(900); await look(`${name} back: fullscreen`, true);

    // Maximised instead of normal on the way, to see less jumping.
    for (const state of ['maximized', 'minimized', 'maximized', 'fullscreen']) { const began = Date.now(); await step(state, () => browser.set(state)); await sleep(800); log(`set ${state}`, Date.now() - began, JSON.stringify(await browser.get())); }
    await look(`${name} after maximised`);
    browser.child.stdio[3].destroy(); await sleep(2_000);
    kill('chrome.exe'); kill('msedge.exe'); await sleep(1_500);

    // The browser's own question about the microphone, in full screen.
    const asking = openBrowser(name, URL_, ['--use-fake-device-for-media-stream']);
    await asking.ready(); await sleep(3_000);
    await asking.run('void navigator.mediaDevices.getUserMedia({ audio: true }).then(() => { document.title = "yes"; }, (e) => { document.title = e.name; })');
    await sleep(2_500);
    await look(`${name} asks for the microphone`, true);
    asking.child.stdio[3].destroy(); await sleep(1_500);
    kill('chrome.exe'); kill('msedge.exe'); await sleep(1_500);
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
  const rows = readFileSync('fleurs/dev.tsv', 'utf8').trim().split('\n').map((line) => line.split('\t')).filter((row) => Number(row[5]) < 8 * 16_000).slice(0, 3);
  const { scene, wav } = await import('../../jarvis/test/sounds.js');
  for (const [, file, said] of rows) {
    const bytes = readFileSync(path.join('fleurs/dev', file));
    const format = bytes.readUInt16LE(20); const bits = bytes.readUInt16LE(34); const at = bytes.indexOf('data') + 8;
    const samples = Float32Array.from({ length: Math.floor((bytes.length - at) / (bits / 8)) }, (_, i) => (format === 3 ? bytes.readFloatLE(at + i * 4) : bytes.readInt16LE(at + i * 2) / 32_768));
    const loudest = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    const up = Float32Array.from({ length: samples.length * 3 }, (_, i) => { const k = Math.floor(i / 3); const f = (i % 3) / 3; return ((samples[k] ?? 0) * (1 - f) + (samples[k + 1] ?? 0) * f) * (0.5 / loudest); });
    writeFileSync('speech.wav', wav(scene([{ at: 2.5, wave: up }], { seconds: 16, rate: 48_000 }), 48_000));
    for (const name of ['chrome', 'edge']) await step(`${name} speech`, async () => {
      const browser = openBrowser(name, URL_, ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path.resolve('speech.wav')}%noloop`]);
      await browser.ready(); await sleep(1_500);
      const result = await browser.run(`(async () => { const log = []; const began = performance.now(); const note = (text) => log.push(Math.round(performance.now() - began) + ' ' + text);
        const track = (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks()[0];
        const r = new (window.SpeechRecognition ?? window.webkitSpeechRecognition)(); r.lang = 'he-IL'; r.interimResults = true; r.continuous = true;
        r.onstart = () => note('start'); r.onspeechstart = () => note('speech'); r.onerror = (e) => note('error ' + e.error + ' ' + e.message);
        r.onresult = (e) => { const x = e.results[e.results.length - 1]; if (x.isFinal) note('FINAL ' + x[0].transcript); else if (log.length < 4) note('… ' + x[0].transcript); };
        await new Promise((done) => { r.onend = () => { note('end'); done(); }; r.start(track); setTimeout(() => { note('gave up'); done(); }, 15000); });
        return log; })()`);
      log(`${name}. said: ${said}\n   ${result.join('\n   ')}`);
      browser.child.stdio[3].destroy(); await sleep(1_200);
      kill('chrome.exe'); kill('msedge.exe');
    });
  }
});
jarvis.kill();
helper.stdin.end();
process.exit(0);
