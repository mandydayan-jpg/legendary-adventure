import { daysBetween, validityOn, type Validity } from './dates.ts';
import { FX_FRESH_DAYS, exchangeRate } from './fx.ts';
import { minorDigits, minorToNumber, scaleMinor, sumMinor, toMinor } from './money.ts';
import { teamContributions } from './payroll.ts';
import { rentBasedTax } from './property-tax.ts';
import { ONE, ZERO, compare, div, maxOf, mul, ratio, toNumber, type Ratio } from './ratio.ts';
import type { BusinessTemplate, ItemDefinition, Jurisdiction, LegalFormInfo, PlaceRef, ReferenceData } from './reference.ts';
import { assessReliability, type Backing, type Reliability } from './reliability.ts';
import {
  confidenceOn,
  hintFor,
  lookup,
  mapRange,
  versionOn,
  weakest,
  type LookupContext,
  type Range,
  type Resolved,
} from './resolve.ts';
import type {
  Confidence,
  CostCategory,
  CostItem,
  FxOverride,
  LocationScope,
  LocationSelection,
  Override,
  ResolvedLocation,
  Scenario,
  TaxClass,
  TaxTreatment,
} from './schema.ts';
import type { Driver } from './units.ts';

/* ---------- Input and output ---------- */

export interface ComputeInput {
  readonly scenario: Scenario;
  readonly business: BusinessTemplate;
  readonly reference: ReferenceData;
  /** The selected place and its parents, finest first, ending with the country. */
  readonly chain: readonly PlaceRef[];
  readonly nearby: readonly PlaceRef[];
  /** Date on which the data must hold: the planned opening date. */
  readonly asOf: string;
  /** Currency of the results; null keeps the local currency. */
  readonly currency: string | null;
  readonly fxOverrides: readonly FxOverride[];
}

/** Integer minor units of the result currency. */
export interface Amounts {
  readonly min: number;
  readonly typical: number;
  readonly max: number;
}

/** Why a line has no value. */
export type MissingReason = 'no_data' | 'needs_revenue' | 'needs_rent' | 'needs_wages' | 'needs_input';

export interface CostLine {
  readonly id: string;
  readonly about: string;
  readonly custom: boolean;
  readonly role: ItemDefinition['role'] | null;
  /** The full, exportable record of the line. */
  readonly item: CostItem;
  readonly net: Amounts | null;
  /** Tax added on top, whether or not it is deducted later. */
  readonly tax: Amounts | null;
  /** What the business bears: net, plus the tax it cannot deduct. */
  readonly cost: Amounts | null;
  readonly missing: MissingReason | null;
  readonly driver: Driver;
  readonly quantity: number | null;
  /** Net price per unit of the driver, in the result currency (a share for revenue lines). */
  readonly unit_price: { readonly min: number; readonly typical: number; readonly max: number } | null;
  readonly sources: readonly string[];
  readonly override: Override | null;
}

export interface Reserve {
  readonly deposit: Amounts | null;
  readonly contingency: Amounts;
  readonly operating: Amounts;
  /** Deductible tax on the opening costs, paid up front and refunded later. */
  readonly tax_float: Amounts;
  readonly total: Amounts;
}

export type Warning =
  | { readonly kind: 'over_ceiling'; readonly ceiling: number; readonly currency: string; readonly source: string }
  | { readonly kind: 'expired'; readonly lines: number }
  | { readonly kind: 'fx_stale'; readonly as_of: string }
  | { readonly kind: 'tax_unknown' };

export interface ScenarioResult {
  readonly currency: string;
  /** Digits after the point in the result currency; every amount is an integer of its minor unit. */
  readonly minor_digits: number;
  readonly local_currency: string;
  readonly as_of: string;
  readonly location: ResolvedLocation;
  readonly legal_form: LegalFormInfo;
  readonly tax: {
    readonly name: string;
    readonly rate: number | null;
    readonly origin: 'manual' | 'reference' | 'none';
    readonly found: Resolved | null;
    readonly hint: string | null;
  };
  readonly lines: readonly CostLine[];
  readonly capex: Amounts;
  readonly opex: Amounts;
  readonly reserve: Reserve;
  /** Everything needed before opening: capex plus the reserve block. */
  readonly funding: Amounts;
  readonly missing_lines: number;
  readonly reliability: { readonly all: Reliability; readonly capex: Reliability; readonly opex: Reliability };
  readonly warnings: readonly Warning[];
}

/* ---------- Amounts ---------- */

const TWELVE = ratio(12);
const HUNDRED = ratio(100);
const NO_COST: Range = { min: ZERO, typical: ZERO, max: ZERO };

function mapAmounts(amounts: Amounts, change: (value: number) => number): Amounts {
  return { min: change(amounts.min), typical: change(amounts.typical), max: change(amounts.max) };
}

export function sumAmounts(parts: readonly (Amounts | null)[]): Amounts {
  const known = parts.filter((part) => part !== null);
  return {
    min: sumMinor(known.map((part) => part.min)),
    typical: sumMinor(known.map((part) => part.typical)),
    max: sumMinor(known.map((part) => part.max)),
  };
}

const flat = (value: Ratio): Range => ({ min: value, typical: value, max: value });

/* ---------- Line values, in local currency, before rounding ---------- */

interface LineValue {
  /** Net amount for the whole line, or null when it is unknown. */
  readonly total: Range | null;
  readonly unit: Range | null;
  readonly driver: Driver;
  readonly quantity: Ratio | null;
  readonly missing: MissingReason | null;
  readonly layer: CostItem['layer'];
  readonly confidence: Confidence;
  readonly scope: LocationScope;
  readonly place: string | null;
  readonly sources: readonly string[];
  readonly as_of: string | null;
  readonly valid_from: string | null;
  readonly valid_until: string | null;
  readonly validity: Validity;
  readonly method: string | null;
  readonly note: string | null;
}

type Description = Omit<LineValue, 'total' | 'unit' | 'driver' | 'quantity' | 'missing'>;

function describe(found: Resolved): Description {
  return {
    layer: found.confidence === 'estimate' ? 'estimate' : 'reference',
    confidence: found.confidence,
    scope: found.scope,
    place: found.place,
    sources: found.sources,
    as_of: found.as_of,
    valid_from: found.valid_from,
    valid_until: found.valid_until,
    validity: found.validity,
    method: found.method,
    note: found.note,
  };
}

function unknown(missing: MissingReason, scope: LocationScope, driver: Driver = 'one', note: string | null = null): LineValue {
  return {
    total: null,
    unit: null,
    driver,
    quantity: null,
    missing,
    layer: 'none',
    confidence: 'unknown',
    scope,
    place: null,
    sources: [],
    as_of: null,
    valid_from: null,
    valid_until: null,
    validity: 'undated',
    method: null,
    note,
  };
}

class LineResolver {
  private readonly cache = new Map<string, LineValue>();
  private readonly input: ComputeInput;
  private readonly context: LookupContext;
  private readonly staff: Ratio;
  private readonly revenue: Ratio | null;
  private readonly currency: string;

  constructor(input: ComputeInput, context: LookupContext, localCurrency: string) {
    this.input = input;
    this.context = context;
    this.currency = localCurrency;
    const { staff_fte: staff, monthly_revenue: revenue } = input.scenario.drivers;
    this.staff = ratio(staff);
    this.revenue = revenue === null ? null : ratio(revenue);
  }

  value(definition: ItemDefinition): LineValue {
    const cached = this.cache.get(definition.id);
    if (cached) return cached;
    const override = this.input.scenario.overrides[definition.id];
    const base = this.fromReference(definition);
    const value = override ? this.fromOverride(override, base) : base;
    this.cache.set(definition.id, value);
    return value;
  }

  /** A typed amount replaces the reference value and is as local as the selected place. */
  fromOverride(override: Override, base: Pick<LineValue, 'driver'>): LineValue {
    const amount = ratio(override.amount);
    // The typed unit counts, also in a place where the reference data is counted in another way or missing.
    const byUnit = override.per !== 'total';
    const driver = override.per === 'total' ? base.driver : override.per;
    const quantity = this.quantity(driver);
    const perUnit = driver === 'revenue' ? div(amount, HUNDRED) : amount;
    if (byUnit && quantity === null) {
      return { ...unknown('needs_revenue', this.input.scenario.location.precision, driver), unit: flat(perUnit) };
    }
    const total = byUnit ? mul(perUnit, quantity ?? ZERO) : amount;
    const single = byUnit ? perUnit : quantity && quantity.n !== 0n ? div(amount, quantity) : null;
    return {
      total: flat(total),
      unit: single && flat(single),
      driver,
      quantity,
      missing: null,
      layer: 'manual',
      // The user vouches for a figure only by saying where it comes from.
      confidence: override.note === '' ? 'estimate' : 'verified',
      scope: this.input.scenario.location.precision,
      place: null,
      sources: [],
      as_of: override.edited_on,
      valid_from: null,
      valid_until: null,
      validity: 'undated',
      method: 'הזנה ידנית',
      note: override.note === '' ? null : override.note,
    };
  }

  private quantity(driver: Driver): Ratio | null {
    if (driver === 'area') return this.context.area;
    if (driver === 'staff') return this.staff;
    if (driver === 'revenue') return this.revenue;
    return ONE;
  }

  private byRole(role: ItemDefinition['role']): LineValue | null {
    const definition = this.input.business.items.find((item) => item.role === role);
    return definition ? this.value(definition) : null;
  }

  private missing(slot: string, reason: MissingReason, driver: Driver = 'one'): LineValue {
    const hint = hintFor(slot, this.context);
    return {
      ...unknown(reason, this.input.scenario.location.precision, driver, hint?.text ?? null),
      sources: hint?.sources ?? [],
    };
  }

  private fromReference(definition: ItemDefinition): LineValue {
    const { rule } = definition;
    if (rule.kind === 'lookup') {
      const slot = rule.by_form ? `${rule.slot}.${this.input.scenario.legal_form}` : rule.slot;
      const found = lookup(slot, this.context) ?? (rule.fallback_slot === undefined ? null : lookup(rule.fallback_slot, this.context));
      return found ? this.multiply(found) : this.missing(rule.slot, 'no_data');
    }
    if (rule.kind === 'wages') return this.wages(rule.slot);
    if (rule.kind === 'contributions') return this.contributions();
    return this.propertyTax(rule.slot, rule.relief === 'retail');
  }

  private multiply(found: Resolved): LineValue {
    const quantity = this.quantity(found.driver);
    if (quantity === null) {
      const waiting = unknown('needs_revenue', found.scope, found.driver, found.note);
      return { ...waiting, unit: found.range, sources: found.sources, place: found.place, method: found.method };
    }
    const local = found.currency === this.currency ? ONE : this.rate(found.currency);
    const unit = found.driver === 'revenue' ? found.range : mapRange(found.range, (value) => mul(value, local));
    return {
      ...describe(found),
      total: mapRange(unit, (value) => mul(value, quantity)),
      unit,
      driver: found.driver,
      quantity,
      missing: null,
    };
  }

  private rate(currency: string): Ratio {
    return exchangeRate(this.input.reference.fx, currency, this.currency, this.input.fxOverrides);
  }

  private wages(slot: string): LineValue {
    const floor = lookup('min_wage', this.context, { local_only: true });
    const found = lookup(slot, this.context, { local_only: true });
    if (this.staff.n === 0n) return this.noStaff();
    if (!found) {
      const empty = this.missing(slot, 'no_data', 'staff');
      if (!floor || empty.note !== null) return empty;
      const amount = toNumber(floor.range.typical, 0).toLocaleString('en-US');
      const note = `שכר המינימום שפורסם ל-${floor.valid_from ?? floor.as_of}: ${amount} ${floor.currency} לחודש במשרה מלאה`;
      return { ...empty, note, sources: floor.sources };
    }
    if (!floor || compare(found.range.min, floor.range.typical) >= 0) return this.multiply(found);

    // Nobody can be paid below the legal minimum in force on the opening date.
    const raised = compare(found.range.typical, floor.range.typical) < 0;
    const lifted: Resolved = {
      ...found,
      range: mapRange(found.range, (value) => maxOf(value, floor.range.typical)),
      sources: [...found.sources, ...floor.sources],
      method: [found.method, raised ? 'הורם לשכר המינימום שבתוקף' : 'הגבול התחתון הוא שכר המינימום שבתוקף'].filter(Boolean).join('. '),
    };
    return this.multiply(lifted);
  }

  private noStaff(): LineValue {
    return {
      ...unknown('no_data', this.input.scenario.location.precision, 'staff'),
      total: NO_COST,
      quantity: ZERO,
      missing: null,
      layer: 'manual',
      confidence: 'verified',
      as_of: this.input.asOf,
      method: 'לא הוגדרו עובדים',
    };
  }

  private contributions(): LineValue {
    if (this.staff.n === 0n) return this.noStaff();
    const wages = this.byRole('wages');
    const precision = this.input.scenario.location.precision;
    if (!wages?.total) return unknown('needs_wages', precision);

    for (const place of this.context.chain) {
      const schemes = this.input.reference.contributions.filter((entry) => entry.place === place.id);
      const scheme = versionOn(schemes, this.input.asOf);
      if (!scheme) continue;
      const validity = validityOn(this.input.asOf, scheme.valid_from, scheme.valid_until);
      const ruleConfidence = confidenceOn(scheme.confidence, validity);
      const wageConfidence = wages.layer === 'manual' || wages.confidence === 'unknown' ? 'verified' : wages.confidence;
      const confidence = weakest(ruleConfidence, wageConfidence);
      return {
        total: teamContributions(wages.total, this.staff, scheme),
        unit: null,
        driver: 'one',
        quantity: ONE,
        missing: null,
        layer: confidence === 'estimate' ? 'estimate' : 'reference',
        confidence,
        scope: place.scope,
        place: place.name,
        sources: scheme.sources,
        as_of: scheme.as_of,
        valid_from: scheme.valid_from,
        valid_until: scheme.valid_until,
        validity,
        method: scheme.rules.map((rule) => rule.name).join('; '),
        note: scheme.note,
      };
    }
    return this.missing('contributions', 'no_data');
  }

  private propertyTax(slot: string, retail: boolean): LineValue {
    const found = lookup(slot, this.context, { local_only: true });
    if (found) return this.multiply(found);

    for (const place of this.context.chain) {
      const tax = versionOn(
        this.input.reference.rent_based_taxes.filter((entry) => entry.place === place.id),
        this.input.asOf,
      );
      if (!tax) continue;
      const rent = this.byRole('rent');
      if (!rent?.total) return unknown('needs_rent', this.input.scenario.location.precision);
      return {
        total: mapRange(rent.total, (monthly) => div(rentBasedTax(mul(monthly, TWELVE), tax, retail), TWELVE)),
        unit: null,
        driver: 'one',
        quantity: ONE,
        missing: null,
        layer: 'estimate',
        confidence: 'estimate',
        scope: place.scope,
        place: place.name,
        sources: tax.sources,
        as_of: tax.as_of,
        valid_from: tax.valid_from,
        valid_until: tax.valid_until,
        validity: validityOn(this.input.asOf, tax.valid_from, tax.valid_until),
        method: 'שכר הדירה השנתי משמש קירוב לשווי השומה, כפול המקדם הארצי',
        note: tax.note,
      };
    }
    return this.missing(slot, 'no_data');
  }
}

/* ---------- From a value to a line ---------- */

interface TaxRules {
  readonly jurisdiction: Jurisdiction;
  readonly form: LegalFormInfo;
  readonly rate: Ratio | null;
}

function taxTreatment(taxClass: TaxClass, { jurisdiction, form, rate }: TaxRules): TaxTreatment {
  const status = taxClass === 'untaxed' ? 'out_of_scope' : (jurisdiction.tax_status[taxClass] ?? 'standard');
  const base = { class: taxClass, tax_name: jurisdiction.tax_name };
  if (status !== 'standard') return { ...base, status, rate: null, recoverable: false };
  if (!rate) return { ...base, status: 'unknown', rate: null, recoverable: form.recovers_tax };
  return { ...base, status, rate: toNumber(rate, 6), recoverable: form.recovers_tax };
}

interface LineSetup {
  readonly currency: string;
  readonly toResult: Ratio;
  readonly location: ResolvedLocation;
  readonly taxRules: TaxRules;
  readonly reference: ReferenceData;
}

interface LineIdentity {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly category: CostCategory;
  readonly group: string;
  readonly tax_class: TaxClass;
  readonly role?: ItemDefinition['role'];
  readonly custom: boolean;
  readonly override: Override | null;
}

function sourceReference(value: LineValue, reference: ReferenceData): string | null {
  if (value.layer === 'manual') return value.note === null ? 'הזנה ידנית' : `הזנה ידנית: ${value.note}`;
  const urls = value.sources.map((id) => reference.sources[id]?.url).filter((url) => url !== undefined);
  return urls.length === 0 ? null : urls.join(' ; ');
}

function toLine(identity: LineIdentity, value: LineValue, setup: LineSetup): CostLine {
  const { currency, toResult, taxRules } = setup;
  const treatment = taxTreatment(identity.tax_class, taxRules);
  const money = (amount: Ratio): number => toMinor(mul(amount, toResult), currency);
  const net = value.total && { min: money(value.total.min), typical: money(value.total.typical), max: money(value.total.max) };
  const rate = treatment.rate === null ? ZERO : ratio(treatment.rate);
  const tax = net && mapAmounts(net, (amount) => scaleMinor(amount, rate));
  const cost = net && tax && (treatment.recoverable ? net : sumAmounts([net, tax]));
  const major = (amount: number): number => minorToNumber(amount, currency);
  const perUnit = (amount: Ratio): number => (value.driver === 'revenue' ? toNumber(amount, 6) : major(money(amount)));

  return {
    id: identity.id,
    about: identity.about,
    custom: identity.custom,
    role: identity.role ?? null,
    item: {
      id: identity.id,
      name: identity.name,
      category: identity.category,
      min_value: net && major(net.min),
      typical_value: net && major(net.typical),
      max_value: net && major(net.max),
      currency,
      location_scope: value.scope,
      resolved_location: setup.location,
      confidence: value.confidence,
      source_url_or_ref: sourceReference(value, setup.reference),
      as_of_date: value.as_of,
      tax_treatment: treatment,
      layer: value.layer,
      group: identity.group,
      valid_from: value.valid_from,
      valid_until: value.valid_until,
      validity: value.validity,
      data_place: value.place,
      method: value.method,
      note: value.note,
    },
    net,
    tax,
    cost,
    missing: value.missing,
    driver: value.driver,
    quantity: value.quantity && toNumber(value.quantity, 4),
    unit_price: value.unit && {
      min: perUnit(value.unit.min),
      typical: perUnit(value.unit.typical),
      max: perUnit(value.unit.max),
    },
    sources: value.sources,
    override: identity.override,
  };
}

/* ---------- The scenario ---------- */

function resolveLocation(selection: LocationSelection, chain: readonly PlaceRef[], currency: string): ResolvedLocation {
  const nameOf = (scope: PlaceRef['scope']): string | null => chain.find((place) => place.scope === scope)?.name ?? null;
  return {
    label: selection.label,
    address: selection.address,
    lat: selection.lat,
    lon: selection.lon,
    radius_m: selection.radius_m,
    neighborhood: nameOf('neighborhood'),
    city: nameOf('city'),
    region: nameOf('region'),
    country_code: selection.country,
    country_name: nameOf('country') ?? selection.country,
    currency,
  };
}

function backingOf(line: CostLine): Backing | null {
  const { layer, confidence } = line.item;
  if (layer === 'manual') return 'manual';
  return confidence === 'unknown' ? null : confidence;
}

function buildReserve(
  lines: readonly CostLine[],
  capex: Amounts,
  opex: Amounts,
  plan: Scenario['plan'],
): Reserve {
  const rent = lines.find((line) => line.role === 'rent')?.cost ?? null;
  const deposit = rent && mapAmounts(rent, (amount) => scaleMinor(amount, ratio(plan.deposit_months)));
  const contingency = mapAmounts(capex, (amount) => scaleMinor(amount, div(ratio(plan.contingency_pct), HUNDRED)));
  const operating = mapAmounts(opex, (amount) => scaleMinor(amount, ratio(plan.reserve_months)));
  const taxFloat = sumAmounts(
    lines
      .filter((line) => line.item.category === 'capex' && line.item.tax_treatment.recoverable)
      .map((line) => line.tax),
  );
  return {
    deposit,
    contingency,
    operating,
    tax_float: taxFloat,
    total: sumAmounts([deposit, contingency, operating, taxFloat]),
  };
}

export function legalFormOf(jurisdiction: Jurisdiction, form: Scenario['legal_form']): LegalFormInfo {
  const info = jurisdiction.forms.find((entry) => entry.form === form) ?? jurisdiction.forms[0];
  if (!info) throw new RangeError(`No legal forms are defined for ${jurisdiction.country}`);
  return info;
}

export function computeScenario(input: ComputeInput): ScenarioResult {
  const { scenario, business, reference, chain, nearby, asOf, fxOverrides } = input;
  const { country } = scenario.location;
  const facts = reference.countries[country];
  if (!facts) throw new RangeError(`Unknown country: ${country}`);
  const jurisdiction = reference.jurisdiction(country);
  const form = legalFormOf(jurisdiction, scenario.legal_form);
  const currency = input.currency ?? facts.currency;
  const fullTime = jurisdiction.full_time;

  const context: LookupContext = {
    reference,
    chain,
    nearby,
    country,
    asOf,
    area: ratio(scenario.drivers.area_m2),
    hoursPerMonth: 'monthly' in fullTime ? ratio(fullTime.monthly) : div(mul(ratio(fullTime.weekly), ratio(52)), TWELVE),
    fxOverrides,
  };
  const foundTax = lookup('tax_rate', context, { local_only: true });
  const manualRate = scenario.vat_pct === null ? null : div(ratio(scenario.vat_pct), HUNDRED);
  const taxRate = manualRate ?? foundTax?.range.typical ?? null;

  const setup: LineSetup = {
    currency,
    toResult: exchangeRate(reference.fx, facts.currency, currency, fxOverrides),
    location: resolveLocation(scenario.location, chain, facts.currency),
    taxRules: { jurisdiction, form, rate: taxRate },
    reference,
  };

  const resolver = new LineResolver({ ...input, scenario: { ...scenario, legal_form: form.form } }, context, facts.currency);
  const templateLines = business.items
    .filter((definition) => !definition.forms || definition.forms.includes(form.form))
    .filter((definition) => definition.only_if_found !== true || resolver.value(definition).missing !== 'no_data')
    .map((definition) =>
      toLine({ ...definition, custom: false, override: scenario.overrides[definition.id] ?? null }, resolver.value(definition), setup),
    );
  const customLines = scenario.custom_items.map((item) => {
    const override = scenario.overrides[item.id] ?? null;
    const value = override
      ? resolver.fromOverride(override, { driver: 'one' })
      : unknown('needs_input', scenario.location.precision);
    return toLine({ ...item, about: '', group: 'סעיפים שהוספתם', custom: true, override }, value, setup);
  });
  const lines = [...templateLines, ...customLines];

  const inCategory = (category: CostCategory): CostLine[] => lines.filter((line) => line.item.category === category);
  const totalOf = (category: CostCategory): Amounts => sumAmounts(inCategory(category).map((line) => line.cost));
  const capex = totalOf('capex');
  const opex = totalOf('opex');
  const reserve = buildReserve(lines, capex, opex, scenario.plan);
  const assess = (subset: readonly CostLine[]): Reliability =>
    assessReliability(
      subset.map((line) => ({ category: line.item.category, amount: line.cost?.typical ?? null, backing: backingOf(line) })),
    );

  const warnings: Warning[] = [];
  const { monthly_revenue: revenue } = scenario.drivers;
  if (form.ceiling && revenue !== null) {
    const yearly = mul(ratio(revenue), TWELVE);
    const ceiling = mul(ratio(form.ceiling.amount), exchangeRate(reference.fx, form.ceiling.currency, facts.currency, fxOverrides));
    if (compare(yearly, ceiling) > 0) {
      const { amount, currency: ceilingCurrency, source } = form.ceiling;
      warnings.push({ kind: 'over_ceiling', ceiling: amount, currency: ceilingCurrency, source });
    }
  }
  const expired = lines.filter((line) => line.item.validity === 'expired' && line.item.layer !== 'manual').length;
  if (expired > 0) warnings.push({ kind: 'expired', lines: expired });
  if (currency !== facts.currency && daysBetween(reference.fx.as_of, asOf) > FX_FRESH_DAYS) {
    warnings.push({ kind: 'fx_stale', as_of: reference.fx.as_of });
  }
  if (lines.some((line) => line.item.tax_treatment.status === 'unknown')) warnings.push({ kind: 'tax_unknown' });

  return {
    currency,
    minor_digits: minorDigits(currency),
    local_currency: facts.currency,
    as_of: asOf,
    location: setup.location,
    legal_form: form,
    tax: {
      name: jurisdiction.tax_name,
      rate: taxRate && toNumber(taxRate, 6),
      origin: manualRate ? 'manual' : foundTax ? 'reference' : 'none',
      found: foundTax,
      hint: hintFor('tax_rate', context)?.text ?? null,
    },
    lines,
    capex,
    opex,
    reserve,
    funding: sumAmounts([capex, reserve.total]),
    missing_lines: lines.filter((line) => line.cost === null).length,
    reliability: { all: assess(lines), capex: assess(inCategory('capex')), opex: assess(inCategory('opex')) },
    warnings,
  };
}
