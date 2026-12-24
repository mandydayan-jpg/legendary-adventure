export type NumberProblem = 'empty' | 'not_a_number' | 'decimal_comma' | 'ambiguous' | 'negative' | 'too_small' | 'too_large' | 'too_precise';
export type ParsedNumber = { readonly ok: true; readonly value: number } | { readonly ok: false; readonly problem: NumberProblem };

export interface NumberBounds {
  readonly min: number;
  readonly max: number;
  readonly decimals: number;
}

const fail = (problem: NumberProblem): ParsedNumber => ({ ok: false, problem });

/** Marks, spaces and currency signs that come along when an amount is pasted. */
const NOISE = /[\s\u00a0\u202f\u200e\u200f\u2066-\u2069'’₪$€£¥%]/g;
const GROUPED = /^\d{1,3}(?:,\d{3})+(?:\.\d*)?$/;
const PLAIN = /^(?:\d+\.?\d*|\.\d+)$/;
/** In much of Europe `12.500` is twelve and a half thousand. */
const DOT_GROUPED = /^[1-9]\d{0,2}(?:\.\d{3})+$/;

/**
 * Reads an amount as people type it: `12500`, `12,500`, `₪ 12,500.50`.
 * Ambiguous input such as `12,5` or `12.500` is refused instead of being guessed.
 */
export function parseNumber(input: string, bounds: NumberBounds): ParsedNumber {
  const text = input.replace(NOISE, '').replace(/\u2212/g, '-');
  if (text === '') return fail('empty');
  if (/^-[\d.,]+$/.test(text)) return fail('negative');
  if (bounds.decimals < 3 && DOT_GROUPED.test(text)) return fail('ambiguous');
  if (!GROUPED.test(text) && !PLAIN.test(text)) {
    return fail(/^\d+,\d{1,2}$/.test(text) || /^\d{1,3}(?:\.\d{3})+,\d+$/.test(text) ? 'decimal_comma' : 'not_a_number');
  }
  const digits = text.replaceAll(',', '');
  const value = Number(digits);
  if (!Number.isFinite(value) || value > bounds.max) return fail('too_large');
  if (value < bounds.min) return fail('too_small');
  if ((digits.split('.')[1] ?? '').replace(/0+$/, '').length > bounds.decimals) return fail('too_precise');
  return { ok: true, value };
}
