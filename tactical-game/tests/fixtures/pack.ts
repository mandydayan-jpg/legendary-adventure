import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Pack } from '../../src/client/render/assets.ts';

const KINDS = { i1: Int8Array, u1: Uint8Array, i2: Int16Array, u2: Uint16Array, u4: Uint32Array, f4: Float32Array } as const;
/** Reads one of the packed models that the game loads, straight from the folder of its assets. */
export function read<M>(file: string): Pack<M> {
  const raw = readFileSync(new URL(`../../public/assets/${file}`, import.meta.url));
  const b = raw[0] === 0x1f ? gunzipSync(raw) : raw;
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const hl = new DataView(buf).getUint32(4, true);
  const { meta, ...list } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))) as { meta: M };
  const a: Pack<M>['a'] = {};
  for (const [k, [kind, at, n]] of Object.entries(list as Record<string, [keyof typeof KINDS, number, number]>)) a[k] = new KINDS[kind](buf, 8 + hl + at, n);
  return { meta, a };
}
