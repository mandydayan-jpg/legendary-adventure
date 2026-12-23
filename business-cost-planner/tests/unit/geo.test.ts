import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES } from '../../src/data/index.ts';
import { allCities, citiesAround } from '../../src/geo/gazetteer.ts';
import { distanceMeters, geodesicCircle, project, unproject, wrapLongitude } from '../../src/geo/geodesy.ts';
import { boundsOf, countryAt, countryOutlines } from '../../src/geo/outlines.ts';
import { parseCoordinates } from '../../src/geo/parse.ts';
import { chainOf, childrenOf, countryNames, curatedPlaces, neighbourhoodsWithin, placeAt } from '../../src/geo/places.ts';
import { createPlaceSearch, normalise } from '../../src/geo/search.ts';
import { chainFor, nearbyFor, selectPlace, selectPoint, selectTypedAddress, withRadius } from '../../src/geo/selection.ts';
import { LocationSelection } from '../../src/engine/schema.ts';

const { search, placeInAddress } = createPlaceSearch(COUNTRY_CODES);
const first = (query: string): string | undefined => search(query)[0]?.id;

describe('geodesy', () => {
  it('measures known distances', () => {
    const km = distanceMeters({ lat: 32.0809, lon: 34.7806 }, { lat: 31.769, lon: 35.2163 }) / 1000;
    expect(km).toBeCloseTo(53.8, 0);
    expect(distanceMeters({ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 })).toBeLessThan(23_000);
  });

  it('projects and returns to the same point', () => {
    const point = { lat: -33.45, lon: -70.66 };
    const { x, y } = project(point);
    const back = unproject(x, y);
    expect(back.lat).toBeCloseTo(point.lat, 9);
    expect(back.lon).toBeCloseTo(point.lon, 9);
    expect(project({ lat: 90, lon: 0 }).y).toBeCloseTo(0, 6);
    expect([wrapLongitude(190), wrapLongitude(-190), wrapLongitude(180)]).toEqual([-170, 170, -180]);
  });

  it('draws circles of constant ground distance', () => {
    const center = { lat: 60, lon: 25 };
    for (const point of geodesicCircle(center, 5000, 12)) expect(distanceMeters(center, point)).toBeCloseTo(5000, 3);
  });
});

describe('coordinates as text', () => {
  it.each([
    ['32.0562, 34.7700', 32.0562, 34.77],
    ['32.0562 34.77', 32.0562, 34.77],
    ['-33.86,151.21', -33.86, 151.21],
    ['33.86S 151.21E', -33.86, 151.21],
    ['40.7142° N, 73.9535° W', 40.7142, -73.9535],
    ['\u200e32.05,\u200e 34.77', 32.05, 34.77],
    ['\u221233.86, 151.21', -33.86, 151.21],
    ['0,0', 0, 0],
  ])('reads %s', (text, lat, lon) => {
    expect(parseCoordinates(text)).toEqual({ ok: true, point: { lat, lon } });
  });

  it('reads degrees, minutes and seconds', () => {
    const parsed = parseCoordinates('32°03\'22.3"N 34°46\'12"E');
    expect(parsed?.ok === true && parsed.point.lat).toBeCloseTo(32.05619, 5);
    expect(parsed?.ok === true && parsed.point.lon).toBeCloseTo(34.77, 5);
  });

  it('explains what is out of range', () => {
    expect(parseCoordinates('151.21, -33.86')).toEqual({ ok: false, reason: 'swapped' });
    expect(parseCoordinates('200.5, 10')).toEqual({ ok: false, reason: 'latitude' });
    expect(parseCoordinates('10.5, 190')).toEqual({ ok: false, reason: 'longitude' });
  });

  it.each(['', 'Berlin', '12 34', '1,2,3', '32.05', '32°99\'00"N 34°46\'12"E', 'NaN, NaN', '1e5, 3'])(
    'leaves %s to the text search',
    (text) => {
      expect(parseCoordinates(text)).toBeNull();
    },
  );
});

describe('place search', () => {
  it('finds places in Hebrew and in Latin letters', () => {
    expect(first('תל אביב')).toBe('il-tlv');
    expect(first('tel aviv')).toBe('il-tlv');
    expect(first('פלורנטין')).toBe('il-tlv-florentin');
    expect(first('shoreditch')).toBe('gb-shoreditch');
    expect(first('Neukölln')).toBe('de-ber-nk');
    expect(first('neukolln')).toBe('de-ber-nk');
    expect(search('צרפת')[0]).toMatchObject({ scope: 'country', country: 'FR' });
    expect(search('פריז')[0]).toMatchObject({ scope: 'city', country: 'FR' });
  });

  it('narrows by country and ranks by size', () => {
    expect(search('London')[0]?.country).toBe('GB');
    expect(search('london canada')[0]?.country).toBe('CA');
    expect(search('berl')[0]?.id).toBe('de-ber');
    expect(search('Lagos')[0]?.country).toBe('NG');
  });

  it('does not list a place twice', () => {
    const ids = search('ירושלים').map((hit) => hit.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe('il-jlm');
  });

  it('finds every country by its Hebrew and by its English name', () => {
    const lost = COUNTRY_CODES.filter((code) =>
      countryNames(code).slice(0, 2).some((name) => !search(name).some(({ id }) => id === `c-${code.toLowerCase()}`)),
    );
    // Two of them are uninhabited, and Tokelau has no town.
    expect(lost).toEqual(['BV', 'TK', 'UM']);
  });

  it('returns nothing for noise', () => {
    for (const text of ['', '   ', '!!!', 'zzzzqqq', '<script>']) expect(search(text)).toEqual([]);
  });

  it('ignores accents, Hebrew points and quotes', () => {
    expect(normalise('São  Paulo')).toBe('sao paulo');
    expect(normalise("ז'נבה")).toBe('זנבה');
    expect(normalise('Łódź')).toBe('lodz');
    expect(normalise('תֵּל־אָבִיב')).toBe('תל אביב');
  });

  it('finds the city at the end of an address', () => {
    expect(placeInAddress('דיזנגוף 99, תל אביב')?.id).toBe('il-tlv');
    expect(placeInAddress('דיזנגוף 99 תל אביב')?.id).toBe('il-tlv');
    expect(placeInAddress('10 Curtain Road, London EC2A 3AR, UK')?.id).toBe('gb-ldn');
    expect(placeInAddress('Oranienstraße 12, 10999 Berlin')?.id).toBe('de-ber');
    expect(placeInAddress('Bedford Ave 200, Brooklyn, New York')?.id).toBe('us-nyc-bk');
    expect(placeInAddress('Main street 5')).toBeNull();
    expect(placeInAddress('')).toBeNull();
  });
});

describe('from a point to a place', () => {
  const at = (lat: number, lon: number) => placeAt({ lat, lon });

  it('recognises neighbourhoods, cities and their parents', () => {
    expect(at(32.0565, 34.7705)).toMatchObject({ country: 'IL', place_id: 'il-tlv-florentin' });
    expect(at(51.5265, -0.081)).toMatchObject({ country: 'GB', place_id: 'gb-shoreditch' });
    expect(chainOf('us-nyc-wb', 'US').map((level) => level.id)).toEqual(['us-nyc-wb', 'us-nyc-bk', 'us-nyc', 'us-ny', 'c-us']);
    expect(chainOf(null, 'FR')).toEqual([{ id: 'c-fr', scope: 'country', name: 'צרפת' }]);
  });

  it('does not hand neighbouring cities to the metropolis', () => {
    const levels = (lat: number, lon: number, country: string) =>
      chainOf(at(lat, lon)?.place_id ?? null, country).map((level) => level.id);
    expect(levels(32.0823, 34.8142, 'IL')).not.toContain('il-tlv'); // Ramat Gan
    expect(levels(32.072, 34.811, 'IL')).not.toContain('il-tlv'); // Givatayim
    expect(levels(32.0745, 34.792, 'IL')).toContain('il-tlv'); // Azrieli Center
    expect(levels(40.7178, -74.0431, 'US')).not.toContain('us-nyc'); // Jersey City
    expect(levels(52.4, 13.06, 'DE')).not.toContain('de-ber'); // Potsdam
  });

  it('tells the boroughs of New York apart', () => {
    const levels = (lat: number, lon: number) => chainOf(at(lat, lon)?.place_id ?? null, 'US').map((level) => level.id);
    expect(levels(40.7075, -74.0113)).toContain('us-nyc-mn'); // Wall Street
    expect(levels(40.7711, -73.9742)).toContain('us-nyc-mn'); // Central Park
    expect(levels(40.7033, -73.9881)).toContain('us-nyc-bk'); // DUMBO
  });

  it('offers the other cities a point may belong to', () => {
    const names = (at(40.7447, -73.9485)?.other_places ?? []).map((id) => chainOf(id, 'US')[0]?.name); // Long Island City
    expect(names).toContain('Queens');
    expect(at(32.084, 34.801)?.other_places).toContain('il-tlv'); // the Diamond Exchange, on the edge of Ramat Gan
  });

  it('places the districts of a curated city under it', () => {
    const charlottenburg = at(52.5167, 13.3);
    expect(chainOf(charlottenburg?.place_id ?? null, 'DE').map((level) => level.id)).toContain('de-ber');
  });

  it('falls back to the country in the countryside and names the nearest city', () => {
    const negev = at(30.5, 34.9);
    expect(negev).toMatchObject({ country: 'IL', place_id: null });
    expect(negev?.near?.distance_m).toBeGreaterThan(10_000);
  });

  it('offers the other country near a border', () => {
    const kehl = at(48.575, 7.8);
    expect([kehl?.country, ...(kehl?.alternatives ?? [])].toSorted()).toEqual(['DE', 'FR']);
    expect(placeAt({ lat: 48.575, lon: 7.8 }, 'DE')?.country).toBe('DE');
  });

  it('returns nothing at open sea', () => {
    expect(at(0, -30)).toBeNull();
    expect(at(33.5, 32)).toBeNull();
  });

  it('puts a million-person city in its own country every time', () => {
    const wrong = allCities()
      .filter((city) => city.population >= 1_000_000)
      .filter((city) => placeAt(city)?.country !== city.country)
      .map((city) => city.name);
    expect(wrong).toEqual([]);
  });

  it('keeps countries across the date line in one piece', () => {
    // Longitudes that jump from 180 to -180 would draw a band around the globe.
    const jumps = countryOutlines().flatMap(({ code, polygons }) =>
      polygons.flat().filter((ring) => ring.some(([lon], index) => Math.abs(lon - (ring[index - 1]?.[0] ?? lon)) > 180)).map(() => code),
    );
    expect(jumps).toEqual(['AQ']); // the straight closing edge under the South Pole
    expect(boundsOf('RU')?.[2]).toBeGreaterThan(188);
    expect(countryAt({ lat: 66, lon: 178 })).toBe('RU');
    expect(countryAt({ lat: 66, lon: -174 })).toBe('RU');
    expect(countryAt({ lat: 65, lon: -164 })).toBe('US');
    expect(countryAt({ lat: 71.1, lon: -179.4 })).toBe('RU');
    expect(countryAt({ lat: -16.85, lon: -179.95 })).toBe('FJ');
    expect(countryAt({ lat: -16.6, lon: 179.2 })).toBe('FJ');
    for (const lon of [-179, -90, 0, 90, 179]) expect(countryAt({ lat: -85, lon })).toBe('AQ');
  });

  it('tells territories with taxes of their own from the country that they belong to', () => {
    const countryOf = (lat: number, lon: number): string | undefined => placeAt({ lat, lon })?.country;
    expect(countryOf(23.9, 121.2)).toBe('TW');
    expect(countryOf(4, -53)).toBe('GF');
    expect(countryOf(-21.1, 55.5)).toBe('RE');
    expect(countryOf(78.9, 17)).toBe('SJ');
    expect(countryOf(46.6, 2.4)).toBe('FR');
    expect(countryOf(61.5, 9)).toBe('NO');
    // The outlines hold no border between Serbia and Kosovo, so the page offers both.
    expect(placeAt({ lat: 42.55, lon: 20.75 })).toMatchObject({ country: 'XK', alternatives: ['RS'] });
    expect(countryOf(43.9, 20.9)).toBe('RS');
  });

  it('gives every outline a code from the list of countries', () => {
    const codes = countryOutlines().map(({ code }) => code);
    expect(codes.filter((code) => code !== '' && !COUNTRY_CODES.includes(code))).toEqual([]);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('reads country outlines', () => {
    expect(countryAt({ lat: 48.85, lon: 2.35 })).toBe('FR');
    expect(countryAt({ lat: 0, lon: -30 })).toBeNull();
    const box = boundsOf('FR');
    expect(box?.[1]).toBeGreaterThan(40); // mainland, without the overseas territories
    expect(citiesAround({ lat: 48.85, lon: 2.35 }, 0).inside[0]?.city.country).toBe('FR');
  });
});

describe('selections', () => {
  it('states the level that the user actually chose', () => {
    const [florentin] = search('פלורנטין');
    const [france] = search('צרפת');
    if (!florentin || !france) throw new Error('missing fixtures');
    expect(selectPlace(florentin).precision).toBe('neighborhood');
    expect(selectPlace(france)).toMatchObject({ precision: 'country', place_id: null });
    expect(selectPoint({ lat: 32.0565, lon: 34.7705 })?.selection.precision).toBe('exact_address');
  });

  it('turns any selection into a zone and back', () => {
    const point = selectPoint({ lat: 32.0565, lon: 34.7705 })?.selection;
    if (!point) throw new Error('missing point');
    const zone = withRadius(point, 1500);
    expect(zone).toMatchObject({ precision: 'radius_zone', radius_m: 1500 });
    expect(withRadius(zone, null)).toEqual(point);
    expect(withRadius(point, 5).radius_m).toBe(50);
    expect(withRadius(point, 1e9).radius_m).toBe(50_000);
  });

  it('never claims that a typed address was verified', () => {
    const city = placeInAddress('דיזנגוף 99, תל אביב');
    if (!city) throw new Error('missing city');
    expect(selectTypedAddress('דיזנגוף 99, תל אביב', city)).toMatchObject({
      kind: 'address',
      address: 'דיזנגוף 99, תל אביב',
      address_verified: false,
      precision: 'city',
      place_id: 'il-tlv',
    });
  });

  it('collects the neighbourhoods inside the radius', () => {
    const zone = selectPoint({ lat: 52.51, lon: 13.41 }, { radius: 4000 })?.selection;
    if (!zone) throw new Error('missing zone');
    expect(nearbyFor(zone).map((place) => place.id).toSorted()).toEqual(['de-ber-fk', 'de-ber-mitte', 'de-ber-nk']);
    expect(nearbyFor(withRadius(zone, null))).toEqual([]);
    expect(neighbourhoodsWithin({ lat: 0, lon: 0 }, 1000)).toEqual([]);
    expect(chainFor(zone).at(-1)?.id).toBe('c-de');
  });

  it('produces selections that pass the schema', () => {
    for (const hit of ['תל אביב', 'France', 'Lagos', 'Tokyo'].flatMap((query) => search(query))) {
      expect(LocationSelection.safeParse(selectPlace(hit)).error).toBeUndefined();
    }
  });

  it('knows every curated place by its own centre', () => {
    for (const place of curatedPlaces().filter((entry) => entry.scope !== 'region')) {
      const found = placeAt(place);
      expect(found?.country).toBe(place.country);
      expect(chainOf(found?.place_id ?? null, place.country).map((level) => level.id)).toContain(place.id);
    }
    expect(childrenOf('us-nyc').map((child) => child.id)).toEqual(['us-nyc-bk', 'us-nyc-mn']);
  });
});
