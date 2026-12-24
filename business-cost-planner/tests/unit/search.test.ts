import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES } from '../../src/data/index.ts';
import { cityById } from '../../src/geo/gazetteer.ts';
import { countryNames } from '../../src/geo/names.ts';
import { normalise, type PlaceHit } from '../../src/geo/place-index.ts';
import { createPlaceSearch } from '../../src/geo/search.ts';

const { search, placeInAddress } = createPlaceSearch(COUNTRY_CODES);
const first = (query: string): string | undefined => search(query)[0]?.id;

/** Places with data of their own by id; other cities by name and country. */
function nameOf(hit: PlaceHit | null | undefined): string | null {
  if (!hit) return null;
  const city = hit.id.startsWith('g-') ? cityById(hit.id.slice(2)) : null;
  return city ? [city.name, city.state, city.country].filter(Boolean).join(', ') : hit.id;
}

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

  it.each([
    ['UK', 'c-gb'],
    ['אנגליה', 'c-gb'],
    ['Scotland', 'c-gb'],
    ['USA', 'c-us'],
    ['ארה"ב', 'c-us'],
    ['ארה״ב', 'c-us'],
    ['UAE', 'c-ae'],
    ['Holland', 'c-nl'],
    ['Deutschland', 'c-de'],
    ['Italia', 'c-it'],
    ['Turkey', 'c-tr'],
    ['תורכיה', 'c-tr'],
    ['South Korea', 'c-kr'],
    ['Czech Republic', 'c-cz'],
    ['Ivory Coast', 'c-ci'],
    ['IL', 'c-il'],
  ])('knows the country as %s', (query, id) => {
    expect(first(query)).toBe(id);
  });

  it.each([
    ['New York', 'us-nyc'],
    ['New York, NY', 'us-nyc'],
    ['ת"א', 'il-tlv'],
    ['Roma', 'Rome, IT'],
    ['München', 'Munich, DE'],
    ['Muenchen', 'Munich, DE'],
    ['Wien', 'Vienna, AT'],
    ['Bombay', 'Mumbai, IN'],
    ['Saigon', 'Ho Chi Minh City, VN'],
    ['Kiev', 'Kyiv, UA'],
    ['דובאי', 'Dubai, AE'],
    ['וושינגטון', 'Washington, DC, US'],
    ['Beer Sheva', 'Beersheba, IL'],
    ['פתח תקוה', 'Petah Tikva, IL'],
    ['קריית גת', 'Kiryat Gat, IL'],
    ['קרית גת', 'Kiryat Gat, IL'],
    ['לוד', 'Lod, IL'],
    ['מודיעין', "Modi'in-Maccabim-Re'ut, IL"],
    ['אום אל פחם', 'Umm al-Fahm, IL'],
  ])('knows the city as %s', (query, name) => {
    expect(nameOf(search(query)[0])).toBe(name);
  });

  it.each([
    ['Portland, Maine', 'Portland, ME, US'],
    ['Portland, Oregon', 'Portland, OR, US'],
    ['Los Angeles, California', 'Los Angeles, CA, US'],
    ['London, Ontario', 'London, ON, CA'],
    ['Victoria, BC', 'Victoria, BC, CA'],
    ['Perth WA', 'Perth, WA, AU'],
  ])('tells namesakes apart by their state: %s', (query, name) => {
    expect(nameOf(search(query)[0])).toBe(name);
  });

  it('answers the name of a state with its largest cities', () => {
    expect(search('Texas', 3).map(nameOf)).toEqual(['Houston, TX, US', 'San Antonio, TX, US', 'Dallas, TX, US']);
    expect(nameOf(search('Queensland')[0])).toBe('Brisbane, QLD, AU');
    expect(search('קליפורניה', 5).every((hit) => nameOf(hit)?.endsWith(', CA, US'))).toBe(true);
  });

  it('puts the nearby one of two namesakes first', () => {
    expect(nameOf(search('ערד')[0])).toBe('Arad, IL');
    expect(search('Arad').map(nameOf)).toContain('Arad, RO');
    expect(search('בית לחם')[0]?.country).toBe('PS');
  });
});

describe('the place in an address', () => {
  it.each([
    ['דיזנגוף 99, תל אביב', 'il-tlv'],
    ['דיזנגוף 99 תל אביב', 'il-tlv'],
    ['הרצל 10, תל אביב-יפו, 6688312', 'il-tlv'],
    ['Herzl 10, Tel Aviv 6688312, Israel', 'il-tlv'],
    ['הרצל 5, חיפה, IL', 'il-hfa'],
    ['סוקולוב 5 הרצליה', 'Herzliya, IL'],
    ['10 Curtain Road, London EC2A 3AR, UK', 'gb-ldn'],
    ['10 Downing Street London UK', 'gb-ldn'],
    ['10 Downing Street London, UK', 'gb-ldn'],
    ['Oranienstraße 12, 10999 Berlin', 'de-ber'],
    ['Hauptstr. 5, 10115 Berlin, Germany', 'de-ber'],
    ['12 Rue de Rivoli, 75001 Paris, France', 'Paris, FR'],
    ['5 Rue X, 13001 Marseille Cedex 1, France', 'Marseille, FR'],
    ['Via Roma 1, 00184 Roma RM, Italy', 'Rome, IT'],
    ['Via Roma 1, 20121 Milano, Italia', 'Milan, IT'],
    ['Damrak 1, 1012 LG Amsterdam, Netherlands', 'Amsterdam, NL'],
    ['Nyhavn 1, 1051 København K, Denmark', 'Copenhagen, DK'],
    ['Rue de Lausanne 1, 1201 Genève, Switzerland', 'Geneva, CH'],
    ['Istiklal Cd. 5, 34430 Beyoğlu/İstanbul, Türkiye', 'Istanbul, TR'],
    ['1-1 Marunouchi, Chiyoda City, Tokyo 100-0005, Japan', 'Tokyo, JP'],
    ['MG Road 5, Bengaluru, Karnataka 560001, India', 'Bengaluru, IN'],
    ['Av. Paulista 1000, São Paulo - SP, 01310-100, Brazil', 'São Paulo, BR'],
    ['1 Rustaveli Ave, Tbilisi, Georgia', 'Tbilisi, GE'],
    ['5 Orchard Road, Singapore 238823', 'Singapore, SG'],
  ])('reads %s', (address, place) => {
    expect(nameOf(placeInAddress(address))).toBe(place);
  });

  it.each([
    ['Bedford Ave 200, Brooklyn, New York', 'us-nyc-bk'],
    ['5 Bedford Ave, Williamsburg, Brooklyn, NY 11211', 'us-nyc-wb'],
    ['350 5th Ave, New York', 'us-nyc'],
    ['350 5th Ave, New York, NY 10118, USA', 'us-nyc'],
    ['350 5th Ave New York', 'us-nyc'],
    ['1600 Pennsylvania Avenue NW, Washington, DC 20500', 'Washington, DC, US'],
    ['1 Peachtree St, Atlanta, Georgia', 'Atlanta, GA, US'],
    ['1 Main St, Portland, ME 04101, USA', 'Portland, ME, US'],
    ['1 Main St, Springfield, IL 62701', 'Springfield, IL, US'],
    ['100 Queen St W, Toronto, ON M5H 2N2, Canada', 'Toronto, ON, CA'],
    ['5 Dundas St, London, Ontario, Canada', 'London, ON, CA'],
    ['1 Macquarie St, Sydney NSW 2000, Australia', 'Sydney, NSW, AU'],
  ])('reads the state in %s', (address, place) => {
    expect(nameOf(placeInAddress(address))).toBe(place);
  });

  it.each([
    ['Paris Street 5, Haifa', 'il-hfa'],
    ['דרך יפו 5, חיפה', 'il-hfa'],
    ['יפו 5, ירושלים', 'il-jlm'],
    ['Flat 5, 10 London St, Nowhere, UK', 'c-gb'],
    ['FLAT 5, 10 LONDON ST, NOWHERE, UK', 'c-gb'],
    ['דרך יפו 5, ישראל', 'c-il'],
  ])('does not take a street for a city: %s', (address, place) => {
    expect(nameOf(placeInAddress(address))).toBe(place);
  });

  it('falls back to the country when the city is not known', () => {
    expect(placeInAddress('Main street 5, Nowhereville, France')?.id).toBe('c-fr');
    expect(placeInAddress('Main street 5, Israel')?.id).toBe('c-il');
    expect(placeInAddress('Main street 5 Israel')?.id).toBe('c-il');
    expect(placeInAddress('Hamra Street 5, 1103, Lebanon')?.id).toBe('c-lb');
    // There are cities of these names elsewhere: in the Philippines, in California.
    expect(placeInAddress('Calle 5 Mexico')?.id).toBe('c-mx');
    expect(placeInAddress('1 Main St, Dublin, OH 43017')?.id).toBe('c-us');
    expect(placeInAddress('1 Main St, Williamsville, New York')?.id).toBe('c-us');
  });

  it('finds nothing rather than a namesake', () => {
    for (const address of ['', ' , ', 'Main street 5', 'דרך יפו 5', '10 High St, Oxford, MS', 'something, somewhere', 'street 5, XX', '5, 6, 7']) {
      expect(placeInAddress(address)).toBeNull();
    }
  });
});
