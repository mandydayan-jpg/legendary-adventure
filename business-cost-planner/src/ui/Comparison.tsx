import type { JSX, ReactNode } from 'react';
import { sumAmounts, type Amounts, type ScenarioResult } from '../engine/compute.ts';
import { LIMITS, type CostCategory } from '../engine/schema.ts';
import type { Action, DraftScenario } from '../state/state.ts';
import { Tip } from './controls.tsx';
import { count, longestAmount, money, number, percent, staleRates } from './format.ts';

export interface ComparedScenario {
  readonly name: string;
  readonly scenario: DraftScenario;
  /** In the comparison currency; null while the scenario has no location or cannot be computed. */
  readonly result: ScenarioResult | null;
}

/** The range from minimum to maximum with a tick at the typical value, on one scale for all scenarios. */
function RangeBar({ amounts, scale }: { readonly amounts: Amounts; readonly scale: number }): JSX.Element | null {
  if (scale === 0) return null;
  const share = (value: number): string => `${((value / scale) * 100).toFixed(2)}%`;
  return (
    <span className="range-bar" aria-hidden="true">
      <span className="range-span" style={{ insetInlineStart: share(amounts.min), inlineSize: share(amounts.max - amounts.min) }} />
      <span className="range-tick" style={{ insetInlineStart: share(amounts.typical) }} />
    </span>
  );
}

interface ComparisonProps {
  readonly scenarios: readonly ComparedScenario[];
  readonly activeId: string;
  readonly currency: string;
  readonly currencyField: ReactNode;
  readonly dispatch: (action: Action) => void;
}

export function Comparison({ scenarios, activeId, currency, currencyField, dispatch }: ComparisonProps): JSX.Element {
  const full = scenarios.length >= LIMITS.scenarios;
  const head = (
    <div className="section-head">
      <h2 id="comparison-title">השוואה</h2>
      <p>אותו עסק ב-3 מיקומים או תרחישים לכל היותר: מקום אחר, מעמד אחר או גודל אחר.</p>
      {!full && (
        <button
          type="button"
          className="button"
          onClick={() => {
            dispatch({ type: 'add_scenario' });
          }}
        >
          הוספת תרחיש להשוואה
        </button>
      )}
    </div>
  );
  if (scenarios.length < 2) {
    return (
      <section className="comparison" aria-labelledby="comparison-title" id="comparison">
        {head}
      </section>
    );
  }

  const results = scenarios.flatMap(({ result }) => (result ? [result] : []));
  const ready = results.length === scenarios.length;
  // Amounts that do not fit side by side on a phone are stacked there.
  const layout = { 'data-columns': scenarios.length, 'data-stacked': Math.max(0, ...results.map(longestAmount)) > (scenarios.length > 2 ? 10 : 12) ? '' : undefined };
  const scaleOf = (pick: (result: ScenarioResult) => Amounts): number => Math.max(0, ...results.map((result) => pick(result).max));

  /** Lines that every scenario has a value for; only their totals can be compared as equals. */
  const shared = new Set(
    (results[0]?.lines ?? [])
      .map((line) => line.id)
      .filter((id) => results.every((result) => result.lines.some((line) => line.id === id && line.cost !== null))),
  );
  const sharedTotal = (result: ScenarioResult, category: CostCategory): Amounts =>
    sumAmounts(result.lines.filter((line) => shared.has(line.id) && line.item.category === category).map((line) => line.cost));
  const uneven = ready && results.some((result) => result.lines.filter((line) => line.cost !== null).length > shared.size);

  const row = (label: ReactNode, cell: (result: ScenarioResult, scenario: DraftScenario) => ReactNode): JSX.Element => (
    <tr role="row">
      <th role="rowheader" scope="row">
        {label}
      </th>
      {scenarios.map(({ scenario, result, name }) => (
        <td role="cell" key={scenario.id} data-name={name}>
          {result ? cell(result, scenario) : <span className="field-hint">בחרו מיקום</span>}
        </td>
      ))}
    </tr>
  );
  const amountsRow = (label: ReactNode, pick: (result: ScenarioResult) => Amounts): JSX.Element =>
    row(label, (result) => (
      <>
        <span className="compare-figure number">{money(pick(result).typical, currency)}</span>
        <RangeBar amounts={pick(result)} scale={scaleOf(pick)} />
        <span className="compare-range">
          {`${money(pick(result).min, currency)} עד\u00a0${money(pick(result).max, currency)}`}
        </span>
      </>
    ));

  const stale = results.flatMap(({ warnings }) => warnings).find((warning) => warning.kind === 'fx_stale');
  const names = new Map(results.flatMap((result) => result.lines.map((line) => [line.id, line.item] as const)));
  return (
    <section className="comparison" aria-labelledby="comparison-title" id="comparison">
      {head}
      <div className="comparison-currency">
        {currencyField}
        {stale && <p className="field-hint">{staleRates(stale.as_of)}</p>}
      </div>
      <table role="table" className="compare-table" aria-labelledby="comparison-title" {...layout}>
        <thead role="rowgroup">
          <tr role="row">
            <td role="cell" />
            {scenarios.map(({ scenario, name, result }) => (
              <th role="columnheader" scope="col" key={scenario.id}>
                <span className="compare-name">{name}</span>
                <span className="compare-place">{scenario.location?.label ?? 'ללא מיקום'}</span>
                <span className="compare-actions">
                  {scenario.id === activeId ? (
                    <span className="field-hint">מוצג עכשיו</span>
                  ) : (
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        dispatch({ type: 'select_scenario', id: scenario.id });
                      }}
                    >
                      מעבר לעריכה<span className="visually-hidden"> של {name}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      dispatch({ type: 'remove_scenario', id: scenario.id });
                    }}
                  >
                    הסרה<span className="visually-hidden"> של {name}</span>
                  </button>
                </span>
                {result && <span className="visually-hidden">{result.location.country_name}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {row('מעמד', (result) => result.legal_form.label)}
          {row('גודל', (_, { drivers }) => `${number(drivers.area_m2)} מ"ר, ${count(drivers.staff_fte, 'משרה אחת', 'משרות')}`)}
          {amountsRow('עלות פתיחה (CAPEX)', (result) => result.capex)}
          {amountsRow('הוצאה חודשית (OPEX)', (result) => result.opex)}
          {amountsRow('הון נדרש כולל רזרבות', (result) => result.funding)}
          {row('מדד אמינות', (result) => percent(result.reliability.all.index / 100, 0))}
          {row('סעיפים ללא נתון', (result) => number(result.missing_lines, 0))}
        </tbody>
        {uneven && (
          <tbody role="rowgroup">
            <tr role="row" className="group">
              <th role="rowheader" scope="rowgroup" colSpan={scenarios.length + 1}>
                <span className="with-tip">
                  רק {count(shared.size, 'סעיף אחד שידוע', 'סעיפים שידועים')} בכל התרחישים
                  <Tip about="השוואה לפי סעיפים משותפים">
                    סעיף שחסר בתרחיש אחד מוזיל אותו לכאורה. כאן נספרים רק סעיפים שיש להם סכום בכל התרחישים, ולכן זו ההשוואה ההוגנת.
                  </Tip>
                </span>
              </th>
            </tr>
            {row('עלות פתיחה', (result) => <span className="number">{money(sharedTotal(result, 'capex').typical, currency)}</span>)}
            {row('הוצאה חודשית', (result) => <span className="number">{money(sharedTotal(result, 'opex').typical, currency)}</span>)}
          </tbody>
        )}
      </table>
      {ready && (
        <details className="compare-lines">
          <summary>השוואה לפי סעיף</summary>
          <table role="table" className="compare-table" aria-label="השוואה לפי סעיף, ערך מייצג" {...layout}>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">
                  סעיף
                </th>
                {scenarios.map(({ scenario, name }) => (
                  <th role="columnheader" scope="col" key={scenario.id}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {[...names].map(([id, item]) => (
                <tr role="row" key={id}>
                  <th role="rowheader" scope="row">
                    {item.name} <span className="field-hint">{item.category === 'capex' ? 'חד-פעמי' : 'חודשי'}</span>
                  </th>
                  {scenarios.map(({ scenario, result, name }) => {
                    const line = result?.lines.find((entry) => entry.id === id);
                    return (
                      <td role="cell" key={scenario.id} data-name={name} className="number">
                        {line === undefined ? 'לא רלוונטי' : line.cost === null ? 'אין נתון' : money(line.cost.typical, currency)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
