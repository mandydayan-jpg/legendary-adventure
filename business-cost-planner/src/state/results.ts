import { REFERENCE } from '../data/index.ts';
import { computeScenario, type ScenarioResult } from '../engine/compute.ts';
import { CalcError, type CalcErrorCode } from '../engine/errors.ts';
import { chainFor, nearbyFor } from '../geo/selection.ts';
import { businessOf, type DraftScenario, type Plan } from './state.ts';

export type Outcome =
  | { readonly status: 'ready'; readonly result: ScenarioResult }
  /** No location yet, so there is nothing to compute. */
  | { readonly status: 'waiting' }
  | { readonly status: 'failed'; readonly code: CalcErrorCode };

/** `currency` null keeps the currency of the place. Only errors of the engine are handled; bugs go to the error boundary. */
export function computeOutcome(plan: Plan, scenario: DraftScenario, today: string, currency: string | null): Outcome {
  const { location } = scenario;
  if (!location) return { status: 'waiting' };
  try {
    const result = computeScenario({
      scenario: { ...scenario, location },
      business: businessOf(plan.business_id),
      reference: REFERENCE,
      chain: chainFor(location),
      nearby: nearbyFor(location),
      asOf: plan.opening_date ?? today,
      currency,
      fxOverrides: plan.fx_overrides,
    });
    return { status: 'ready', result };
  } catch (error) {
    if (error instanceof CalcError) return { status: 'failed', code: error.code };
    throw error;
  }
}
