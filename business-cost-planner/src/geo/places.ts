import type { PlaceRef } from '../engine/reference.ts';
import { citiesAround, cityById, type City } from './gazetteer.ts';
import { distanceMeters, geodesicCircle, type LatLon } from './geodesy.ts';
import { countryAt } from './outlines.ts';

/**
 * Places that carry reference data. Everything else comes from the gazetteer.
 * District centres and radii are our own approximations, not official boundaries.
 */
export interface CuratedPlace extends PlaceRef, LatLon {
  readonly parent: string;
  readonly country: string;
  readonly radius_m: number;
  /** Other names people type. */
  readonly aliases: readonly string[];
  /** Gazetteer rows that mean the same place. */
  readonly rows: readonly string[];
  /** Gazetteer places this close to the centre are districts of the city, not cities of their own. */
  readonly districts_within_m?: number;
}

type Row = readonly [
  id: string,
  scope: PlaceRef['scope'],
  name: string,
  parent: string,
  lat: number,
  lon: number,
  radius_m: number,
  aliases: readonly string[],
  rows: readonly string[],
  districts_within_m?: number,
];

const ROWS: readonly Row[] = [
  ['il-tlv', 'city', 'תל אביב-יפו', 'c-il', 32.0809, 34.7806, 6000, ['Tel Aviv', 'Yafo', 'Jaffa', 'תל אביב', 'יפו'], ['6adx', '6a9x']],
  ['il-tlv-florentin', 'neighborhood', 'פלורנטין', 'il-tlv', 32.0562, 34.77, 500, ['Florentin'], []],
  ['il-tlv-center', 'neighborhood', 'לב העיר', 'il-tlv', 32.068, 34.772, 700, ['Lev HaIr', 'Rothschild', 'רוטשילד'], []],
  ['il-tlv-north', 'neighborhood', 'הצפון הישן', 'il-tlv', 32.09, 34.776, 900, ['Old North'], []],
  ['il-tlv-hahayal', 'neighborhood', 'רמת החייל', 'il-tlv', 32.112, 34.839, 700, ['Ramat HaHayal'], []],
  ['il-jlm', 'city', 'ירושלים', 'c-il', 31.769, 35.2163, 7000, ['Jerusalem'], ['60yo', '4gpog']],
  ['il-hfa', 'city', 'חיפה', 'c-il', 32.813, 34.999, 5000, ['Haifa'], ['6bgx']],

  ['gb-ldn', 'city', 'לונדון', 'c-gb', 51.5085, -0.1257, 20_000, ['London'], ['1knxb'], 15_000],
  ['gb-shoreditch', 'neighborhood', "שורדיץ'", 'gb-ldn', 51.5265, -0.08, 700, ['Shoreditch', 'שורדיטש'], []],
  ['gb-hackney', 'neighborhood', 'האקני', 'gb-ldn', 51.545, -0.0553, 1300, ['Hackney', 'London Fields'], []],
  ['gb-city', 'neighborhood', 'הסיטי של לונדון', 'gb-ldn', 51.5155, -0.0922, 900, ['City of London', 'הסיטי'], []],
  ['gb-camden', 'neighborhood', 'קמדן', 'gb-ldn', 51.539, -0.1426, 1500, ['Camden'], []],
  ['gb-west-end', 'neighborhood', 'וסט אנד', 'gb-ldn', 51.513, -0.14, 1000, ['West End', 'Mayfair', 'Soho'], []],

  ['de-ber', 'city', 'ברלין', 'c-de', 52.5244, 13.4105, 17_000, ['Berlin'], ['1r8cv'], 16_000],
  ['de-ber-mitte', 'neighborhood', 'מיטה', 'de-ber', 52.52, 13.405, 1800, ['Mitte'], ['3wae6']],
  ['de-ber-fk', 'neighborhood', 'פרידריכסהיין-קרויצברג', 'de-ber', 52.5015, 13.424, 2200, ['Friedrichshain', 'Kreuzberg', 'קרויצברג', 'פרידריכסהיין'], ['1ptfl', '1qom5']],
  ['de-ber-nk', 'neighborhood', 'נויקלן', 'de-ber', 52.477, 13.431, 1800, ['Neukölln', 'Neukolln'], ['1peev']],

  ['us-ny', 'region', 'מדינת ניו יורק', 'c-us', 42.9, -75.5, 250_000, ['New York State'], []],
  ['us-nyc', 'city', 'ניו יורק', 'us-ny', 40.7143, -74.006, 25_000, ['New York City', 'NYC'], ['31x8l'], 20_000],
  ['us-nyc-bk', 'city', 'ברוקלין', 'us-nyc', 40.6501, -73.9496, 8000, ['Brooklyn'], ['31j4u']],
  ['us-nyc-mn', 'city', 'מנהטן', 'us-nyc', 40.7834, -73.9662, 7000, ['Manhattan'], ['31v2j']],
  ['us-nyc-mid', 'neighborhood', 'מידטאון', 'us-nyc-mn', 40.755, -73.984, 2000, ['Midtown'], []],
  ['us-nyc-dt', 'neighborhood', 'דאונטאון מנהטן', 'us-nyc-mn', 40.712, -74.009, 1700, ['Downtown Manhattan', 'Wall Street', 'Financial District'], []],
  ['us-nyc-wb', 'neighborhood', 'ויליאמסבורג', 'us-nyc-bk', 40.7142, -73.9535, 1300, ['Williamsburg'], ['329l0']],
  ['us-nyc-gp', 'neighborhood', 'גרינפוינט', 'us-nyc-bk', 40.7295, -73.9545, 1000, ['Greenpoint'], ['31q53']],
];

const CURATED: readonly CuratedPlace[] = ROWS.map(
  ([id, scope, name, parent, lat, lon, radius_m, aliases, rows, districts]) => ({
    id,
    scope,
    name,
    parent,
    lat,
    lon,
    radius_m,
    aliases,
    rows,
    country: id.slice(0, 2).toUpperCase(),
    ...(districts === undefined ? {} : { districts_within_m: districts }),
  }),
);
const curatedById = new Map(CURATED.map((place) => [place.id, place]));
const curatedByRow = new Map(CURATED.flatMap((place) => place.rows.map((row) => [row, place] as const)));

const hebrewRegions = new Intl.DisplayNames('he', { type: 'region' });
const englishRegions = new Intl.DisplayNames('en', { type: 'region' });

export function countryName(code: string): string {
  return hebrewRegions.of(code) ?? code;
}

export function countryNames(code: string): readonly string[] {
  return [hebrewRegions.of(code) ?? code, englishRegions.of(code) ?? code, code];
}

const toRef = ({ id, scope, name }: PlaceRef): PlaceRef => ({ id, scope, name });

function countryRef(code: string): PlaceRef {
  return { id: `c-${code.toLowerCase()}`, scope: 'country', name: countryName(code) };
}

export function childrenOf(placeId: string): readonly PlaceRef[] {
  return CURATED.filter((place) => place.parent === placeId).map(toRef);
}

/** The curated city that a gazetteer district belongs to, such as Charlottenburg in Berlin. */
function cityOfDistrict(city: City): CuratedPlace | null {
  return (
    CURATED.find(
      (place) =>
        place.districts_within_m !== undefined &&
        place.country === city.country &&
        (city.state === '' || city.state === 'NY') &&
        distanceMeters(place, city) <= place.districts_within_m,
    ) ?? null
  );
}

function curatedChain(place: CuratedPlace): PlaceRef[] {
  const parent = curatedById.get(place.parent);
  return [toRef(place), ...(parent ? curatedChain(parent) : [countryRef(place.country)])];
}

/** A place and its parents, finest first, ending with the country. */
export function chainOf(placeId: string | null, country: string): readonly PlaceRef[] {
  const curated = placeId === null ? undefined : curatedById.get(placeId);
  if (curated) return curatedChain(curated);

  const city = placeId?.startsWith('g-') === true ? cityById(placeId.slice(2)) : null;
  if (!city) return [countryRef(country)];
  const metropolis = cityOfDistrict(city);
  const own: PlaceRef = { id: `g-${city.id}`, scope: metropolis ? 'neighborhood' : 'city', name: cityLabel(city) };
  if (metropolis) return [own, ...curatedChain(metropolis)];
  const state = city.country === 'US' && city.state === 'NY' ? curatedById.get('us-ny') : undefined;
  return state ? [own, ...curatedChain(state)] : [own, countryRef(city.country)];
}

export function cityLabel(city: City): string {
  return city.hebrew === '' ? city.name : city.hebrew;
}

export function curatedPlaces(): readonly CuratedPlace[] {
  return CURATED;
}

/** The curated place that a gazetteer row stands for. */
export function curatedOf(city: City): CuratedPlace | null {
  return curatedByRow.get(city.id) ?? null;
}

/** Identifier under which a gazetteer city keeps its reference data. */
export function placeIdOf(city: City): string {
  return curatedOf(city)?.id ?? `g-${city.id}`;
}

/** Neighbourhoods with their own data whose centre lies within the radius. */
export function neighbourhoodsWithin(center: LatLon, radiusMeters: number): readonly PlaceRef[] {
  return CURATED.filter(
    (place) => place.scope === 'neighborhood' && distanceMeters(center, place) <= radiusMeters,
  ).map(toRef);
}

/* ---------- From coordinates to a place ---------- */

/** Beyond the built-up area by this much, a point is treated as countryside. */
const CITY_MARGIN_M = 3000;
/** Outlines are simplified, so any country this close is offered as an alternative. */
const BORDER_MARGIN_M = 6000;
/** Coastal points may fall outside the outline; farther out than this is open sea. */
const COAST_MARGIN_M = 40_000;

export interface PointPlace {
  readonly country: string;
  /** Other countries the point may belong to, when it lies close to a border. */
  readonly alternatives: readonly string[];
  /** Null in the countryside: only country-level data applies. */
  readonly place_id: string | null;
  /** Other places the point may belong to. City limits are approximated by discs, so the user has the last word. */
  readonly other_places: readonly string[];
  /** Nearest city when the point is outside all of them. */
  readonly near: { readonly name: string; readonly distance_m: number } | null;
}

const MAX_OTHER_PLACES = 4;

function neighbourhoodAt(point: LatLon, country: string): CuratedPlace | null {
  let best: { place: CuratedPlace; ratio: number } | null = null;
  for (const place of CURATED) {
    if (place.scope !== 'neighborhood' || place.country !== country) continue;
    const ratio = distanceMeters(point, place) / place.radius_m;
    if (ratio <= 1 && (!best || ratio < best.ratio)) best = { place, ratio };
  }
  return best?.place ?? null;
}

/** Null at open sea. `country` settles a border point when the user has chosen a side. */
export function placeAt(point: LatLon, country?: string): PointPlace | null {
  const outline = countryAt(point);
  const anywhere = citiesAround(point, CITY_MARGIN_M);
  const coastal = anywhere.nearest && anywhere.nearest.edge <= COAST_MARGIN_M ? anywhere.nearest.city.country : null;
  const [likeliest] = anywhere.inside;
  const inCity = likeliest && likeliest.edge <= 0 ? likeliest.city.country : null;
  // The outlines follow the map of the United Nations, which draws Kosovo inside Serbia. There the nearest city decides.
  const kosovo = outline === 'RS' && anywhere.nearest?.city.country === 'XK' ? 'XK' : null;
  const chosen = country ?? inCity ?? kosovo ?? outline ?? coastal;
  if (chosen === null) return null;

  const around = [inCity, kosovo, outline, ...geodesicCircle(point, BORDER_MARGIN_M, 12).map(countryAt)];
  const alternatives = [...new Set(around)].filter((code): code is string => code !== null && code !== chosen);

  const { inside, nearest } = citiesAround(point, CITY_MARGIN_M, chosen);
  const district = neighbourhoodAt(point, chosen);
  const candidates = new Set([...(district ? [district.id] : []), ...inside.map((near) => placeIdOf(near.city))]);
  const [place_id = null, ...others] = candidates;
  return {
    country: chosen,
    alternatives,
    place_id,
    other_places: others.slice(0, MAX_OTHER_PLACES),
    near: place_id === null && nearest ? { name: cityLabel(nearest.city), distance_m: nearest.distance } : null,
  };
}
