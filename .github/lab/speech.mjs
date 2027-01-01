// Which browser turns Hebrew speech into words? English, spoken by Windows itself, is the control.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FILES, openBrowser, sleep } from './browser.mjs';
import { scene, wav } from '../../jarvis/test/sounds.js';

const log = (...parts) => console.log(...parts);
const kill = (name) => spawnSync('taskkill', ['/im', name, '/f', '/t'], { stdio: 'ignore' });
const server = createServer((q, a) => a.setHeader('content-type', 'text/html').end('<!doctype html><title>speech</title>')).listen(4700, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
const URL_ = 'http://127.0.0.1:4700/';

mkdirSync('fleurs', { recursive: true });
const source = 'https://huggingface.co/datasets/google/fleurs/resolve/main/data/he_il';
spawnSync('curl.exe', ['-sSfL', '-o', 'fleurs/dev.tsv', `${source}/dev.tsv`], { stdio: 'inherit' });
spawnSync('curl.exe', ['-sSfL', '-o', 'fleurs/dev.tar.gz', `${source}/audio/dev.tar.gz`], { stdio: 'inherit' });
spawnSync('tar.exe', ['-xzf', 'fleurs/dev.tar.gz', '-C', 'fleurs'], { stdio: 'inherit' });
const rows = readFileSync('fleurs/dev.tsv', 'utf8').trim().split('\n').map((line) => line.split('\t')).filter((row) => Number(row[5]) < 8 * 16_000);
const english = 'Good morning Jarvis, please tell me what is new in the economy today';
spawnSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${path.resolve('english.wav')}', (New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo 16000, ([System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen), ([System.Speech.AudioFormat.AudioChannel]::Mono))); $s.Speak('${english}'); $s.Dispose()`], { stdio: 'inherit' });

function prepare(file) {
  const bytes = readFileSync(file);
  const format = bytes.readUInt16LE(20); const bits = bytes.readUInt16LE(34); const at = bytes.indexOf('data') + 8;
  const samples = Float32Array.from({ length: Math.floor((bytes.length - at) / (bits / 8)) }, (_, i) => (format === 3 ? bytes.readFloatLE(at + i * 4) : bytes.readInt16LE(at + i * 2) / 32_768));
  const loudest = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  const up = Float32Array.from({ length: samples.length * 3 }, (_, i) => { const k = Math.floor(i / 3); const f = (i % 3) / 3; return ((samples[k] ?? 0) * (1 - f) + (samples[k + 1] ?? 0) * f) * (0.5 / loudest); });
  writeFileSync('speech.wav', wav(scene([{ at: 2.5, wave: up }], { seconds: 40, rate: 48_000 }), 48_000));
  return (samples.length / 16_000).toFixed(1);
}
async function listen(name, lang, continuous, seconds) {
  const browser = openBrowser(name, URL_, ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${path.resolve('speech.wav')}%noloop`]);
  try {
    await browser.ready(); await sleep(1_500);
    return await browser.run(`(async () => { const log = []; const began = performance.now(); const note = (text) => log.push(Math.round(performance.now() - began) + ' ' + text); let last = '';
      const track = (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks()[0];
      const r = new (window.SpeechRecognition ?? window.webkitSpeechRecognition)(); r.lang = '${lang}'; r.interimResults = true; r.continuous = ${continuous};
      for (const type of ['start', 'audiostart', 'soundstart', 'speechstart', 'speechend', 'soundend', 'audioend', 'nomatch']) r.addEventListener(type, () => note(type));
      r.onerror = (e) => note('error ' + e.error + ' ' + e.message);
      r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i += 1) { const x = e.results[i]; const text = (x.isFinal ? 'FINAL ' : '… ') + JSON.stringify(x[0].transcript) + ' ' + x[0].confidence.toFixed(2); if (text !== last) note(text); last = text; } };
      await new Promise((done) => { r.onend = () => { note('end'); done(); }; r.start(track); setTimeout(() => { note('gave up'); done(); }, ${seconds * 1_000}); });
      return log; })()`);
  } finally { browser.child.stdio[3].destroy(); await sleep(1_000); kill('chrome.exe'); kill('msedge.exe'); }
}
const sounds = [['english', english, 'en-US', path.resolve('english.wav')], ...rows.slice(3, 6).map((row) => ['hebrew', row[2], 'he-IL', path.join('fleurs/dev', row[1])])];
for (const [what, said, lang, file] of sounds) {
  log(`\n##### ${what}, ${prepare(file)} seconds: ${said}`);
  const tries = [['chrome', lang, false, 20], ['edge', lang, false, 20], ['chrome', lang, true, 32], ['edge', lang, true, 20]];
  if (what === 'hebrew') tries.push(['edge', 'he', false, 20]);
  for (const [name, language, continuous, seconds] of tries) {
    if (!FILES[name]) continue;
    try { log(`${name} ${language} continuous=${continuous}\n   ${(await listen(name, language, continuous, seconds)).join('\n   ')}`); } catch (error) { log(`!!! ${name}: ${error.message}`); }
  }
}
process.exit(0);
