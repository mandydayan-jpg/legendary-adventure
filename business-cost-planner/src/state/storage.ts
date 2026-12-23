import { prune } from './files.ts';
import { Plan } from './state.ts';

const KEY = 'business-cost-planner.plan.v1';

/**
 * Saving is off until the user turns it on, because a plan holds an exact
 * location. Storage may be missing or blocked, so every call can fail quietly.
 */
export function loadSaved(): Plan | null {
  try {
    const text = window.localStorage.getItem(KEY);
    if (text === null) return null;
    const parsed = Plan.safeParse(JSON.parse(text));
    if (parsed.success) return prune(parsed.data);
    window.localStorage.removeItem(KEY);
  } catch {
    // Blocked or corrupted storage is the same as none.
  }
  return null;
}

export function save(plan: Plan): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(plan));
    return true;
  } catch {
    return false;
  }
}

export function forget(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing was stored.
  }
}
