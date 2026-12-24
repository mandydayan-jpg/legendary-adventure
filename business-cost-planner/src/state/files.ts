import * as z from 'zod';
import type { ScenarioResult } from '../engine/compute.ts';
import { LAYER_LABELS, SCOPE_LABELS, VALIDITY_LABELS, confidenceTag } from '../ui/labels.ts';
import { Plan, businessOf } from './state.ts';

export const FILE_KIND = 'business-cost-planner';
export const DISCLAIMER = 'סימולציה בלבד. אינה ייעוץ פיננסי, משפטי, חשבונאי או נדל"ני.';

export interface NamedResult {
  readonly name: string;
  readonly result: ScenarioResult;
}

/* ---------- CSV ---------- */

type Cell = string | number | null;

/**
 * Spreadsheets run text that starts with these characters as a formula, so such
 * text gets a leading apostrophe. In some languages they also split cells at a
 * semicolon. Numbers come from the engine and stay numbers.
 */
const FORMULA_START = /(^|[;\t])(?=\s*[=+\-@|＝＋－＠])/g;

function csvCell(value: Cell): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = value.replace(FORMULA_START, "$1'");
  return /[",;\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const HEADER = [
  'תרחיש', 'מיקום', 'מעמד', 'קטגוריה', 'קבוצה', 'סעיף', 'מינימום', 'ערך מייצג', 'מקסימום', 'מטבע', 'מתוכו מס שאינו מנוכה',
  'רמת מיקום', 'מקום הנתון', 'אמינות', 'שכבה', 'מקור', 'נכון ל', 'בתוקף עד', 'מצב תוקף', 'שיטה', 'הערה',
];

const CATEGORY = { capex: 'חד-פעמי (CAPEX)', opex: 'חודשי (OPEX)' } as const;

function rowsOf({ name, result }: NamedResult): Cell[][] {
  const { currency, location, legal_form: form } = result;
  const major = (minor: number | undefined): number | null => (minor === undefined ? null : minor / 10 ** result.minor_digits);
  const start = [name, location.label, form.label];
  const lines = result.lines.map(({ item, cost, tax, sources }): Cell[] => [
    ...start,
    CATEGORY[item.category],
    item.group,
    item.name,
    major(cost?.min),
    major(cost?.typical),
    major(cost?.max),
    currency,
    item.tax_treatment.recoverable ? 0 : major(tax?.typical),
    SCOPE_LABELS[item.location_scope],
    item.data_place,
    confidenceTag({ item, sources }),
    LAYER_LABELS[item.layer],
    item.source_url_or_ref,
    item.as_of_date,
    item.valid_until,
    VALIDITY_LABELS[item.validity],
    item.method,
    item.note,
  ]);
  const { capex, opex, reserve, funding } = result;
  const totals = (
    [
      ['סך עלות פתיחה (CAPEX)', capex],
      ['סך הוצאה חודשית (OPEX)', opex],
      ['פיקדון לבעל הנכס', reserve.deposit],
      ['בלת"מ', reserve.contingency],
      ['רזרבה תפעולית', reserve.operating],
      ['מע"מ להחזר', reserve.tax_float],
      ['סך ההון הנדרש', funding],
    ] as const
  ).map(([label, amounts]): Cell[] => [
    ...start, 'סיכום', '', label, major(amounts?.min), major(amounts?.typical), major(amounts?.max), currency,
  ]);
  const reliability: Cell[] = [...start, 'סיכום', '', 'מדד אמינות (%)', null, result.reliability.all.index];
  return [...lines, ...totals, reliability];
}

/** RFC 4180 with a byte-order mark, so spreadsheets read the Hebrew correctly. */
export function toCsv(results: readonly NamedResult[]): string {
  const rows: Cell[][] = [HEADER, ...results.flatMap(rowsOf), [DISCLAIMER]];
  return `\ufeff${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/* ---------- JSON ---------- */

export function toJson(plan: Plan, results: readonly NamedResult[], now: Date): string {
  const file = {
    kind: FILE_KIND,
    version: 1,
    exported_at: now.toISOString(),
    disclaimer: DISCLAIMER,
    plan,
    results: results.map(({ name, result }) => ({
      name,
      currency: result.currency,
      data_as_of: result.as_of,
      legal_form: result.legal_form.label,
      amounts_in_minor_units: { digits: result.minor_digits, capex: result.capex, opex: result.opex, reserve: result.reserve, funding: result.funding },
      reliability: result.reliability,
      items: result.lines.map((line) => line.item),
    })),
  };
  return JSON.stringify(file, null, 2);
}

const ImportedFile = z.object({ kind: z.literal(FILE_KIND), version: z.literal(1), plan: Plan });

export const MAX_IMPORT_BYTES = 1_000_000;

export type ImportProblem = 'unreadable' | 'too_large' | 'not_json' | 'not_ours';
export type ImportResult = { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly problem: ImportProblem };

/** Overrides may point only at lines that exist; anything else in the file is dropped. */
export function prune(plan: Plan): Plan {
  const items = businessOf(plan.business_id).items.map((item) => item.id);
  return {
    ...plan,
    scenarios: plan.scenarios.map((scenario) => {
      const known = new Set([...items, ...scenario.custom_items.map((item) => item.id)]);
      return { ...scenario, overrides: Object.fromEntries(Object.entries(scenario.overrides).filter(([id]) => known.has(id))) };
    }),
  };
}

/** Only the plan is read. Results are always computed again, so an edited file cannot plant figures. */
export function readFile(text: string): ImportResult {
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, problem: 'too_large' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, problem: 'not_json' };
  }
  const parsed = ImportedFile.safeParse(data);
  return parsed.success ? { ok: true, plan: prune(parsed.data.plan) } : { ok: false, problem: 'not_ours' };
}
