import { randomUUID } from 'node:crypto';
import { UserError } from './errors.js';
import { JsonStore } from './store.js';

/** מנקה טקסט להשוואת שמות: בלי ניקוד, גרשיים ורווחים כפולים. */
export const normalizeName = (text) =>
  String(text ?? '').normalize('NFC').replace(/[\u0591-\u05c7]/g, '').replace(/[׳״'"’`]/g, '').replace(/[\s\-–_]+/g, ' ').trim().toLowerCase();

/**
 * מספר טלפון בפורמט בינלאומי, ספרות בלבד. מספר לא ברור נדחה ולא מנחשים אותו,
 * כי ניחוש שגוי שולח הודעה לאדם זר.
 */
export function normalizePhone(input) {
  const text = String(input ?? '').replace(/[\s\-().\u200e\u200f\u202a-\u202e]/g, '');
  if (!text) return '';
  const invalid = new UserError('מספר הטלפון לא תקין. דוגמה: 050-1234567, או +1 ועוד המספר לחו"ל');
  if (!/^\+?\d+$/.test(text)) throw invalid;
  let digits = text;
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = `972${digits.slice(1)}`;
  else if (!digits.startsWith('972')) throw invalid;
  if (digits.startsWith('972')) {
    digits = digits.replace(/^9720/, '972');
    if (!/^972(5\d{8}|7\d{8}|[23489]\d{7})$/.test(digits)) throw invalid;
  } else if (!/^[1-9]\d{7,14}$/.test(digits)) {
    throw invalid;
  }
  return digits;
}

export function formatPhone(digits) {
  if (!digits) return '';
  const local = digits.startsWith('972') ? `0${digits.slice(3)}` : null;
  if (!local) return `+${digits}`;
  const prefix = local.length === 10 ? 3 : 2;
  return `${local.slice(0, prefix)}-${local.slice(prefix)}`;
}

export function normalizeEmail(input) {
  const text = String(input ?? '').trim();
  if (!text) return '';
  if (text.length > 254 || !/^[^\s@<>"'(),:;[\]\\\u0000-\u001f]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(text)) {
    throw new UserError(`כתובת המייל לא תקינה: ${text.slice(0, 80)}`);
  }
  return text;
}

function checkFields({ name, aliases = [], phone = '', email = '' }) {
  const cleanName = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!normalizeName(cleanName)) throw new UserError('חסר שם לאיש הקשר');
  if (cleanName.length > 80) throw new UserError('השם ארוך מדי');
  if (!Array.isArray(aliases)) throw new UserError('הכינויים לא תקינים');
  const cleanAliases = [...new Set(aliases.map((alias) => String(alias).trim().replace(/\s+/g, ' ')).filter((alias) => normalizeName(alias)))];
  if (cleanAliases.length > 10 || cleanAliases.some((alias) => alias.length > 80)) throw new UserError('יש יותר מדי כינויים, או שאחד מהם ארוך מדי');
  const contact = { name: cleanName, aliases: cleanAliases, phone: normalizePhone(phone), email: normalizeEmail(email) };
  if (!contact.phone && !contact.email) throw new UserError('צריך טלפון או מייל');
  return contact;
}

const namesOf = (contact) => [contact.name, ...contact.aliases].map(normalizeName);

/** ספר טלפונים מקומי. נשמר רק במחשב הזה. */
export class Contacts {
  #store;

  constructor(file) {
    this.#store = new JsonStore(file, []);
  }

  list() {
    return this.#store.get().sort((a, b) => a.name.localeCompare(b.name, 'he'));
  }

  get(id) {
    return this.list().find((contact) => contact.id === id) ?? null;
  }

  save({ id, ...fields }) {
    const contacts = this.#store.get();
    const clean = checkFields(fields);
    const taken = new Set(contacts.filter((contact) => contact.id !== id).flatMap(namesOf));
    const clash = [clean.name, ...clean.aliases].find((name) => taken.has(normalizeName(name)));
    if (clash) throw new UserError(`השם "${clash}" כבר שייך לאיש קשר אחר. כדי שהודעה לא תגיע לאדם הלא נכון, כל שם שייך לאדם אחד.`);
    if (id === undefined) {
      if (contacts.length >= 2_000) throw new UserError('ספר הטלפונים מלא');
      const contact = { id: randomUUID(), ...clean };
      this.#store.set([...contacts, contact]);
      return contact;
    }
    const index = contacts.findIndex((contact) => contact.id === id);
    if (index < 0) throw new UserError('איש הקשר לא נמצא', { status: 404 });
    contacts[index] = { id, ...clean };
    this.#store.set(contacts);
    return contacts[index];
  }

  remove(id) {
    const contacts = this.#store.get();
    const rest = contacts.filter((contact) => contact.id !== id);
    if (rest.length === contacts.length) throw new UserError('איש הקשר לא נמצא', { status: 404 });
    this.#store.set(rest);
  }

  /** כל אנשי הקשר שמתאימים לשם. שם מלא גובר על שם חלקי. */
  find(name) {
    const wanted = normalizeName(name);
    if (!wanted) return [];
    const contacts = this.list();
    const exact = contacts.filter((contact) => namesOf(contact).includes(wanted));
    if (exact.length) return exact;
    return contacts.filter((contact) => namesOf(contact).some((label) => ` ${label} `.includes(` ${wanted} `)));
  }

  /** בדיוק אדם אחד, או הסבר למה אי אפשר לדעת. */
  resolve(name) {
    const matches = this.find(name);
    if (matches.length === 1) return matches[0];
    if (!matches.length) throw new UserError(`אין איש קשר בשם "${name}". אפשר להוסיף באנשי הקשר, או לכתוב מספר או כתובת מלאה.`, { code: 'contact_missing' });
    throw new UserError(`יש כמה אנשי קשר שמתאימים ל"${name}": ${matches.slice(0, 5).map((contact) => contact.name).join(', ')}. צריך לכתוב שם מלא.`, { code: 'contact_ambiguous' });
  }
}
