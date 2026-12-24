import raw from '../../data/outfits.json' with { type: 'json' };

/** Clothes of the red side by profile, see data/outfits.json. Only the list exists: shapes and textures are [NOT IMPLEMENTED]. */
export type OutfitId = 'URBAN_ASSAULT' | 'DESERT_RAID' | 'MOUNTAIN_BORDER';
export type Slot = 'HEAD' | 'TORSO' | 'VEST' | 'HANDS' | 'LEGS' | 'FEET';
export interface Garment {
  id: string;
  name: string;
  covers?: string;
  pattern: string;
  /** Colours of the cloth, sRGB. */
  colors: string[];
  /** 0 = new, 1 = worn out. */
  wear: number;
  model: string;
  texture: string;
}
export interface Outfit {
  id: OutfitId;
  name: string;
  inspiration: string;
  slots: { slot: Slot; name: string; assumption?: string; options: Garment[] }[];
}
export const OUTFITS = raw.red as unknown as readonly Outfit[];
export const OUTFIT_IDS = OUTFITS.map((o) => o.id);
