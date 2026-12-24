import type { FxTable } from './fx.ts';
import type { Confidence, CostCategory, LegalForm, LocationScope, TaxClass } from './schema.ts';
import type { Unit } from './units.ts';

/**
 * Shapes of the reference layer. The engine receives this data as an argument,
 * so tests can run it on small fixtures.
 */

export interface Source {
  readonly title: string;
  readonly url: string;
  /** official: a public authority; market: listings or a market survey; guide: a published cost guide. */
  readonly kind: 'official' | 'market' | 'guide';
}

/** A value and where it holds. All prices are net of recoverable sales taxes unless the note says otherwise. */
export interface Datum {
  readonly slot: string;
  readonly place: string;
  readonly unit: Unit;
  readonly currency: string;
  readonly min?: number;
  readonly typical?: number;
  readonly max?: number;
  /** Raw observations; the engine derives the median and the quartiles. */
  readonly sample?: readonly number[];
  readonly confidence: Exclude<Confidence, 'unknown'>;
  readonly sources: readonly string[];
  readonly as_of: string;
  readonly valid_from?: string;
  readonly valid_until: string | null;
  /** law: the end date is set by the rule itself; review: our own policy for re-checking market data. */
  readonly expiry: 'law' | 'review';
  /** Applies only to premises up to / above this area. */
  readonly area_up_to?: number;
  readonly area_above?: number;
  readonly note?: string;
}

/** A published range from one country, carried to others by price level and exchange rate. */
export interface TransferableRange extends Omit<Datum, 'place' | 'confidence' | 'area_up_to' | 'area_above' | 'sample'> {
  readonly base_country: string;
  /** 1: traded worldwide at similar prices (electronics); 0: priced by local wages; 0.5: mixed. */
  readonly tradable: 0 | 0.5 | 1;
}

export interface ContributionRule {
  readonly name: string;
  readonly rate: number;
  /** Yearly pay band, per employee, that the rate applies to. */
  readonly from: number;
  readonly to: number | null;
}

export interface ContributionScheme {
  readonly place: string;
  readonly currency: string;
  readonly rules: readonly ContributionRule[];
  /** Yearly amount the state waives per employer, when the employer qualifies. */
  readonly allowance: number;
  readonly confidence: Exclude<Confidence, 'unknown'>;
  readonly sources: readonly string[];
  readonly as_of: string;
  readonly valid_from: string;
  readonly valid_until: string | null;
  readonly expiry: 'law' | 'review';
  readonly note: string;
}

/** A property tax set as a multiple of the premises' rental value. */
export interface RentBasedTax {
  readonly place: string;
  readonly currency: string;
  /** Ascending bands of yearly rental value; the first band that contains the value sets the rate. */
  readonly bands: readonly { readonly up_to: number | null; readonly rate: number; readonly retail_rate: number }[];
  /** Small-business relief: full up to one value, tapering to none at another. */
  readonly relief: { readonly full_up_to: number; readonly none_from: number };
  readonly sources: readonly string[];
  readonly as_of: string;
  readonly valid_from: string;
  readonly valid_until: string;
  readonly note: string;
}

/** Local knowledge that is too thin to calculate with; shown beside an empty line. */
export interface Hint {
  readonly slot: string;
  readonly place: string;
  readonly text: string;
  readonly sources: readonly string[];
}

export type TaxStatus = 'standard' | 'exempt' | 'out_of_scope';

export interface LegalFormInfo {
  readonly form: LegalForm;
  readonly label: string;
  readonly summary: string;
  readonly recovers_tax: boolean;
  /** Yearly turnover above which the form stops being available. */
  readonly ceiling: { readonly amount: number; readonly currency: string; readonly source: string; readonly as_of: string; readonly valid_until: string | null } | null;
}

export interface Jurisdiction {
  readonly country: string;
  readonly tax_name: string;
  /** Classes missing here are taxed at the standard rate. */
  readonly tax_status: Readonly<Partial<Record<TaxClass, TaxStatus>>>;
  readonly tax_note: string;
  readonly tax_sources: readonly string[];
  readonly forms: readonly LegalFormInfo[];
  /** Paid hours of a full-time month, as [hours per week, weeks per year] or a fixed monthly norm. */
  readonly full_time: { readonly weekly: number } | { readonly monthly: number };
}

export interface CountryFacts {
  readonly currency: string;
  /** Domestic prices relative to the United States, at the exchange rate of the same year. */
  readonly price_level: number | null;
  readonly price_year: string | null;
}

export interface PlaceRef {
  readonly id: string;
  readonly scope: Exclude<LocationScope, 'exact_address' | 'radius_zone' | 'global'>;
  readonly name: string;
}

export interface ReferenceData {
  readonly sources: Readonly<Record<string, Source>>;
  readonly data: readonly Datum[];
  readonly transferable: readonly TransferableRange[];
  readonly contributions: readonly ContributionScheme[];
  readonly rent_based_taxes: readonly RentBasedTax[];
  readonly hints: readonly Hint[];
  readonly countries: Readonly<Record<string, CountryFacts>>;
  readonly fx: FxTable;
  readonly jurisdiction: (country: string) => Jurisdiction;
  /** Sub-areas of a place, used when the place itself has no value. */
  readonly children: (placeId: string) => readonly PlaceRef[];
}

/* ---------- Business templates ---------- */

export type ItemRule =
  /** Looks `slot` up by place; `by_form` appends the legal form to the slot name. */
  | { readonly kind: 'lookup'; readonly slot: string; readonly by_form?: true; readonly fallback_slot?: string }
  | { readonly kind: 'wages'; readonly slot: string }
  | { readonly kind: 'contributions' }
  | { readonly kind: 'property_tax'; readonly slot: string; readonly relief: 'retail' | 'none' };

export interface ItemDefinition {
  readonly id: string;
  readonly name: string;
  readonly category: CostCategory;
  readonly group: string;
  readonly tax_class: TaxClass;
  readonly rule: ItemRule;
  readonly forms?: readonly LegalForm[];
  /** Other lines are derived from this one: property tax and deposit from rent, contributions from wages. */
  readonly role?: 'rent' | 'wages';
  /** A rule that exists only in some places; elsewhere the line is left out instead of reported as missing. */
  readonly only_if_found?: true;
  /** One sentence for the tooltip: what the line covers. */
  readonly about: string;
}

export interface BusinessTemplate {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly items: readonly ItemDefinition[];
  readonly defaults: { readonly area_m2: number; readonly staff_fte: number };
}
