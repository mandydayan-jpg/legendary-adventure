import type { V3 } from './builder.ts';
import type { WeaponId } from '../../shared/units.ts';

/** Flat skeleton: every bone matrix is written directly in model space by the animator. */
export const B = {
  HIPS: 0, SPINE: 1, CHEST: 2, HEAD: 3, ARM_R: 4, FORE_R: 5, HAND_R: 6, ARM_L: 7, FORE_L: 8, HAND_L: 9,
  THIGH_R: 10, SHIN_R: 11, FOOT_R: 12, THIGH_L: 13, SHIN_L: 14, FOOT_L: 15, GUN: 16, MAG: 17,
} as const;
export const BONE_COUNT = 18;

export const SHOULDER_X = 0.2;
export const HIP_X = 0.095;
export const UPPER_ARM = 0.285;
export const FOREARM = 0.255;
export const THIGH = 0.43;
export const SHIN = 0.41;

/** Joint positions in the bind pose: standing straight, arms hanging, facing -Z. */
export const JOINTS: readonly V3[] = [
  [0, 0.96, 0], [0, 1.06, 0], [0, 1.22, 0], [0, 1.5, 0],
  [SHOULDER_X, 1.41, 0], [SHOULDER_X, 1.41 - UPPER_ARM, 0], [SHOULDER_X, 1.41 - UPPER_ARM - FOREARM, 0],
  [-SHOULDER_X, 1.41, 0], [-SHOULDER_X, 1.41 - UPPER_ARM, 0], [-SHOULDER_X, 1.41 - UPPER_ARM - FOREARM, 0],
  [HIP_X, 0.92, 0], [HIP_X, 0.92 - THIGH, 0], [HIP_X, 0.92 - THIGH - SHIN, 0],
  [-HIP_X, 0.92, 0], [-HIP_X, 0.92 - THIGH, 0], [-HIP_X, 0.92 - THIGH - SHIN, 0],
  [0, 0, 0], [0, 0, 0],
];

/** Points of interest on each weapon, relative to the right hand grip. The barrel points to -Z. */
export interface WeaponRig {
  /** Left hand. */
  left: V3;
  /** Where the stock meets the shoulder. */
  butt: V3;
  /** Rear end of the sight line, used by the first person view. */
  sight: V3;
  muzzle: V3;
  mag: V3;
  /** Case ejection port. */
  port: V3;
}
export const WEAPON_RIGS: Readonly<Record<WeaponId, WeaponRig>> = {
  CARBINE: { left: [0, 0.03, -0.31], butt: [0, 0.045, 0.265], sight: [0, 0.128, -0.02], muzzle: [0, 0.065, -0.62], mag: [0, 0.02, -0.105], port: [0.02, 0.07, -0.05] },
  LMG: { left: [0, 0.015, -0.3], butt: [0, 0.035, 0.3], sight: [0, 0.138, -0.02], muzzle: [0, 0.07, -0.82], mag: [0, -0.005, -0.12], port: [0.03, 0.06, -0.08] },
  DMR: { left: [0, 0.03, -0.34], butt: [0, 0.045, 0.28], sight: [0, 0.145, 0.06], muzzle: [0, 0.065, -0.84], mag: [0, 0.02, -0.11], port: [0.02, 0.07, -0.05] },
  ASSAULT_RIFLE: { left: [0, 0.03, -0.3], butt: [0, 0.02, 0.3], sight: [0, 0.112, -0.1], muzzle: [0, 0.065, -0.61], mag: [0, 0.02, -0.12], port: [0.02, 0.07, -0.06] },
  SNIPER_RIFLE: { left: [0, 0.03, -0.34], butt: [0, 0.0, 0.34], sight: [0, 0.15, 0.04], muzzle: [0, 0.065, -0.9], mag: [0, 0.02, -0.12], port: [0.02, 0.07, -0.06] },
  AT_LAUNCHER: { left: [0, 0.0, -0.2], butt: [0, 0.03, 0.06], sight: [-0.07, 0.19, -0.1], muzzle: [0, 0.1, -0.62], mag: [0, 0.1, -0.42], port: [0, 0.1, 0.62] },
};
