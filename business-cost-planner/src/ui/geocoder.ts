import type * as z from 'zod';
import { COUNTRY_CODES } from '../data/index.ts';
import { ReverseAnswer, SearchAnswer, type GeoResult } from '../shared/protocol.ts';

export type GeocoderProblem = 'busy' | 'offline' | 'unavailable';
export class GeocoderError extends Error {
  readonly problem: GeocoderProblem;

  constructor(problem: GeocoderProblem) {
    super(problem);
    this.name = 'GeocoderError';
    this.problem = problem;
  }
}

async function ask<T extends z.ZodType>(path: string, answer: T, signal: AbortSignal): Promise<z.output<T>> {
  let response: Response;
  try {
    response = await fetch(path, { signal, headers: { accept: 'application/json' }, credentials: 'omit', redirect: 'error' });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new GeocoderError('offline');
  }
  if (response.status === 429 || response.status === 503) throw new GeocoderError('busy');
  if (!response.ok) throw new GeocoderError('unavailable');
  const parsed = answer.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new GeocoderError('unavailable');
  return parsed.data;
}

const known = new Set(COUNTRY_CODES);
/** A country we have no table for is left out, and the outline map decides instead. */
const checked = (result: GeoResult): GeoResult => (result.country !== null && !known.has(result.country) ? { ...result, country: null } : result);

export async function findAddress(query: string, signal: AbortSignal): Promise<readonly GeoResult[]> {
  const { results } = await ask(`/api/geo/search?${new URLSearchParams({ q: query }).toString()}`, SearchAnswer, signal);
  return results.map(checked);
}

/** The address nearest to a point. */
export async function addressAt(lat: number, lon: number, signal: AbortSignal): Promise<GeoResult | null> {
  const query = new URLSearchParams({ lat: lat.toFixed(6), lon: lon.toFixed(6) });
  const { result } = await ask(`/api/geo/reverse?${query.toString()}`, ReverseAnswer, signal);
  return result && checked(result);
}
