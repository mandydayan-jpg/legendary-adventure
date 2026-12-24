import { ZERO, add, clamp, div, maxOf, mul, ratio, sub, type Ratio } from './ratio.ts';
import type { ContributionRule, ContributionScheme } from './reference.ts';
import type { Range } from './resolve.ts';

const TWELVE = ratio(12);

/** Employer contributions for one employee, per month, from yearly pay bands. */
export function contributionsPerEmployee(monthlyPay: Ratio, rules: readonly ContributionRule[]): Ratio {
  const yearlyPay = mul(monthlyPay, TWELVE);
  let yearly = ZERO;
  for (const rule of rules) {
    const from = ratio(rule.from);
    const covered = clamp(yearlyPay, from, rule.to === null ? maxOf(yearlyPay, from) : ratio(rule.to));
    yearly = add(yearly, mul(ratio(rule.rate), sub(covered, from)));
  }
  return div(yearly, TWELVE);
}

/**
 * Contributions for the whole team. The state allowance lowers the minimum and
 * the typical value; the maximum leaves it out, because not every employer qualifies.
 */
export function teamContributions(wages: Range, staff: Ratio, scheme: ContributionScheme): Range {
  if (staff.n === 0n) return { min: ZERO, typical: ZERO, max: ZERO };
  const gross = (teamPay: Ratio): Ratio => mul(contributionsPerEmployee(div(teamPay, staff), scheme.rules), staff);
  const allowance = div(ratio(scheme.allowance), TWELVE);
  const afterAllowance = (teamPay: Ratio): Ratio => maxOf(ZERO, sub(gross(teamPay), allowance));
  return { min: afterAllowance(wages.min), typical: afterAllowance(wages.typical), max: gross(wages.max) };
}
