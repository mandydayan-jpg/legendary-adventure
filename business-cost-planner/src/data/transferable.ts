import type { TransferableRange } from '../engine/reference.ts';
import { COLLECTED, GUIDE_MONTHS, addMonths } from './define.ts';
import type { SourceId } from './sources.ts';

/**
 * Ranges published in one country and used elsewhere when nothing local was found.
 * Laws, public fees, rents and wages are never carried between countries.
 */
type Entry = Omit<TransferableRange, 'as_of' | 'valid_until' | 'expiry' | 'sources' | 'currency' | 'base_country'> & {
  readonly sources: readonly SourceId[];
};

const from =
  (baseCountry: string, currency: string) =>
  (entry: Entry): TransferableRange => ({
    ...entry,
    base_country: baseCountry,
    currency,
    as_of: COLLECTED,
    valid_until: addMonths(COLLECTED, GUIDE_MONTHS),
    expiry: 'review',
  });

const us = from('US', 'USD');
const uk = from('GB', 'GBP');
const israel = from('IL', 'ILS');

const ENERGY_NOTE = 'חשמל בלבד. מחירי האנרגיה שונים מאוד בין מדינות';

export const TRANSFERABLE: readonly TransferableRange[] = [
  /* Opening costs */
  us({ slot: 'fit_out.cafe', unit: 'sqft', min: 40, max: 300, tradable: 0, sources: ['us_build_out'], note: 'מהתאמה בסיסית ועד גמר יוקרתי' }),
  us({ slot: 'fit_out.shop', unit: 'sqft', min: 40, max: 150, tradable: 0, sources: ['us_retail_guide', 'us_build_out'] }),
  us({ slot: 'fit_out.office', unit: 'sqft', min: 50, max: 250, tradable: 0, sources: ['us_office_build_out'], note: 'בנייה חדשה בנכס ריק. משרד מוכן לכניסה זול בהרבה' }),
  us({ slot: 'equipment.cafe', unit: 'once', min: 20_000, max: 80_000, tradable: 1, sources: ['us_cafe_guide_2'], note: 'מכונת קפה, מטחנות, מטבח וקירור' }),
  us({ slot: 'furniture.cafe', unit: 'once', min: 5000, max: 30_000, tradable: 0.5, sources: ['us_cafe_guide_2'] }),
  us({ slot: 'furniture.shop', unit: 'sqft', min: 20, max: 50, tradable: 0.5, sources: ['us_retail_guide'] }),
  us({ slot: 'furniture.office', unit: 'fte', min: 2000, max: 4000, tradable: 0.5, sources: ['us_office_furniture'] }),
  us({ slot: 'computers', unit: 'fte', min: 1500, max: 2500, tradable: 1, sources: ['us_employee_equipment'], note: 'מחשב נייד, מסך וציוד היקפי לעובד' }),
  us({ slot: 'pos', unit: 'once', min: 1000, max: 3000, tradable: 1, sources: ['us_cafe_guide'] }),
  us({ slot: 'signage', unit: 'once', min: 2000, max: 15_000, tradable: 0.5, sources: ['us_retail_guide', 'us_cafe_guide_2'] }),
  us({ slot: 'stock.cafe', unit: 'once', min: 3000, max: 10_000, tradable: 0.5, sources: ['us_cafe_guide_2'] }),
  us({ slot: 'stock.shop', unit: 'once', min: 10_000, max: 50_000, tradable: 0.5, sources: ['us_retail_guide'], note: 'תלוי מאוד בסוג הסחורה' }),
  us({ slot: 'professional_fees', unit: 'once', min: 2000, typical: 5000, max: 15_000, tradable: 0, sources: ['us_cafe_model'], note: 'לפי מדריך לבתי קפה' }),
  us({ slot: 'launch_marketing', unit: 'once', min: 3000, typical: 8000, max: 15_000, tradable: 0, sources: ['us_cafe_model'], note: 'לפי מדריך לבתי קפה' }),

  /* Running costs */
  us({ slot: 'utilities.cafe', unit: 'sqft_year', min: 4.7, max: 6.75, tradable: 1, sources: ['us_electricity'], note: ENERGY_NOTE }),
  us({ slot: 'utilities.shop', unit: 'sqft_year', min: 1.6, max: 2, tradable: 1, sources: ['us_electricity'], note: ENERGY_NOTE }),
  us({ slot: 'utilities.office', unit: 'sqft_year', min: 1.9, max: 2.15, tradable: 1, sources: ['us_electricity'], note: ENERGY_NOTE }),
  us({ slot: 'insurance.cafe', unit: 'month', min: 150, max: 500, tradable: 0, sources: ['us_cafe_insurance'] }),
  israel({ slot: 'insurance.shop', unit: 'year', min: 3000, max: 8000, tradable: 0, sources: ['il_insurance'] }),
  uk({ slot: 'insurance.office', unit: 'year', min: 400, max: 1200, tradable: 0, sources: ['gb_office_insurance'], note: 'חבות מעבידים ואחריות מקצועית' }),
  ...(['unregistered', 'registered', 'company'] as const).map((form) =>
    us({ slot: `accounting.${form}`, unit: 'month', min: 300, max: 800, tradable: 0, sources: ['us_bookkeeping'], note: 'הנהלת חשבונות; דוח שנתי בנפרד' }),
  ),
  ...(['cafe', 'shop'] as const).map((use) =>
    us({ slot: `software.${use}`, unit: 'month', min: 0, max: 89, tradable: 1, sources: ['us_retail_software'], note: 'מנוי לתוכנת קופה' }),
  ),
  israel({ slot: 'software.office', unit: 'year', min: 3000, max: 12_000, tradable: 1, sources: ['il_office_guide'] }),
  us({ slot: 'marketing_share', unit: 'revenue_share', min: 0.066, max: 0.083, tradable: 1, sources: ['marketing_share'] }),

  /* Shares of revenue */
  us({ slot: 'goods.cafe', unit: 'revenue_share', min: 0.25, max: 0.35, tradable: 1, sources: ['us_cafe_margins'] }),
  us({ slot: 'goods.shop', unit: 'revenue_share', min: 0.43, typical: 0.615, max: 0.74, tradable: 1, sources: ['us_retail_margins', 'us_retail_margins_2'], note: 'אופנה 43%, חנות מתמחה 61.5%, מזון 74%. ממוצעי חברות ציבוריות בארה"ב' }),
  us({ slot: 'card_fees', unit: 'revenue_share', min: 0.015, max: 0.035, tradable: 1, sources: ['us_card_fees'], note: 'באיחוד האירופי עמלות החיוב מוגבלות, ולכן לרוב נמוכות יותר' }),
];
