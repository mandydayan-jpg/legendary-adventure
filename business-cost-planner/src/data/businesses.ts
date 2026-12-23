import type { BusinessTemplate, ItemDefinition } from '../engine/reference.ts';
import type { CostCategory, TaxClass } from '../engine/schema.ts';

const PREMISES = 'נכס והתאמה';
const PERMITS = 'רישום והיתרים';
const EQUIPMENT = 'ציוד ומלאי';
const LAUNCH = 'שירותים והשקה';
const STAFF = 'עובדים';
const OPERATIONS = 'תפעול';
const TURNOVER = 'תלוי מחזור';

const line = (
  id: string,
  name: string,
  category: CostCategory,
  group: string,
  taxClass: TaxClass,
  slot: string,
  about: string,
): ItemDefinition => ({ id, name, category, group, tax_class: taxClass, rule: { kind: 'lookup', slot }, about });

/* ---------- Lines shared by every business ---------- */

const registration: ItemDefinition = {
  ...line('registration', 'רישום העסק', 'capex', PERMITS, 'public_fee', 'registration', 'פתיחת תיק ורישום במרשמים, לפי המעמד שנבחר. הון מניות אינו כלול.'),
  rule: { kind: 'lookup', slot: 'registration', by_form: true },
};
const professionalFees = line('professional_fees', 'עורך דין ורואה חשבון', 'capex', LAUNCH, 'services', 'professional_fees', 'חוזה שכירות, הסכמים וייעוץ חשבונאי לקראת הפתיחה.');

const accounting: ItemDefinition = {
  ...line('accounting', 'הנהלת חשבונות', 'opex', OPERATIONS, 'services', 'accounting', 'הנהלת חשבונות שוטפת, לפי המעמד שנבחר.'),
  rule: { kind: 'lookup', slot: 'accounting', by_form: true },
};
const companyFee: ItemDefinition = {
  ...line('company_fee', 'אגרת חברה שנתית', 'opex', OPERATIONS, 'public_fee', 'annual_fee', 'תשלום שנתי למרשם החברות, מחולק ל-12.'),
  rule: { kind: 'lookup', slot: 'annual_fee', by_form: true },
  forms: ['company'],
};
const contributions: ItemDefinition = {
  id: 'contributions',
  name: 'הפרשות מעסיק',
  category: 'opex',
  group: STAFF,
  tax_class: 'wages',
  rule: { kind: 'contributions' },
  about: 'ביטוח סוציאלי, פנסיה ומסי שכר שהמעסיק משלם מעל לשכר הברוטו.',
};
const serviceCharge = line('service_charge', 'דמי ניהול ואחזקת מבנה', 'opex', PREMISES, 'rent', 'service_charge', 'תשלום לבעל הנכס או לחברת הניהול מעבר לשכירות. אם אין, הזינו 0.');
const cardFees = line('card_fees', 'עמלות סליקה', 'opex', TURNOVER, 'payment_fee', 'card_fees', 'אחוז מהמחזור. ההנחה היא שכל התשלומים בכרטיס.');

/* ---------- Lines that differ by use ---------- */

type Use = 'cafe' | 'shop' | 'office' | 'other';

const fitOut = (use: Use, about: string): ItemDefinition =>
  line('fit_out', 'שיפוץ והתאמת הנכס', 'capex', PREMISES, 'construction', `fit_out.${use}`, about);

const premises = (use: Use, relief: 'retail' | 'none'): readonly ItemDefinition[] => [
  // A café rents the same street-level premises as a shop.
  { ...line('rent', 'שכר דירה', 'opex', PREMISES, 'rent', `rent.${use === 'cafe' ? 'shop' : use}`, 'שכירות חודשית לפי מחירי ביקוש למ"ר, ללא דמי ניהול.'), role: 'rent' },
  serviceCharge,
  {
    ...line('property_tax', 'מס רכוש עירוני', 'opex', PREMISES, 'public_fee', `property_tax.${use}`, 'ארנונה, business rates או מס מקביל שמשלם המחזיק בנכס. אם הוא כלול בדמי הניהול, הזינו 0.'),
    rule: { kind: 'property_tax', slot: `property_tax.${use}`, relief },
  },
  line('utilities', 'חשמל, מים וגז', 'opex', PREMISES, 'utilities', `utilities.${use}`, 'צריכה שוטפת. במקומות שבהם המקור מכסה חשמל בלבד, זה מצוין בהערה.'),
];

const wages = (use: Use, about: string): ItemDefinition => ({
  id: 'wages',
  name: 'שכר עובדים',
  category: 'opex',
  group: STAFF,
  tax_class: 'wages',
  rule: { kind: 'wages', slot: `wage.${use}` },
  role: 'wages',
  about,
});

const insurance = (use: Use, about: string): ItemDefinition =>
  line('insurance', 'ביטוח', 'opex', OPERATIONS, 'insurance', `insurance.${use}`, about);
const software = (use: Use, about: string): ItemDefinition =>
  line('software', 'תוכנה ומנויים', 'opex', OPERATIONS, 'services', `software.${use}`, about);
const marketing = (use: Use): ItemDefinition => ({
  ...line('marketing', 'שיווק ופרסום', 'opex', OPERATIONS, 'services', `marketing.${use}`, 'סכום חודשי קבוע אם נמצא מקור מקומי; אחרת אחוז מהמחזור.'),
  rule: { kind: 'lookup', slot: `marketing.${use}`, fallback_slot: 'marketing_share' },
});
const goods = (use: Use, about: string): ItemDefinition =>
  line('goods', 'סחורה וחומרי גלם', 'opex', TURNOVER, 'resale_goods', `goods.${use}`, about);

const pos = line('pos', 'קופה ומסופים', 'capex', EQUIPMENT, 'goods', 'pos', 'חומרת קופה, מסוף אשראי ומדפסת.');
const signage = line('signage', 'שילוט', 'capex', EQUIPMENT, 'goods', 'signage', 'שלט חזית ושילוט פנים, כולל התקנה.');
const launchMarketing = line('launch_marketing', 'שיווק לקראת הפתיחה', 'capex', LAUNCH, 'services', 'launch_marketing', 'מיתוג, אתר וקמפיין השקה.');
const openingStock = (use: Use, about: string): ItemDefinition =>
  line('opening_stock', 'מלאי פתיחה', 'capex', EQUIPMENT, 'resale_goods', `stock.${use}`, about);
const licence = (use: Use, about: string): ItemDefinition =>
  line('licence', 'רישיון עסק', 'capex', PERMITS, 'public_fee', `licence.${use}`, about);
const furniture = (use: Use, about: string): ItemDefinition =>
  line('furniture', 'ריהוט', 'capex', EQUIPMENT, 'goods', `furniture.${use}`, about);

/* ---------- Templates ---------- */

const cafe: BusinessTemplate = {
  id: 'cafe',
  name: 'בית קפה',
  summary: 'ישיבה במקום, מכונת אספרסו ומטבח קל',
  defaults: { area_m2: 70, staff_fte: 4 },
  items: [
    registration,
    licence('cafe', 'אגרות לרישוי או לרישום של עסק מזון.'),
    line('permits', 'תוכניות, יועצים ואישורים', 'capex', PERMITS, 'services', 'permits.cafe', 'בטיחות אש, נגישות, תברואה ותוכניות לרשות.'),
    fitOut('cafe', 'בינוי, חשמל, אינסטלציה, אוורור וגמר.'),
    line('equipment', 'ציוד מטבח וקפה', 'capex', EQUIPMENT, 'goods', 'equipment.cafe', 'מכונת אספרסו, מטחנות, קירור ומטבח קל.'),
    furniture('cafe', 'שולחנות, כיסאות ודלפק.'),
    pos,
    signage,
    openingStock('cafe', 'קפה, חלב, מזון וחד-פעמי לשבועות הראשונים.'),
    professionalFees,
    launchMarketing,
    ...premises('cafe', 'retail'),
    wages('cafe', 'עובדי שירות ומטבח, במשרה מלאה. שכר הבעלים אינו כלול.'),
    contributions,
    insurance('cafe', 'צד שלישי, תכולה, מוצר ואחריות מעבידים.'),
    accounting,
    software('cafe', 'קופה, הזמנות ומשמרות.'),
    marketing('cafe'),
    companyFee,
    {
      ...line('annual_permit', 'היתר שנתי לעסק מזון', 'opex', OPERATIONS, 'public_fee', 'annual_fee.cafe', 'אגרת חידוש שנתית, מחולקת ל-12.'),
      only_if_found: true,
    },
    goods('cafe', 'קפה, מזון וחד-פעמי, כאחוז מהמחזור.'),
    cardFees,
  ],
};

const shop: BusinessTemplate = {
  id: 'shop',
  name: 'חנות',
  summary: 'מכירה קמעונאית עם מלאי ומדפים',
  defaults: { area_m2: 80, staff_fte: 2 },
  items: [
    registration,
    licence('shop', 'בדקו מול הרשות המקומית אם העסק טעון רישוי. אם לא, הזינו 0.'),
    fitOut('shop', 'ריצוף, תאורה, חשמל, מיזוג וחזית.'),
    furniture('shop', 'מדפים, דלפק, תאי מדידה ותצוגה.'),
    pos,
    signage,
    openingStock('shop', 'הסחורה הראשונה על המדפים.'),
    professionalFees,
    launchMarketing,
    ...premises('shop', 'retail'),
    wages('shop', 'מוכרים במשרה מלאה. שכר הבעלים אינו כלול.'),
    contributions,
    insurance('shop', 'צד שלישי, תכולה, מלאי ואחריות מעבידים.'),
    accounting,
    software('shop', 'קופה, מלאי ומכירה מקוונת.'),
    marketing('shop'),
    companyFee,
    goods('shop', 'עלות הסחורה הנמכרת, כאחוז מהמחזור.'),
    cardFees,
  ],
};

const office: BusinessTemplate = {
  id: 'office',
  name: 'משרד שירותים',
  summary: 'ייעוץ, עיצוב, תוכנה ומקצועות חופשיים',
  defaults: { area_m2: 50, staff_fte: 3 },
  items: [
    registration,
    fitOut('office', 'מחיצות, חשמל, תקשורת, מיזוג וגמר.'),
    furniture('office', 'שולחנות, כיסאות ואחסון לכל עובד.'),
    line('computers', 'מחשבים וציוד היקפי', 'capex', EQUIPMENT, 'goods', 'computers', 'מחשב, מסך וציוד היקפי לכל עובד.'),
    professionalFees,
    ...premises('office', 'none'),
    wages('office', 'עובדי אדמיניסטרציה במשרה מלאה. לעובדים מקצועיים הזינו שכר משלכם; שכר הבעלים אינו כלול.'),
    contributions,
    insurance('office', 'תכולה, אחריות מעבידים ואחריות מקצועית.'),
    accounting,
    software('office', 'רישיונות תוכנה ושירותי ענן.'),
    marketing('office'),
    companyFee,
  ],
};

const other: BusinessTemplate = {
  id: 'other',
  name: 'עסק אחר',
  summary: 'שלד לכל תחום: אתם מזינים את הסעיפים הייחודיים',
  defaults: { area_m2: 60, staff_fte: 1 },
  items: [
    registration,
    licence('other', 'בדקו מול הרשות המקומית אם העסק טעון רישוי. אם לא, הזינו 0.'),
    fitOut('other', 'תלוי בתחום ובמצב הנכס.'),
    line('equipment', 'ציוד מקצועי', 'capex', EQUIPMENT, 'goods', 'equipment.other', 'מכונות, כלים ורכב, לפי התחום.'),
    openingStock('other', 'סחורה או חומרי גלם לפתיחה. אם אין, הזינו 0.'),
    professionalFees,
    ...premises('other', 'none'),
    wages('other', 'עובדים במשרה מלאה. שכר הבעלים אינו כלול.'),
    contributions,
    insurance('other', 'צד שלישי, תכולה ואחריות מעבידים.'),
    accounting,
    software('other', 'מנויים ורישיונות.'),
    marketing('other'),
    companyFee,
    goods('other', 'חומרי גלם או סחורה. אם אין, הזינו 0.'),
    cardFees,
  ],
};

export const BUSINESSES: readonly BusinessTemplate[] = [cafe, shop, office, other];

/** Costs the templates leave out, offered as one-tap additions. */
export const SUGGESTED_ITEMS: Readonly<Record<CostCategory, readonly { readonly name: string; readonly tax_class: TaxClass }[]>> = {
  capex: [
    { name: 'דמי תיווך', tax_class: 'services' },
    { name: 'אדריכל ומעצב', tax_class: 'services' },
    { name: 'מיזוג אוויר', tax_class: 'goods' },
    { name: 'רכב', tax_class: 'goods' },
    { name: 'אתר אינטרנט', tax_class: 'services' },
  ],
  opex: [
    { name: 'שכר בעלים', tax_class: 'untaxed' },
    { name: 'החזר הלוואה', tax_class: 'untaxed' },
    { name: 'אינטרנט וטלפון', tax_class: 'services' },
    { name: 'ניקיון', tax_class: 'services' },
    { name: 'תחזוקה ותיקונים', tax_class: 'services' },
    { name: 'פינוי אשפה', tax_class: 'services' },
  ],
};
