import { describe, expect, it } from 'vitest';
import type { CityMeta } from '../src/client/render/city.ts';
import { CHUNKS, City } from '../src/client/render/city.ts';
import { Marks } from '../src/client/render/marks.ts';
import type { Box } from '../src/shared/collision.ts';
import { generateVillage } from '../src/shared/village.ts';
import { read } from './fixtures/pack.ts';

// The drawn village: faces that lie on the same plane are drawn at the same depth and flicker, first of all at the corners of walls.
const geo = read<CityMeta>('level/city.bin');
const a = geo.a;
const LAYERS = geo.meta.layers.map((l) => l.id);

/** Millimetres: planes closer than this count as one, and strips narrower than this are the seams that close the edges. */
const SAME = 1.5;
const SEAM = 3;

interface Faces {
  /** Nine numbers per triangle, in millimetres inside of the chunk. */
  p: Float64Array;
  /** Unit vector and distance of the plane. */
  n: Float64Array;
  name: string[];
}

function faces(chunk: number): Faces {
  const p: number[] = [];
  const name: string[] = [];
  for (const [k, kind] of [['b', 'wall'], ['l', 'loose']] as const) {
    const v0 = a[`${k}_vs`]![chunk]!;
    for (let t = a[`${k}_ts`]![chunk]!; t < a[`${k}_ts`]![chunk + 1]!; t += 3) {
      for (let c = 0; c < 3; c++) for (let x = 0; x < 3; x++) p.push(a[`${k}_pos`]![(v0 + a[`${k}_idx`]![t + c]!) * 3 + x]!);
      name.push(`${kind} ${LAYERS[a[`${k}_lay`]![(v0 + a[`${k}_idx`]![t]!) * 4]!]}`);
    }
  }
  const n = new Float64Array(name.length * 4);
  for (let i = 0; i < name.length; i++) {
    const q = i * 9;
    const u = [p[q + 3]! - p[q]!, p[q + 4]! - p[q + 1]!, p[q + 5]! - p[q + 2]!] as const;
    const v = [p[q + 6]! - p[q]!, p[q + 7]! - p[q + 1]!, p[q + 8]! - p[q + 2]!] as const;
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const l = Math.hypot(...c);
    if (l < 1) continue;
    for (let x = 0; x < 3; x++) n[i * 4 + x] = c[x]! / l;
    n[i * 4 + 3] = (c[0] * p[q]! + c[1] * p[q + 1]! + c[2] * p[q + 2]!) / l;
  }
  return { p: Float64Array.from(p), n, name };
}

/** Width by which two triangles of one plane cover each other, in the direction where it is smallest. */
function cover(f: Faces, i: number, j: number, u: number, v: number): number {
  let least = Infinity;
  for (const [s, o] of [[i, j], [j, i]] as const) {
    for (let e = 0; e < 3; e++) {
      const b = s * 9 + e * 3;
      const c = s * 9 + ((e + 1) % 3) * 3;
      const dx = -(f.p[c + v]! - f.p[b + v]!);
      const dy = f.p[c + u]! - f.p[b + u]!;
      const l = Math.hypot(dx, dy) || 1;
      let lo0 = Infinity, hi0 = -Infinity, lo1 = Infinity, hi1 = -Infinity;
      for (let k = 0; k < 3; k++) {
        const w0 = (f.p[s * 9 + k * 3 + u]! * dx + f.p[s * 9 + k * 3 + v]! * dy) / l;
        const w1 = (f.p[o * 9 + k * 3 + u]! * dx + f.p[o * 9 + k * 3 + v]! * dy) / l;
        lo0 = Math.min(lo0, w0);
        hi0 = Math.max(hi0, w0);
        lo1 = Math.min(lo1, w1);
        hi1 = Math.max(hi1, w1);
      }
      least = Math.min(least, Math.min(hi0, hi1) - Math.max(lo0, lo1));
    }
  }
  return least;
}

/** All pairs that look the same way and cover each other on one plane, as counts per pair of materials. */
function doubled(): Map<string, number> {
  const out = new Map<string, number>();
  for (let c = 0; c < CHUNKS * CHUNKS; c++) {
    const f = faces(c);
    // Sorted by direction and distance: only neighbours in this grid can lie on one plane.
    const cells = new Map<string, number[]>();
    const key = (i: number, shift: number): string => `${Math.round(f.n[i * 4]! * 60)},${Math.round(f.n[i * 4 + 1]! * 60)},${Math.round(f.n[i * 4 + 2]! * 60)},${Math.floor((f.n[i * 4 + 3]! + shift) / 6)}`;
    const seen = new Set<number>();
    for (const shift of [0, 3]) {
      cells.clear();
      for (let i = 0; i < f.name.length; i++) {
        if (!f.n[i * 4] && !f.n[i * 4 + 1] && !f.n[i * 4 + 2]) continue;
        const k = key(i, shift);
        const l = cells.get(k);
        if (l) l.push(i);
        else cells.set(k, [i]);
      }
      for (const l of cells.values()) {
        if (l.length < 2) continue;
        const m = l[0]! * 4;
        const ax = Math.abs(f.n[m]!) > 0.6 ? 0 : Math.abs(f.n[m + 1]!) > 0.6 ? 1 : 2;
        const u = ax === 0 ? 1 : 0;
        const v = ax === 2 ? 1 : 2;
        const lo = (i: number, x: number): number => Math.min(f.p[i * 9 + x]!, f.p[i * 9 + 3 + x]!, f.p[i * 9 + 6 + x]!);
        const hi = (i: number, x: number): number => Math.max(f.p[i * 9 + x]!, f.p[i * 9 + 3 + x]!, f.p[i * 9 + 6 + x]!);
        l.sort((x, y) => lo(x, u) - lo(y, u));
        for (let x = 0; x < l.length; x++) {
          const i = l[x]!;
          const end = hi(i, u) - SEAM;
          for (let y = x + 1; y < l.length && lo(l[y]!, u) < end; y++) {
            const j = l[y]!;
            if (Math.abs(f.n[i * 4 + 3]! - f.n[j * 4 + 3]!) >= SAME || lo(j, v) >= hi(i, v) - SEAM || lo(i, v) >= hi(j, v) - SEAM) continue;
            const id = Math.min(i, j) * 1e6 + Math.max(i, j);
            if (seen.has(id) || cover(f, i, j, u, v) <= SEAM) continue;
            seen.add(id);
            const k = [f.name[i]!, f.name[j]!].sort().join(' | ');
            out.set(k, (out.get(k) ?? 0) + 1);
          }
        }
      }
    }
  }
  return out;
}

describe('faces of the drawn village', () => {
  it('has no two walls, floors or copings on the same plane', () => {
    const n = doubled();
    const total = [...n.values()].reduce((s, v) => s + v, 0);
    // Before the repair there were thousands. What is left are crossing wires and four strips of plaster a few millimetres wide.
    expect(total, JSON.stringify([...n])).toBeLessThan(80);
    for (const [k, v] of n) if (!/plastic|packed|sand/.test(k)) expect(v, k).toBeLessThan(12);
  });
});

describe('doors of the drawn village', () => {
  it('holds no leaf in a doorway that can be used: those are drawn as moving doors and start closed', () => {
    const { doors } = generateVillage();
    const at = a.i_pos!;
    let leaves = 0;
    a.i_part!.forEach((p, i) => {
      const name = geo.meta.parts[p]!.n;
      if (!/^door_(blue|brown|green|white)$/.test(name)) return;
      leaves++;
      // Leaves that stood open were made narrower by the level pipeline. None of them is left.
      expect(a.i_scale![i * 3], name).toBeCloseTo(1, 3);
      for (const d of doors.list) expect(Math.hypot(at[i * 3]! - d.x, at[i * 3 + 2]! - d.z) < 1 && Math.abs(at[i * 3 + 1]! - d.y) < 1.5, `${name} in doorway ${d.id}`).toBe(false);
    });
    expect(leaves).toBeGreaterThan(200);
    expect(doors.list.every((d) => d.at === 0 && d.to === 0)).toBe(true);
  });
});

describe('weak walls and locked doors', () => {
  const light = read<object>('level/light.bin');
  const city = new City(geo, light as ConstructorParameters<typeof City>[1]);
  /** Light of the sky and of the sun that a drawn piece carries, 0-255, at its best corner. */
  const lit = (i: number): number => {
    let best = 0;
    for (const m of city.single(i).data) for (let k = 0; k < m.l0.length; k++) best = Math.max(best, m.l0[k]!);
    return best;
  };

  it('are lit, before and after the blast', () => {
    const dark: string[] = [];
    let seen = 0;
    geo.meta.parts.forEach((q, part) => {
      if (!q.n.startsWith('breach_')) return;
      for (let i = 0; i < a.i_part!.length; i++) {
        if (a.i_part![i] !== part) continue;
        seen++;
        if (lit(i) < 20) dark.push(`${q.n} ${i}`);
      }
    });
    // 16 walls, 8 doors and the 16 rims that a blast leaves.
    expect(seen).toBe(40);
    expect(dark).toEqual([]);
  });
});

describe('marks of bullets and blasts', () => {
  const v = generateVillage();
  const takes = (solid: number): boolean => Marks.prototype.takes.call({ v } as unknown as Marks, solid);

  it('stay on ground, walls, floors and stairs, and off everything that can move, open or vanish', () => {
    expect(takes(-1)).toBe(true);
    const same = (p: Box, q: Box): boolean => p.x0 === q.x0 && p.x1 === q.x1 && p.y0 === q.y0 && p.y1 === q.y1 && p.z0 === q.z0 && p.z1 === q.z1;
    for (const b of v.buildings) for (const w of b.walls) expect(takes(v.boxes.findIndex((q) => same(q, w)))).toBe(true);
    for (const b of v.breaches) expect(takes(b.solid)).toBe(false);
    expect(v.vehicles.length).toBeGreaterThan(20);
    for (const q of v.vehicles) for (const i of q.body) expect(takes(i)).toBe(false);
    // Doors and vehicles that move are solids behind the last box.
    expect(takes(v.boxes.length)).toBe(false);
  });
});
