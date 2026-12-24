import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import progress from '../data/progress.json' with { type: 'json' };
import { AREAS, share } from '../src/client/ui/status.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
interface Item {
  name: string;
  done: boolean;
  proof?: string[];
  missing?: string;
}
const items = progress.areas.flatMap((a) => (a.items as Item[]).map((i) => ({ ...i, area: a.id })));

describe('list of what is done', () => {
  it.each(items.filter((i) => i.done))('$area: $name', ({ proof, missing }) => {
    // Whatever is called done names a file and a text in it. The list cannot run ahead of the code.
    expect(missing).toBeUndefined();
    const [file, text] = proof!;
    expect(existsSync(`${root}${file}`), file).toBe(true);
    expect(readFileSync(`${root}${file}`, 'utf8')).toContain(text);
  });
  it.each(items.filter((i) => !i.done))('$area: $name says what is missing', ({ proof, missing }) => {
    expect(proof).toBeUndefined();
    expect(missing!.length).toBeGreaterThan(8);
  });
  it('gives percentages that are counted, not written', () => {
    for (const a of AREAS) expect(share(a)).toBe(Math.floor((100 * a.items.filter((i) => i.done).length) / a.items.length));
  });
});
