/** Damage rules of the vehicles. They never explode, and only two things set one on fire. */

/** Rounds that must hit the engine cover itself before the engine burns. */
export const ENGINE_HITS_TO_BURN = 200;
export const STEAM_HITS = 70;
export const SMOKE_HITS = 140;
/** Seconds the earlier stages last at least before open fire, also after an explosion. */
export const STEAM_SEC = 1.5;
export const SMOKE_SEC = 3;
export const BURN_SEC = 40;

export const STAGE = { OK: 0, STEAM: 1, SMOKE: 2, FIRE: 3, BURNT: 4 } as const;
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
