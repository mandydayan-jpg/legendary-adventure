import raw from '../../config.json' with { type: 'json' };
import { clamp } from './math.ts';

/** World settings from config.json. One unit is one metre everywhere in the code. */
export const CONFIG = raw;

/** The map grows in whole steps so that the terrain tiles always meet the edge of the village. */
export const MAP_SIZE = clamp(Math.round(raw.map.sizeM / raw.map.sizeStepM) * raw.map.sizeStepM, raw.map.minSizeM, raw.map.maxSizeM);
export const MAP_HALF = MAP_SIZE / 2;
export const CORE_HALF = raw.village.sizeM / 2;
export const FLOOR_H = raw.village.floorHeightM;
