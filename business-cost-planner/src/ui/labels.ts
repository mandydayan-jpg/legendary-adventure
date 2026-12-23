import type { CalcErrorCode } from '../engine/errors.ts';
import type { Validity } from '../engine/dates.ts';
import type { CostLine, MissingReason } from '../engine/compute.ts';
import type { Backing } from '../engine/reliability.ts';
import type { Confidence, CostItem, LocationScope } from '../engine/schema.ts';
import type { NumberProblem } from '../state/numbers.ts';
import type { ImportProblem } from '../state/files.ts';

export const SCOPE_LABELS: Readonly<Record<LocationScope, string>> = {
  exact_address: 'כתובת',
  radius_zone: 'אזור ברדיוס',
  neighborhood: 'שכונה',
  city: 'עיר',
  region: 'מחוז',
  country: 'מדינה',
  global: 'טווח עולמי',
};

export const CONFIDENCE_LABELS: Readonly<Record<Confidence, string>> = {
  verified: 'מאומת',
  benchmark: 'דורש אימות מקומי',
  estimate: 'טווח משוער',
  unknown: 'לא ידוע - יש להזין ידנית',
};

/** The tag of a line. An estimate that rests on no source at all says so. */
export function confidenceTag({ item, sources }: Pick<CostLine, 'item' | 'sources'>): string {
  if (item.layer === 'manual') return 'הוזן ידנית';
  if (item.confidence === 'estimate' && sources.length === 0) return 'הערכה';
  return CONFIDENCE_LABELS[item.confidence];
}

/** What the tags mean, from the strongest to the weakest. */
export const TAG_MEANINGS: readonly { readonly mark: Mark; readonly label: string; readonly meaning: string }[] = [
  { mark: 'manual', label: 'הוזן ידנית', meaning: 'סכום שהקלדתם. ציון המקור, למשל הצעת מחיר, נשמר עם הסעיף.' },
  { mark: 'verified', label: 'מאומת', meaning: 'תעריף או חוק ממקור רשמי, למקום ולתאריך שנבחרו. הוא נקרא מתקציר של מנוע חיפוש, ולכן כדאי לפתוח את הקישור ולוודא.' },
  { mark: 'benchmark', label: 'דורש אימות מקומי', meaning: 'נתון מפורסם ממקור אחד לפחות, למשל סקר מחירים. המחיר אצלכם עשוי להיות שונה.' },
  { mark: 'estimate', label: 'טווח משוער', meaning: 'נגזר ממקור אחר: מאזור שכן, משנה קודמת או ממדינה אחרת לפי רמת המחירים.' },
  { mark: 'estimate', label: 'הערכה', meaning: 'הנחת עבודה שלנו, ללא מקור. החליפו אותה בנתון שלכם.' },
  { mark: 'unknown', label: 'לא ידוע - יש להזין ידנית', meaning: 'לא נמצא נתון. הסעיף לא נכלל בסכומים עד שתזינו אותו.' },
];

export type Mark = Confidence | 'manual';
export const markOf = ({ layer, confidence }: Pick<CostItem, 'layer' | 'confidence'>): Mark => (layer === 'manual' ? 'manual' : confidence);

export const LAYER_LABELS: Readonly<Record<CostItem['layer'], string>> = {
  reference: 'נתון ממקור',
  estimate: 'הערכה',
  manual: 'הזנה ידנית',
  none: 'חסר',
};

export const VALIDITY_LABELS: Readonly<Record<Validity, string>> = {
  current: 'בתוקף',
  expiring: 'יפוג בקרוב',
  expired: 'פג תוקף',
  not_yet: 'עוד לא בתוקף',
  undated: 'ללא מועד תפוגה',
};

export const BACKING_LABELS: Readonly<Record<Backing, string>> = {
  manual: 'הוזן ידנית',
  verified: 'מאומת',
  benchmark: 'דורש אימות מקומי',
  estimate: 'הערכה וטווח משוער',
};

export const MISSING_LABELS: Readonly<Record<MissingReason, string>> = {
  no_data: 'לא נמצא נתון למקום הזה',
  needs_revenue: 'מחושב כאחוז מהמחזור. הזינו מחזור חודשי צפוי',
  needs_rent: 'מחושב לפי שכר הדירה. הזינו אותו קודם',
  needs_wages: 'מחושב לפי השכר. הזינו אותו קודם',
  needs_input: 'סעיף שהוספתם וממתין לסכום',
};

export const NUMBER_PROBLEMS: Readonly<Record<NumberProblem, string>> = {
  empty: 'חסר מספר',
  not_a_number: 'זה לא מספר',
  decimal_comma: 'לשבר עשרוני השתמשו בנקודה',
  ambiguous: 'לא ברור אם הנקודה מפרידה אלפים או שבר. כתבו את המספר בלי מפריד אלפים',
  negative: 'המספר לא יכול להיות שלילי',
  too_small: 'המספר קטן מדי',
  too_large: 'המספר גדול מדי',
  too_precise: 'יותר מדי ספרות אחרי הנקודה',
};

export const CALC_PROBLEMS: Readonly<Record<CalcErrorCode, string>> = {
  not_a_number: 'אחד הערכים אינו מספר',
  negative: 'אחד הערכים שלילי',
  overflow: 'הסכומים גדולים מכדי לחשב אותם במדויק',
  division_by_zero: 'חלוקה באפס',
  unknown_currency: 'אין שער חליפין למטבע הזה',
  invalid_range: 'טווח לא תקין',
  invalid_date: 'תאריך לא תקין',
};

export const IMPORT_PROBLEMS: Readonly<Record<ImportProblem, string>> = {
  unreadable: 'הדפדפן לא הצליח לקרוא את הקובץ',
  too_large: 'הקובץ גדול מדי',
  not_json: 'הקובץ אינו JSON תקין',
  not_ours: 'הקובץ לא נוצר כאן, או שהשתנה באופן שאי אפשר לקרוא',
};
