import type { Hint } from '../engine/reference.ts';
import type { SourceId } from './sources.ts';

type Entry = readonly [slot: string, place: string, text: string, sources?: readonly SourceId[]];

const OWNER_PAYS = 'את מס הרכוש משלם בעל הנכס, ולרוב הוא מגולגל לשוכר דרך דמי הניהול. אם כלול שם, הזינו 0';
const NO_LICENCE = 'בדקו מול הרשות המקומית אם נדרש רישיון. אם לא, הזינו 0';

const ROWS: readonly Entry[] = [
  ['rent.shop', 'il-jlm', 'מודעות בודדות ברחובות ראשיים היו סביב 250 ש"ח למ"ר לחודש; אין מדגם שמאפשר אומדן לעיר'],
  ['rent.shop', 'il-hfa', 'נמצאה מודעה אחת בלבד, 60 ש"ח למ"ר לחודש; אין מדגם שמאפשר אומדן לעיר'],
  ['rent.other', 'il-tlv', 'משרדים בעיר: חציון 100 ש"ח למ"ר לחודש', ['il_rent_tlv']],
  ['property_tax.other', 'c-il', 'התעריף תלוי בסיווג: תעשייה ומלאכה זולות בהרבה ממסחר. חפשו בצו הארנונה של הרשות', ['il_arnona_band']],
  ['service_charge', 'c-il', 'דמי ניהול נפוצים בקניונים ובבנייני משרדים. אם אין, הזינו 0'],
  ['service_charge', 'c-gb', 'Service charge. מופיע בטיוטת חוזה השכירות (Heads of Terms)'],
  ['service_charge', 'c-de', 'Nebenkosten. מופיע במודעה או בטיוטת החוזה, לרוב כסכום למ"ר לחודש'],
  ['service_charge', 'c-us', 'בחוזה NNN אלה מס הרכוש, הביטוח והאחזקה (CAM). מופיע במודעה כסכום לרגל רבוע לשנה'],
  ['property_tax.cafe', 'c-de', OWNER_PAYS],
  ['property_tax.shop', 'c-de', OWNER_PAYS],
  ['property_tax.office', 'c-de', OWNER_PAYS],
  ['property_tax.other', 'c-de', OWNER_PAYS],
  ['property_tax.cafe', 'c-us', OWNER_PAYS],
  ['property_tax.shop', 'c-us', OWNER_PAYS],
  ['property_tax.office', 'c-us', OWNER_PAYS],
  ['property_tax.other', 'c-us', OWNER_PAYS],
  ['licence.cafe', 'us-nyc', 'ההיתר השנתי לעסק מזון כבר מופיע בהוצאות השוטפות. הזינו כאן אגרות חד-פעמיות נוספות, או 0', ['us_food_permit']],
  ['licence.shop', 'c-gb', NO_LICENCE],
  ['licence.shop', 'c-de', NO_LICENCE],
  ['licence.shop', 'c-us', NO_LICENCE],
  ['annual_fee', 'c-de', 'פרסום הדוח השנתי והרישום במרשם השקיפות כרוכים בתשלום; הסכום לא נבדק'],
  ['annual_fee', 'c-us', 'LLC בניו יורק מגישה הצהרה תקופתית ומשלמת אגרה שנתית לפי הכנסות; הסכום לא נבדק'],
  ['tax_rate', 'c-us', 'Sales tax נקבע לפי מדינה, מחוז ועיר. חפשו את השיעור המשולב לכתובת'],
  ['tax_rate', 'c-ca', 'השיעור תלוי בפרובינציה (GST, HST או GST ו-PST)'],
  ['tax_rate', 'c-br', 'אין שיעור אחיד: המס תלוי במדינה ובסוג העסקה'],
  ['tax_rate', 'c-cn', 'כמה שיעורים, לפי סוג העסקה ומעמד העוסק'],
];

export const HINTS: readonly Hint[] = ROWS.map(([slot, place, text, sources = []]) => ({ slot, place, text, sources }));
