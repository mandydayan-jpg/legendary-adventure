import { clamp, lerp } from '../shared/math.ts';
import { deafened, engineMix, REVS, SOUND_M_S, wallEcho } from './hear.ts';
import type { Loader } from './render/assets.ts';

export const gainOf = (db: number): number => 10 ** (db / 20);

/** One recording, ready to be played. */
export interface Take {
  buffer: AudioBuffer;
  /** Seconds in the buffer at which it begins, and how long it is. */
  start: number;
  sec: number;
  /** Its own loudness, dB. */
  loud: number;
  loop: boolean;
}
interface PackMeta {
  rate: number;
  click: number;
  revs: number[];
  sounds: Record<string, [loud: number, sec: number, loop?: 1]>;
}
/** Decoders put a silence of their own in front. The click in the first tenth of a second shows where the sound begins, see tools/sounds.py. */
export function startOf(x: Float32Array, rate: number, click: number): number {
  const n = Math.min(x.length, Math.round(rate * 0.12));
  for (let i = 0; i < n; i++) if (Math.abs(x[i]!) > 0.45) return i / rate + click;
  return 0;
}

/** All sounds of the pack. */
export class Bank {
  /** By their full names: "door_open.1", "road". */
  readonly all = new Map<string, Take>();
  /** Why sounds are missing. */
  problem = '';
  private readonly takes = new Map<string, Take[]>();
  private readonly last = new Map<string, number>();

  /** The browser decodes in the background. rate: fewer samples per second save memory. */
  async load(loader: Loader, rate: number): Promise<void> {
    const { meta, files } = await loader.blobs<PackMeta>('sounds.bin');
    if (typeof OfflineAudioContext === 'undefined') {
      this.problem = 'הדפדפן לא מנגן קול';
      return;
    }
    const decoder = new OfflineAudioContext(1, 1, rate);
    await Promise.all(files.map(async ({ name, data }) => {
      const [loud, sec, loop] = meta.sounds[name]!;
      try {
        const buffer = await decoder.decodeAudioData(data.slice().buffer);
        this.all.set(name, { buffer, start: startOf(buffer.getChannelData(0), buffer.sampleRate, meta.click), sec, loud, loop: loop === 1 });
      } catch (err) {
        this.problem = `${name}: ${String(err)}`;
      }
    }));
    for (const { name } of files) {
      const take = this.all.get(name);
      if (!take) continue;
      const group = name.split('.')[0]!;
      this.takes.set(group, [...(this.takes.get(group) ?? []), take]);
    }
  }
  /** One of the recordings of this sound, never the same twice in a row. */
  pick(name: string): Take | null {
    const list = this.takes.get(name);
    if (!list) return null;
    const before = this.last.get(name) ?? -1;
    let i = Math.floor(Math.random() * list.length);
    if (i === before) i = (i + 1) % list.length;
    this.last.set(name, i);
    return list[i]!;
  }
}

const GIVEN = new WeakMap<AudioParam, number>();
/** Moves a value softly. Only real changes are passed on, because every call stays in the list of the parameter. */
export function glide(p: AudioParam, v: number, now: number, sec: number): void {
  const w = GIVEN.get(p);
  if (w !== undefined && Math.abs(w - v) <= Math.abs(v) * 0.005 + 1e-5) return;
  GIVEN.set(p, v);
  p.setTargetAtTime(v, now, sec);
}

/** The mixing desk: groups of sounds, the glass of a cabin, the ears of the player, and a limiter at the end. */
export class Desk {
  readonly ctx: AudioContext;
  /** Outside, the player's own weapon and hands, the vehicle around the player. quiet: goes into the background while something loud is heard. */
  readonly world: GainNode;
  readonly worldQuiet: GainNode;
  readonly own: GainNode;
  readonly ownQuiet: GainNode;
  readonly car: GainNode;
  /** Wind and rain. */
  readonly air: GainNode;
  /** What is put in here comes back from the walls around. */
  readonly echo: GainNode;
  private readonly glass: BiquadFilterNode;
  private readonly glassGain: GainNode;
  private readonly ears: BiquadFilterNode;
  private readonly earsGain: GainNode;
  private readonly ring: GainNode;
  private readonly hold: GainNode;
  private readonly level: GainNode;
  private readonly back: AudioParam[];
  private hushed = { db: 0, until: 0 };

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    const gain = (v = 1): GainNode => new GainNode(ctx, { gain: v });
    const low = (): BiquadFilterNode => new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 21000, Q: 0.4 });
    const chain = (...n: AudioNode[]): void => n.forEach((q, i) => i && n[i - 1]!.connect(q));
    const mix = gain();
    this.world = gain();
    this.worldQuiet = gain();
    this.own = gain();
    this.ownQuiet = gain();
    this.car = gain();
    this.air = gain();
    this.echo = gain();
    this.glass = low();
    this.glassGain = gain();
    this.ears = low();
    this.earsGain = gain();
    this.hold = gain();
    this.level = gain(0);
    chain(this.worldQuiet, this.world, this.glass, this.glassGain, mix);
    chain(this.air, this.glass);
    chain(this.ownQuiet, this.own, mix);
    chain(this.car, mix);
    // Nothing gets louder than the device can play. A compressor makes everything louder by a fixed rule of its own, and that is taken back.
    const limit = new DynamicsCompressorNode(ctx, { threshold: -1.5, knee: 0, ratio: 20, attack: 0.001, release: 0.14 });
    const soft = new WaveShaperNode(ctx, { curve: CURVE });
    chain(mix, this.ears, this.earsGain, this.hold, limit, gain(gainOf(-(1.5 - 1.5 / 20) * 0.6) / 2), soft, this.level, ctx.destination);
    // The ringing after a blast: two tones close together that waver a little.
    this.ring = gain(0);
    for (const [hz, v] of [[3470, 0.7], [3491, 0.5], [6230, 0.18]] as const) {
      const o = new OscillatorNode(ctx, { frequency: hz });
      chain(o, gain(v), this.ring);
      o.start();
    }
    chain(this.ring, this.hold);
    this.back = [this.worldQuiet.gain, this.ownQuiet.gain, this.car.gain, this.air.gain];
  }
  /** As the slider goes. The ear hears steps of the same factor as equally large. */
  volume(v: number): void {
    glide(this.level.gain, v * v, this.ctx.currentTime, 0.04);
  }
  /** Behind the menu nothing is heard. */
  pause(on: boolean): void {
    glide(this.hold.gain, on ? 0 : 1, this.ctx.currentTime, on ? 0.05 : 0.12);
  }
  /** Something loud: everything quiet steps back by some dB, for a while, and returns. */
  hush(db: number, sec: number, back: number): void {
    const now = this.ctx.currentTime;
    if (now < this.hushed.until && db < this.hushed.db) return;
    this.hushed = { db, until: now + sec };
    for (const p of this.back) {
      p.cancelScheduledValues(now);
      p.setTargetAtTime(gainOf(-db), now, 0.006);
      p.setTargetAtTime(1, now + sec, back);
    }
  }
  /** shut: 1 = in a vehicle with closed doors. deaf: 1 = the first moment after a blast close by. */
  listen(shut: number, deaf: number): void {
    const now = this.ctx.currentTime;
    glide(this.glass.frequency, 21000 * (1150 / 21000) ** shut, now, 0.03);
    glide(this.glassGain.gain, gainOf(-9 * shut), now, 0.03);
    const { cut, db, ring } = deafened(deaf);
    glide(this.ears.frequency, cut, now, 0.03);
    glide(this.earsGain.gain, gainOf(db), now, 0.03);
    glide(this.ring.gain, ring, now, 0.05);
  }
}
/** Straight up to 0.8, then rounder and rounder up to 0.98. It covers twice the range of the device. */
const CURVE = Float32Array.from({ length: 2049 }, (_, i) => {
  const x = (i / 1024 - 1) * 2;
  const a = Math.abs(x);
  return Math.sign(x) * (a < 0.8 ? a : 0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
});

/** Where in the world a sound comes from. */
export function placer(ctx: AudioContext, hrtf: boolean): PannerNode {
  // The distance is worked out in hear.ts.
  return new PannerNode(ctx, { panningModel: hrtf ? 'HRTF' : 'equalpower', distanceModel: 'linear', refDistance: 1, maxDistance: 10000, rolloffFactor: 0 });
}
export function put(p: PannerNode, x: number, y: number, z: number): void {
  p.positionX.value = x;
  p.positionY.value = y;
  p.positionZ.value = z;
}

// ---------------------------------------------------------------- walls
const WAYS = 8;
/** Distance to something solid from a place in a direction. */
export type Ray = (dx: number, dy: number, dz: number, most: number) => number;

/** The place around the player as it is heard. Rays measure how far the walls are: single walls send sounds back after the time that they need there and back, many walls together make a street or a room. */
export class Space {
  /** 0 = under the open sky, 1 = in a room. */
  inside = 0;
  /** 0 = open sand, 1 = walls on all sides. */
  walls = 0;
  readonly far = new Float32Array(WAYS).fill(200);
  private readonly up = new Float32Array(3).fill(99);
  private readonly taps: { way: number; delay: DelayNode; gain: GainNode; pan: StereoPannerNode; d: number; wait: number }[] = [];
  private readonly room: GainNode;
  private readonly street: GainNode;
  private turn = 0;

  constructor(desk: Desk, rich: boolean) {
    const { ctx } = desk;
    const step = rich ? 1 : 2;
    for (let way = 0; way < WAYS; way += step) {
      const delay = new DelayNode(ctx, { maxDelayTime: 0.8, delayTime: 0.3 });
      const low = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 3800, Q: 0.3 });
      const gain = new GainNode(ctx, { gain: 0 });
      const pan = new StereoPannerNode(ctx);
      desk.echo.connect(delay).connect(low).connect(gain).connect(pan).connect(desk.world);
      this.taps.push({ way, delay, gain, pan, d: 200, wait: 0 });
    }
    // Between two walls it goes back and forth.
    const n = this.taps.length;
    this.taps.forEach((t, i) => t.gain.connect(new GainNode(ctx, { gain: 0.42 })).connect(this.taps[(i + n / 2) % n]!.delay));
    const wide = (sec: number, first: number, dark: number, seed: number): GainNode => {
      const out = new GainNode(ctx, { gain: 0 });
      desk.echo.connect(new ConvolverNode(ctx, { buffer: answer(ctx, sec, first, dark, seed, rich ? 2 : 1), disableNormalization: true })).connect(out).connect(desk.world);
      return out;
    };
    this.room = wide(0.5, 0.004, 4200, 3);
    this.street = wide(rich ? 1.5 : 0.9, 0.03, 2600, 7);
  }

  /** Sends out a few rays. All together they go round several times per second. */
  probe(ray: Ray): void {
    const { far, up } = this;
    for (let n = 0; n < 3; n++) {
      const i = this.turn++ % (WAYS + up.length);
      if (i < WAYS) {
        const a = (i / WAYS) * 2 * Math.PI;
        far[i] = ray(Math.sin(a), 0, -Math.cos(a), 120);
      } else {
        const k = i - WAYS;
        up[k] = k ? ray(k === 1 ? 0.5 : -0.5, 0.75, k === 1 ? 0.433 : -0.433, 30) : ray(0, 1, 0, 30);
      }
    }
  }
  /** yaw: where the player looks. */
  update(dt: number, now: number, yaw: number): void {
    const near = (d: number): number => (d < 5.5 ? 1 : 0);
    const roof = (near(this.up[0]!) * 2 + near(this.up[1]!) + near(this.up[2]!)) / 4;
    const soft = 1 - Math.exp(-dt / 0.2);
    this.inside += ((roof > 0.7 ? 1 : 0) - this.inside) * soft;
    this.walls += (this.far.reduce((a, d) => a + clamp(1 - d / 45, 0, 1), 0) / WAYS - this.walls) * soft;
    glide(this.room.gain, 0.36 * this.inside, now, 0.05);
    glide(this.street.gain, 0.3 * (1 - this.inside) * Math.min(1, this.walls * 1.5) ** 0.7, now, 0.1);
    for (const t of this.taps) {
      const d = this.far[t.way]!;
      if (t.wait > 0) {
        t.wait -= dt;
        if (t.wait > 0) continue;
        // Silent by now: the echo of the new wall may take the place of the old one.
        t.d = d;
        t.delay.delayTime.setTargetAtTime(Math.min(0.79, (2 * d) / SOUND_M_S), now, 0.0005);
        GIVEN.delete(t.gain.gain);
      }
      if (Math.abs(d - t.d) > 3) {
        t.wait = 0.09;
        glide(t.gain.gain, 0, now, 0.015);
        continue;
      }
      if (Math.abs(d - t.d) > 0.02) {
        t.d = d;
        t.delay.delayTime.setTargetAtTime(Math.min(0.79, (2 * d) / SOUND_M_S), now, 0.15);
      }
      glide(t.gain.gain, wallEcho(d) * (1 - 0.7 * this.inside) * (this.taps.length < WAYS ? 1.4 : 1), now, 0.05);
      glide(t.pan.pan, Math.sin((t.way / WAYS) * 2 * Math.PI + yaw) * 0.85, now, 0.02);
    }
  }
}
/** What a place answers to a clap: single echoes at first, then more and more that get duller and die away. sec: until they are 60 dB quieter. */
function answer(ctx: AudioContext, sec: number, first: number, dark: number, seed: number, channels: number): AudioBuffer {
  const { sampleRate: rate } = ctx;
  const b = ctx.createBuffer(channels, Math.round(sec * rate), rate);
  let s = seed * 7919 + 1;
  const random = (): number => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let c = 0; c < channels; c++) {
    const x = b.getChannelData(c);
    let low = 0;
    let sum = 0;
    for (let i = Math.round(first * rate); i < x.length; i++) {
      const t = i / rate;
      const many = Math.min(1, 0.004 + (t / 0.12) ** 2);
      const hit = random() < many ? (random() - 0.5) / Math.sqrt(many) : 0;
      const k = 1 - Math.exp((-2 * Math.PI * dark * Math.exp((-1.6 * t) / sec)) / rate);
      low += (hit - low) * k;
      x[i] = low * Math.exp((-6.9 * t) / sec);
      sum += x[i]! ** 2;
    }
    const one = 1 / Math.sqrt(sum);
    for (let i = 0; i < x.length; i++) x[i]! *= one;
  }
  return b;
}

// ---------------------------------------------------------------- lasting sounds
/** Something that sounds on and on: wind, fire, tyres. */
export class Hum {
  private readonly take: Take;
  private readonly src: AudioBufferSourceNode;
  private readonly low: BiquadFilterNode;
  private readonly out: GainNode;
  private readonly spot: PannerNode | null;
  private readonly side: StereoPannerNode | null;

  /** pan: a side for sounds without a place, null = it has a place in the world. */
  constructor(ctx: AudioContext, take: Take, to: AudioNode, pan: number | null, hrtf: boolean) {
    this.take = take;
    this.src = new AudioBufferSourceNode(ctx, { buffer: take.buffer, loop: true, loopStart: take.start, loopEnd: take.start + take.sec });
    this.low = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 21000, Q: 0.4 });
    this.out = new GainNode(ctx, { gain: 0 });
    this.spot = pan === null ? placer(ctx, hrtf) : null;
    this.side = pan === null ? null : new StereoPannerNode(ctx, { pan });
    this.src.connect(this.low).connect(this.out).connect((this.spot ?? this.side)!).connect(to);
    // Two of the same never run in step.
    this.src.start(0, take.start + Math.random() * take.sec * 0.98);
  }
  set(now: number, db: number, rate = 1, cut = 21000, at: readonly [number, number, number] | null = null, sec = 0.05): void {
    glide(this.out.gain, db < -75 ? 0 : gainOf(db - this.take.loud), now, sec);
    glide(this.src.playbackRate, rate, now, 0.05);
    glide(this.low.frequency, cut, now, 0.05);
    if (this.spot && at) put(this.spot, ...at);
  }
  stop(now: number, sec = 0.15): void {
    glide(this.out.gain, 0, now, sec / 3);
    this.src.stop(now + sec * 1.5);
    this.src.onended = () => (this.spot ?? this.side)!.disconnect();
  }
}

/** A running engine. Fourteen loops, each at its own speed of the engine with full load or none, start at the same firing and turn at the same speed: whatever is mixed from them stays in step. */
export class Motor {
  private readonly parts: { src: AudioBufferSourceNode; gain: GainNode; loud: number; rev: number }[] = [];
  private readonly low: BiquadFilterNode;
  private readonly boom: BiquadFilterNode;
  private readonly spot: PannerNode;
  private readonly mix = new Float32Array(REVS.length * 2);
  private to: AudioNode;

  constructor(ctx: AudioContext, bank: Bank, to: AudioNode, rpm: number, hrtf: boolean) {
    this.low = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 9000, Q: 0.5 });
    this.boom = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 92, Q: 0.9, gain: 0 });
    this.spot = placer(ctx, hrtf);
    this.low.connect(this.boom).connect(this.spot).connect(to);
    this.to = to;
    const at = ctx.currentTime + 0.03;
    for (const name of ['on', 'off'])
      REVS.forEach((rev, i) => {
        const take = bank.all.get(`${name}${i}`);
        if (!take) return;
        const src = new AudioBufferSourceNode(ctx, { buffer: take.buffer, loop: true, loopStart: take.start, loopEnd: take.start + take.sec, playbackRate: rpm / rev });
        const gain = new GainNode(ctx, { gain: 0 });
        src.connect(gain).connect(this.low);
        src.start(at, take.start);
        this.parts.push({ src, gain, loud: take.loud, rev });
      });
  }
  /** db: loudness at the ear. shut: 1 = heard through the walls of the cabin. */
  set(now: number, rpm: number, load: number, db: number, shut: number, to: AudioNode, x: number, y: number, z: number, cut = 9000): void {
    if (this.to !== to) {
      this.spot.disconnect();
      this.spot.connect(to);
      this.to = to;
    }
    engineMix(rpm, load, this.mix);
    this.parts.forEach((p, i) => {
      // Not through glide(): all of them have to get exactly the same changes at the same moment.
      p.src.playbackRate.setTargetAtTime(rpm / p.rev, now, 0.03);
      const share = this.mix[i]!;
      glide(p.gain.gain, share < 0.002 || db < -75 ? 0 : share * gainOf(db - p.loud), now, 0.03);
    });
    glide(this.low.frequency, lerp(cut, 1500, shut), now, 0.04);
    glide(this.boom.gain, 6 * shut, now, 0.04);
    put(this.spot, x, y, z);
  }
  stop(now: number, sec = 0.05): void {
    for (const p of this.parts) {
      glide(p.gain.gain, 0, now, sec / 3);
      p.src.stop(now + sec * 1.6);
    }
    this.parts[0]!.src.onended = () => this.spot.disconnect();
  }
}
