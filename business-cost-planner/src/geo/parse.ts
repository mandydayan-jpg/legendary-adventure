import { MAX_LATITUDE, type LatLon } from './geodesy.ts';

export type ParsedCoordinates =
  | { readonly ok: true; readonly point: LatLon }
  | { readonly ok: false; readonly reason: 'latitude' | 'longitude' | 'swapped' };

const DECIMAL = /^([+-]?\d{1,3}(?:\.\d{1,12})?)\s*°?\s*([NS])?\s*([,;\s])\s*([+-]?\d{1,3}(?:\.\d{1,12})?)\s*°?\s*([EW])?$/i;
const SEXAGESIMAL =
  /^(\d{1,3})°\s*(\d{1,2})['′]\s*(?:(\d{1,2}(?:\.\d{1,6})?)["″]\s*)?([NS])[\s,;]+(\d{1,3})°\s*(\d{1,2})['′]\s*(?:(\d{1,2}(?:\.\d{1,6})?)["″]\s*)?([EW])$/i;
/** Marks that messaging apps and RTL text add around numbers, and typographic minus signs. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;
const MINUS = /[\u2212\u2013]/g;

function check(lat: number, lon: number): ParsedCoordinates {
  if (Math.abs(lat) > MAX_LATITUDE) {
    return { ok: false, reason: Math.abs(lat) <= 180 && Math.abs(lon) <= MAX_LATITUDE ? 'swapped' : 'latitude' };
  }
  if (Math.abs(lon) > 180) return { ok: false, reason: 'longitude' };
  return { ok: true, point: { lat, lon } };
}

const signed = (value: number, hemisphere: string | undefined): number =>
  hemisphere !== undefined && /[SW]/i.test(hemisphere) ? -Math.abs(value) : value;

/** Reads `32.0562, 34.7700`, `32.0562N 34.77E` or degrees-minutes-seconds. Null when the text is something else. */
export function parseCoordinates(input: string): ParsedCoordinates | null {
  const text = input.replace(INVISIBLE, '').replace(MINUS, '-').trim();

  const decimal = DECIMAL.exec(text);
  if (decimal) {
    const [, lat = '', northSouth, separator, lon = '', eastWest] = decimal;
    // Two bare whole numbers are more likely a house number and a postcode.
    const explicit = lat.includes('.') || lon.includes('.') || separator === ',' || northSouth !== undefined;
    return explicit ? check(signed(Number(lat), northSouth), signed(Number(lon), eastWest)) : null;
  }

  const dms = SEXAGESIMAL.exec(text);
  if (!dms) return null;
  const [, latD, latM, latS, northSouth, lonD, lonM, lonS, eastWest] = dms;
  if (Number(latM) >= 60 || Number(lonM) >= 60 || Number(latS ?? 0) >= 60 || Number(lonS ?? 0) >= 60) return null;
  const degrees = (d: string | undefined, m: string | undefined, s: string | undefined): number =>
    Number(d) + Number(m) / 60 + Number(s ?? 0) / 3600;
  return check(signed(degrees(latD, latM, latS), northSouth), signed(degrees(lonD, lonM, lonS), eastWest));
}
