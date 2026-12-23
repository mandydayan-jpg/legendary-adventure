import { validityOn, type Validity } from './dates.ts';
import { exchangeRate } from './fx.ts';
import {
  ONE,
  add,
  compare,
  div,
  maxOf,
  minOf,
  mul,
  ratio,
  roundToSignificant,
  sqrt,
  sub,
  type Ratio,
} from './ratio.ts';
import type { Datum, Hint, PlaceRef, ReferenceData, TransferableRange } from './reference.ts';
import type { Confidence, FxOverride, LocationScope } from './schema.ts';
import { driverOf, normalisePrice, type Driver } from './units.ts';

export interface Range {
  readonly min: Ratio;
  readonly typical: Ratio;
  readonly max: Ratio;
}

/** A reference value found for a place, per unit of its driver, once or per month. */
export interface Resolved {
  readonly range: Range;
  readonly driver: Driver;
  readonly currency: string;
  readonly scope: LocationScope;
  readonly place: string | null;
  readonly confidence: Exclude<Confidence, 'unknown'>;
  readonly sources: readonly string[];
  readonly as_of: string;
  readonly valid_from: string | null;
  readonly valid_until: string | null;
  readonly validity: Validity;
  readonly method: string | null;
  readonly note: string | null;
}

export interface LookupContext {
  readonly reference: ReferenceData;
  /** The selected place and its parents, finest first, ending with the country. */
  readonly chain: readonly PlaceRef[];
  /** Neighbourhoods covered by the selected radius; empty without a radius. */
  readonly nearby: readonly PlaceRef[];
  readonly country: string;
  readonly asOf: string;
  readonly area: Ratio;
  readonly hoursPerMonth: Ratio;
  readonly fxOverrides: readonly FxOverride[];
}

/** Estimates keep two significant digits; more would suggest a precision they do not have. */
const ESTIMATE_DIGITS = 2;
const TWO = ratio(2);

/* ---------- One datum ---------- */

const DOWNGRADE = { verified: 'benchmark', benchmark: 'estimate', estimate: 'estimate' } as const;

/** Lapsed data drops one level, so it never counts as verified. */
export function confidenceOn(confidence: Resolved['confidence'], validity: Validity): Resolved['confidence'] {
  return validity === 'expired' ? DOWNGRADE[confidence] : confidence;
}

export function median(sorted: readonly Ratio[]): Ratio {
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (!upper) throw new RangeError('Median of an empty sample');
  const lower = sorted[middle - 1];
  return sorted.length % 2 === 1 || !lower ? upper : div(add(lower, upper), TWO);
}

/** Median with the medians of the lower and upper halves (Tukey's hinges without the median). */
export function quartiles(sample: readonly number[]): Range {
  const sorted = sample.map((value) => ratio(value)).toSorted(compare);
  if (sorted.length < 4) throw new RangeError('A sample needs at least four observations');
  const half = Math.floor(sorted.length / 2);
  return { min: median(sorted.slice(0, half)), typical: median(sorted), max: median(sorted.slice(-half)) };
}

/**
 * Cost ranges are skewed: the published middle sits far below the midpoint. The
 * geometric mean reproduces it (2-15 with a stated middle of 5: 5.5, not 8.5).
 */
export function middleOf(min: Ratio, max: Ratio): Ratio {
  const middle = min.n === 0n ? div(max, TWO) : sqrt(mul(min, max));
  return minOf(max, maxOf(min, roundToSignificant(middle, ESTIMATE_DIGITS)));
}

type Published = Pick<Datum, 'min' | 'typical' | 'max' | 'sample' | 'expiry'>;

export function publishedRange(datum: Published): { range: Range; method: string | null } {
  if (datum.sample) {
    return { range: quartiles(datum.sample), method: `חציון ורבעונים מתוך ${String(datum.sample.length)} תצפיות` };
  }
  const { min, typical, max } = datum;
  if (typical !== undefined) {
    const value = ratio(typical);
    const single = min === undefined && max === undefined;
    return {
      range: { min: min === undefined ? value : ratio(min), typical: value, max: max === undefined ? value : ratio(max) },
      // A price list has one price; a survey with one figure is hiding its spread.
      method: single && datum.expiry === 'review' ? 'המקור נותן ערך יחיד, ללא טווח' : null,
    };
  }
  if (min === undefined || max === undefined) throw new RangeError('A datum needs a typical value or a full range');
  const [low, high] = [ratio(min), ratio(max)];
  return {
    range: { min: low, typical: middleOf(low, high), max: high },
    method: 'המקור נותן טווח בלבד; הערך המייצג הוא הממוצע הגאומטרי שלו',
  };
}

export function mapRange(range: Range, change: (value: Ratio) => Ratio): Range {
  return { min: change(range.min), typical: change(range.typical), max: change(range.max) };
}

function toResolved(datum: Datum, place: PlaceRef, context: LookupContext): Resolved {
  const { range, method } = publishedRange(datum);
  const validity = validityOn(context.asOf, datum.valid_from ?? null, datum.valid_until);
  return {
    range: mapRange(range, (value) => normalisePrice(value, datum.unit, context.hoursPerMonth)),
    driver: driverOf(datum.unit),
    currency: datum.currency,
    scope: place.scope,
    place: place.name,
    confidence: confidenceOn(datum.confidence, validity),
    sources: datum.sources,
    as_of: datum.as_of,
    valid_from: datum.valid_from ?? null,
    valid_until: datum.valid_until,
    validity,
    method,
    note: datum.note ?? null,
  };
}

interface Dated {
  readonly valid_from?: string;
  readonly valid_until: string | null;
}

/** The version in force on the date; failing that, the latest one that has lapsed. */
export function versionOn<T extends Dated>(versions: readonly T[], date: string): T | null {
  let best: { version: T; expired: boolean; from: string } | null = null;
  for (const version of versions) {
    const validity = validityOn(date, version.valid_from ?? null, version.valid_until);
    if (validity === 'not_yet') continue;
    const candidate = { version, expired: validity === 'expired', from: version.valid_from ?? '' };
    const better =
      best === null ||
      (best.expired && !candidate.expired) ||
      (best.expired === candidate.expired && candidate.from > best.from);
    if (better) best = candidate;
  }
  return best?.version ?? null;
}

function datumAt(slot: string, place: PlaceRef, context: LookupContext): Resolved | null {
  const versions = context.reference.data.filter(
    (datum) =>
      datum.slot === slot &&
      datum.place === place.id &&
      (datum.area_up_to === undefined || compare(context.area, ratio(datum.area_up_to)) <= 0) &&
      (datum.area_above === undefined || compare(context.area, ratio(datum.area_above)) > 0),
  );
  const datum = versionOn(versions, context.asOf);
  return datum && toResolved(datum, place, context);
}

/* ---------- Several data ---------- */

const RANK = { estimate: 0, benchmark: 1, verified: 2 } as const;

export function weakest(...levels: readonly Resolved['confidence'][]): Resolved['confidence'] {
  return levels.reduce((low, level) => (RANK[level] < RANK[low] ? level : low), 'verified');
}

const VALIDITY_ORDER: readonly Validity[] = ['expired', 'expiring', 'not_yet', 'undated', 'current'];

function earliest(dates: readonly (string | null)[]): string | null {
  return dates.filter((date) => date !== null).toSorted()[0] ?? null;
}

function combine(
  parts: readonly Resolved[],
  scope: LocationScope,
  place: string,
  ceiling: Resolved['confidence'],
  method: string,
): Resolved | null {
  const [first] = parts;
  if (!first || parts.some((part) => part.currency !== first.currency || part.driver !== first.driver)) return null;
  return {
    ...first,
    range: {
      min: parts.map((part) => part.range.min).reduce(minOf),
      typical: median(parts.map((part) => part.range.typical).toSorted(compare)),
      max: parts.map((part) => part.range.max).reduce(maxOf),
    },
    scope,
    place,
    confidence: weakest(ceiling, ...parts.map((part) => part.confidence)),
    sources: [...new Set(parts.flatMap((part) => part.sources))],
    as_of: earliest(parts.map((part) => part.as_of)) ?? first.as_of,
    valid_from: null,
    valid_until: earliest(parts.map((part) => part.valid_until)),
    validity: VALIDITY_ORDER.find((state) => parts.some((part) => part.validity === state)) ?? 'current',
    method,
    note: null,
  };
}

function combinedFrom(
  slot: string,
  places: readonly PlaceRef[],
  context: LookupContext,
  describe: (names: string, count: number) => { scope: LocationScope; place: string; ceiling: Resolved['confidence']; method: string },
): Resolved | null {
  const parts = places.map((place) => datumAt(slot, place, context)).filter((part) => part !== null);
  if (parts.length < 2) return null;
  const { scope, place, ceiling, method } = describe(parts.map((part) => part.place).join(', '), parts.length);
  return combine(parts, scope, place, ceiling, method);
}

/* ---------- Carrying a range between countries ---------- */

/**
 * price there = price here x (tradable share + local share x relative price level) x exchange rate.
 * Without a price level only fully traded goods can be carried over.
 */
export function transferFactor(range: TransferableRange, targetCountry: string, reference: ReferenceData): Ratio | null {
  if (range.tradable === 1 || range.base_country === targetCountry) return ONE;
  const target = reference.countries[targetCountry]?.price_level;
  const base = reference.countries[range.base_country]?.price_level;
  if (target === undefined || target === null || base === undefined || base === null) return null;
  const share = ratio(range.tradable);
  return add(share, mul(sub(ONE, share), div(ratio(target), ratio(base))));
}

function transferred(slot: string, context: LookupContext): Resolved | null {
  const { reference, asOf, country } = context;
  const facts = reference.countries[country];
  const source = versionOn(reference.transferable.filter((entry) => entry.slot === slot), asOf);
  if (!facts || !source) return null;

  const { range, method } = publishedRange(source);
  const validity = validityOn(asOf, source.valid_from ?? null, source.valid_until);
  const driver = driverOf(source.unit);
  const common = {
    driver,
    confidence: 'estimate',
    sources: source.sources,
    as_of: source.as_of,
    valid_from: source.valid_from ?? null,
    valid_until: source.valid_until,
    validity,
    note: source.note ?? null,
  } as const;
  const normalised = mapRange(range, (value) => normalisePrice(value, source.unit, context.hoursPerMonth));
  if (source.base_country === country) {
    const place = context.chain.find((entry) => entry.scope === 'country')?.name ?? null;
    return { ...common, range: normalised, currency: source.currency, scope: 'country', place, method };
  }
  if (driver === 'revenue') {
    // A share of revenue has no currency and no price level.
    const share = `אין מקור מקומי. אחוז שפורסם במדינה אחרת (${source.base_country})`;
    return { ...common, range: normalised, currency: facts.currency, scope: 'global', place: null, method: share };
  }

  const factor = transferFactor(source, country, reference);
  if (!factor) return null;
  const rate = exchangeRate(reference.fx, source.currency, facts.currency, context.fxOverrides);
  const unitRange = mapRange(normalised, (value) => roundToSignificant(mul(value, factor, rate), ESTIMATE_DIGITS));
  const adjustment = source.tradable === 1 ? '' : ' × הפרש רמת המחירים (PPP)';
  return {
    ...common,
    range: unitRange,
    currency: facts.currency,
    scope: 'global',
    place: null,
    method: `אין מקור מקומי. טווח שפורסם במדינה אחרת (${source.base_country})${adjustment} × שער חליפין`,
  };
}

/* ---------- The ladder ---------- */

/**
 * Finest level first: neighbourhoods inside the radius, then the selected place
 * and its parents, then a range carried over from another country.
 */
export function lookup(slot: string, context: LookupContext, options: { local_only?: boolean } = {}): Resolved | null {
  const zone = combinedFrom(slot, context.nearby, context, (names, count) => ({
    scope: 'radius_zone',
    place: names,
    ceiling: 'benchmark',
    method: `שילוב של ${String(count)} שכונות שבתוך הרדיוס: ${names}`,
  }));
  if (zone) return zone;

  for (const place of [...context.nearby, ...context.chain]) {
    const direct = datumAt(slot, place, context);
    if (direct) return direct;
    if (place.scope !== 'city') continue;
    // One district says too little about a whole city, so this needs at least two.
    const inner = combinedFrom(slot, context.reference.children(place.id), context, (names, count) => ({
      scope: 'city',
      place: place.name,
      ceiling: 'estimate',
      method: `אין נתון לעיר כולה; חושב מ-${String(count)} אזורי ייחוס בה: ${names}`,
    }));
    if (inner) return inner;
  }
  return options.local_only === true ? null : transferred(slot, context);
}

/** The most local remark about a slot that has no value. */
export function hintFor(slot: string, context: LookupContext): Hint | null {
  for (const place of [...context.nearby, ...context.chain]) {
    const hint = context.reference.hints.find((entry) => entry.slot === slot && entry.place === place.id);
    if (hint) return hint;
  }
  return null;
}
