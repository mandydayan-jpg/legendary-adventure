import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { UserError, describeError } from './errors.js';

/**
 * מנוע האישורים. כל פעולה במחשב עוברת דרכו, ורק הוא יכול להפעיל אותה.
 *
 *   רמה 0 - מתבצע מיד (למשל: פתיחת אתר מוכר)
 *   רמה 1 - אישור אחד
 *   רמה 2 - שני אישורים נפרדים (שליחת הודעה, מחיקה, הרצת פקודה, כיבוי)
 *
 * האישור ניתן לתוכן מדויק. אם אות אחת משתנה, צריך לאשר מהתחלה.
 */

const TTL_MS = 10 * 60_000;
const SECOND_STEP_TTL_MS = 2 * 60_000;
const SECOND_STEP_DELAY_MS = 1_500;
const REPEAT_WINDOW_MS = 10 * 60_000;
const MAX_WAITING = 10;
const KEEP_FINISHED = 20;

const WAITING = new Set(['awaiting_first', 'awaiting_second']);
export const FINAL = new Set(['done', 'handed_off', 'failed', 'cancelled', 'expired']);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function digestOf(actionId, params) {
  return createHash('sha256').update(JSON.stringify([actionId, canonical(params)])).digest('hex');
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** היתר חד-פעמי. רק המנוע מנפיק אותו, ופעולה לא רצה בלעדיו. */
const grants = new WeakMap();

function issueGrant(actionId, params, approvals) {
  const grant = Object.freeze({});
  grants.set(grant, { digest: digestOf(actionId, params), approvals });
  return grant;
}

export function consumeGrant(grant, actionId, params, minApprovals) {
  const record = grant && typeof grant === 'object' ? grants.get(grant) : undefined;
  if (!record) throw new Error(`הפעולה ${actionId} נחסמה: אין היתר מהמנוע`);
  grants.delete(grant);
  if (record.digest !== digestOf(actionId, params)) throw new Error(`הפעולה ${actionId} נחסמה: התוכן השתנה אחרי האישור`);
  if (record.approvals < minApprovals) throw new Error(`הפעולה ${actionId} נחסמה: חסר אישור`);
}

const sameText = (a, b) => {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
};
const conflict = (message) => new UserError(message, { status: 409, code: 'conflict' });

export class ApprovalEngine {
  #actions;
  #items = new Map();
  #completed = new Map(); // digest -> זמן הביצוע האחרון
  #now;
  #onChange;
  #log;
  #sweeper;

  constructor({ actions, now = Date.now, onChange = () => {}, log = { add() {} } }) {
    this.#actions = actions;
    this.#now = now;
    this.#onChange = onChange;
    this.#log = log;
    this.#sweeper = setInterval(() => this.sweep(), 5_000);
    this.#sweeper.unref();
  }

  close() {
    clearInterval(this.#sweeper);
  }

  /**
   * @param origin 'user' כשהבקשה באה ישירות מהמשתמש, 'ai' כשהיא הצעה של ה-AI.
   * @param userText מה שהמשתמש כתב בעצמו, כדי לבדוק מולו הצעות של ה-AI.
   */
  async propose({ action: actionId, params, origin, userText = '' }) {
    const action = this.#actions.get(actionId);
    if (!action) throw new UserError(`פעולה לא מוכרת: ${actionId}`);
    if (origin !== 'user' && origin !== 'ai') throw new Error('מקור הבקשה חסר');
    const normalized = deepFreeze(structuredClone(await action.validate(params ?? {}, { origin, userText })));
    const digest = digestOf(actionId, normalized);

    this.sweep();
    const waiting = [...this.#items.values()].filter((item) => WAITING.has(item.state) || item.state === 'editing');
    const duplicate = waiting.find((item) => item.digest === digest);
    if (duplicate) return this.#public(duplicate);
    if (waiting.length >= MAX_WAITING) throw conflict('יש יותר מדי פעולות שממתינות לאישור. צריך לאשר או לבטל חלק מהן קודם.');

    const now = this.#now();
    let settle;
    const settled = new Promise((resolve) => {
      settle = resolve;
    });
    const item = {
      id: randomUUID(),
      action,
      origin,
      level: this.#levelOf(action, normalized, origin),
      createdAt: now,
      expiresAt: now + TTL_MS,
      settled,
      settle,
      result: null,
    };
    this.#setContent(item, normalized);
    this.#items.set(item.id, item);
    if (item.level === 0) {
      await this.#execute(item, 0);
    } else {
      item.state = 'awaiting_first';
      this.#changed(item);
    }
    return this.#public(item);
  }

  async approveFirst(id, { digest } = {}) {
    const item = this.#waiting(id, 'awaiting_first', digest);
    if (item.level === 1) {
      await this.#execute(item, 1);
      return { approval: this.#public(item) };
    }
    const now = this.#now();
    item.state = 'awaiting_second';
    item.secondToken = randomBytes(24).toString('base64url');
    item.secondReadyAt = now + SECOND_STEP_DELAY_MS;
    item.expiresAt = Math.min(item.expiresAt, now + SECOND_STEP_TTL_MS);
    this.#changed(item);
    // המפתח של השלב השני נמסר רק למי שנתן את האישור הראשון.
    return { approval: this.#public(item), secondToken: item.secondToken };
  }

  async approveSecond(id, { digest, token } = {}) {
    const item = this.#waiting(id, 'awaiting_second', digest);
    if (!sameText(token, item.secondToken)) throw conflict('האישור השני לא תקין. צריך להתחיל את האישור מחדש.');
    if (this.#now() < item.secondReadyAt) throw conflict('האישור השני ניתן מהר מדי. כדאי לקרוא שוב את התוכן ואז לאשר.');
    item.secondToken = null;
    await this.#execute(item, 2);
    return { approval: this.#public(item) };
  }

  /** חזרה לשלב הראשון, למשל אחרי שהמסך נטען מחדש. */
  restart(id) {
    const item = this.#find(id);
    if (!WAITING.has(item.state)) throw conflict('הפעולה כבר לא ממתינה לאישור');
    this.#resetToFirst(item);
    this.#changed(item);
    return this.#public(item);
  }

  /** עריכת תוכן מבטלת אישור שכבר ניתן. */
  async edit(id, changes) {
    const item = this.#find(id);
    if (!WAITING.has(item.state)) throw conflict('אי אפשר לערוך את הפעולה בשלב הזה');
    const editable = new Set(item.action.editable ?? []);
    if (!changes || typeof changes !== 'object' || !Object.keys(changes).length || !Object.keys(changes).every((key) => editable.has(key))) {
      throw new UserError('השדה הזה לא ניתן לעריכה');
    }
    item.state = 'editing'; // כל עוד הבדיקה רצה, אי אפשר לאשר
    item.secondToken = null;
    try {
      const next = await item.action.validate({ ...item.params, ...changes }, { origin: 'user' });
      if (item.state !== 'editing') throw conflict('הפעולה בוטלה בזמן העריכה');
      this.#setContent(item, deepFreeze(structuredClone(next)));
      item.level = Math.max(item.level, this.#levelOf(item.action, item.params, item.origin));
    } finally {
      if (item.state === 'editing') {
        this.#resetToFirst(item);
        this.#changed(item);
      }
    }
    return this.#public(item);
  }

  cancel(id) {
    const item = this.#find(id);
    if (!WAITING.has(item.state) && item.state !== 'editing') throw conflict('הפעולה כבר לא ממתינה, ולכן אי אפשר לבטל אותה');
    this.#finish(item, 'cancelled', { message: 'בוטל. שום דבר לא בוצע.' });
    return this.#public(item);
  }

  cancelAll() {
    const open = [...this.#items.values()].filter((item) => WAITING.has(item.state) || item.state === 'editing');
    for (const item of open) this.#finish(item, 'cancelled', { message: 'בוטל. שום דבר לא בוצע.' });
    return open.length;
  }

  list() {
    this.sweep();
    return [...this.#items.values()].map((item) => this.#public(item)).reverse();
  }

  waitSettled(id) {
    return this.#find(id).settled;
  }

  sweep() {
    const now = this.#now();
    for (const item of this.#items.values()) {
      if (WAITING.has(item.state) && now >= item.expiresAt) this.#finish(item, 'expired', { message: 'עבר הזמן לאישור. שום דבר לא בוצע.' });
    }
  }

  #levelOf(action, params, origin) {
    return Math.max(action.minApprovals, action.approvalsFor?.(params, origin) ?? 0);
  }

  #setContent(item, params) {
    item.params = params;
    item.digest = digestOf(item.action.id, params);
    const preview = item.action.preview(params);
    const last = this.#completed.get(item.digest);
    const repeated = last !== undefined && this.#now() - last < REPEAT_WINDOW_MS;
    const warnings = [...(preview.warnings ?? []), ...(repeated && item.level !== 0 ? ['פעולה זהה לגמרי כבר בוצעה בדקות האחרונות'] : [])];
    item.preview = { ...preview, warnings };
  }

  #resetToFirst(item) {
    item.state = 'awaiting_first';
    item.secondToken = null;
    item.secondReadyAt = null;
    item.expiresAt = this.#now() + TTL_MS;
  }

  #find(id) {
    const item = this.#items.get(id);
    if (!item) throw new UserError('הפעולה לא נמצאה', { status: 404, code: 'not_found' });
    return item;
  }

  #waiting(id, state, digest) {
    this.sweep();
    const item = this.#find(id);
    if (item.state !== state) {
      const messages = { expired: 'עבר הזמן לאישור. צריך לבקש את הפעולה מחדש.', cancelled: 'הפעולה בוטלה.' };
      throw conflict(messages[item.state] ?? 'הפעולה לא ממתינה לאישור הזה.');
    }
    if (!sameText(digest, item.digest)) throw conflict('התוכן השתנה מאז שהוצג. צריך לקרוא אותו שוב ולאשר מחדש.');
    return item;
  }

  async #execute(item, approvals) {
    item.state = 'executing'; // נקבע לפני כל המתנה, ולכן לחיצה כפולה לא תבצע פעמיים
    this.#changed(item);
    try {
      const grant = issueGrant(item.action.id, item.params, approvals);
      const { status = 'done', message, ...extra } = await item.action.execute(item.params, grant);
      this.#completed.set(item.digest, this.#now());
      this.#finish(item, status, { message, ...extra });
    } catch (error) {
      this.#finish(item, 'failed', {
        message: `הפעולה נכשלה: ${describeError(error)}`,
        ...(error instanceof UserError ? { code: error.code } : {}),
        ...(error?.output ? { output: error.output } : {}),
      });
    }
  }

  #finish(item, state, result) {
    item.state = state;
    item.result = result;
    item.secondToken = null;
    item.finishedAt = this.#now();
    this.#log.add({ title: item.preview.summary, status: state, detail: result.message ?? '' });
    this.#changed(item);
    item.settle(this.#public(item));
    const finished = [...this.#items.values()].filter((entry) => FINAL.has(entry.state));
    for (const old of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) this.#items.delete(old.id);
    for (const [digest, at] of this.#completed) if (this.#now() - at >= REPEAT_WINDOW_MS) this.#completed.delete(digest);
  }

  #changed(item) {
    this.#onChange(this.#public(item));
  }

  #public(item) {
    return {
      id: item.id,
      action: item.action.id,
      title: item.action.title,
      origin: item.origin,
      level: item.level,
      state: item.state,
      digest: item.digest,
      preview: item.preview,
      editable: item.action.editable ?? [],
      params: Object.fromEntries((item.action.editable ?? []).map((key) => [key, item.params[key]])),
      createdAt: item.createdAt,
      expiresAt: item.expiresAt,
      secondReadyAt: item.secondReadyAt ?? null,
      finishedAt: item.finishedAt ?? null,
      result: item.result,
    };
  }
}
