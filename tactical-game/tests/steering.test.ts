import * as THREE from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArmsMeta, Side } from '../src/client/render/arms.ts';
import { ArmRig, armGeometry } from '../src/client/render/arms.ts';
import { LIMITS } from '../src/client/render/ik.ts';
import type { InMeta } from '../src/client/render/cockpit.ts';
import type { BodyMeta } from '../src/client/render/driver.ts';
import { bodyGeometry, driverEye, Shoulders } from '../src/client/render/driver.ts';
import { FULL_LOCK, WheelArms, WheelAxes } from '../src/client/render/steering.ts';
import { read } from './fixtures/pack.ts';

// The arms of the driver on the turning steering wheel, checked on the meshes that the game draws, from full lock to full lock.
const RAD = Math.PI / 180;
const cabin = read<InMeta>('cars/pickup_in.bin');
const body = read<BodyMeta>('cars/driver.bin');
const pack = read<ArmsMeta & { lods: Record<string, { glove: number; rings: number; ring: number }> }>('guns/arms.bin');
const axes = new WheelAxes(cabin.meta);
const rigs = { L: new ArmRig(pack.meta.rig, 'L'), R: new ArmRig(pack.meta.rig, 'R') };
const arms = new WheelArms(axes, cabin.meta, rigs);
const SIDES = ['L', 'R'] as const;
const full = Math.round(FULL_LOCK / RAD);
const said: Record<string, string> = {};
afterAll(() => console.info(Object.entries(said).map(([k, v]) => `  ${k}: ${v}`).join('\n')));

function turned(deg: number): void {
  axes.wheel.rotation.z = deg * RAD;
  arms.solve();
  axes.column.updateMatrixWorld(true);
}
/** Every degree for the bones, every fifth for the meshes. */
function each(step: number, f: (deg: number, side: Side) => void): void {
  for (let d = -full; d <= full; d += step) {
    turned(d);
    for (const s of SIDES) f(d, s);
  }
}

describe('hands on the steering wheel', () => {
  it('stay on their anchors', () => {
    // Points of the hand seen from the anchor, with the turn about the rim taken out: they may not move at all.
    const first: Record<string, THREE.Vector3[]> = {};
    let worst = 0;
    let slide = 0;
    const m = new THREE.Matrix4();
    each(1, (_, side) => {
      const { pose } = arms.arms[side];
      const rig = pose.rig;
      m.copy(axes.grips[side].matrixWorld).invert();
      const at = rig.head.map((h, i) => h.clone().applyQuaternion(pose.q[i]!).add(pose.t[i]!).applyMatrix4(m));
      const points = [3, ...Array.from({ length: 19 }, (_, i) => i + 4)].map((i) => at[i]!);
      const ref = (first[side] ??= points.map((p) => p.clone()));
      points.forEach((p, i) => {
        // The rim runs along y of the anchor: places along it and distance to the middle of the tube stay.
        slide = Math.max(slide, Math.abs(p.y - ref[i]!.y));
        worst = Math.max(worst, Math.abs(Math.hypot(p.x, p.z) - Math.hypot(ref[i]!.x, ref[i]!.z)));
      });
    });
    said['hand on its anchor, largest slip along / off the rim'] = `${(slide * 1000).toFixed(4)} / ${(worst * 1000).toFixed(4)} mm`;
    expect(slide).toBeLessThan(1e-5);
    expect(worst).toBeLessThan(1e-5);
  });

  it('keep every joint inside its limits', () => {
    const seen: Record<string, [number, number]> = {};
    each(1, (_, side) => {
      const { ik } = arms.arms[side].pose;
      for (const k of ['elbow', 'flex', 'side', 'roll'] as const) {
        const r = (seen[`${side} ${k}`] ??= [999, -999]);
        r[0] = Math.min(r[0], ik[k]);
        r[1] = Math.max(r[1], ik[k]);
        expect(ik[k]).toBeGreaterThanOrEqual(LIMITS[k][0]);
        expect(ik[k]).toBeLessThanOrEqual(LIMITS[k][1]);
      }
    });
    said['joints, degrees'] = Object.entries(seen).map(([k, r]) => `${k} ${r[0].toFixed(0)}..${r[1].toFixed(0)}`).join(', ');
  });

  it('never stretch the arm, the shoulder comes along a little instead', () => {
    let lean = 0;
    let off = 0;
    each(1, (_, side) => {
      const { pose, now } = arms.arms[side];
      const { ik, rig } = pose;
      off = Math.max(off, Math.abs(Math.hypot(ik.ex - ik.sx, ik.ey - ik.sy, ik.ez - ik.sz) - rig.upper), Math.abs(Math.hypot(ik.ex - now.wrist.x, ik.ey - now.wrist.y, ik.ez - now.wrist.z) - rig.fore));
      lean = Math.max(lean, ik.miss);
    });
    said['length of upper arm and forearm, largest change'] = `${(off * 1000).toFixed(4)} mm, shoulder forward up to ${(lean * 1000).toFixed(0)} mm`;
    expect(off).toBeLessThan(1e-5);
    expect(lean).toBeLessThan(0.05);
  });

  it('has bones without scale and without mirroring', () => {
    let worst = 0;
    const m = new THREE.Matrix3();
    each(1, (_, side) => {
      const { pose } = arms.arms[side];
      for (let b = 0; b < pose.rig.bones; b++) {
        const r = pose.rows.subarray(b * 12, b * 12 + 12);
        m.set(r[0]!, r[1]!, r[2]!, r[4]!, r[5]!, r[6]!, r[8]!, r[9]!, r[10]!);
        // 1 = keeps its size and is not turned inside out.
        worst = Math.max(worst, Math.abs(m.determinant() - 1));
        for (let i = 0; i < 3; i++) worst = Math.max(worst, Math.abs(Math.hypot(r[i * 4]!, r[i * 4 + 1]!, r[i * 4 + 2]!) - 1));
      }
    });
    said['scale and determinant of all bones, largest distance from 1'] = worst.toExponential(1);
    expect(worst).toBeLessThan(1e-5);
  });

  it('glide without jumps', () => {
    let far = 0;
    const last: Partial<Record<Side, THREE.Vector3>> = {};
    each(1, (_, side) => {
      const { ik } = arms.arms[side].pose;
      const e = new THREE.Vector3(ik.ex, ik.ey, ik.ez);
      if (last[side]) far = Math.max(far, last[side].distanceTo(e));
      last[side] = e;
    });
    said['elbow, largest step per degree of the wheel'] = `${(far * 1000).toFixed(1)} mm`;
    expect(far).toBeLessThan(0.008);
  });
});

// ------------------------------------------------------------------ the meshes
const { glove, rings, ring } = pack.meta.lods[0 as unknown as string]!;
const geo = { L: armGeometry(pack, 0, 'L'), R: armGeometry(pack, 0, 'R') };
const skin = (side: Side): { p: Float32Array; n: Float32Array } => bent(geo[side], arms.arms[side].pose.rows);
/** The same as `bend` in the shader. */
function bent(g: THREE.BufferGeometry, rows: Float32Array): { p: Float32Array; n: Float32Array } {
  const [pos, nor, joint, weight] = ['position', 'normal', 'aJoint', 'aWeight'].map((k) => g.getAttribute(k) as THREE.BufferAttribute) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  const p = new Float32Array(pos.count * 3);
  const n = new Float32Array(pos.count * 3);
  const jo = joint.array;
  const we = weight.array;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const a = nor.getX(i);
    const b = nor.getY(i);
    const c = nor.getZ(i);
    for (let r = 0; r < 3; r++) {
      let m0 = 0;
      let m1 = 0;
      let m2 = 0;
      let m3 = 0;
      for (let k = 0; k < 4; k++) {
        const w = we[i * 4 + k]! / 255;
        const o = jo[i * 4 + k]! * 12 + r * 4;
        m0 += rows[o]! * w;
        m1 += rows[o + 1]! * w;
        m2 += rows[o + 2]! * w;
        m3 += rows[o + 3]! * w;
      }
      p[i * 3 + r] = m0 * x + m1 * y + m2 * z + m3;
      n[i * 3 + r] = m0 * a + m1 * b + m2 * c;
    }
  }
  return { p, n };
}

/** Points on surfaces in small boxes, for the distance of anything to them. */
class Near {
  private readonly box = new Map<number, number[]>();
  private readonly size: number;
  constructor(size: number) {
    this.size = size;
  }
  private key(x: number, y: number, z: number): number {
    return ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
  }
  /** what: only the materials for which it says so. */
  add(g: string, step: number, keep: (x: number, y: number, z: number) => boolean, what: (mat: string) => boolean = () => true): this {
    const p = cabin.a[`${g}_p`]!;
    const idx = cabin.a[`${g}_i`]!;
    const U = 4 / 32767;
    const v = [0, 0, 0].map(() => new THREE.Vector3());
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const mat = cabin.a[`${g}_n`]!;
    const on = cabin.meta.mats.map(what);
    for (let t = 0; t < idx.length; t += 3) {
      if (!on[mat[idx[t]! * 4 + 3]!]) continue;
      v.forEach((q, k) => q.set(p[idx[t + k]! * 4]! * U, p[idx[t + k]! * 4 + 1]! * U, p[idx[t + k]! * 4 + 2]! * U));
      const [a, b, c] = v as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      if (!keep(a.x, a.y, a.z) && !keep(b.x, b.y, b.z) && !keep(c.x, c.y, c.z)) continue;
      e1.subVectors(b, a);
      e2.subVectors(c, a);
      const n = Math.max(1, Math.ceil(Math.max(e1.length(), e2.length(), b.distanceTo(c)) / step));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) this.put(a.x + (e1.x * i + e2.x * j) / n, a.y + (e1.y * i + e2.y * j) / n, a.z + (e1.z * i + e2.z * j) / n);
    }
    return this;
  }
  private put(x: number, y: number, z: number): void {
    const k = this.key(Math.floor(x / this.size), Math.floor(y / this.size), Math.floor(z / this.size));
    const l = this.box.get(k);
    if (l) l.push(x, y, z);
    else this.box.set(k, [x, y, z]);
  }
  /** Distance to the nearest point, at most the size of one box. */
  to(x: number, y: number, z: number): number {
    const { size } = this;
    let best = size * size;
    const [cx, cy, cz] = [Math.floor(x / size), Math.floor(y / size), Math.floor(z / size)];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
      const l = this.box.get(this.key(cx + i, cy + j, cz + k));
      if (l) for (let q = 0; q < l.length; q += 3) best = Math.min(best, (l[q]! - x) ** 2 + (l[q + 1]! - y) ** 2 + (l[q + 2]! - z) ** 2);
    }
    return Math.sqrt(best);
  }
}

/** Materials of the seats and of what carries the feet. The driver may touch them. */
const SEAT = new Set(['fabric', 'bolster', 'belt', 'stitch']);
const FLOOR = new Set(['rubber', 'mat', 'carpet']);
/** Triangles of the cabin with these materials for which a corner is wanted: nine numbers each. */
function faces(g: string, keep: (x: number, y: number, z: number) => boolean, what: (mat: string) => boolean): number[][] {
  const p = cabin.a[`${g}_p`]!;
  const idx = cabin.a[`${g}_i`]!;
  const n = cabin.a[`${g}_n`]!;
  const out: number[][] = [];
  for (let t = 0; t < idx.length; t += 3) {
    if (!what(cabin.meta.mats[n[idx[t]! * 4 + 3]!]!)) continue;
    const q = [0, 1, 2].flatMap((k) => [0, 1, 2].map((c) => (p[idx[t + k]! * 4 + c]! * 4) / 32767));
    if ([0, 3, 6].some((k) => keep(q[k]!, q[k + 1]!, q[k + 2]!))) out.push(q);
  }
  return out;
}

describe('gloves and sleeves on the steering wheel', () => {
  it('sleeves keep their width', () => {
    // Mean distance of every ring of cloth from the bone inside it, against the resting arm.
    const width = (p: ArrayLike<number>, S: THREE.Vector3, E: THREE.Vector3, W: THREE.Vector3): { r: number; at: number }[] => {
      const line = [new THREE.Line3(E, W), new THREE.Line3(S, E)] as const;
      const c = new THREE.Vector3();
      const q = new THREE.Vector3();
      return Array.from({ length: rings }, (_, i) => {
        c.set(0, 0, 0);
        const o = (glove + i * ring) * 3;
        for (let k = 0; k < ring - 1; k++) c.add(q.set(p[o + k * 3]!, p[o + k * 3 + 1]!, p[o + k * 3 + 2]!));
        c.divideScalar(ring - 1);
        let r = 0;
        for (let k = 0; k < ring - 1; k++) r += q.set(p[o + k * 3]!, p[o + k * 3 + 1]!, p[o + k * 3 + 2]!).distanceTo(c);
        const f = line[0].closestPointToPointParameter(c, false);
        return { r: r / (ring - 1), at: f > 0 ? (1 - f) * W.distanceTo(E) : W.distanceTo(E) + (1 - line[1].closestPointToPointParameter(c, false)) * S.distanceTo(E) };
      });
    };
    let wide = 0;
    let slim = 9;
    let cuff = 0;
    each(5, (_, side) => {
      const { pose, now } = arms.arms[side];
      const { rig, ik } = pose;
      const rest = width(geo[side].getAttribute('position').array, rig.head[0]!, rig.head[1]!, rig.head[3]!);
      const { p } = skin(side);
      const is = width(p, new THREE.Vector3(ik.sx, ik.sy, ik.sz), new THREE.Vector3(ik.ex, ik.ey, ik.ez), now.wrist);
      is.forEach((x, i) => {
        const k = x.r / rest[i]!.r;
        // The bend of the elbow squeezes the rings on its inner side, everything else is a tube.
        if (rest[i]!.at < 0.2) {
          cuff = Math.max(cuff, k);
          slim = Math.min(slim, k);
        }
        wide = Math.max(wide, k);
      });
    });
    said['width of the sleeve against the resting arm'] = `cuff and forearm ${(slim * 100).toFixed(1)}..${(cuff * 100).toFixed(1)} %, widest anywhere ${(wide * 100).toFixed(1)} %`;
    expect(cuff).toBeLessThan(1.03);
    expect(slim).toBeGreaterThan(0.88);
    expect(wide).toBeLessThan(1.08);
  });

  it('no surface shows its inner side', () => {
    // What the driver sees of the arms, drawn into a small picture: the nearest surface in every point has to face the eye.
    const [w, h] = [600, 400];
    const depth = new Float32Array(w * h);
    const back = new Uint8Array(w * h);
    const eye = new THREE.Vector3(...cabin.meta.eye);
    const cam = new THREE.PerspectiveCamera(74, w / h, 0.03, 3);
    let seen = 0;
    let bad = 0;
    let most = 0;
    for (const pitch of [-20, -38]) {
      cam.position.copy(eye);
      cam.rotation.set(pitch * RAD, 0, 0);
      cam.updateMatrixWorld(true);
      const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      for (let d = -full; d <= full; d += 15) {
        turned(d);
        depth.fill(1e9);
        back.fill(0);
        for (const side of SIDES) {
          const { p } = skin(side);
          const idx = geo[side].index!.array;
          const q = new Float32Array((p.length / 3) * 3);
          const v = new THREE.Vector4();
          for (let i = 0; i < p.length / 3; i++) {
            v.set(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!, 1).applyMatrix4(m);
            q.set([((v.x / v.w) * 0.5 + 0.5) * w, ((v.y / v.w) * 0.5 + 0.5) * h, v.w], i * 3);
          }
          for (let t = 0; t < idx.length; t += 3) {
            const [a, b, c] = [idx[t]! * 3, idx[t + 1]! * 3, idx[t + 2]! * 3];
            const [ax, ay, az, bx, by, bz, cx, cy, cz] = [q[a]!, q[a + 1]!, q[a + 2]!, q[b]!, q[b + 1]!, q[b + 2]!, q[c]!, q[c + 1]!, q[c + 2]!];
            if (az < 0.03 || bz < 0.03 || cz < 0.03) continue;
            const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
            if (Math.abs(area) < 1e-9) continue;
            const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5));
            const x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
            const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
            const y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
              const [px, py] = [x + 0.5, y + 0.5];
              const u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
              const k = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
              if (u < 0 || k < 0 || u + k > 1) continue;
              const z = 1 / (u / az + k / bz + (1 - u - k) / cz);
              if (z < depth[y * w + x]!) {
                depth[y * w + x] = z;
                back[y * w + x] = area < 0 ? 1 : 0;
              }
            }
          }
        }
        let n = 0;
        let o = 0;
        for (let i = 0; i < w * h; i++) {
          if (depth[i]! > 1e8) continue;
          o++;
          n += back[i]!;
        }
        seen += o;
        bad += n;
        most = Math.max(most, n / Math.max(o, 1));
      }
    }
    said['points of the arms that show an inner side to the driver'] = `${bad} of ${seen}, worst picture ${(most * 100).toFixed(3)} %`;
    expect(most).toBeLessThan(0.001);
  });

  it('nothing goes through the dashboard, the door, the stalks or the gear lever', () => {
    const [hx, hy, hz] = cabin.meta.hub;
    const keep = (x: number, y: number, z: number): boolean => Math.abs(x - hx) < 0.62 && Math.abs(y - hy) < 0.6 && z - hz > -0.4 && z - hz < 0.65;
    const cell = 0.03;
    const still = new Near(cell).add('body0', 0.006, keep, (m) => !SEAT.has(m)).add('door0', 0.006, keep).add('lever0', 0.006, keep);
    const seat = new Near(cell).add('body0', 0.006, keep, (m) => SEAT.has(m));
    let hand = 1;
    let cloth = 1;
    let lean = 1;
    // Steps of 5 degrees move a hand by 17 mm at most, so nothing can jump over a surface unseen while the free space is larger than that.
    each(5, (_, side) => {
      const { p } = skin(side);
      for (let i = 0; i < p.length / 3; i++) {
        const [x, y, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
        if (!keep(x, y, z)) continue;
        const d = still.to(x, y, z);
        if (i < glove) hand = Math.min(hand, d);
        else {
          cloth = Math.min(cloth, d);
          lean = Math.min(lean, seat.to(x, y, z));
        }
      }
    });
    const say = (d: number): string => (d >= cell ? `more than ${cell * 1000}` : (d * 1000).toFixed(1));
    said['free space to dashboard, door, stalks and lever'] = `gloves ${say(hand)} mm, sleeves ${say(cloth)} mm; sleeves to the seat behind them ${say(lean)} mm`;
    expect(hand).toBeGreaterThan(0.017);
    expect(cloth).toBeGreaterThan(0.017);
    // Between two steps an upper arm moves by a few millimetres next to the seat.
    expect(lean).toBeGreaterThan(0.004);
  });

  it('the hands close round the rim without going into it', () => {
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const { rim, tube } = cabin.meta;
    let deep = 0;
    let deeper = 0;
    let sleeve = 1;
    let least = 1e9;
    each(5, (_, side) => {
      const { p } = skin(side);
      m.copy(axes.wheel.matrixWorld).invert();
      let touching = 0;
      let around = 0;
      for (let i = 0; i < p.length / 3; i++) {
        v.fromArray(p, i * 3).applyMatrix4(m);
        const d = Math.hypot(Math.hypot(v.x, v.y) - rim, v.z) - tube;
        if (i >= glove) {
          sleeve = Math.min(sleeve, d);
          continue;
        }
        deep = Math.min(deep, d);
        if (d < -0.002) deeper++;
        if (d < 0.002) {
          touching++;
          around |= 1 << Math.floor(((Math.atan2(v.z, Math.hypot(v.x, v.y) - rim) + Math.PI) / (2 * Math.PI)) * 7.999);
        }
      }
      least = Math.min(least, touching);
      // Fingers on one side, palm on the other: at least six eighths of the way round the tube are covered.
      expect(around.toString(2).replaceAll('0', '').length).toBeGreaterThanOrEqual(6);
    });
    said['gloves on the rim'] = `at least ${least} points touch, pressed in by ${(-deep * 1000).toFixed(1)} mm at most (${deeper} points deeper than 2 mm in ${2 * (2 * full / 5 + 1)} poses), sleeves ${(sleeve * 1000).toFixed(0)} mm away from it`;
    expect(least).toBeGreaterThan(150);
    expect(-deep).toBeLessThan(0.0045);
    expect(sleeve).toBeGreaterThan(0.01);
  });
});

describe('body of the driver', () => {
  const shoulders = new Shoulders(body.meta, cabin.meta);
  const g = bodyGeometry(body);

  it('shoulders of the shirt go along with the upper arms', () => {
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    let still = 0;
    let far = 0;
    each(5, (deg, side) => {
      const { ik } = arms.arms[side].pose;
      // The shoulder joint itself stays, the elbow swings. With the wheel straight nothing has moved: tools/seated.py sewed them in this place.
      shoulders.moved(side, arms.arms[side].pose, m);
      still = Math.max(still, p.set(ik.sx, ik.sy, ik.sz).applyMatrix4(m).distanceTo(q.set(ik.sx, ik.sy, ik.sz)));
      p.set(ik.ex, ik.ey, ik.ez);
      if (deg === 0) expect(p.clone().applyMatrix4(m).distanceTo(p)).toBeLessThan(0.0015);
      far = Math.max(far, q.copy(p).applyMatrix4(m.invert()).distanceTo(p));
    });
    said['shoulder joint of the shirt against that of the arm'] = `${(still * 1000).toFixed(2)} mm, elbow swings by ${(far * 1000).toFixed(0)} mm`;
    expect(still).toBeLessThan(0.0015);
  });

  it('keeps clear of the wheel, the dashboard, the stalks and the gear lever', () => {
    const all = (): boolean => true;
    const cell = 0.03;
    const still = new Near(cell).add('body0', 0.006, (_x, y, z) => z < 0.05 && y > 0.48, (m) => !SEAT.has(m) && !FLOOR.has(m)).add('door0', 0.006, all).add('lever0', 0.006, all);
    const wheel = new Near(cell).add('sw0', 0.005, all);
    let room = 1;
    let rim = 1;
    const back = new THREE.Matrix4();
    const v = new THREE.Vector3();
    for (let deg = -full; deg <= full; deg += 10) {
      turned(deg);
      shoulders.follow(arms.arms);
      const { p } = bent(g, shoulders.rows);
      back.copy(axes.wheel.matrixWorld).invert();
      for (let i = 0; i < p.length; i += 3) {
        room = Math.min(room, still.to(p[i]!, p[i + 1]!, p[i + 2]!));
        v.set(p[i]!, p[i + 1]!, p[i + 2]!).applyMatrix4(back);
        rim = Math.min(rim, wheel.to(v.x, v.y, v.z));
      }
    }
    const say = (d: number): string => (d >= cell ? `more than ${cell * 1000}` : (d * 1000).toFixed(1));
    said['free space of the body'] = `to the steering wheel ${say(rim)} mm, to dashboard, console, door and lever ${say(room)} mm`;
    expect(rim).toBeGreaterThan(0.01);
    expect(room).toBeGreaterThan(0.002);
  });

  it('both feet rest on the pedal, the foot rest and the mat without going into them', () => {
    turned(0);
    shoulders.follow(arms.arms);
    const { p } = bent(g, shoulders.rows);
    const tri = faces('body0', (x, y, z) => Math.abs(x + 0.37) < 0.4 && y < 0.75 && z < -0.5, (m) => FLOOR.has(m)).map((q) => {
      const t = new THREE.Triangle(new THREE.Vector3(q[0], q[1], q[2]), new THREE.Vector3(q[3], q[4], q[5]), new THREE.Vector3(q[6], q[7], q[8]));
      return { t, n: t.getNormal(new THREE.Vector3()) };
    });
    const v = new THREE.Vector3();
    const c = new THREE.Vector3();
    const deep = { L: 0, R: 0 };
    const touch = { L: 0, R: 0 };
    for (let i = 0; i < p.length; i += 3) {
      v.set(p[i]!, p[i + 1]!, p[i + 2]!);
      if (v.z > -0.5 || v.y > 0.8) continue;
      const side = v.x < -0.37 ? 'L' : 'R';
      let best = 0.05;
      let out = 0;
      for (const { t, n } of tri) {
        const d = t.closestPointToPoint(v, c).distanceTo(v);
        if (d >= best) continue;
        best = d;
        out = v.sub(c).dot(n);
        v.add(c);
      }
      if (best >= 0.05) continue;
      if (out < 0) deep[side] = Math.max(deep[side], best);
      if (best < 0.003) touch[side]++;
    }
    said['soles'] = `left on the foot rest: ${touch.L} points touch, at most ${(deep.L * 1000).toFixed(1)} mm deep, right on accelerator and mat: ${touch.R} points touch, at most ${(deep.R * 1000).toFixed(1)} mm deep`;
    for (const side of SIDES) {
      expect(touch[side]).toBeGreaterThan(3);
      expect(deep[side]).toBeLessThan(0.002);
    }
  });

  it('is drawn from the eye that the cabin was built around', () => {
    const v = new THREE.Vector3();
    driverEye(cabin.meta, 0, 0, v);
    expect(v.distanceTo(new THREE.Vector3(...cabin.meta.look))).toBeLessThan(1e-6);
    // Turning the head moves the eyes round the neck: a few centimetres to the side, never into the seat or through the window.
    let far = 0;
    for (let yaw = -150; yaw <= 150; yaw += 10) for (let pitch = -75; pitch <= 60; pitch += 15) far = Math.max(far, driverEye(cabin.meta, yaw * RAD, pitch * RAD, new THREE.Vector3()).distanceTo(v));
    said['eyes when the head turns'] = `move by ${(far * 1000).toFixed(0)} mm at most`;
    expect(far).toBeLessThan(0.3);
  });
});

describe('hands on their way from the thighs to the wheel', () => {
  // The driver has just sat down: 0 = hands on the thighs, 1 = both hold the wheel.
  const way = (f: (k: number) => void, steps = 40): void => {
    axes.wheel.rotation.z = 0;
    for (let i = 0; i <= steps; i++) {
      arms.reach = i / steps;
      arms.solve();
      axes.column.updateMatrixWorld(true);
      f(i / steps);
    }
    arms.reach = 1;
    turned(0);
  };

  it('keep the joints within what an arm can do and do not jump', () => {
    const seen: Record<string, [number, number]> = {};
    const last: Partial<Record<Side, THREE.Vector3[]>> = {};
    const lastTurn: Partial<Record<Side, THREE.Quaternion[]>> = {};
    let far = 0;
    let twist = 0;
    way(() => {
      for (const side of SIDES) {
        const { pose, now } = arms.arms[side];
        const turns = [now.hand, ...now.joints].map((q) => q.clone());
        if (lastTurn[side]) turns.forEach((q, i) => (twist = Math.max(twist, q.angleTo(lastTurn[side]![i]!) / RAD)));
        lastTurn[side] = turns;
        for (const k of ['elbow', 'flex', 'side', 'roll'] as const) {
          const r = (seen[k] ??= [999, -999]);
          r[0] = Math.min(r[0], pose.ik[k]);
          r[1] = Math.max(r[1], pose.ik[k]);
        }
        const is = [now.wrist.clone(), new THREE.Vector3(pose.ik.ex, pose.ik.ey, pose.ik.ez)];
        if (last[side]) is.forEach((p, i) => (far = Math.max(far, p.distanceTo(last[side]![i]!))));
        last[side] = is;
      }
    });
    said['joints on the way to the wheel, degrees'] = `${Object.entries(seen).map(([k, r]) => `${k} ${r[0].toFixed(0)}..${r[1].toFixed(0)}`).join(', ')}; largest step in a fortieth of the way ${(far * 1000).toFixed(0)} mm and ${twist.toFixed(0)} degrees`;
    for (const k of ['elbow', 'flex', 'side', 'roll'] as const) {
      expect(seen[k]![0]).toBeGreaterThanOrEqual(LIMITS[k][0]);
      expect(seen[k]![1]).toBeLessThanOrEqual(LIMITS[k][1]);
    }
    expect(far).toBeLessThan(0.04);
    // Neither the hand nor a finger may snap into place at the end.
    expect(twist).toBeLessThan(25);
  });

  it('go round the rim and not through it, and lie on the thighs before', () => {
    const { rim, tube } = cabin.meta;
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const shoulders = new Shoulders(body.meta, cabin.meta);
    turned(0);
    shoulders.follow(arms.arms);
    // Thighs only, without the shirt behind them.
    const all = bent(bodyGeometry(body), shoulders.rows).p;
    const legs: number[] = [];
    for (let i = 0; i < all.length; i += 3) if (all[i + 1]! < 1.12 && all[i + 2]! < -0.12) legs.push(all[i]!, all[i + 1]!, all[i + 2]!);
    let deep = 0;
    let when = 0;
    let lap = 1;
    way((k) => {
      m.copy(axes.wheel.matrixWorld).invert();
      for (const side of SIDES) {
        const { p } = skin(side);
        for (let i = 0; i < glove; i += 3) {
          v.fromArray(p, i * 3).applyMatrix4(m);
          const d = Math.hypot(Math.hypot(v.x, v.y) - rim, v.z) - tube;
          if (d < deep) [deep, when] = [d, k];
        }
        if (k > 0) continue;
        // Gloves over the thighs: nearest point of the trousers below each point of the glove.
        for (let i = 0; i < glove; i += 11) {
          const [x, y, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
          let top = -1;
          for (let j = 0; j < legs.length; j += 3) if (Math.hypot(legs[j]! - x, legs[j + 2]! - z) < 0.012) top = Math.max(top, legs[j + 1]!);
          if (top < 0) continue;
          lap = Math.min(lap, y - top);
        }
      }
    });
    said['gloves on the way to the wheel'] = `pressed into the rim by ${(-deep * 1000).toFixed(1)} mm at most (${(when * 100).toFixed(0)} % of the way), at rest ${(lap * 1000).toFixed(0)} mm above the thighs`;
    expect(-deep).toBeLessThan(0.008);
    expect(lap).toBeGreaterThan(0);
    expect(lap).toBeLessThan(0.05);
  });
});
