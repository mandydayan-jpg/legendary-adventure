import type { JSX, ReactNode } from 'react';
import type { ScenarioResult } from '../engine/compute.ts';
import { LIMITS } from '../engine/schema.ts';
import type { Action, DraftScenario } from '../state/state.ts';
import { NumberField, Tip } from './controls.tsx';
import { AmountHead, AmountRow } from './table.tsx';

/** What the row is, why it is there, and the assumption that sets it. */
function Assumption({ label, about, children }: { readonly label: string; readonly about: string; readonly children: ReactNode }): JSX.Element {
  return (
    <>
      <span className="with-tip">
        {label}
        <Tip about={label}>{about}</Tip>
      </span>
      {children}
    </>
  );
}

interface ReserveProps {
  readonly result: ScenarioResult;
  readonly scenario: DraftScenario;
  readonly dispatch: (action: Action) => void;
}

/** Working capital, kept apart from CAPEX: this money is set aside or returned, not spent on opening. */
export function Reserve({ result, scenario, dispatch }: ReserveProps): JSX.Element {
  const { reserve, currency, capex, funding, tax } = result;
  const { deposit_months: deposit, contingency_pct: contingency, reserve_months: months } = scenario.plan;
  const change = (plan: Partial<DraftScenario['plan']>): void => {
    dispatch({ type: 'set_reserve', plan });
  };
  return (
    <section className="reserve" aria-labelledby="reserve-title" id="reserve">
      <div className="section-head">
        <h2 id="reserve-title">הון חוזר ורזרבות</h2>
        <p>בנפרד מעלות הפתיחה: כסף שצריך להיות זמין, אבל לא נבלע בהקמה.</p>
      </div>
      <table role="table" aria-labelledby="reserve-title">
        <AmountHead first="סעיף והנחה" />
        <tbody role="rowgroup">
          <AmountRow
            kind="line"
            currency={currency}
            amounts={reserve.deposit}
            empty="חסר שכר דירה"
            label={
              <Assumption label="פיקדון או ערבות לבעל הנכס" about="לרוב מוחזר בסוף השכירות. מספר החודשים נקבע בחוזה.">
                <NumberField
                  className="field-inline"
                  label="חודשי שכירות לפיקדון"
                  hideLabel
                  value={deposit}
                  bounds={{ ...LIMITS.deposit_months, decimals: 1 }}
                  suffix="חודשי שכירות"
                  onChange={(value) => {
                    change({ deposit_months: value });
                  }}
                />
              </Assumption>
            }
          />
          <AmountRow
            kind="line"
            currency={currency}
            amounts={reserve.contingency}
            label={
              <Assumption label='בלת"מ' about="מרווח לחריגות בשיפוץ, בציוד ובלוחות הזמנים. 10% הוא הנחת עבודה שלנו, לא תקן.">
                <NumberField
                  className="field-inline"
                  label='אחוז בלת"מ מעלות הפתיחה'
                  hideLabel
                  value={contingency}
                  bounds={{ ...LIMITS.contingency_pct, decimals: 1 }}
                  suffix="% מעלות הפתיחה"
                  onChange={(value) => {
                    change({ contingency_pct: value });
                  }}
                />
              </Assumption>
            }
          />
          <AmountRow
            kind="line"
            currency={currency}
            amounts={reserve.operating}
            label={
              <Assumption
                label="רזרבה תפעולית"
                about="כמה חודשים העסק יוכל לשלם את כל ההוצאות גם בלי הכנסות. 3 חודשים הם הנחת עבודה שלנו, לא תקן."
              >
                <NumberField
                  className="field-inline"
                  label="חודשי הוצאה ברזרבה"
                  hideLabel
                  value={months}
                  bounds={{ ...LIMITS.reserve_months, decimals: 1 }}
                  suffix="חודשי הוצאה"
                  onChange={(value) => {
                    change({ reserve_months: value });
                  }}
                />
              </Assumption>
            }
          />
          {reserve.tax_float.max > 0 && (
            <AmountRow
              kind="line"
              currency={currency}
              amounts={reserve.tax_float}
              label={
                <Assumption label={`${tax.name} על עלויות הפתיחה`} about="משולם לספקים בפתיחה ומוחזר רק אחרי הגשת דוח, ולכן צריך לממן אותו בינתיים.">
                  <span className="line-hint">מוחזר מרשות המס אחרי הדיווח</span>
                </Assumption>
              }
            />
          )}
        </tbody>
        <tfoot role="rowgroup">
          <AmountRow kind="total" label="סך הון חוזר ורזרבות" currency={currency} amounts={reserve.total} />
          <AmountRow kind="total" label="ועוד עלות הפתיחה (CAPEX)" currency={currency} amounts={capex} />
          <AmountRow kind="grand-total" label="סך ההון הנדרש עד הפתיחה" currency={currency} amounts={funding} />
        </tfoot>
      </table>
    </section>
  );
}
