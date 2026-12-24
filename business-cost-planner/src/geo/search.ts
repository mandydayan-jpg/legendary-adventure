import { createAddressReader } from './address.ts';
import { buildIndex, describe, normalise, type Entry, type PlaceHit, type Words } from './place-index.ts';

export interface PlaceSearch {
  /** Best matches for a half-typed name, best first. */
  readonly search: (query: string, limit?: number) => readonly PlaceHit[];
  /** The place that a free-text address belongs to: `12 Baker Street, London NW1 6XE, UK`. */
  readonly placeInAddress: (address: string) => PlaceHit | null;
}

/** How well a half-typed text fits a place. Zero means not at all. */
function fit({ names, words, context }: Entry, text: string, tokens: Words): number {
  const inName = tokens.filter((token) => words.some((word) => word.startsWith(token)));
  const inContext = (token: string): boolean => context.some((word) => word.startsWith(token));
  if (!tokens.every((token) => inName.includes(token) || inContext(token))) return 0;
  // Only a state or a country was named: its cities come after the places that carry the name themselves.
  if (inName.length === 0) return tokens.every((token) => context.includes(token)) ? 9 : 0;

  const same = names.find((name) => name.text === text);
  if (same) return same.alias ? 29.5 : 30;
  // The whole name and then its surroundings: `Portland, Maine`.
  const whole = names.find((name) => name.words.every((word) => tokens.includes(word)) && tokens.every((token) => name.words.includes(token) || inContext(token)));
  if (whole) return whole.alias ? 27.5 : 28;
  if (names.some((name) => name.text.startsWith(text))) return 20;
  if (inName.length < tokens.length) return inName.some((token) => words.includes(token)) ? 12 : 2;
  return 10;
}

export function createPlaceSearch(countries: readonly string[]): PlaceSearch {
  // Thirteen thousand cities take a moment to prepare, so it waits for the first question.
  let index: readonly Entry[] | undefined;
  const entries = (): readonly Entry[] => (index ??= buildIndex(countries));
  const readAddress = createAddressReader(countries, entries);

  return {
    search: (query, limit = 8) => {
      const text = normalise(query);
      if (text === '') return [];
      const tokens = text.split(' ');
      return entries()
        .map((entry) => ({ entry, match: fit(entry, text, tokens) }))
        .filter(({ match }) => match > 0)
        .toSorted((a, b) => b.match + b.entry.weight - a.match - a.entry.weight)
        .slice(0, limit)
        .map(({ entry }) => describe(entry));
    },
    placeInAddress: (address) => {
      const found = readAddress(address);
      return found && describe(found);
    },
  };
}
