/** Damage rules of the vehicles, and where they are solid. They never explode, and only two things set one on fire. */

/** In the axes of the vehicle: x0, x1, y0, y1, z0, z1. x right, y up, front towards -z, origin on the ground between the axles. */
export type CarBox = readonly [number, number, number, number, number, number];
export interface CarShape {
  /** The engine cover. Only rounds that hit it count for a fire. */
  engine: CarBox;
  body: readonly CarBox[];
  /** Ends of the bumpers along z and half the width without the mirrors. */
  front: number;
  back: number;
  side: number;
  /** Middle of the wheels. */
  wheel: { x: number; front: number; rear: number };
}
/** Models that exist. The same numbers stand in the packed model, tests/vehicles.test.ts compares them. */
export const SHAPES = {
  PICKUP: {
    engine: [-0.8, 0.8, 0.62, 1.17, -2.45, -1.05],
    body: [[-0.93, 0.93, 0.3, 0.62, -2.45, -1.05], [-0.93, 0.93, 0.36, 1.17, -1.05, 1.08], [-0.72, 0.72, 1.17, 1.82, -0.62, 1.06], [-0.93, 0.93, 0.42, 1.24, 1.08, 2.79]],
    front: -2.49, back: 2.9, side: 0.95, wheel: { x: 0.8, front: -1.575, rear: 1.575 },
  },
} as const satisfies Record<string, CarShape>;
export type VehicleKind = keyof typeof SHAPES;
/** Place beside the driver's door where someone stands to get in or out, in the same axes. */
export const BESIDE_DOOR = { x: -1.5, z: 0.3 } as const;

/** Rounds that must hit the engine cover itself before the engine burns. */
export const ENGINE_HITS_TO_BURN = 200;
export const STEAM_HITS = 70;
export const SMOKE_HITS = 140;
/** Seconds the earlier stages last at least before open fire, also after an explosion. */
export const STEAM_SEC = 1.5;
export const SMOKE_SEC = 3;
export const BURN_SEC = 40;

export const STAGE = { OK: 0, STEAM: 1, SMOKE: 2, FIRE: 3, BURNT: 4 } as const;
/** Share of its power that the engine has left in each stage. Once there is fire it stands still. */
export const ENGINE_POWER = [1, 0.75, 0.4, 0, 0] as const;
export const STAGE_NAMES = ['תקין', 'אדים לבנים', 'עשן כהה', 'בוער', 'שרוף'] as const;

export interface VehicleState {
  id: number;
  /** Direct hits on the engine cover, nothing else counts. */
  engineHits: number;
  /** A grenade, launcher round, rocket or charge went off on or right next to it. */
  blasted: boolean;
  stage: number;
  /** Seconds in the present stage. */
  t: number;
}
export const makeVehicle = (id: number): VehicleState => ({ id, engineHits: 0, blasted: false, stage: STAGE.OK, t: 0 });

/** Highest stage the damage so far allows. */
export function allowedStage(v: VehicleState): number {
  if (v.blasted || v.engineHits >= ENGINE_HITS_TO_BURN) return STAGE.FIRE;
  return v.engineHits >= SMOKE_HITS ? STAGE.SMOKE : v.engineHits >= STEAM_HITS ? STAGE.STEAM : STAGE.OK;
}

/** Moves on by one stage at a time. Returns true when the stage has changed. */
export function stepVehicle(v: VehicleState, dt: number): boolean {
  v.t += dt;
  const max = allowedStage(v);
  let next = v.stage;
  if (v.stage === STAGE.OK && max > STAGE.OK) next = STAGE.STEAM;
  else if (v.stage === STAGE.STEAM && max > STAGE.STEAM && v.t >= STEAM_SEC) next = STAGE.SMOKE;
  else if (v.stage === STAGE.SMOKE && max > STAGE.SMOKE && v.t >= SMOKE_SEC) next = STAGE.FIRE;
  else if (v.stage === STAGE.FIRE && v.t >= BURN_SEC) next = STAGE.BURNT;
  if (next === v.stage) return false;
  v.stage = next;
  v.t = 0;
  return true;
}
