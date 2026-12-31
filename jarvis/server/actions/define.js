import { consumeGrant } from '../approvals.js';

/**
 * עוטף פעולה כך שאי אפשר להריץ אותה בלי היתר חד-פעמי ממנוע האישורים.
 * minApprovals הוא רצפה: שום מקור ושום הגדרה לא יכולים להוריד מתחתיה.
 */
export function defineAction({ id, title, minApprovals, approvalsFor, editable, validate, preview, run }) {
  if (![0, 1, 2].includes(minApprovals)) throw new Error(`${id}: חסרה רמת אישור`);
  return Object.freeze({
    id,
    title,
    minApprovals,
    approvalsFor,
    editable,
    validate,
    preview,
    async execute(params, grant) {
      consumeGrant(grant, id, params, minApprovals);
      return run(params);
    },
  });
}
