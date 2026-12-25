import { CONFIG } from '../../shared/config.ts';

export type Tier = 0 | 1 | 2;

/** Everything that scales with the device. Tier 0 is meant for weak phones, tier 2 for computers with their own graphics chip. */
export interface Quality {
  tier: Tier;
  /** Second texture scale against repeats, ripples on puddles. */
  rich: boolean;
  textureSize: number;
  propTexture: boolean;
  lightmap: boolean;
  aniso: number;
  /** Nested shadow maps. The last one is wide, holds only things that do not move and is drawn again when the sun or the player has moved on. */
  shadows: readonly { half: number; size: number; every: number }[];
  /** Samples at the edges of shadows. From five on, places away from an edge take only five. */
  shadowTaps: number;
  /** Farthest visible ground, small parts of the village and plants, in metres. */
  viewM: number;
  propsM: number;
  plantsM: number;
  /** Pieces of terrain kept in graphics memory. */
  tiles: number;
  /** Detailed geometry within this many metres. */
  nearDist: number;
  envSize: number;
  envEvery: number;
  /** Resolution of the mirrored view for puddles, 0 = reflections from the cube map only. */
  mirror: number;
  ao: boolean;
  samples: number;
  /** Upper limit of the device pixel ratio and lower limit of the dynamic resolution scale. */
  maxPixelRatio: number;
  minScale: number;
  particles: number;
  casings: number;
}

const D = CONFIG.devices;
const view = (d: { viewM: number; villageDetailM: number; propsM: number; plantsM: number }): Pick<Quality, 'viewM' | 'nearDist' | 'propsM' | 'plantsM'> => ({ viewM: d.viewM, nearDist: d.villageDetailM, propsM: d.propsM, plantsM: d.plantsM });

/** Distances come from config.json, profiles weakPhone, phone and desktop. */
export const QUALITY: Readonly<Record<Tier, Quality>> = {
  0: {
    tier: 0, rich: false, textureSize: 256, propTexture: false, lightmap: false, aniso: 2, shadowTaps: 3, envSize: 64, envEvery: 6, mirror: 0, ao: false, samples: 0, maxPixelRatio: 1.25, minScale: 0.5, particles: 240, casings: 24, tiles: 72, ...view(D.weakPhone),
    shadows: [{ half: D.weakPhone.shadowNearM, size: 1024, every: 1 }, { half: D.weakPhone.shadowFarM, size: 1024, every: 1 }],
  },
  1: {
    tier: 1, rich: false, textureSize: 512, propTexture: false, lightmap: false, aniso: 4, shadowTaps: 8, envSize: 64, envEvery: 4, mirror: 0, ao: false, samples: 2, maxPixelRatio: 1.5, minScale: 0.55, particles: 480, casings: 48, tiles: 112, ...view(D.phone),
    shadows: [{ half: D.phone.shadowNearM, size: 1536, every: 1 }, { half: D.phone.shadowFarM, size: 2048, every: 1 }],
  },
  2: {
    tier: 2, rich: true, textureSize: 1024, propTexture: true, lightmap: true, aniso: 8, shadowTaps: 16, envSize: 256, envEvery: 2, mirror: 0.5, ao: true, samples: 4, maxPixelRatio: 2, minScale: 0.6, particles: 1000, casings: 128, tiles: 200, ...view(D.desktop),
    shadows: [{ half: D.desktop.shadowNearM, size: 2048, every: 1 }, { half: 52, size: 2048, every: 2 }, { half: D.desktop.shadowFarM, size: 4096, every: 1 }],
  },
};

export interface DeviceInfo {
  touch: boolean;
  cores: number;
  /** GiB as reported by the browser, 0 when it does not say. */
  memory: number;
  /** Name of the graphics chip, empty when WebGL 2 is missing. */
  gpu: string;
}

function gpuName(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return '';
  let name = String(gl.getParameter(gl.RENDERER));
  // Some browsers only say "WebKit WebGL" here and keep the real name in an extension.
  if (/^webkit/i.test(name)) {
    const more = gl.getExtension('WEBGL_debug_renderer_info');
    if (more) name = String(gl.getParameter(more.UNMASKED_RENDERER_WEBGL));
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name || 'WebGL 2';
}

export function deviceInfo(): DeviceInfo {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return { touch: matchMedia('(pointer: coarse)').matches, cores: nav.hardwareConcurrency || 0, memory: nav.deviceMemory ?? 0, gpu: gpuName() };
}

/** First guess from what the browser reveals. The running game corrects it by measured frame time. */
export function guessTier(d: DeviceInfo): Tier {
  const soft = /swiftshader|llvmpipe|software|basic render/i.test(d.gpu);
  if (soft) return 0;
  // Graphics inside of office processors cannot draw the full detail in time.
  if (/intel.*(\bu?hd\b|gma)/i.test(d.gpu)) return 1;
  if (d.touch) return (d.cores && d.cores <= 4) || (d.memory && d.memory <= 3) ? 0 : 1;
  return (d.cores && d.cores <= 2) || (d.memory && d.memory <= 4) ? 1 : 2;
}
