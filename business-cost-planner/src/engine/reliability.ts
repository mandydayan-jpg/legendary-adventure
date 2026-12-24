import { scaleMinor, sumMinor } from './money.ts';
import { ONE, ZERO, div, fromInteger, mul, ratio, roundToInteger, type Ratio } from './ratio.ts';
import type { CostCategory } from './schema.ts';

/** What stands behind a known amount. */
export const BACKINGS = ['manual', 'verified', 'benchmark', 'estimate'] as const;
export type Backing = (typeof BACKINGS)[number];

export interface WeighedLine {
  readonly category: CostCategory;
  /** Typical cost in minor units, or null when the value is unknown. */
  readonly amount: number | null;
  readonly backing: Backing | null;
}

export interface Reliability {
  /** 0-100: the backed share of the budget, reduced by the share of missing lines. */
  readonly index: number;
  /** 0-100: verified and manual amounts out of the known budget. */
  readonly backed_pct: number;
  readonly known_lines: number;
  readonly total_lines: number;
  /** Known budget by backing, in minor units: capex once, opex for twelve months. */
  readonly amounts: Readonly<Record<Backing, number>>;
}

const HUNDRED = ratio(100);
const YEAR = ratio(12);
const isBacked = (backing: Backing): boolean => backing === 'manual' || backing === 'verified';

function percent(value: Ratio): number {
  return Number(roundToInteger(mul(value, HUNDRED)));
}

/**
 * The backed share alone would reward ignorance: with one verified fee and
 * nothing else known it reads 100%. Multiplying by the share of known lines
 * keeps every gap visible in the index.
 */
export function assessReliability(lines: readonly WeighedLine[]): Reliability {
  const amounts: Record<Backing, number> = { manual: 0, verified: 0, benchmark: 0, estimate: 0 };
  let known = 0;
  let allBacked = true;
  for (const { amount, backing, category } of lines) {
    if (amount === null || backing === null) continue;
    known += 1;
    allBacked &&= isBacked(backing);
    amounts[backing] = sumMinor([amounts[backing], category === 'opex' ? scaleMinor(amount, YEAR) : amount]);
  }

  const total = sumMinor(Object.values(amounts));
  let backed = ZERO;
  if (total > 0) backed = div(fromInteger(sumMinor([amounts.manual, amounts.verified])), fromInteger(total));
  else if (known > 0 && allBacked) backed = ONE;
  const coverage = lines.length === 0 ? ZERO : div(fromInteger(known), fromInteger(lines.length));

  return {
    index: percent(mul(backed, coverage)),
    backed_pct: percent(backed),
    known_lines: known,
    total_lines: lines.length,
    amounts,
  };
}
