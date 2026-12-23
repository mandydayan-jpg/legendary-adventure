import type { CSSProperties, JSX, ReactNode } from 'react';
import type { Amounts, CostLine, ScenarioResult, Warning } from '../engine/compute.ts';
import { BACKINGS, type Reliability } from '../engine/reliability.ts';
import type { LocationScope } from '../engine/schema.ts';
import { REFERENCE } from '../data/index.ts';
import { Tip } from './controls.tsx';
import { count, date, money, number, percent, unitPrice } from './format.ts';
import { BACKING_LABELS, SCOPE_LABELS } from './labels.ts';

/** Moves the user to the field that fills a gap. */
export function focusField(id: string): void {
  const field = document.getElementById(id);
  field?.scrollIntoView({ block: 'center' });
  field?.focus({ preventScroll: true });
}

/** Direction marks and the like, which take no room on the line. */
const INVISIBLE = /\p{Cf}/gu;

interface TileProps {
  readonly label: string;
  readonly term: string;
  readonly about: ReactNode;
  readonly figure: string;
  readonly children: ReactNode;
}

function Tile({ label, term, about, figure, children }: TileProps): JSX.Element {
  return (
    <div className="tile">
      <h3 className="tile-label">
        {label} <span className="term">{term}</span>
        <Tip about={label}>{about}</Tip>
      </h3>
      <div className="figure-frame">
        <p className="figure">{figure}</p>
      </div>
      {children}
    </div>
  );
}

function Range({ amounts, currency }: { readonly amounts: Amounts; readonly currency: string }): JSX.Element {
  return (
    <p className="tile-range">
      טווח: {money(amounts.min, currency)} עד {money(amounts.max, currency)}
    </p>
  );
}

/** A thin bar of the known budget by what stands behind it, from the strongest backing to the weakest. */
function BackingBar({ reliability, currency }: { readonly reliability: Reliability; readonly currency: string }): JSX.Element | null {
  const total = BACKINGS.reduce((sum, backing) => sum + reliability.amounts[backing], 0);
  if (total === 0) return null;
  const parts = BACKINGS.map((backing) => ({ backing, amount: reliability.amounts[backing], share: reliability.amounts[backing] / total }));
  return (
    <>
      <div className="backing-bar" aria-hidden="true">
        {parts
          .filter(({ share }) => share > 0)
          .map(({ backing, share, amount }) => (
            <span key={backing} data-backing={backing} title={`${BACKING_LABELS[backing]}: ${money(amount, currency)}`} style={{ flexGrow: share }} />
          ))}
      </div>
      <ul className="backing-legend" aria-label="התקציב הידוע לפי מקור הנתון">
        {parts.map(({ backing, share }) => (
          <li key={backing}>
            <span className="swatch" data-backing={backing} aria-hidden="true" />
            {BACKING_LABELS[backing]} <span className="number">{percent(share, share > 0 && share < 0.01 ? 1 : 0)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

const plural = (missing: number): string => count(missing, 'סעיף אחד', 'סעיפים');

/** Lines without a value, by the field that would fill them. */
function Missing({ lines, revenueField }: { readonly lines: readonly CostLine[]; readonly revenueField: string }): JSX.Element | null {
  const missing = lines.filter((line) => line.cost === null);
  if (missing.length === 0) return null;
  const byRevenue = missing.filter((line) => line.missing === 'needs_revenue');
  const others = missing.filter((line) => line.missing !== 'needs_revenue');
  return (
    <div className="gaps">
      <p>
        <strong>הסכומים חלקיים: ל-{plural(missing.length)} אין עדיין נתון.</strong>{' '}
        {others.length > 0 && 'לחצו על סעיף כדי להזין אותו:'}
      </p>
      {others.length > 0 && (
        <ul className="gap-list">
          {others.map((line) => (
            <li key={line.id}>
              <button
                type="button"
                className="link"
                onClick={() => {
                  focusField(`amount-${line.id}`);
                }}
              >
                {line.item.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {byRevenue.length > 0 && (
        <p>
          {byRevenue.map((line) => line.item.name).join(', ')}: {byRevenue.length === 1 ? 'מחושב' : 'מחושבים'} כאחוז מהמחזור.{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              focusField(revenueField);
            }}
          >
            הזנת מחזור חודשי צפוי
          </button>
        </p>
      )}
    </div>
  );
}

function warningText(warning: Warning, result: ScenarioResult): ReactNode {
  switch (warning.kind) {
    case 'over_ceiling': {
      const source = REFERENCE.sources[warning.source];
      return (
        <>
          המחזור השנתי עובר את תקרת המחזור ל{result.legal_form.label}: {unitPrice(warning.ceiling, warning.currency)} לשנה.{' '}
          {source && (
            <a href={source.url} target="_blank" rel="noopener noreferrer">
              {source.title}
            </a>
          )}
        </>
      );
    }
    case 'expired':
      return `${warning.lines === 1 ? 'סעיף אחד מבוסס' : `${number(warning.lines, 0)} סעיפים מבוססים`} על נתון שפג תוקפו עד ${date(result.as_of)}. דרגת האמינות שלהם הורדה.`;
    case 'fx_stale':
      return `שערי החליפין הם מ-${date(warning.as_of)}, ותאריך הפתיחה מאוחר מהם. ההמרה היא אומדן בלבד.`;
    case 'tax_unknown':
      return `שיעור ${result.tax.name} במקום הזה לא ידוע, ולכן הסכומים אינם כוללים אותו. הזינו שיעור בפרטי העסק.`;
  }
}

const SCOPE_ORDER: readonly LocationScope[] = ['exact_address', 'radius_zone', 'neighborhood', 'city', 'region', 'country', 'global'];

/** The fallback in the open: how many lines were found at each level, from the address to the whole world. */
function Levels({ result, precision }: { readonly result: ScenarioResult; readonly precision: LocationScope }): JSX.Element {
  const found = result.lines.filter((line) => line.item.layer === 'reference' || line.item.layer === 'estimate');
  const manual = result.lines.filter((line) => line.item.layer === 'manual').length;
  return (
    <div className="levels">
      <h3 id="levels-title">
        מאיזו רמת מיקום הגיעו הנתונים
        <Tip about="רמות המיקום">
          לכל סעיף מחפשים נתון ברמה המדויקת ביותר שבחרתם. אם אין, עוברים לרמה הבאה, עד טווח עולמי שמותאם לרמת המחירים במדינה.
        </Tip>
      </h3>
      <ol aria-labelledby="levels-title">
        {SCOPE_ORDER.map((scope) => {
          const lines = found.filter((line) => line.item.location_scope === scope).length;
          return (
            <li key={scope} data-empty={lines === 0 ? '' : undefined} data-chosen={scope === precision ? '' : undefined}>
              <span className="level-count number">{lines}</span>
              <span className="level-name">{SCOPE_LABELS[scope]}</span>
              {scope === precision && <span className="level-chosen">הבחירה שלכם</span>}
            </li>
          );
        })}
      </ol>
      <p className="field-hint">
        מספר הסעיפים בכל רמה.{manual > 0 && ` ${manual === 1 ? 'סעיף אחד הוזן' : `${number(manual, 0)} סעיפים הוזנו`} ידנית.`}
        {result.missing_lines > 0 && ` ל-${plural(result.missing_lines)} לא נמצא נתון באף רמה או שחסר קלט.`}
      </p>
    </div>
  );
}

interface SummaryProps {
  readonly result: ScenarioResult;
  /** The same scenario in the comparison currency, when it is another one. */
  readonly converted: ScenarioResult | null;
  readonly precision: LocationScope;
  readonly revenueField: string;
}

export function Summary({ result, converted, precision, revenueField }: SummaryProps): JSX.Element {
  const { capex, opex, funding, currency, reliability, lines } = result;
  const missingIn = (category: 'capex' | 'opex'): number => lines.filter((line) => line.item.category === category && line.cost === null).length;
  const note = (category: 'capex' | 'opex'): JSX.Element | null => {
    const missing = missingIn(category);
    return missing === 0 ? null : <p className="tile-partial">חלקי: חסרים בו נתונים ל-{plural(missing)}</p>;
  };
  const inOther = (pick: (other: ScenarioResult) => number): JSX.Element | null =>
    converted && <p className="tile-converted">בערך {money(pick(converted), converted.currency)}</p>;

  const figures = {
    capex: money(capex.typical, currency),
    opex: money(opex.typical, currency),
    index: percent(reliability.all.index / 100, 0),
  };
  // The longest figure sets the size of all three.
  const characters = Math.max(...Object.values(figures).map((figure) => figure.replace(INVISIBLE, '').length));

  return (
    <section className="summary" aria-labelledby="summary-title">
      <h2 id="summary-title" className="visually-hidden">
        סיכום העלויות
      </h2>
      <div className="tiles" id="totals" style={{ '--characters': characters } as CSSProperties}>
        <Tile
          label="עלות פתיחה, חד-פעמית"
          term="CAPEX"
          about="כל מה שמשלמים פעם אחת עד הפתיחה: התאמת הנכס, ציוד, מלאי ראשון, רישום ורישוי. רזרבות ופיקדון מחושבים בנפרד."
          figure={figures.capex}
        >
          {inOther((other) => other.capex.typical)}
          <Range amounts={capex} currency={currency} />
          {note('capex')}
        </Tile>
        <Tile
          label="הוצאה חודשית שוטפת"
          term="OPEX"
          about="כל מה שמשלמים בכל חודש: שכירות, שכר, מסים מקומיים, ביטוח, שיווק וחומרי גלם. אינה כוללת מס הכנסה, שכר בעלים והחזר הלוואות."
          figure={figures.opex}
        >
          {inOther((other) => other.opex.typical)}
          <Range amounts={opex} currency={currency} />
          {note('opex')}
        </Tile>
        <Tile
          label="מדד אמינות"
          term="0 עד 100%"
          about={
            <>
              החלק מהתקציב (הפתיחה ועוד 12 חודשי הוצאה) שנשען על נתון מאומת או על סכום שהזנתם, כפול חלק הסעיפים שיש להם נתון.
              עכשיו: {percent(reliability.all.backed_pct / 100)} כפול {number(reliability.all.known_lines, 0)} מתוך {number(reliability.all.total_lines, 0)} סעיפים.
            </>
          }
          figure={figures.index}
        >
          <BackingBar reliability={reliability.all} currency={currency} />
          <p className="tile-range">
            פתיחה {percent(reliability.capex.index / 100, 0)}, חודשי {percent(reliability.opex.index / 100, 0)}
          </p>
        </Tile>
      </div>

      <p className="funding-line">
        ההון הנדרש עד הפתיחה, כולל פיקדון ורזרבות: <strong>{money(funding.typical, currency)}</strong>
        {converted && <> (בערך {money(converted.funding.typical, converted.currency)})</>}. <a href="#reserve">איך זה מחושב</a>
      </p>

      <Missing lines={lines} revenueField={revenueField} />
      {result.warnings.length > 0 && (
        <ul className="warnings">
          {result.warnings.map((warning) => (
            <li key={warning.kind}>{warningText(warning, result)}</li>
          ))}
        </ul>
      )}
      <Levels result={result} precision={precision} />
    </section>
  );
}
