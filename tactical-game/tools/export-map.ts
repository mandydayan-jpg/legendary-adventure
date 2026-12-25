// Writes the village layout as JSON for the asset pipeline. usage: node export-map.ts out.json [seed]
import { writeFileSync } from 'node:fs';
import { CONFIG, CORE_HALF, FLOOR_H } from '../src/shared/config.ts';
import { DOOR_H, DOOR_W } from '../src/shared/doors.ts';
import { generateVillage, PARAPET, parapetBoxes, PROP_SIZE, STEP_RISE, STEP_RUN } from '../src/shared/village.ts';

const out = process.argv[2]!;
const seed = Number(process.argv[3] ?? CONFIG.seed);
const t0 = performance.now();
const m = generateVillage(seed);
const ms = Math.round(performance.now() - t0);
// Sand heights inside the village on a grid of half a metre, only where there is any: [column, row, millimetres].
const sand: number[][] = [];
const cols = CORE_HALF * 4;
for (let iz = 1; iz < cols; iz++)
  for (let ix = 1; ix < cols; ix++) {
    const h = m.terrain.at(ix / 2 - CORE_HALF, iz / 2 - CORE_HALF);
    if (h > 0.0005) sand.push([ix, iz, Math.round(h * 1000)]);
  }
writeFileSync(out, JSON.stringify({
  seed, half: CORE_HALF, FLOOR_H, PARAPET, STEP_RISE, STEP_RUN, DOOR_W, DOOR_H, PROP_SIZE,
  buildings: m.buildings.map((b) => ({ ...b, parapets: b.kind === 'shell' ? [] : parapetBoxes(b) })),
  yardWalls: m.yardWalls, props: m.props, streets: m.streets, square: m.square, mounds: m.mounds, breaches: m.breaches, sand, perches: m.perches, ambushes: m.ambushes, windows: m.windows,
}));
const kinds = (k: string): number => m.buildings.filter((b) => b.kind === k).length;
console.log(`seed ${seed}: ${m.buildings.length} buildings (${kinds('open')} enterable, ${kinds('shell')} ruins), ${m.buildings.filter((b) => b.stairs).length} stairs, ${m.yardWalls.length} walls, ${m.props.length} props, ${m.mounds.length} mounds, ${m.breaches.length} breaches (${m.breaches.filter((b) => b.kind === 'DOOR').length} doors), ${m.boxes.length} solids, posts ${m.perches.length}/${m.ambushes.length}/${m.windows.length}, ${ms} ms`);
