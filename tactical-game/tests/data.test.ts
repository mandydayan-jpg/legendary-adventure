import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import arsenal from '../data/arsenal.json' with { type: 'json' };
import outfits from '../data/outfits.json' with { type: 'json' };
import profiles from '../data/profiles.json' with { type: 'json' };
import { OUTFIT_IDS, OUTFITS } from '../src/shared/outfits.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

describe('weapons and sights', () => {
  it('are exactly those that were asked for', () => {
    const roles = Object.fromEntries(arsenal.blue.roles.map((r) => [r.id, `${r.weapon}: ${r.sights.join(' ')}`]));
    const choice = 'M4: M5 MEPRO_MOR IRON ROMEO AIMPOINT EOTECH';
    expect(roles).toEqual({ NEGEVIST: 'NEGEV: BUILT_IN', MAGIST: 'MAG: BUILT_IN', GRENADIER: 'M4_LAUNCHER: IRON', MARKSMAN: 'M4: TRIJICON', RIFLEMAN: choice, BREACHER: choice });
    expect(arsenal.red.weapons.map((w) => w.id)).toEqual(['AK47', 'PISTOL', 'RPG', 'CARLO']);
  });
});

describe('clothes of the red side', () => {
  it('come in three profiles that every red fighter may wear', () => {
    expect(OUTFIT_IDS).toEqual(['URBAN_ASSAULT', 'DESERT_RAID', 'MOUNTAIN_BORDER']);
    const red = profiles.profiles.filter((p) => p.side === 'RED');
    expect(red.map((p) => p.key)).toEqual(arsenal.red.weapons.map((w) => w.id));
    for (const p of red) expect(p.outfits).toEqual(OUTFIT_IDS);
  });
  it('have trousers, a top, something to carry equipment and shoes in every profile, gloves only at the border', () => {
    for (const o of OUTFITS) {
      const slots = o.slots.map((s) => s.slot);
      expect(new Set(slots).size).toBe(slots.length);
      for (const s of ['LEGS', 'TORSO', 'VEST', 'HEAD', 'FEET'] as const) expect(slots).toContain(s);
      expect(slots.includes('HANDS')).toBe(o.id === 'MOUNTAIN_BORDER');
      for (const s of o.slots) {
        expect(s.options.length).toBeGreaterThan(0);
        for (const g of s.options) {
          for (const c of g.colors) expect(c).toMatch(/^#[0-9a-f]{6}$/);
          expect(g.wear).toBeGreaterThanOrEqual(0);
          expect(g.wear).toBeLessThanOrEqual(1);
        }
      }
    }
  });
  it('carry no emblem, flag or lettering and no work clothes', () => {
    const { logos, flags, lettering, organizationEmblems, excluded } = outfits.rules;
    expect([logos, flags, lettering, organizationEmblems]).toEqual([false, false, false, false]);
    for (const o of OUTFITS) for (const s of o.slots) for (const g of s.options) for (const x of excluded) expect(g.name).not.toContain(x);
  });
  it('say of every piece whether its shape and texture exist', () => {
    const files = (v: string): boolean => {
      try {
        return statSync(join(root, 'public', v)).isFile();
      } catch {
        return false;
      }
    };
    // Either the honest mark or a file that is really there.
    for (const o of OUTFITS) for (const s of o.slots) for (const g of s.options) for (const v of [g.model, g.texture]) expect(v === '[NOT IMPLEMENTED]' || files(v), `${o.id} ${g.id}: ${v}`).toBe(true);
  });
});

describe('texts', () => {
  it('hold no emojis anywhere', () => {
    const bad: string[] = [];
    const look = (dir: string): void => {
      for (const n of readdirSync(join(root, dir))) {
        if (['node_modules', 'dist', '.cache', 'shots', '__pycache__', 'assets'].includes(n)) continue;
        const p = join(dir, n);
        if (statSync(join(root, p)).isDirectory()) look(p);
        else if (/\.(ts|mjs|json|md|html|css|py|svg)$/.test(n) && n !== 'user-units.json') {
          const m = readFileSync(join(root, p), 'utf8').match(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{FE0F}/gu);
          if (m) bad.push(`${p}: ${m.slice(0, 5).join(' ')}`);
        }
      }
    };
    for (const d of ['data', 'src', 'tests', 'tools', 'scripts', 'public']) look(d);
    for (const f of ['HANDOFF.md', 'config.json', 'package.json']) if (/\p{Extended_Pictographic}/u.test(readFileSync(join(root, f), 'utf8'))) bad.push(f);
    expect(bad).toEqual([]);
  });
});
