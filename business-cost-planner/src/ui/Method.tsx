import type { JSX } from 'react';
import { REFERENCE } from '../data/index.ts';
import type { ScenarioResult } from '../engine/compute.ts';
import { DISCLAIMER } from '../state/files.ts';
import { date } from './format.ts';
import { Credits } from './controls.tsx';
import type { Credit } from '../shared/protocol.ts';

const KIND_LABELS = { official: 'רשות רשמית', market: 'סקר שוק', guide: 'מדריך עלויות' } as const;

/** Every source behind the current result, with the lines that rest on it. */
function usedSources(result: ScenarioResult, converted: boolean): readonly (readonly [string, readonly string[]])[] {
  const used = new Map<string, string[]>();
  const add = (ids: readonly string[], line: string): void => {
    for (const id of ids) used.set(id, [...(used.get(id) ?? []), line]);
  };
  for (const line of result.lines) {
    add(line.sources, line.item.name);
    if (line.item.layer === 'estimate' && line.item.location_scope === 'global') add(['price_levels', 'exchange_rates'], line.item.name);
  }
  if (result.tax.origin === 'reference') add(result.tax.found?.sources ?? [], result.tax.name);
  add(REFERENCE.jurisdiction(result.location.country_code).tax_sources, `חיוב ב${result.tax.name}`);
  if (converted) add(['exchange_rates', 'exchange_rates_check'], 'המרת מטבע');
  return [...used];
}

interface MethodProps {
  readonly result: ScenarioResult;
  readonly converted: boolean;
}

export function Method({ result, converted }: MethodProps): JSX.Element {
  const jurisdiction = REFERENCE.jurisdiction(result.location.country_code);
  return (
    <section className="method" aria-labelledby="method-title" id="method">
      <div className="section-head">
        <h2 id="method-title">שיטה ומקורות</h2>
        <p>איך נבחר כל נתון, מה לא נכלל, ומה צריך לבדוק לפני החלטה.</p>
      </div>
      <dl className="method-list">
        <div>
          <dt>איך נאספו הנתונים</dt>
          <dd>
            הנתונים נקראו ב-23.12.2026 מתקצירים של מנוע חיפוש, והדפים עצמם לא נפתחו. גם סעיף שמסומן ״מאומת״ כדאי לבדוק בקישור לפני שמסתמכים עליו. מחירי שוק פגים אצלנו אחרי 6 חודשים,
            ומדריכי עלויות אחרי שנה.
          </dd>
        </div>
        <div>
          <dt>ערך מייצג וטווח</dt>
          <dd>
            כשיש מדגם, הערך המייצג הוא החציון והטווח הוא הרבעונים. כשפורסם רק טווח, הערך המייצג הוא הממוצע ההנדסי שלו. סכום המינימום מניח שכל הסעיפים יוצאים בתחתית הטווח, ולכן במציאות
            התוצאה תהיה בדרך כלל קרובה יותר לערך המייצג.
          </dd>
        </div>
        <div>
          <dt>טווח עולמי</dt>
          <dd>
            סעיף בלי נתון מקומי נלקח ממדריך במדינה אחרת, ומותאם לפי רמת המחירים של הבנק העולמי ושער החליפין. חוקים, אגרות, שכירות ושכר אינם מועברים בין מדינות: כשאין נתון, הסעיף נשאר ריק.
          </dd>
        </div>
        <div>
          <dt>מה לא נכלל</dt>
          <dd>מס הכנסה וביטוח לאומי של הבעלים, שכר בעלים, החזר הלוואות וריבית, הון מניות, פחת, ודמי מפתח או רכישת עסק קיים.</dd>
        </div>
        <div>
          <dt>{result.tax.name}</dt>
          <dd>{jurisdiction.tax_note}</dd>
        </div>
        <div>
          <dt>שערי חליפין ועיגול</dt>
          <dd>
            השערים הם מ-{date(REFERENCE.fx.as_of)}. החישוב מדויק עד יחידת המטבע הקטנה, ובתצוגה מעוגל ליחידות שלמות, ולכן ייתכן הפרש של יחידה אחת בין השורות לסיכום.
          </dd>
        </div>
      </dl>

      <details className="sources">
        <summary>המקורות לאומדן הזה</summary>
        <ul>
          {usedSources(result, converted).map(([id, lines]) => {
            const source = REFERENCE.sources[id];
            return (
              source && (
                <li key={id}>
                  <a href={source.url} target="_blank" rel="noopener noreferrer">
                    {source.title}
                  </a>
                  <span className="field-hint">
                    {KIND_LABELS[source.kind]} · {[...new Set(lines)].join(', ')}
                  </span>
                </li>
              )
            );
          })}
        </ul>
      </details>

      <p className="disclaimer">
        <strong>{DISCLAIMER}</strong> הסכומים הם הערכה כללית, ולא הצעה או התחייבות. לפני חתימה על חוזה התייעצו עם רואה חשבון, עורך דין ומתווך במקום עצמו.
      </p>
    </section>
  );
}

/** Attribution that the licences of the embedded datasets and of the connected services ask for. */
export function Attribution({ credits }: { readonly credits: readonly Credit[] }): JSX.Element {
  const link = (href: string, text: string): JSX.Element => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  );
  return (
    <p>
      {credits.length > 0 && (
        <>
          כתובות ומפת רחובות: <Credits credits={credits} />.{' '}
        </>
      )}
      שמות מקומות: {link('https://www.geonames.org/', 'GeoNames')} ({link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')}). קווי מדינות:{' '}
      {link('https://www.naturalearthdata.com/', 'Natural Earth')}. רמות מחירים: {link('https://data.worldbank.org/indicator/PA.NUS.PPP', 'הבנק העולמי')}. הגבולות במפה מפושטים ואינם
      הבעת עמדה.
    </p>
  );
}
