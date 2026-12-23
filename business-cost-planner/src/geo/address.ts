import { countryNames, namedStates, stateByCode, type Area } from './names.ts';
import { isCountry, normalise, type Entry, type Words } from './place-index.ts';

/** A stretch of an address between two commas. */
interface Part {
  readonly words: Words;
  /** The same with house numbers and postcodes. */
  readonly all: Words;
  /** Short words in capitals, which belong to a postcode or a province: `1012 LG Amsterdam`, `Roma RM`. */
  readonly codes: ReadonlySet<string>;
}

/** A slash between two names also separates them: `Beyoğlu/İstanbul`. */
const SEPARATOR = /[,;\n]|(?<=\p{L})\/(?=\p{L})/u;
const CODE = /(?<![\p{L}\p{N}])\p{Lu}{1,3}(?![\p{L}\p{N}])/gu;
const HOUSE_NUMBER = /^\d{1,3}\p{L}?$/u;
/** French business mail: `13001 Marseille Cedex 1`. */
const CEDEX = 'cedex';

const hasDigit = (word: string): boolean => /\d/.test(word);
const wordsIn = (parts: readonly Part[]): Words => parts.flatMap((part) => part.words);

function split(address: string): readonly Part[] {
  // In an address that is all capitals, `ST` is a street.
  const hasCodes = /\p{Ll}/u.test(address);
  return address
    .split(SEPARATOR)
    .map((text) => {
      const all = normalise(text).split(' ').filter((word) => word !== '');
      return { all, words: all.filter((word) => !hasDigit(word)), codes: new Set(hasCodes ? text.match(CODE)?.map(normalise) : []) };
    })
    .filter(({ all }) => all.length > 0);
}

/**
 * Finds the place that a free-text address belongs to, or the country when the
 * city is not known. It would rather find nothing than a namesake elsewhere.
 */
export function createAddressReader(countries: readonly string[], entries: () => readonly Entry[]): (address: string) => Entry | null {
  let areas: ReadonlyMap<string, Area> | undefined;
  /** A country or a state by its full name; a state may be asked for within one country. */
  function areaNamed(text: string, country?: string): Area | null {
    areas ??= new Map([
      ...namedStates().map(([name, area]) => [`${area.country} ${normalise(name)}`, area] as const),
      ...countries.flatMap((code) => countryNames(code).map((name) => [normalise(name), { country: code, state: null }] as const)),
    ]);
    const keys = country === undefined ? [text, `US ${text}`, `CA ${text}`, `AU ${text}`] : [`${country} ${text}`];
    for (const key of keys) {
      const area = areas.get(key);
      if (area) return area;
    }
    return null;
  }

  function largest(area: Area | null, accept: (candidate: Entry) => boolean): Entry | null {
    let best: Entry | null = null;
    for (const candidate of entries()) {
      const { country, state } = candidate.area;
      const inside = area === null || (country === area.country && (area.state === null || state === area.state));
      if (inside && candidate.weight > (best?.weight ?? -1) && !isCountry(candidate) && accept(candidate)) best = candidate;
    }
    return best;
  }

  /** Every word is explained: one full name of a city, and around it only its state or country. */
  const cityOf = (words: Words, area: Area | null): Entry | null =>
    words.length === 0
      ? null
      : largest(area, ({ names, context }) =>
          names.some((name) => name.words.every((word) => words.includes(word)) && words.every((word) => name.words.includes(word) || context.includes(word))),
        );

  /** A full name of a city, and around it only codes. */
  const cityBeside = ({ words, codes }: Part, area: Area | null): Entry | null =>
    largest(area, ({ names }) =>
      names.some((name) => {
        const from = words.findIndex((_, start) => name.words.every((word, offset) => words[start + offset] === word));
        return from >= 0 && words.toSpliced(from, name.words.length).every((word) => codes.has(word) || word === CEDEX);
      }),
    );

  const countryEntry = (country: string): Entry | null => entries().find((candidate) => isCountry(candidate) && candidate.area.country === country) ?? null;

  /** The longest ending that names a place. What stands before a house number is the street: `דרך יפו 5`. */
  function placeAtEnd({ all }: Part, country: Area | null): Entry | null {
    const words = all.slice(all.findLastIndex((word) => HOUSE_NUMBER.test(word)) + 1).filter((word) => !hasDigit(word));
    for (const start of words.keys()) {
      const ending = words.slice(start);
      const named = country ? null : areaNamed(ending.join(' '));
      const city = cityOf(ending, country ?? (named && { country: named.country, state: null }));
      if (city) return city;
      if (named) return countryEntry(named.country);
    }
    return null;
  }

  /** The country or state at the end, and the number of parts before it. */
  function areaAtEnd(parts: readonly Part[]): { readonly area: Area | null; readonly end: number } {
    const textAt = (position: number): string => parts[position]?.words.join(' ') ?? '';
    const last = parts.length - 1;
    const area = areaNamed(textAt(last));
    if (area?.state === null) {
      const state = areaNamed(textAt(last - 1), area.country) ?? stateByCode(textAt(last - 1), area.country);
      return state ? { area: state, end: last - 1 } : { area, end: last };
    }
    if (area) return { area, end: last };
    // `CA 94043`: with a postcode beside it, the code means a state and not Canada.
    const state = parts[last]?.all.some(hasDigit) === true ? stateByCode(textAt(last)) : null;
    return state ? { area: state, end: last } : { area: null, end: parts.length };
  }

  return (address) => {
    const parts = split(address);
    const [street] = parts;
    if (!street) return null;
    const { area, end } = areaAtEnd(parts);
    const country = area && { country: area.country, state: null };

    // The city and everything after it. The street before it, if any, does not matter.
    for (const start of [...parts.keys()].slice(1, end).concat(0)) {
      // The country alone would find its namesakes: there is a Lebanon in Pennsylvania.
      if (wordsIn(parts.slice(start, end)).length === 0) continue;
      const city = cityOf(wordsIn(parts.slice(start)), null);
      if (city) return city;
    }
    // `Oxford, MS`: the code may mean a state, and the only Oxford on the list is another one.
    if (area === null && parts.length > 1 && stateByCode(wordsIn(parts.slice(-1)).join(' '))) return null;

    // Something unknown stands beside the city, such as a district or a province.
    for (const part of parts.slice(1, end).toReversed()) {
      const city = cityOf(part.words, area) ?? cityBeside(part, area);
      if (city) return city;
    }
    // Nothing but a street is left: the city may be in the same part, or have the name of its state or country.
    if (wordsIn(parts.slice(1, end)).length === 0) {
      const place = (end > 0 ? placeAtEnd(street, country) : null) ?? (area && cityOf(wordsIn(parts.slice(end, end + 1)), country));
      if (place) return place;
    }
    return area && countryEntry(area.country);
  };
}
