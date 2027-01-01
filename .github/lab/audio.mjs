// Does the page hear in real time on this machine, and how long does opening the microphone take?
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clap, scene, voice, wav } from '../../jarvis/test/sounds.js';

const { chromium } = createRequire(path.resolve('jarvis/package.json'))('playwright');
const RATE = 48_000;
const REC = `registerProcessor('rec', class extends AudioWorkletProcessor { count = 0; top = 0; process([[s]]) { if (s) { this.count += s.length; for (const v of s) this.top = Math.max(this.top, Math.abs(v)); if (this.count % 12800 < 128) this.port.postMessage([currentTime, this.count, this.top]); } return true; } });`;
const server = createServer(async (request, response) => {
  const url = request.url.split('?')[0];
  if (url === '/') return response.setHeader('content-type', 'text/html').end('<!doctype html><title>lab</title>');
  if (url === '/rec.js') return response.setHeader('content-type', 'text/javascript').end(REC);
  try {
    const bytes = await readFile(path.join('jarvis/public', url));
    response.setHeader('content-type', url.endsWith('.js') ? 'text/javascript' : 'application/octet-stream').end(bytes);
  } catch { response.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
const base = `http://127.0.0.1:${server.address().port}/`;
const FILE = path.join(tmpdir(), 'mic.wav');

async function withSound(samples, run) {
  await writeFile(FILE, wav(samples, RATE));
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${FILE}%noloop`] });
  const page = await (await browser.newContext({ permissions: ['microphone'] })).newPage();
  page.on('pageerror', (error) => console.log('  page error:', error.message));
  await page.goto(base);
  try { return await run(page); } finally { await browser.close(); }
}
const two = scene([2.5, 2.9].map((at) => ({ at, wave: clap() })), { seconds: 20, rate: RATE });
const talk = scene([{ at: 2, wave: voice({ seconds: 1.6, pitch: 190, rate: RATE, volume: 0.4 }) }], { seconds: 20, rate: RATE });
console.log('Node', process.version, process.platform, process.arch);

await withSound(two, async (page) => {
  for (const rate of [48_000, 16_000]) for (const [name, options] of Object.entries({
    'none, interactive': { sinkId: { type: 'none' } }, 'none, 0.02': { sinkId: { type: 'none' }, latencyHint: 0.02 }, 'none, 0.05': { sinkId: { type: 'none' }, latencyHint: 0.05 }, 'none, 0.1': { sinkId: { type: 'none' }, latencyHint: 0.1 }, 'none, playback': { sinkId: { type: 'none' }, latencyHint: 'playback' },
    'speakers, interactive': {}, 'speakers, playback': { latencyHint: 'playback' },
  })) {
    console.log(rate, name.padEnd(22), JSON.stringify(await page.evaluate(async ([options, rate]) => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      const context = new AudioContext({ sampleRate: rate, ...options });
      await context.audioWorklet.addModule('/rec.js');
      const node = new AudioWorkletNode(context, 'rec', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
      let last = [0, 0]; let longest = 0; let before = 0;
      node.port.onmessage = ({ data }) => { last = data; const now = performance.now(); if (before) longest = Math.max(longest, now - before); before = now; };
      context.createMediaStreamSource(stream).connect(node);
      const began = performance.now(); const from = context.currentTime;
      await context.resume();
      await new Promise((done) => setTimeout(done, 3500));
      const wall = (performance.now() - began) / 1000;
      const answer = { clock: ((context.currentTime - from) / wall).toFixed(3), heard: (last[1] / rate / wall).toFixed(3), top: last[2].toFixed(2), base: context.baseLatency?.toFixed(4), out: context.outputLatency?.toFixed(4) };
      stream.getTracks().forEach((track) => track.stop()); await context.close();
      return answer;
    }, [options, rate])));
  }
});

await withSound(talk, async (page) => {
  for (const [name, audio] of Object.entries({ raw: { echoCancellation: false, noiseSuppression: false }, 'ec true': { echoCancellation: true, noiseSuppression: true }, 'ec remote-only': { echoCancellation: 'remote-only', noiseSuppression: true }, 'ec all': { echoCancellation: 'all', noiseSuppression: true }, 'ec all again': { echoCancellation: 'all', noiseSuppression: true }, 'ec all, no noise suppression': { echoCancellation: 'all', noiseSuppression: false } })) {
    console.log('getUserMedia', name.padEnd(30), JSON.stringify(await page.evaluate(async (audio) => {
      const began = performance.now();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...audio, autoGainControl: false, channelCount: 1 } });
        const ms = Math.round(performance.now() - began); const { echoCancellation, sampleRate } = stream.getAudioTracks()[0].getSettings(); const can = stream.getAudioTracks()[0].getCapabilities?.().echoCancellation;
        stream.getTracks().forEach((track) => track.stop()); return { ms, echoCancellation, sampleRate, can };
      } catch (error) { return { ms: Math.round(performance.now() - began), error: `${error.name}: ${error.message}` }; }
    }, audio)));
  }
});

for (const [mode, samples] of [['claps', two], ['speech', talk], ['speech', talk]]) {
  console.log(`ears ${mode}:`, JSON.stringify(await withSound(samples, (page) => page.evaluate(async (mode) => {
    const events = []; const began = performance.now(); let top = 0; const note = (text) => events.push(`${Math.round(performance.now() - began)} ${text}`);
    for (const [object, name] of [[navigator.mediaDevices, 'getUserMedia'], [AudioWorklet.prototype, 'addModule'], [AudioContext.prototype, 'resume']]) { const original = object[name]; object[name] = async function timed(...args) { const from = performance.now(); try { return await original.apply(this, args); } finally { note(`${name} took ${Math.round(performance.now() - from)}`); } }; }
    const { Ears } = await import('/js/ears.js');
    const ears = new Ears({ onEvent: (event) => { if (event.type === 'level') top = Math.max(top, event.level); else note(JSON.stringify(event)); }, onChange: () => note(`on=${ears.on} ${ears.label} ${ears.problem}`) });
    await ears.use(mode); if (mode === 'speech') ears.tell('quiet');
    await new Promise((done) => setTimeout(done, 6000));
    return { events, top };
  }, mode))));
}
server.close();
process.exit(0);
