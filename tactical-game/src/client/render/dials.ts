import type { Village } from '../../shared/village.ts';

/** Pictures of the instruments: signs of the switches, face of the dials, small displays. Generic signs drawn for this project, not copied from a standard or a maker. */

type Draw = string | { d: string; fill?: boolean; w?: number };
/** In a square of 24 units, y downwards. A plain string is a line, a text starts with '='. */
const SIGN: Readonly<Record<string, readonly Draw[]>> = {
  hazard: [{ d: 'M12 3.4 21.6 20.2H2.4Z', w: 1.9 }, { d: 'M12 9.4 16.4 17.2H7.6Z', w: 1.5 }],
  defrost: [{ d: 'M2.8 18.2C3.9 12.6 4.8 9.4 6 6.6 9.8 5 14.2 5 18 6.6c1.2 2.8 2.1 6 3.2 11.6', w: 1.7 }, wave(7.6, 20, 9.6), wave(12, 20, 9.2), wave(16.4, 20, 9.6)],
  rear: [{ d: 'M4.4 5h15.2a1.6 1.6 0 0 1 1.6 1.6v8.8a1.6 1.6 0 0 1-1.6 1.6H4.4a1.6 1.6 0 0 1-1.6-1.6V6.600a1.6 1.6 0 0 1 1.6-1.600z', w: 1.7 }, wave(7.6, 20.6, 8.2), wave(12, 20.6, 8.2), wave(16.4, 20.6, 8.2)],
  ac: ['=A/C'],
  recirc: [{ d: 'M2.4 16.4v-3.300l3-1 3.400-4.700h6.600l4 4.500 2.400 1v3.500h-2', w: 1.6 }, { d: 'M8.300 16.400h6.800', w: 1.6 }, { d: 'M6.300 14.700a1.800 1.800 0 1 0 .010 0zM17.300 14.700a1.800 1.800 0 1 0 .010 0z', w: 1.4 }, { d: 'M14.200 9.600a2.600 2.600 0 1 0 .800 2.300', w: 1.2 }, { d: 'M14.800 8.200v2.300h-2.300z', fill: true }],
  fan: [0, 90, 180, 270].map((a) => ({ d: turned('M12 12C10.200 9.200 10.500 4.300 14 3.500c2.900-.5 3 3 1.100 5C13.900 9.800 12.900 10.800 12 12z', a), fill: true })),
  auto: ['=AUTO'],
  volume: [{ d: 'M3.6 9.400h3.700l5-4.200v13.600l-5-4.200H3.600z', fill: true }, 'M15.200 9a4.300 4.300 0 0 1 0 6', 'M17.900 6.600a7.700 7.700 0 0 1 0 10.800'],
  power: [{ d: 'M7.600 6.300a7.500 7.500 0 1 0 8.800 0', w: 2 }, { d: 'M12 3v8.400', w: 2 }],
  lights: [{ d: 'M12.200 5.600c5 .2 8.600 2.700 8.600 6.400s-3.600 6.200-8.600 6.400c1.300-4.200 1.300-8.600 0-12.800z', w: 1.7 }, 'M3 7.200h6.600M3 10.400h7M3 13.600h7M3 16.800h6.600'],
  start: ['=START', '=STOP', '=ENGINE'],
  P: ['=P'], R: ['=R'], N: ['=N'], D: ['=D'], '2H': ['=2H'], '4H': ['=4H'], '4L': ['=4L'],
  brake: [{ d: 'M12 5.700a6.300 6.300 0 1 0 .010 0z', w: 1.6 }, 'M4.300 5.400a10 10 0 0 0 0 13.200', 'M19.700 5.400a10 10 0 0 1 0 13.200', { d: 'M10.300 15.600V8.700h2.300a2 2 0 0 1 0 4.100h-2.300', w: 1.6 }],
  window: [{ d: 'M3.400 19.500V11.600L9.800 4.800h10.800v14.700z', w: 1.7 }, { d: 'M12.800 7.600l2.700 3.300h-5.400zM12.800 16.900l2.700-3.300h-5.400z', fill: true }],
  lock: [{ d: 'M5.800 11h12.400v8.800H5.800z', fill: true }, { d: 'M8.200 11V8a3.800 3.800 0 0 1 7.600 0v3', w: 1.9 }],
  unlock: [{ d: 'M5.800 11h12.400v8.800H5.800z', fill: true }, { d: 'M8.200 11V6.400a3.800 3.800 0 0 1 7.300-1.500', w: 1.9 }],
  horn: [{ d: 'M3 10.200h7.200c4 0 6.800-1.700 9.800-4.600v12.800c-3-2.900-5.800-4.600-9.800-4.600H3', w: 1.7 }, 'M7.800 13.900v2.300c0 2.400 5.400 2.400 5.400 0v-2'],
  plus: [{ d: 'M12 5v14M5 12h14', w: 2.2 }], minus: [{ d: 'M5 12h14', w: 2.2 }],
  next: [{ d: 'M5 5.800 12.400 12 5 18.200zM12.600 5.800 20 12l-7.400 6.200z', fill: true }], back: [{ d: 'M19 5.800 11.600 12l7.400 6.200zM11.400 5.800 4 12l7.400 6.200z', fill: true }],
  ok: ['=OK'],
  cruise: [{ d: 'M5.400 18.400a8.800 8.800 0 1 1 13.200 0', w: 1.7 }, { d: 'M12 13.600l4-4.800', w: 1.9 }, { d: 'M12 12a1.700 1.700 0 1 0 .010 0z', fill: true }, 'M6.300 12.400H8M9.300 7.900l.8 1.300M17.700 12.400H16'],
  usb: [{ d: 'M12 20V5.600', w: 1.6 }, { d: 'M12 2.200l2.300 3.900H9.700zM12 18.200a2 2 0 1 0 .010 0zM7.400 8.600a1.700 1.700 0 1 0 .010 0zM14.900 7h3.300v3.300h-3.300z', fill: true }, 'M12 17.600 7.400 14.400v-3.200M12 15.200l4.600-3.200v-2.400'],
  lamp: [{ d: 'M9 17.400c0-2.300-3.100-3.700-3.100-7.500a6.100 6.100 0 0 1 12.200 0c0 3.800-3.100 5.200-3.100 7.500z', w: 1.7 }, 'M9.500 20.300h5'],
  seat: [{ d: 'M6.600 4.200 9.200 14.400h8', w: 2.6 }, { d: 'M8.600 18.800h8.800', w: 1.7 }, wave(13, 11.700, 4.200, false), wave(17, 11.700, 4.200, false)],
  left: [{ d: 'M2.600 12 11 4v4.600h10.400v6.800H11V20z', fill: true }], right: [{ d: 'M21.400 12 13 4v4.600H2.600v6.800H13V20z', fill: true }],
  low: [{ d: 'M12.200 5.600c5 .2 8.600 2.700 8.600 6.400s-3.600 6.200-8.600 6.400c1.300-4.200 1.300-8.600 0-12.800z', w: 1.7 }, 'M9.600 6.600 3 8.800M10 9.800 3 12.100M10 13l-7 2.300M9.600 16.200 3 18.400'],
  high: [{ d: 'M12.200 5.600c5 .2 8.600 2.700 8.600 6.400s-3.600 6.200-8.600 6.400c1.300-4.200 1.300-8.600 0-12.800z', w: 1.7 }, 'M3 7.200h6.600M3 10.400h7M3 13.600h7M3 16.800h6.600'],
  engine: [{ d: 'M5.400 10h2.200l2-2.200h2.200V5.900h-2.300M11.800 5.900h2.300M11.800 7.800h3.500l1.800 2.200h3.100v6.400h-2.200l-2.300 2.500H9.600l-2.200-2.500h-2z', w: 1.6 }, { d: 'M3 9.600v7.200M22 11.200v4', w: 1.6 }, 'M5.400 13.200H3'],
  battery: [{ d: 'M3 8.200h18v10.600H3z', w: 1.7 }, 'M6 8.200V5.800h3.400v2.400M14.600 8.200V5.800H18v2.400', 'M6.200 13.200h3.800M14 13.200h3.800M15.900 11.300v3.800'],
  oil: [{ d: 'M2.600 10.600l3.200-1.200 2.700 2.200h6.300l5.200-3.200-4.400 8.300H8.300v-4.400', w: 1.6 }, 'M10.600 11.600V9.200M8.800 9.200h3.700', { d: 'M21.300 12.600c1.200 1.700 1.100 2.900 0 2.900s-1.200-1.200 0-2.900z', fill: true }],
  belt: [{ d: 'M12 2.800a2.700 2.700 0 1 0 .010 0z', fill: true }, { d: 'M7.200 20.400v-6.900c0-2.700 2-4.200 4.800-4.200s4.800 1.500 4.800 4.200v6.900', w: 1.7 }, { d: 'M8 11.400 16.400 20', w: 2.300 }],
  door: [{ d: 'M8.600 3.200h6.800c1.100 2.200 1.400 5.200 1.400 8.800s-.3 6.600-1.400 8.800H8.600C7.500 18.600 7.200 15.600 7.200 12s.3-6.600 1.400-8.800z', w: 1.6 }, 'M7.300 9.600 2.600 14M16.700 9.600 21.400 14', 'M9.300 8.400h5.400'],
  parking: [{ d: 'M10.400 8.200c-3 .1-4.800 1.600-4.800 3.800s1.800 3.700 4.800 3.800zM13.600 8.200c3 .1 4.800 1.600 4.800 3.800s-1.800 3.700-4.800 3.800z', w: 1.5 }, 'M4.300 7.700 2 6.300M3.500 12H.900M4.300 16.300 2 17.700M19.700 7.700 22 6.300M20.500 12h2.600M19.700 16.300 22 17.700'],
  heat: [{ d: 'M12 3.600v9.400', w: 1.9 }, { d: 'M12 12.200a2.500 2.500 0 1 0 .010 0z', fill: true }, 'M13 4.200h3.200M13 7.200h3.200M13 10.200h3.200', 'M2.400 19.800c1.600-1.500 3.200-1.500 4.800 0s3.200 1.500 4.800 0 3.200-1.500 4.800 0 3.200 1.500 4.800 0'],
  fuel: [{ d: 'M4.800 20.200V5.200a1.200 1.200 0 0 1 1.200-1.200h6a1.200 1.200 0 0 1 1.200 1.200v15M3.200 20.200H14.800', w: 1.7 }, { d: 'M7 6.600h4v3.800H7z', w: 1.4 }, { d: 'M13.200 12.200h1.500c.9 0 1.300.5 1.300 1.300v2.700c0 2.100 3.100 2.100 3.100 0V8.800l-3-3', w: 1.5 }],
};

/** Arrow in the shape of warm air. */
function wave(x: number, y: number, h: number, head = true): Draw {
  const s = h / 4;
  return { d: `M${x} ${y}c-1.300-${s * 0.7} 1.300-${s * 1.3} 0-${s * 2}s1.300-${s * 1.3} 0-${s * 2}${head ? `M${x - 1.5} ${y - h + 0.9}L${x} ${y - h - 0.9}l1.500 1.800` : ''}`, w: 1.3 };
}
/** The same path turned round the middle of the square. Only for capital letters M, C, small c and z. */
function turned(d: string, deg: number): string {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return d.replace(/([MCcz])([^MCcz]*)/g, (_, k: string, a: string) => {
    const n = (a.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const o: string[] = [];
    const m = k === 'c' ? 0 : 12;
    for (let i = 0; i < n.length; i += 2) {
      const x = n[i]! - m;
      const y = n[i + 1]! - m;
      o.push(`${(x * c - y * s + m).toFixed(3)} ${(x * s + y * c + m).toFixed(3)}`);
    }
    return k + o.join(' ');
  });
}

export const FONT = '"IBM Plex Sans Hebrew", "Helvetica Neue", Arial, sans-serif';
type Ctx = CanvasRenderingContext2D;

export function sign(g: Ctx, name: string, cx: number, cy: number, size: number): void {
  const list = SIGN[name];
  if (!list) throw new Error(`no sign ${name}`);
  const text = list.filter((s): s is string => typeof s === 'string' && s.startsWith('='));
  g.save();
  g.translate(cx, cy);
  if (text.length) {
    const rows = text.length;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    text.forEach((t, i) => {
      const s = t.slice(1);
      let h = rows > 1 ? (i === 1 ? size * 0.34 : size * 0.22) : s.length < 2 ? size * 0.92 : s.length < 3 ? size * 0.72 : size * 0.46;
      g.font = `700 ${h}px ${FONT}`;
      const w = g.measureText(s).width;
      if (w > size * 0.96) g.font = `700 ${(h *= (size * 0.96) / w)}px ${FONT}`;
      g.fillText(s, 0, rows > 1 ? (i - 1) * size * 0.31 : size * 0.04);
    });
  } else {
    g.scale(size / 24, size / 24);
    g.translate(-12, -12);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const s of list) {
      const o = typeof s === 'string' ? { d: s } : s;
      const p = new Path2D(o.d);
      if ('fill' in o && o.fill) g.fill(p);
      else {
        g.lineWidth = ('w' in o && o.w) || 1.5;
        g.stroke(p);
      }
    }
  }
  g.restore();
}

function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: false })!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  return [c, g];
}

/** White signs on black, eight by eight cells, first cell at the upper left. */
export function signAtlas(names: readonly string[], cell: number): HTMLCanvasElement {
  const [c, g] = canvas(cell * 8, cell * 8);
  g.fillStyle = g.strokeStyle = '#fff';
  names.forEach((n, k) => sign(g, n, ((k % 8) + 0.5) * cell, (Math.floor(k / 8) + 0.5) * cell, cell * 0.88));
  return c;
}

/** Size of the picture of the instruments in metres. */
export const FACE = { w: 0.344, h: 0.1376 } as const;
/** The hood and the rim of the steering wheel hide the plate above y = .039 from the driver, so everything lies below that. */
/** Dials: middle and radius in metres from the middle of the plate, largest value, angle of the zero and of the largest value in degrees. */
export const DIAL = {
  rpm: { x: -0.0905, y: -0.0135, r: 0.0485, max: 6, a0: 222, a1: -42, red: 4.6 },
  speed: { x: 0.0905, y: -0.0135, r: 0.0485, max: 220, a0: 222, a1: -42 },
  heat: { x: -0.0905, y: -0.0395, r: 0.0165, max: 1, a0: 150, a1: 30 },
  fuel: { x: 0.0905, y: -0.0395, r: 0.0165, max: 1, a0: 150, a1: 30 },
} as const;
/** Warning lamps: place on the plate in metres and colour. Bit in the uniform = place in this list. */
export const LAMPS = [
  { n: 'left', x: -0.0275, y: 0.0315, c: 'green' }, { n: 'right', x: 0.0275, y: 0.0315, c: 'green' }, { n: 'high', x: 0.0085, y: 0.0315, c: 'blue' }, { n: 'low', x: -0.0085, y: 0.0315, c: 'green' },
  { n: 'parking', x: -0.0275, y: -0.0445, c: 'green' }, { n: 'brake', x: -0.0165, y: -0.0445, c: 'red' }, { n: 'door', x: -0.0055, y: -0.0445, c: 'red' }, { n: 'belt', x: 0.0055, y: -0.0445, c: 'red' },
  { n: 'engine', x: 0.0165, y: -0.0445, c: 'amber' }, { n: 'heat', x: 0.0275, y: -0.0445, c: 'red' }, { n: 'battery', x: -0.0055, y: -0.0555, c: 'red' }, { n: 'oil', x: 0.0055, y: -0.0555, c: 'red' },
] as const;
export type LampName = (typeof LAMPS)[number]['n'];

/** Red: white print, green: shapes of the warning lamps, blue: number of the lamp in its whole field. */
export function clusterFace(width: number): HTMLCanvasElement {
  const k = width / FACE.w;
  const [c, g] = canvas(width, Math.round(FACE.h * k));
  const X = (x: number): number => (x + FACE.w / 2) * k;
  const Y = (y: number): number => (FACE.h / 2 - y) * k;
  g.globalCompositeOperation = 'lighter';
  const white = '#f00';
  const at = (d: { x: number; y: number }, a: number, r: number): [number, number] => [X(d.x + Math.cos(a) * r), Y(d.y + Math.sin(a) * r)];
  const angle = (d: { a0: number; a1: number; max: number }, v: number): number => ((d.a0 + ((d.a1 - d.a0) * v) / d.max) * Math.PI) / 180;
  const tick = (d: { x: number; y: number }, a: number, r0: number, r1: number, w: number): void => {
    g.lineWidth = w * k;
    g.beginPath();
    g.moveTo(...at(d, a, r0));
    g.lineTo(...at(d, a, r1));
    g.stroke();
  };
  g.strokeStyle = g.fillStyle = white;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const [d, major, minor, size, label] of [[DIAL.rpm, 1, 0.25, 0.0092, 'x1000 r/min'], [DIAL.speed, 20, 5, 0.0061, 'km/h']] as const) {
    const n = Math.round(d.max / minor);
    for (let i = 0; i <= n; i++) {
      const v = i * minor;
      const a = angle(d, v);
      const big = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      const half = !big && Math.abs((v * 2) / major - Math.round((v * 2) / major)) < 1e-6;
      tick(d, a, d.r * (big ? 0.855 : half ? 0.895 : 0.925), d.r * 0.975, big ? 0.00115 : half ? 0.0007 : 0.00042);
      if (big) {
        g.font = `600 ${size * k}px ${FONT}`;
        const [x, y] = at(d, a, d.r * (d === DIAL.rpm ? 0.68 : 0.715));
        g.fillText(String(v), x, y + size * k * 0.04);
      }
    }
    g.font = `500 ${0.0036 * k}px ${FONT}`;
    g.fillText(label, X(d.x), Y(d.y + 0.0155));
    // Fine ring that carries the marks.
    g.lineWidth = 0.00035 * k;
    g.beginPath();
    g.arc(X(d.x), Y(d.y), d.r * 0.975 * k, (-d.a0 * Math.PI) / 180, (-d.a1 * Math.PI) / 180);
    g.stroke();
  }
  for (const [d, lo, hi, s] of [[DIAL.heat, 'C', 'H', 'heat'], [DIAL.fuel, 'E', 'F', 'fuel']] as const) {
    for (let i = 0; i <= 4; i++) tick(d, angle(d, i / 4), d.r * (i % 2 ? 0.86 : 0.78), d.r, i % 2 ? 0.0005 : 0.0009);
    g.lineWidth = 0.00035 * k;
    g.beginPath();
    g.arc(X(d.x), Y(d.y), d.r * k, (-d.a0 * Math.PI) / 180, (-d.a1 * Math.PI) / 180);
    g.stroke();
    g.font = `600 ${0.0038 * k}px ${FONT}`;
    g.fillText(lo, ...at(d, angle(d, -0.13), d.r * 0.93));
    g.fillText(hi, ...at(d, angle(d, 1.13), d.r * 0.93));
    sign(g, s, X(d.x), Y(d.y - 0.0098), 0.0082 * k);
  }
  LAMPS.forEach((l, i) => {
    const e = 0.0055 * k;
    g.fillStyle = `rgb(0,0,${(i + 1) * 16})`;
    g.fillRect(X(l.x) - e, Y(l.y) - e, e * 2, e * 2);
    g.fillStyle = g.strokeStyle = '#0f0';
    sign(g, l.n, X(l.x), Y(l.y), 0.0084 * k);
  });
  return c;
}

export type Gear = 'P' | 'R' | 'N' | 'D';
/** What the driver can read. Every value comes from the vehicle or the world. */
export interface Readings {
  /** km/h and revolutions per minute. */
  speed: number;
  rpm: number;
  gear: Gear;
  /** 0 cold, .5 normal, 1 boiling. */
  heat: number;
  fuel: number;
  lamps: Partial<Record<LampName, boolean>>;
  hour: number;
  /** Way since the engine was started and way of the vehicle in kilometres. */
  trip: number;
  total: number;
  /** Degrees from north to the right. */
  heading: number;
}
export const RESTING: Readonly<Readings> = { speed: 0, rpm: 0, gear: 'P', heat: 0.5, fuel: 0.72, lamps: {}, hour: 12, trip: 0, total: 48210, heading: 0 };

export function clock(hour: number): string {
  const m = Math.floor((((hour % 24) + 24) % 24) * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Display between the dials: gear, speed in figures, clock and distances. Drawn again only when one of them has changed. */
export class InfoPanel {
  readonly canvas: HTMLCanvasElement;
  private readonly g: Ctx;
  private last = '';
  constructor(size: number) {
    [this.canvas, this.g] = canvas(size, Math.round(size * 1.18));
  }
  /** True when the picture has changed. */
  draw(r: Readings): boolean {
    const speed = Math.round(Math.abs(r.speed));
    const key = [r.gear, speed, clock(r.hour), r.trip.toFixed(1), Math.floor(r.total)].join('|');
    if (key === this.last) return false;
    this.last = key;
    const { g } = this;
    const { width: w, height: h } = this.canvas;
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const text = (s: string, x: number, y: number, size: number, weight: number, color: string): void => {
      g.font = `${weight} ${size * w}px ${FONT}`;
      g.fillStyle = color;
      g.fillText(s, x * w, y * w);
    };
    text(clock(r.hour), 0.5, 0.085, 0.105, 500, '#c9d3d8');
    text(String(speed), 0.5, 0.36, 0.34, 600, '#ffffff');
    text('km/h', 0.5, 0.565, 0.085, 500, '#8fa0a8');
    (['P', 'R', 'N', 'D'] as const).forEach((s, i) => {
      const on = s === r.gear;
      if (on) {
        g.fillStyle = '#d8dee0';
        g.beginPath();
        g.roundRect((0.155 + i * 0.23 - 0.085) * w, 0.655 * w, 0.17 * w, 0.19 * w, 0.03 * w);
        g.fill();
      }
      text(s, 0.155 + i * 0.23, 0.756, 0.145, on ? 700 : 500, on ? '#0a0c0d' : '#6d7a80');
    });
    g.textAlign = 'left';
    text('TRIP', 0.06, 0.945, 0.07, 500, '#8fa0a8');
    text('ODO', 0.06, 1.065, 0.07, 500, '#8fa0a8');
    g.textAlign = 'right';
    text(`${r.trip.toFixed(1)} km`, 0.94, 0.945, 0.082, 500, '#dfe6e8');
    text(`${Math.floor(r.total)} km`, 0.94, 1.065, 0.082, 500, '#dfe6e8');
    return true;
  }
}

/** Part of the navigation display that lies above the map: clock, heading and scale. */
export class NavPanel {
  readonly canvas: HTMLCanvasElement;
  private readonly g: Ctx;
  private last = '';
  constructor(width: number) {
    [this.canvas, this.g] = canvas(width, Math.round((width * 0.136) / 0.252));
  }
  draw(r: Readings, view: number): boolean {
    const deg = ((Math.round(r.heading / 5) * 5) % 360 + 360) % 360;
    const key = `${clock(r.hour)}|${deg}|${view}`;
    if (key === this.last) return false;
    this.last = key;
    const { g } = this;
    const { width: w, height: h } = this.canvas;
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    const x0 = NAV_SPLIT * w;
    g.fillStyle = '#0d1316';
    g.fillRect(x0, 0, w - x0, h);
    g.fillStyle = '#2b373c';
    g.fillRect(x0, 0, Math.max(1, w * 0.002), h);
    const cx = (x0 + w) / 2;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const text = (s: string, x: number, y: number, size: number, weight: number, color: string): void => {
      g.font = `${weight} ${size * h}px ${FONT}`;
      g.fillStyle = color;
      g.fillText(s, x, y * h);
    };
    text(clock(r.hour), cx, 0.15, 0.155, 600, '#ffffff');
    // Compass rose that turns with the vehicle.
    const R = 0.225 * h;
    const cy = 0.565 * h;
    g.strokeStyle = '#51646c';
    g.lineWidth = 0.008 * h;
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.stroke();
    for (let i = 0; i < 24; i++) {
      const a = (i * 15 - deg - 90) * (Math.PI / 180);
      const big = i % 6 === 0;
      g.lineWidth = (big ? 0.012 : 0.006) * h;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      g.lineTo(cx + Math.cos(a) * R * (big ? 0.84 : 0.92), cy + Math.sin(a) * R * (big ? 0.84 : 0.92));
      g.stroke();
      if (big) text('NESW'[i / 6]!, cx + Math.cos(a) * R * 0.62, (cy + Math.sin(a) * R * 0.62) / h, 0.085, 700, i ? '#b9c6cb' : '#ff8a4c');
    }
    g.fillStyle = '#80e0ff';
    g.beginPath();
    g.moveTo(cx, cy - R * 0.3);
    g.lineTo(cx + R * 0.17, cy + R * 0.2);
    g.lineTo(cx, cy + R * 0.09);
    g.lineTo(cx - R * 0.17, cy + R * 0.2);
    g.fill();
    text(`${String(deg).padStart(3, '0')}°`, cx, 0.9, 0.105, 600, '#dfe6e8');
    // Scale bar, true to the map.
    const step = view > 160 ? 50 : 20;
    const len = (step / view) * h;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 0.01 * h;
    g.beginPath();
    g.moveTo(0.03 * w, 0.915 * h);
    g.lineTo(0.03 * w, 0.94 * h);
    g.lineTo(0.03 * w + len, 0.94 * h);
    g.lineTo(0.03 * w + len, 0.915 * h);
    g.stroke();
    g.textAlign = 'left';
    text(`${step} m`, 0.03 * w + len + 0.02 * h, 0.925, 0.075, 600, '#ffffff');
    return true;
  }
}
/** Share of the width of the display that shows the map. */
export const NAV_SPLIT = 0.64;

/** Plan of the village, north up, for the display: streets, yards and houses at their real places. half: metres from the middle to the edge. */
export function plan(v: Village, size: number, half: number): HTMLCanvasElement {
  const [c, g] = canvas(size, size);
  const k = size / (2 * half);
  const box = (r: { x0: number; z0: number; x1: number; z1: number }, pad = 0): [number, number, number, number] => [(r.x0 - pad + half) * k, (r.z0 - pad + half) * k, (r.x1 - r.x0 + pad * 2) * k, (r.z1 - r.z0 + pad * 2) * k];
  g.fillStyle = '#4a4432';
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#575040';
  g.fillRect(...box({ x0: -v.half, z0: -v.half, x1: v.half, z1: v.half }));
  for (const kind of ['dirt', 'asphalt'] as const) {
    g.fillStyle = kind === 'dirt' ? '#8b8068' : '#b9bcb8';
    for (const s of v.streets) if (s.kind === kind) g.fillRect(...box(s));
  }
  g.fillStyle = '#b9bcb8';
  g.fillRect(...box(v.square));
  g.fillStyle = '#2f2c22';
  for (const w of v.yardWalls) g.fillRect(...box(w, 0.1));
  for (const b of v.buildings) {
    g.fillStyle = '#17190f';
    g.fillRect(...box(b, 0.35));
    g.fillStyle = b.kind === 'open' ? '#a08a5e' : b.kind === 'shell' ? '#5b5548' : '#7c7258';
    g.fillRect(...box(b, -0.25));
  }
  return c;
}
