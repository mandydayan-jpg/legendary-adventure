/* What people call countries and states, beyond the official names. */

/** Everyday, older and shortened names. Official names come from the browser itself. */
const COUNTRY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  AE: ['UAE', 'Emirates', 'אמירויות'],
  BE: ['Belgique', 'Belgien'],
  CD: ['DRC', 'DR Congo', 'Democratic Republic of the Congo'],
  CG: ['Republic of the Congo'],
  CH: ['Suisse', 'Svizzera'],
  CI: ['Ivory Coast'],
  CN: ["People's Republic of China"],
  CZ: ['Czech Republic', "הרפובליקה הצ'כית"],
  GB: ['UK', 'Great Britain', 'Britain', 'England', 'Scotland', 'Wales', 'Northern Ireland', 'אנגליה', 'סקוטלנד', 'ויילס', 'וויילס', 'צפון אירלנד', 'הממלכה המאוחדת'],
  HK: ['Hong Kong SAR'],
  KP: ['צפון קוריאה'],
  KR: ['Republic of Korea', 'Korea', 'דרום קוריאה'],
  MM: ['Burma'],
  NL: ['Holland'],
  PS: ['Palestine', 'West Bank', 'הרשות הפלסטינית', 'הגדה המערבית', 'פלסטין'],
  RU: ['Russian Federation'],
  SZ: ['Swaziland'],
  TL: ['East Timor'],
  TR: ['Turkey', 'תורכיה'],
  US: ['USA', 'US', 'United States of America', 'America', 'ארה"ב'],
};

/** States and provinces by their postal codes, which are also the ones in the gazetteer. */
const STATES: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  AU: {
    ACT: ['Australian Capital Territory'],
    NSW: ['New South Wales'],
    NT: ['Northern Territory'],
    QLD: ['Queensland'],
    SA: ['South Australia'],
    TAS: ['Tasmania'],
    VIC: ['Victoria'],
    WA: ['Western Australia'],
  },
  CA: {
    AB: ['Alberta'],
    BC: ['British Columbia'],
    MB: ['Manitoba'],
    NB: ['New Brunswick'],
    NL: ['Newfoundland and Labrador', 'Newfoundland'],
    NS: ['Nova Scotia'],
    NT: ['Northwest Territories'],
    NU: ['Nunavut'],
    ON: ['Ontario', 'אונטריו'],
    PE: ['Prince Edward Island'],
    QC: ['Quebec', 'קוויבק'],
    SK: ['Saskatchewan'],
    YT: ['Yukon'],
  },
  US: {
    AL: ['Alabama', 'אלבמה'],
    AK: ['Alaska', 'אלסקה'],
    AZ: ['Arizona', 'אריזונה'],
    AR: ['Arkansas', 'ארקנסו'],
    CA: ['California', 'קליפורניה'],
    CO: ['Colorado', 'קולורדו'],
    CT: ['Connecticut', 'קונטיקט'],
    DC: ['District of Columbia', 'D.C.'],
    DE: ['Delaware', 'דלאוור'],
    FL: ['Florida', 'פלורידה'],
    GA: ['Georgia', "ג'ורג'יה"],
    HI: ['Hawaii', 'הוואי'],
    IA: ['Iowa', 'איווה'],
    ID: ['Idaho', 'איידהו'],
    IL: ['Illinois', 'אילינוי'],
    IN: ['Indiana', 'אינדיאנה'],
    KS: ['Kansas', 'קנזס'],
    KY: ['Kentucky', 'קנטקי'],
    LA: ['Louisiana', 'לואיזיאנה'],
    MA: ['Massachusetts', "מסצ'וסטס"],
    MD: ['Maryland', 'מרילנד'],
    ME: ['Maine', 'מיין'],
    MI: ['Michigan', 'מישיגן'],
    MN: ['Minnesota', 'מינסוטה'],
    MO: ['Missouri', 'מיזורי'],
    MS: ['Mississippi', 'מיסיסיפי'],
    MT: ['Montana', 'מונטנה'],
    NC: ['North Carolina', 'צפון קרוליינה'],
    ND: ['North Dakota', 'צפון דקוטה'],
    NE: ['Nebraska', 'נברסקה'],
    NH: ['New Hampshire', 'ניו המפשייר'],
    NJ: ['New Jersey', "ניו ג'רזי"],
    NM: ['New Mexico', 'ניו מקסיקו'],
    NV: ['Nevada', 'נבאדה'],
    NY: ['New York', 'ניו יורק'],
    OH: ['Ohio', 'אוהיו'],
    OK: ['Oklahoma', 'אוקלהומה'],
    OR: ['Oregon', 'אורגון'],
    PA: ['Pennsylvania', 'פנסילבניה'],
    RI: ['Rhode Island', 'רוד איילנד'],
    SC: ['South Carolina', 'דרום קרוליינה'],
    SD: ['South Dakota', 'דרום דקוטה'],
    TN: ['Tennessee', 'טנסי'],
    TX: ['Texas', 'טקסס'],
    UT: ['Utah', 'יוטה'],
    VA: ['Virginia', "וירג'יניה"],
    VT: ['Vermont', 'ורמונט'],
    WA: ['Washington', 'וושינגטון'],
    WI: ['Wisconsin', 'ויסקונסין'],
    WV: ['West Virginia', "מערב וירג'יניה"],
    WY: ['Wyoming', 'ויומינג'],
  },
};
/** Better known as a city, in Canada and elsewhere. */
const NOT_BY_ITSELF = 'Victoria';

const hebrewRegions = new Intl.DisplayNames('he', { type: 'region' });
const englishRegions = new Intl.DisplayNames('en', { type: 'region' });

export function countryName(code: string): string {
  return hebrewRegions.of(code) ?? code;
}

/** The country's name in its own main language: Deutschland, Italia, España. */
function ownName(code: string): string {
  const { language } = new Intl.Locale(`und-${code}`).maximize();
  return new Intl.DisplayNames([language, 'en'], { type: 'region' }).of(code) ?? code;
}

/** Every name of a country except its code, which often means something else: CA, IL, DE. */
export function countryNames(code: string): readonly string[] {
  return [countryName(code), englishRegions.of(code) ?? code, ownName(code), ...(COUNTRY_ALIASES[code] ?? [])];
}

/** How the state of a city appears in an address. Empty in countries where the gazetteer leaves it out. */
export function stateNames(country: string, state: string): readonly string[] {
  return state === '' ? [] : [state, ...(STATES[country]?.[state] ?? [])];
}

export interface Area {
  readonly country: string;
  readonly state: string | null;
}

/** States by their full names. */
export function namedStates(): readonly (readonly [name: string, area: Area])[] {
  return Object.entries(STATES).flatMap(([country, states]) =>
    Object.entries(states).flatMap(([state, names]) => names.filter((name) => name !== NOT_BY_ITSELF).map((name) => [name, { country, state }] as const)),
  );
}

/** A state by its postal code, in the given country or in the first one that has it. */
export function stateByCode(text: string, country?: string): Area | null {
  const state = text.toUpperCase();
  const found = (country === undefined ? ['US', 'CA', 'AU'] : [country]).find((code) => Object.hasOwn(STATES[code] ?? {}, state));
  return found === undefined ? null : { country: found, state };
}
