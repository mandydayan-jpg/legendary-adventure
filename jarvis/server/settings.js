import { UserError } from './errors.js';
import { JsonStore } from './store.js';

export const DEFAULT_SETTINGS = Object.freeze({
  displayName: '',
  voice: { enabled: true, name: '', rate: 1, alwaysListen: false, clapWake: true },
  hands: { auto: false },
  news: { minOutlets: 3, english: false, disabledSources: [] },
  watchlist: [],
  email: { host: '', port: 465, user: '', pass: '', fromName: '' },
  whatsapp: { openWith: 'link' },
  ai: { apiKey: '', model: 'claude-opus-5-6', autoSummaries: false },
});

const SECRETS = [
  ['email', 'pass'],
  ['ai', 'apiKey'],
];

const text = (max) => (value, label) => {
  if (typeof value !== 'string') throw new UserError(`${label}: צריך להיות טקסט`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new UserError(`${label}: ארוך מדי (עד ${max} תווים)`);
  if (/[\r\n]/.test(trimmed)) throw new UserError(`${label}: שורה אחת בלבד`);
  return trimmed;
};
const flag = (value, label) => {
  if (typeof value !== 'boolean') throw new UserError(`${label}: ערך לא תקין`);
  return value;
};
/** מפתח שהודבק מאתר. העתקה בעברית יכולה להוסיף תווים שלא רואים, והם נמחקים כאן. */
const pastedKey = (value, label) => {
  const key = text(500)(typeof value === 'string' ? value.replace(/[\s\p{Cf}]/gu, '') : value, label);
  if (/[^\x21-\x7e]/.test(key)) throw new UserError(`${label}: מפתח מכיל רק אותיות באנגלית, ספרות וסימנים. כדאי להעתיק אותו שוב`);
  return key;
};
const number = (min, max, { integer = false } = {}) => (value, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new UserError(`${label}: צריך להיות מספר בין ${min} ל-${max}`);
  }
  if (integer && !Number.isInteger(value)) throw new UserError(`${label}: צריך להיות מספר שלם`);
  return value;
};
const oneOf = (...options) => (value, label) => {
  if (!options.includes(value)) throw new UserError(`${label}: ערך לא תקין`);
  return value;
};
const listOfText = (value, label) => {
  if (!Array.isArray(value) || value.length > 200) throw new UserError(`${label}: רשימה לא תקינה`);
  return [...new Set(value.map((item) => text(80)(item, label)))];
};
const host = (value, label) => {
  const cleaned = text(200)(value, label).toLowerCase();
  if (cleaned && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(cleaned)) throw new UserError(`${label}: כתובת שרת לא תקינה`);
  return cleaned;
};

// רק שדות שמופיעים כאן ניתנים לשינוי. כל שדה אחר נדחה.
const SCHEMA = {
  displayName: [text(40), 'שם'],
  voice: {
    enabled: [flag, 'הקראה בקול'],
    name: [text(200), 'קול'],
    rate: [number(0.5, 2), 'מהירות דיבור'],
    alwaysListen: [flag, 'האזנה קבועה'],
    clapWake: [flag, 'התעוררות במחיאת כף'],
  },
  hands: { auto: [flag, 'הפעלת המצלמה'] },
  news: {
    minOutlets: [number(2, 10, { integer: true }), 'מספר מקורות מינימלי'],
    english: [flag, 'מקורות באנגלית'],
    disabledSources: [listOfText, 'מקורות כבויים'],
  },
  email: {
    host: [host, 'שרת דואר'],
    port: [number(1, 65_535, { integer: true }), 'פורט'],
    user: [text(200), 'כתובת מייל'],
    pass: [text(500), 'סיסמת אפליקציה'],
    fromName: [text(80), 'שם השולח'],
  },
  whatsapp: { openWith: [oneOf('link', 'app'), 'פתיחת WhatsApp'] },
  ai: {
    apiKey: [pastedKey, 'מפתח AI'],
    model: [text(100), 'מודל'],
    autoSummaries: [flag, 'תקצירי חדשות'],
  },
};

function applyPatch(current, patch, schema, trail = '') {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw new UserError('הגדרות לא תקינות');
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(schema, key)) throw new UserError(`הגדרה לא מוכרת: ${trail}${key}`);
    const rule = schema[key];
    next[key] = Array.isArray(rule) ? rule[0](value, rule[1]) : applyPatch(current[key], value, rule, `${key}.`);
  }
  return next;
}

/** משלים שדות שנוספו בגרסאות חדשות לקובץ הגדרות ישן. */
function withDefaults(value, defaults) {
  const result = structuredClone(defaults);
  for (const key of Object.keys(defaults)) {
    if (value?.[key] === undefined) continue;
    const isGroup = defaults[key] !== null && typeof defaults[key] === 'object' && !Array.isArray(defaults[key]);
    result[key] = isGroup ? withDefaults(value[key], defaults[key]) : value[key];
  }
  return result;
}

export class Settings {
  #store;
  #onChange;

  constructor(file, { onChange = () => {} } = {}) {
    this.#store = new JsonStore(file, DEFAULT_SETTINGS);
    this.#onChange = onChange;
  }

  get() {
    return withDefaults(this.#store.get(), DEFAULT_SETTINGS);
  }

  /** מה שמותר להציג במסך: סודות מוחלפים בסימון אם הם הוגדרו. */
  getPublic() {
    const value = this.get();
    for (const [group, key] of SECRETS) {
      value[group][`${key}Set`] = value[group][key] !== '';
      delete value[group][key];
    }
    return value;
  }

  update(patch) {
    const next = applyPatch(this.get(), patch, SCHEMA);
    this.#store.set(next);
    this.#onChange(next);
    return next;
  }

  setWatchlist(symbols) {
    this.#store.set({ ...this.get(), watchlist: symbols });
  }
}
