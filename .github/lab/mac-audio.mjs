// What does the page really receive from a recorded microphone on this machine?
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { clap, randomFrom, scale, scene, voice, wav } from '../../jarvis/test/sounds.js';
import { Filter } from '../../jarvis/public/js/filter.js';
import { ClapDetector, BLOCK } from '../../jarvis/public/js/clap.js';
import { SpeechModel, CHUNK } from '../../jarvis/public/js/speech-model.js';

const { chromium } = createRequire(path.resolve('jarvis/package.json'))('playwright');
const RATE = 48_000;
const REC = `registerProcessor('rec', class extends AudioWorkletProcessor { process([[s]]) { if (s) this.port.postMessage([currentTime, s.slice()]); return true; } });`;
const server = createServer(async (request, response) => {
  const url = request.url.split('?')[0];
  if (url === '/') return response.setHeader('content-type', 'text/html').end('<!doctype html><title>lab</title>');
  if (url === '/rec.js') return response.setHeader('content-type', 'text/javascript').end(REC);
  const file = path.join('jarvis/public', url);
  try {
    response.setHeader('content-type', url.endsWith('.js') ? 'text/javascript' : 'application/octet-stream').end(await readFile(file));
  } catch { response.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
const base = `http://127.0.0.1:${server.address().port}/`;

async function withSound(samples, run) {
  await writeFile('/tmp/mic.wav', wav(samples, RATE));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=/tmp/mic.wav%noloop'] });
  const page = await (await browser.newContext({ permissions: ['microphone'] })).newPage();
  page.on('console', (message) => console.log('  page:', message.text()));
  page.on('pageerror', (error) => console.log('  page error:', error.message));
  await page.goto(base);
  try { return await run(page); } finally { await browser.close(); }
}

const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const SPEECH = { echoCancellation: 'all', noiseSuppression: true, autoGainControl: false };
async function record(page, { audio, rate, seconds, sink = true }) {
  const { data, times, settings, took } = await page.evaluate(async ({ audio, rate, seconds, sink }) => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...audio, channelCount: 1 } });
    const context = new AudioContext({ sampleRate: rate, ...(sink && { sinkId: { type: 'none' } }) });
    await context.audioWorklet.addModule('/rec.js');
    const node = new AudioWorkletNode(context, 'rec', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    const chunks = []; const times = [];
    node.port.onmessage = ({ data: [time, samples] }) => { chunks.push(samples); if (chunks.length % 100 === 0) times.push([Math.round(performance.now() - began), Math.round(time * 1000)]); };
    context.createMediaStreamSource(stream).connect(node);
    const began = performance.now();
    await context.resume();
    await new Promise((done) => setTimeout(done, seconds * 1000));
    const took = performance.now() - began;
    const all = new Float32Array(chunks.length * 128); chunks.forEach((c, i) => all.set(c, i * 128));
    const bytes = new Uint8Array(all.buffer); let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    const [track] = stream.getAudioTracks(); const settings = track.getSettings(); track.stop(); context.close();
    return { data: btoa(text), times, settings, took };
  }, { audio, rate, seconds, sink });
  const bytes = Buffer.from(data, 'base64');
  return { samples: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), times, settings, took };
}

/** Where does every piece of the recording come from in the source? */
function jumps(source, got) {
  const SIZE = 480; const found = []; let offset = null; let good = 0; let zero = 0; let bad = 0;
  const match = (at, from) => { let ab = 0; let aa = 0; let bb = 0; for (let i = 0; i < SIZE; i += 1) { const a = got[at + i]; const b = source[from + i] ?? 0; ab += a * b; aa += a * a; bb += b * b; } return aa < 1e-9 ? null : ab / Math.sqrt(aa * bb + 1e-12); };
  for (let at = 0; at + SIZE <= got.length; at += SIZE) {
    const same = offset === null ? 0 : match(at, at + offset);
    if (same === null || (offset === null && match(at, 0) === null)) { zero += 1; continue; }
    if (same > 0.9) { good += 1; continue; }
    let best = [0, null];
    const middle = offset === null ? 0 : at + offset;
    for (let from = Math.max(0, middle - RATE); from + SIZE <= Math.min(source.length, middle + RATE); from += 3) { const value = match(at, from); if (value > best[0]) best = [value, from]; if (value > 0.97) break; }
    if (best[0] > 0.85) { found.push([(at / RATE).toFixed(2), offset === null ? 'start' : best[1] - at - offset]); offset = best[1] - at; good += 1; } else bad += 1;
  }
  return { good, zero, bad, jumps: found.length, first: found.slice(0, 25).map((x) => x.join(':')).join(' ') };
}

console.log('Node', process.version, process.platform, process.arch);
const random = randomFrom(11);
const low = [1, 2, 3].map(() => new Filter('below', 1_500, RATE));
const noise = scale(Float32Array.from({ length: 8 * RATE }, () => low.reduce((value, filter) => filter.run(value), random())), 0.6);
for (const sink of [true, false]) {
  const got = await withSound(noise, (page) => record(page, { audio: RAW, rate: RATE, seconds: 6, sink }));
  console.log(`noise, sink none=${sink}: samples ${got.samples.length} in ${Math.round(got.took)} ms`, JSON.stringify(got.settings), JSON.stringify(jumps(noise, got.samples)));
  console.log('  page time / audio time:', got.times.filter((_, i) => i % 4 === 0).map((x) => x.join('/')).join(' '));
}

const two = scene([2.5, 2.9].map((at) => ({ at, wave: clap() })), { seconds: 20, rate: RATE });
for (let round = 0; round < 3; round += 1) {
  const { samples } = await withSound(two, (page) => record(page, { audio: RAW, rate: RATE, seconds: 6 }));
  const detector = new ClapDetector(RATE); const heard = [];
  for (let i = 0; i + BLOCK <= samples.length; i += BLOCK) { const n = detector.push(samples.subarray(i, i + BLOCK)); if (n) heard.push(`${n}@${(i / RATE).toFixed(2)}`); }
  const loud = []; for (let i = 0; i < samples.length; i += 480) { const top = Math.max(...samples.subarray(i, i + 480).map(Math.abs)); if (top > 0.05) loud.push(`${(i / RATE).toFixed(2)}=${top.toFixed(2)}`); }
  console.log(`claps ${round}:`, heard.join(' ') || 'nothing', '| loud:', loud.join(' '));
}

const model = await readFile('jarvis/public/models/silero_vad_16k.safetensors');
const talk = scene([{ at: 2, wave: voice({ seconds: 1.6, pitch: 190, rate: RATE, volume: 0.4 }) }], { seconds: 20, rate: RATE });
for (const [name, audio] of [['speech settings', SPEECH], ['raw', RAW], ['noise suppression off', { ...SPEECH, noiseSuppression: false }]]) {
  const got = await withSound(talk, (page) => record(page, { audio, rate: 16_000, seconds: 5 }));
  const vad = new SpeechModel(model.buffer.slice(model.byteOffset, model.byteOffset + model.length)); const line = [];
  for (let i = 0; i + CHUNK <= got.samples.length; i += CHUNK) { const part = got.samples.slice(i, i + CHUNK); const chance = vad.run(part); if (i / 16_000 > 1.7 && i / 16_000 < 4.2) line.push(`${Math.round(chance * 100)}/${Math.max(...part.map(Math.abs)).toFixed(2)}`); }
  console.log(`talk, ${name}:`, JSON.stringify(got.settings), line.join(' '));
}

for (const [mode, samples] of [['claps', two], ['speech', talk]]) {
  const events = await withSound(samples, (page) => page.evaluate(async (mode) => {
    const { Ears } = await import('/js/ears.js');
    const events = []; const began = performance.now(); let top = 0;
    const ears = new Ears({ onEvent: (event) => { if (event.type === 'level') top = Math.max(top, event.level); else events.push([Math.round(performance.now() - began), JSON.stringify(event)]); }, onChange: () => events.push([Math.round(performance.now() - began), `on=${ears.on} ${ears.label} ${ears.problem}`]) });
    await ears.use(mode); if (mode === 'speech') ears.tell('quiet');
    await new Promise((done) => setTimeout(done, 6000));
    return { events, top };
  }, mode));
  console.log(`ears ${mode}:`, JSON.stringify(events));
}
server.close();
process.exit(0);
