/** Two bone arm with limited joints. Same solution as tools/ik.py, which places the hands on the weapons; tests/ik.test.ts compares both. */
import type { Vector3 } from 'three';

export type Range = readonly [number, number];
/** Usual range of motion in degrees. elbow: 0 = straight. flex: + towards the palm. side: + towards the thumb. roll: + palm up, - palm down, 0 = thumb up. */
export const LIMITS: Readonly<Record<'elbow' | 'flex' | 'side' | 'roll', Range>> = { elbow: [5, 140], flex: [-60, 65], side: [-40, 25], roll: [-80, 85] };
export const REACH = 0.985;
/** How far the elbow may swing out from hanging straight down. The arm in front of the chest can also go inwards, under the weapon. */
export const SWING: Readonly<Record<'R' | 'L', Range>> = { R: [-5, 95], L: [-35, 80] };
const DEG = 180 / Math.PI;
/** Share of its length up to which an arm reaches that stays bent by at least so many degrees at the elbow. */
export const reachOf = (up: number, fore: number, bend: number): number => Math.sqrt(up * up + fore * fore + 2 * up * fore * Math.cos(bend / DEG)) / (up + fore);

/** Swing of the elbow in degrees, 0 = straight down, + = outwards, that points it at a fixed place in space, its pole target. */
export function swingTo(S: Vector3, W: Vector3, pole: Vector3, left: boolean): number {
  const dx = W.x - S.x;
  const dy = W.y - S.y;
  const dz = W.z - S.z;
  const l = 1 / Math.max(Math.hypot(dx, dy, dz), 1e-9);
  const [ux, uy, uz] = [dx * l, dy * l, dz * l];
  // The same two directions across the line from the shoulder to the wrist as in ArmIk.solve.
  const m = 1 / Math.max(Math.hypot(ux * uy, uy * uy - 1, uz * uy), 1e-9);
  const [ax, ay, az] = [ux * uy * m, (uy * uy - 1) * m, uz * uy * m];
  let [bx, by, bz] = [uy * az - uz * ay, uz * ax - ux * az, ux * ay - uy * ax];
  if (bx * (left ? -1 : 1) < 0) [bx, by, bz] = [-bx, -by, -bz];
  const [px, py, pz] = [pole.x - S.x, pole.y - S.y, pole.z - S.z];
  return Math.atan2(px * bx + py * by + pz * bz, px * ax + py * ay + pz * az) * DEG;
}
const load = (v: number, [lo, hi]: Range): number => (v / (v > 0 ? hi : -lo)) ** 4;

/** Result of one solution, reused from frame to frame. Lengths in metres, angles in degrees. */
export class ArmIk {
  ex = 0;
  ey = 0;
  ez = 0;
  sx = 0;
  sy = 0;
  sz = 0;
  elbow = 0;
  flex = 0;
  side = 0;
  roll = 0;
  swivel = 0;
  /** Distance the shoulder had to come forward because the hand was out of reach. */
  miss = 0;
  strain = 0;

  /** Worst joint beyond its limits, in degrees. */
  get over(): number {
    let w = 0;
    for (const k of ['elbow', 'flex', 'side', 'roll'] as const) w = Math.max(w, LIMITS[k][0] - this[k], this[k] - LIMITS[k][1]);
    return w;
  }

  /**
   * S, W: shoulder and wrist. d, s, n: hand axis from the wrist to the knuckles, thumb side and palm. prefer: wanted swing of the elbow, 0 = straight down.
   * reach: share of its length up to which the arm stretches before the shoulder comes forward.
   */
  solve(S: Vector3, W: Vector3, d: Vector3, s: Vector3, n: Vector3, up: number, fore: number, left: boolean, prefer: number, swing: Range = SWING[left ? 'L' : 'R'], reach = REACH): this {
    let { x: sx, y: sy, z: sz } = S;
    let dx = W.x - sx;
    let dy = W.y - sy;
    let dz = W.z - sz;
    let r = Math.hypot(dx, dy, dz);
    this.miss = Math.max(0, r - (up + fore) * reach);
    if (this.miss > 0) {
      const k = this.miss / r;
      sx += dx * k;
      sy += dy * k;
      sz += dz * k;
      dx = W.x - sx;
      dy = W.y - sy;
      dz = W.z - sz;
      r = Math.hypot(dx, dy, dz);
    }
    this.sx = sx;
    this.sy = sy;
    this.sz = sz;
    r = Math.max(r, Math.abs(up - fore) + 0.02);
    const l = 1 / Math.max(Math.hypot(dx, dy, dz), 1e-9);
    const ux = dx * l;
    const uy = dy * l;
    const uz = dz * l;
    const a = (up * up - fore * fore + r * r) / (2 * r);
    const h = Math.sqrt(Math.max(0, up * up - a * a));
    // e1 = straight down across the line from the shoulder to the wrist, e2 = away from the body.
    let e1x = ux * uy;
    let e1y = uy * uy - 1;
    let e1z = uz * uy;
    const m = 1 / Math.max(Math.hypot(e1x, e1y, e1z), 1e-9);
    e1x *= m;
    e1y *= m;
    e1z *= m;
    let e2x = uy * e1z - uz * e1y;
    let e2y = uz * e1x - ux * e1z;
    let e2z = ux * e1y - uy * e1x;
    if (e2x * (left ? -1 : 1) < 0) {
      e2x = -e2x;
      e2y = -e2y;
      e2z = -e2z;
    }
    const at = (g: number): number => {
      const c = Math.cos(g / DEG) * h;
      const q = Math.sin(g / DEG) * h;
      const ex = (this.ex = sx + ux * a + e1x * c + e2x * q);
      const ey = (this.ey = sy + uy * a + e1y * c + e2y * q);
      const ez = (this.ez = sz + uz * a + e1z * c + e2z * q);
      let fx = W.x - ex;
      let fy = W.y - ey;
      let fz = W.z - ez;
      const fl = 1 / Math.max(Math.hypot(fx, fy, fz), 1e-9);
      fx *= fl;
      fy *= fl;
      fz *= fl;
      let ax = sx - ex;
      let ay = sy - ey;
      let az = sz - ez;
      const al = 1 / Math.max(Math.hypot(ax, ay, az), 1e-9);
      ax *= al;
      ay *= al;
      az *= al;
      const af = ax * fx + ay * fy + az * fz;
      const sf = s.x * fx + s.y * fy + s.z * fz;
      // Both across the forearm: towards the shoulder and towards the thumb. Their lengths do not matter for the angle between them.
      const px = ax - fx * af;
      const py = ay - fy * af;
      const pz = az - fz * af;
      const tx = s.x - fx * sf;
      const ty = s.y - fy * sf;
      const tz = s.z - fz * sf;
      const cr = (py * tz - pz * ty) * fx + (pz * tx - px * tz) * fy + (px * ty - py * tx) * fz;
      this.elbow = Math.acos(Math.max(-1, Math.min(1, -af))) * DEG;
      this.flex = Math.atan2(-(fx * n.x + fy * n.y + fz * n.z), fx * d.x + fy * d.y + fz * d.z) * DEG;
      this.side = Math.asin(Math.max(-1, Math.min(1, -sf))) * DEG;
      this.roll = Math.atan2(cr, px * tx + py * ty + pz * tz) * (left ? -DEG : DEG);
      this.swivel = g;
      return load(this.flex, LIMITS.flex) + load(this.side, LIMITS.side) + load(this.roll, LIMITS.roll) + ((g - prefer) / 75) ** 2 * 0.35;
    };
    let best = 0;
    let cost = Infinity;
    let [lo, hi] = swing;
    let w = 0;
    for (let round = 0, k = 13; round < 4; round++, k = 5) {
      w = (hi - lo) / (k - 1);
      for (let i = 0; i < k; i++) {
        const g = lo + w * i;
        const c = at(g);
        if (c < cost) {
          cost = c;
          best = g;
        }
      }
      if (round < 3) {
        lo = Math.max(swing[0], best - w);
        hi = Math.min(swing[1], best + w);
      }
    }
    // The bottom of the parabola through the last three, so that the elbow glides instead of moving in small steps.
    if (swing[0] < best - w && best + w < swing[1]) {
      const c0 = at(best - w);
      const c1 = at(best + w);
      const k = c0 - 2 * cost + c1;
      if (k > 1e-9) best += Math.max(-w, Math.min(w, (w * (c0 - c1)) / (2 * k)));
    }
    this.strain = at(best);
    return this;
  }
}
