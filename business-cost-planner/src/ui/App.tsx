import { useEffect, useMemo, useReducer, useState, type JSX, type ReactNode } from 'react';
import { BUSINESSES } from '../data/businesses.ts';
import { REFERENCE } from '../data/index.ts';
import { exchangeRate } from '../engine/fx.ts';
import { maxTyped } from '../engine/money.ts';
import { ONE, compare, toNumber } from '../engine/ratio.ts';
import { LIMITS, type CostCategory, type LocationSelection } from '../engine/schema.ts';
import { isIsoDate } from '../engine/dates.ts';
import type { ScenarioResult } from '../engine/compute.ts';
import type { LatLon } from '../geo/geodesy.ts';
import { selectPoint } from '../geo/selection.ts';
import type { NamedResult } from '../state/files.ts';
import { computeOutcome, type Outcome } from '../state/results.ts';
import { activeScenario, reduce, startHistory, type Action, type DraftScenario, type Notice, type Plan } from '../state/state.ts';
import { forget, save } from '../state/storage.ts';
import { Breakdown, currencyName } from './Breakdown.tsx';
import { Comparison, type ComparedScenario } from './Comparison.tsx';
import { Choice, NumberField, SelectField } from './controls.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { count, date, money, number, percent } from './format.ts';
import { CALC_PROBLEMS } from './labels.ts';
import { LocationPicker } from './LocationPicker.tsx';
import { Attribution, Method } from './Method.tsx';
import type { ServerConfig } from '../shared/protocol.ts';
import { Reserve } from './Reserve.tsx';
import { SaveAndExport } from './SaveAndExport.tsx';
import { Summary } from './Summary.tsx';
import { WorldMap, type MapPin } from './WorldMap.tsx';

type Dispatch = (action: Action) => void;

const REVENUE_FIELD = 'monthly-revenue';
const numbered = (index: number): string => `תרחיש ${String(index + 1)}`;

/* ---------- Business details ---------- */

const MAIN_CURRENCIES = ['ILS', 'USD', 'EUR', 'GBP'];
const OTHER_CURRENCIES = Object.keys(REFERENCE.fx.rates)
  .filter((code) => !MAIN_CURRENCIES.includes(code))
  .toSorted((a, b) => currencyName(a).localeCompare(currencyName(b), 'he'));
const CURRENCY_OPTIONS = [...MAIN_CURRENCIES, ...OTHER_CURRENCIES].map((code) => ({ value: code, label: `${currencyName(code)} (${code})` }));

function CurrencyField({ plan, dispatch }: { readonly plan: Plan; readonly dispatch: Dispatch }): JSX.Element {
  return (
    <SelectField
      label="מטבע להמרה ולהשוואה"
      value={plan.currency}
      options={CURRENCY_OPTIONS}
      onChange={(currency) => {
        dispatch({ type: 'set_currency', currency });
      }}
    />
  );
}

/** The rate between the local and the comparison currency, quoted so that it reads above one. */
function RateField({ local, plan, dispatch }: { readonly local: string; readonly plan: Plan; readonly dispatch: Dispatch }): JSX.Element {
  const direct = exchangeRate(REFERENCE.fx, local, plan.currency, plan.fx_overrides);
  const [from, to] = compare(direct, ONE) >= 0 ? [local, plan.currency] : [plan.currency, local];
  const typed = plan.fx_overrides.some((entry) => [entry.from, entry.to].toSorted().join() === [local, plan.currency].toSorted().join());
  return (
    <NumberField
      key={`${from}${to}`}
      label={`שער: 1 ${from} ב-${to}`}
      optional
      value={toNumber(exchangeRate(REFERENCE.fx, from, to, plan.fx_overrides), 4)}
      bounds={{ min: 0.0001, max: 1e9, decimals: 6 }}
      digits={4}
      suffix={to}
      hint={typed ? 'הוזן ידנית. מחיקה מחזירה את השער המקורי.' : `נכון ל-${date(REFERENCE.fx.as_of)}`}
      onChange={(rate) => {
        dispatch({ type: 'set_rate', from, to, rate });
      }}
    />
  );
}

interface DetailsProps {
  readonly plan: Plan;
  readonly scenario: DraftScenario;
  readonly result: ScenarioResult | null;
  readonly today: string;
  readonly dispatch: Dispatch;
}

function BusinessDetails({ plan, scenario, result, today, dispatch }: DetailsProps): JSX.Element {
  const { drivers, location } = scenario;
  const forms = location ? REFERENCE.jurisdiction(location.country).forms : [];
  const local = result?.local_currency ?? null;
  const taxHint = !result
    ? undefined
    : result.tax.origin === 'manual'
      ? 'הוזן ידנית. מחיקה מחזירה את השיעור המקורי.'
      : result.tax.origin === 'none'
        ? (result.tax.hint ?? 'לא נמצא שיעור למקום הזה. הזינו אותו.')
        : result.tax.found?.confidence === 'verified'
          ? 'מאומת לתאריך הפתיחה.'
          : 'דורש אימות מקומי.';
  return (
    <div className="details">
      {forms.length > 0 && (
        <Choice
          legend="מעמד העסק"
          className="choice-stack"
          tip="המעמד קובע את עלות הרישום, את עלות הנהלת החשבונות ואם המע״מ על הקניות מוחזר."
          options={forms.map((form) => ({ value: form.form, label: form.label, detail: form.summary }))}
          value={result?.legal_form.form ?? scenario.legal_form}
          onChange={(form) => {
            dispatch({ type: 'choose_form', form });
          }}
        />
      )}
      <div className="fields">
        <NumberField
          label="שטח"
          value={drivers.area_m2}
          bounds={{ ...LIMITS.area_m2, decimals: 1 }}
          suffix='מ"ר'
          onChange={(area) => {
            dispatch({ type: 'set_drivers', drivers: { area_m2: area } });
          }}
        />
        <NumberField
          label="עובדים שכירים"
          tip="משרות מלאות. חצי משרה היא 0.5. בלי הבעלים."
          value={drivers.staff_fte}
          bounds={{ ...LIMITS.staff_fte, decimals: 2 }}
          suffix="משרות"
          onChange={(staff) => {
            dispatch({ type: 'set_drivers', drivers: { staff_fte: staff } });
          }}
        />
        <NumberField
          id={REVENUE_FIELD}
          label="מחזור חודשי צפוי"
          tip="לפני מע״מ. ממנו מחושבות עלות הסחורה ועמלות הסליקה. אין לנו דרך לשער אותו עבורכם."
          optional
          value={drivers.monthly_revenue}
          bounds={{ min: 0, max: local === null ? LIMITS.monthly_revenue.max : maxTyped(local), decimals: 2 }}
          placeholder="לא הוזן"
          {...(local === null ? {} : { suffix: local })}
          onChange={(revenue) => {
            dispatch({ type: 'set_drivers', drivers: { monthly_revenue: revenue } });
          }}
        />
        <div className="field">
          <label htmlFor="opening-date" className="field-label">
            תאריך פתיחה
          </label>
          <span className="input-frame">
            <input
              id="opening-date"
              type="date"
              min="2025-01-01"
              max="2035-12-31"
              value={plan.opening_date ?? today}
              aria-describedby="opening-date-hint"
              onChange={(event) => {
                const { value, validity } = event.currentTarget;
                dispatch({ type: 'set_opening_date', date: validity.valid && isIsoDate(value) && value !== today ? value : null });
              }}
            />
          </span>
          <span id="opening-date-hint" className="field-hint">
            קובע אילו תעריפים בתוקף.
          </span>
        </div>
        {result && (
          <NumberField
            label={`שיעור ${result.tax.name}`}
            optional
            value={result.tax.rate === null ? null : Math.round(result.tax.rate * 1e6) / 1e4}
            bounds={{ ...LIMITS.vat_pct, decimals: 4 }}
            placeholder="לא ידוע"
            suffix="%"
            hint={taxHint}
            onChange={(vat) => {
              dispatch({ type: 'set_vat', percent: vat });
            }}
          />
        )}
        <CurrencyField plan={plan} dispatch={dispatch} />
        {local !== null && local !== plan.currency && <RateField local={local} plan={plan} dispatch={dispatch} />}
      </div>
    </div>
  );
}

/* ---------- Scenarios ---------- */

function ScenarioBar({ plan, dispatch }: { readonly plan: Plan; readonly dispatch: Dispatch }): JSX.Element | null {
  if (plan.scenarios.length < 2) return null;
  return (
    <nav className="scenarios" aria-label="תרחישים להשוואה">
      <ul>
        {plan.scenarios.map((scenario, index) => (
          <li key={scenario.id}>
            <button
              type="button"
              aria-current={scenario.id === plan.active_id ? 'true' : undefined}
              onClick={() => {
                dispatch({ type: 'select_scenario', id: scenario.id });
              }}
            >
              <span>{numbered(index)}</span>
              <span className="scenario-place">{scenario.location?.label ?? 'ללא מיקום'}</span>
            </button>
          </li>
        ))}
        <li>
          <a href="#comparison">להשוואה</a>
        </li>
      </ul>
    </nav>
  );
}

/* ---------- Messages ---------- */

function noticeText(notice: Notice, plan: Plan): string {
  switch (notice.kind) {
    case 'overrides_kept':
      return `המיקום השתנה, ו${notice.count === 1 ? 'סכום אחד שהזנתם נשאר' : `-${number(notice.count, 0)} סכומים שהזנתם נשארו`} כפי שהיו.`;
    case 'currency_changed':
      return [
        `המטבע השתנה מ-${notice.from} ל-${notice.to}.`,
        notice.dropped === 0 ? '' : notice.dropped === 1 ? 'הוסר סכום אחד שהזנתם.' : `הוסרו ${number(notice.dropped, 0)} סכומים שהזנתם.`,
        notice.revenue === null ? '' : `המחזור הצפוי הומר ל-${number(notice.revenue, 0)} ${notice.to}; בדקו שהוא מתאים למקום החדש.`,
      ]
        .filter(Boolean)
        .join(' ');
    case 'overrides_cleared':
      return `נוקו ${count(notice.count, 'הזנה אחת', 'הזנות')}.`;
    case 'business_changed':
      return `סוג העסק השתנה, ולכן ${notice.count === 1 ? 'הוסר סכום אחד שהזנתם' : `הוסרו ${number(notice.count, 0)} סכומים שהזנתם`}.`;
    case 'scenario_added':
      return `נוסף ${numbered(plan.scenarios.length - 1)}, העתק של הקודם. שנו בו מיקום, מעמד או גודל.`;
    case 'scenario_removed':
      return 'התרחיש הוסר.';
    case 'loaded':
      return 'האומדן נטען מהקובץ.';
    case 'cleared':
      return 'כל הנתונים נוקו.';
  }
}

interface NoticeBarProps {
  readonly notice: Notice | null;
  readonly plan: Plan;
  readonly onUndo: () => void;
}

function NoticeBar({ notice, plan, onUndo }: NoticeBarProps): JSX.Element {
  const [dismissed, setDismissed] = useState<Notice | null>(null);
  const visible = notice !== null && notice !== dismissed;
  return (
    <div className="notice" role="status" data-visible={visible ? '' : undefined}>
      {visible && (
        <>
          <span>{noticeText(notice, plan)}</span>
          <button type="button" className="link" onClick={onUndo}>
            ביטול
          </button>
          <button
            type="button"
            className="link"
            onClick={() => {
              setDismissed(notice);
            }}
          >
            סגירה
          </button>
        </>
      )}
    </div>
  );
}

/** Keeps the totals in sight while the user edits lines far below the summary. */
function TotalsBar({ result }: { readonly result: ScenarioResult }): JSX.Element {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const totals = document.getElementById('totals');
    if (!totals) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      setAway(entry !== undefined && !entry.isIntersecting);
    });
    observer.observe(totals);
    return () => {
      observer.disconnect();
    };
  }, []);
  const total = (label: string, category: CostCategory): JSX.Element => (
    <span>
      {label} <strong>{money(result[category].typical, result.currency)}</strong>
      {result.lines.some((line) => line.item.category === category && line.cost === null) && ' (חלקי)'}
    </span>
  );
  // The summary above says the same, so assistive technology is spared the repetition.
  return (
    <div className="totals-bar" aria-hidden="true" data-visible={away ? '' : undefined}>
      {total('פתיחה', 'capex')}
      {total('לחודש', 'opex')}
      <span>
        אמינות <strong>{percent(result.reliability.all.index / 100, 0)}</strong>
      </span>
    </div>
  );
}

/* ---------- The page ---------- */

function Results({ outcome, onUndo, children }: { readonly outcome: Outcome; readonly onUndo: () => void; readonly children: (result: ScenarioResult) => ReactNode }): ReactNode {
  if (outcome.status === 'ready') return children(outcome.result);
  if (outcome.status === 'waiting') {
    return (
      <div className="empty">
        <h2>בחרו מיקום כדי לראות את העלויות</h2>
        <p>הקלידו כתובת, שכונה, עיר, מדינה או קואורדינטות, או לחצו על המפה.</p>
      </div>
    );
  }
  return (
    <div className="failure" role="alert">
      <p>
        <strong>אי אפשר לחשב: {CALC_PROBLEMS[outcome.code]}.</strong> תקנו את הערך האחרון או בטלו אותו.
      </p>
      <button type="button" className="button" onClick={onUndo}>
        ביטול השינוי האחרון
      </button>
    </div>
  );
}

export interface AppProps {
  readonly startWith: () => Plan;
  /** The location the page opens with when nobody has chosen one yet. */
  readonly example: LocationSelection | null;
  readonly remembered: boolean;
  readonly today: string;
  readonly server: ServerConfig;
  readonly onPlan: (plan: Plan) => void;
}

export function App({ startWith, example, remembered, today, server, onPlan }: AppProps): JSX.Element {
  const [history, dispatch] = useReducer(reduce, startWith, (read) => startHistory(read()));
  const [remember, setRemember] = useState(remembered);
  const [seaWarning, setSeaWarning] = useState(false);
  const { plan, notice } = history;
  const scenario = activeScenario(plan);
  const { location } = scenario;

  useEffect(() => {
    onPlan(plan);
    if (remember) save(plan);
  }, [plan, remember, onPlan]);

  const outcome = useMemo(() => computeOutcome(plan, scenario, today, null), [plan, scenario, today]);
  const compared = useMemo(
    () =>
      plan.scenarios.map((entry, index): ComparedScenario => {
        const other = computeOutcome(plan, entry, today, plan.currency);
        return { name: numbered(index), scenario: entry, result: other.status === 'ready' ? other.result : null };
      }),
    [plan, today],
  );
  const converted = compared.find((entry) => entry.scenario.id === plan.active_id)?.result ?? null;
  const result = outcome.status === 'ready' ? outcome.result : null;
  const foreign = result !== null && result.currency !== plan.currency ? converted : null;

  const exported = (): readonly NamedResult[] =>
    plan.scenarios.flatMap((entry, index) => {
      const own = computeOutcome(plan, entry, today, null);
      return own.status === 'ready' ? [{ name: numbered(index), result: own.result }] : [];
    });

  const undo = (): void => {
    dispatch({ type: 'undo' });
  };
  const chooseLocation = (next: LocationSelection): void => {
    setSeaWarning(false);
    dispatch({ type: 'choose_location', location: next });
  };
  const pickOnMap = (point: LatLon): void => {
    const found = selectPoint(point, { radius: location?.radius_m ?? null });
    if (found) chooseLocation(found.selection);
    else setSeaWarning(true);
  };
  const pins = plan.scenarios.flatMap((entry, index): MapPin[] =>
    entry.location ? [{ id: entry.id, text: String(index + 1), location: entry.location, active: entry.id === plan.active_id }] : [],
  );

  return (
    <div className="page">
      <a className="skip-link" href="#results">
        דילוג לסיכום העלויות
      </a>
      <header className="masthead">
        <p className="brand">אומדן פתיחת עסק</p>
        <div className="masthead-actions">
          <button type="button" className="link" onClick={undo} disabled={history.past.length === 0}>
            ביטול פעולה
          </button>
          <a href="#save">שמירה וייצוא</a>
        </div>
      </header>

      <main>
        <section className="setup" aria-labelledby="setup-title">
          <h1 id="setup-title">כמה עולה לפתוח עסק, לפי מיקום</h1>
          <p className="lead">בחרו עסק ומיקום. לכל סכום מצוין מאין הוא הגיע, ומה שלא ידוע נשאר ריק עד שתזינו אותו.</p>
          <ScenarioBar plan={plan} dispatch={dispatch} />
          <Choice
            legend="סוג העסק"
            className="choice-row"
            options={BUSINESSES.map((business) => ({ value: business.id, label: business.name, detail: business.summary }))}
            value={plan.business_id}
            onChange={(id) => {
              dispatch({ type: 'choose_business', id });
            }}
          />
          <div className="setup-grid">
            <LocationPicker
              key={plan.active_id}
              location={location}
              isExample={example !== null && location === example}
              geocoding={server.geocoding}
              onSelect={chooseLocation}
            />
            <div className="setup-map">
              <ErrorBoundary title="המפה לא הוצגה בגלל תקלה." advice="אפשר להמשיך ולבחור מיקום בשדה החיפוש." resetKey={location}>
                <WorldMap key={plan.active_id} pins={pins} selection={location} tiles={server.tiles} credits={server.credits} onPick={pickOnMap} />
              </ErrorBoundary>
              {seaWarning && (
                <p className="field-error" role="alert">
                  הנקודה שסימנתם בים הפתוח. בחרו נקודה ביבשה.
                </p>
              )}
            </div>
          </div>
          <BusinessDetails plan={plan} scenario={scenario} result={result} today={today} dispatch={dispatch} />
        </section>

        <ErrorBoundary title="התוצאות לא הוצגו בגלל תקלה." advice="הנתונים שהזנתם עדיין כאן. אפשר לשנות אותם או לבטל את הפעולה האחרונה." resetKey={plan}>
          <div id="results">
            <Results outcome={outcome} onUndo={undo}>
              {(ready) => (
                <>
                  <Summary result={ready} converted={foreign} precision={location?.precision ?? 'country'} revenueField={REVENUE_FIELD} />
                  <Breakdown key={`${plan.active_id}|${plan.business_id}`} result={ready} today={today} dispatch={dispatch} />
                  <Reserve result={ready} scenario={scenario} dispatch={dispatch} />
                  <TotalsBar result={ready} />
                </>
              )}
            </Results>
          </div>
          <Comparison
            scenarios={compared}
            activeId={plan.active_id}
            currency={plan.currency}
            currencyField={<CurrencyField plan={plan} dispatch={dispatch} />}
            dispatch={dispatch}
          />
          <SaveAndExport
            plan={plan}
            results={exported}
            today={today}
            remember={remember}
            onRemember={(on) => {
              if (on && !save(plan)) return false;
              if (!on) forget();
              setRemember(on);
              return true;
            }}
            dispatch={dispatch}
          />
          {result && <Method result={result} converted={foreign !== null || compared.length > 1} />}
        </ErrorBoundary>
      </main>

      <footer className="footer">
        <Attribution credits={server.credits} />
      </footer>
      <NoticeBar notice={notice} plan={plan} onUndo={undo} />
    </div>
  );
}
