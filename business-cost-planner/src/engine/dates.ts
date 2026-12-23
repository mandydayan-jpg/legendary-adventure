import { CalcError } from './errors.ts';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function isIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [, year, month, day] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function toDayNumber(value: string): number {
  if (!isIsoDate(value)) throw new CalcError('invalid_date', `Invalid date: ${value}`);
  return Date.parse(`${value}T00:00:00Z`) / DAY_MS;
}

/** Whole days from one ISO date to another; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from);
}

/** Today's calendar date on the user's clock. */
export function localIsoDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${String(now.getFullYear())}-${month}-${day}`;
}

export type Validity = 'current' | 'expiring' | 'expired' | 'not_yet' | 'undated';

/** Data that lapses within this many days is flagged before it does. */
export const EXPIRY_NOTICE_DAYS = 30;

export function validityOn(date: string, validFrom: string | null, validUntil: string | null): Validity {
  if (validFrom !== null && daysBetween(validFrom, date) < 0) return 'not_yet';
  if (validUntil === null) return 'undated';
  const left = daysBetween(date, validUntil);
  if (left < 0) return 'expired';
  return left <= EXPIRY_NOTICE_DAYS ? 'expiring' : 'current';
}
