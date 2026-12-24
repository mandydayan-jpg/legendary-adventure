import { describe, expect, it } from 'vitest';
import { BTN, DT, idleInput } from '../src/shared/core.ts';
import { Game } from '../src/shared/game.ts';
import { FIRING_LINE, TARGETS } from '../src/shared/outskirts.ts';
import { generateVillage } from '../src/shared/village.ts';

describe('shooting range', () => {
  const g = new Game(generateVillage(), 3);
  const f = g.addBlue('MARKSMAN', 'x', FIRING_LINE.x, FIRING_LINE.z, -Math.PI / 2);
  it.each(g.targets.map((t, i) => ({ i, range: t.range })))('target $i at $range m counts one hit, falls and stands up again', ({ i, range }) => {
    const t = g.targets[i]!;
    expect(range).toBe(TARGETS[i]![0]);
    g.resupply(f);
    const [ex, ey, ez] = g.eye(f);
    // Up to 200 m the sight is right on. At 300 m the round falls by 0.83 m, so the shooter holds higher, as with a real rifle.
    const y = t.y + (range === 300 ? 1.65 : 0.95);
    const yaw = Math.atan2(-(t.x - ex), -(t.z - ez));
    const pitch = Math.atan2(y - ey, Math.hypot(t.x - ex, t.z - ez));
    const before = g.targets.map((q) => q.hits);
    let seen = 0;
    for (let k = 0; k < 60; k++) {
      g.events = [];
      g.step(() => ({ ...idleInput(yaw), pitch, b: BTN.ADS | (k === 30 ? BTN.FIRE : 0) }));
      seen += g.events.filter((e) => e.t === 'target').length;
    }
    expect(seen).toBe(1);
    expect(g.targets.map((q, j) => q.hits - before[j]!)).toEqual(g.targets.map((_, j) => (j === i ? 1 : 0)));
    expect(t.down).toBe(1);
    for (let k = 0; k < 4; k += DT) g.step(() => idleInput(yaw));
    expect(t.down).toBe(0);
  });
});
