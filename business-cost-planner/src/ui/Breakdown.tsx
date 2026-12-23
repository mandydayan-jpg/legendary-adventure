import { useId, useState, type JSX, type ReactNode } from 'react';
import { SUGGESTED_ITEMS } from '../data/businesses.ts';
import { REFERENCE } from '../data/index.ts';
import { sumAmounts, type CostLine, type ScenarioResult } from '../engine/compute.ts';
import { maxTyped } from '../engine/money.ts';
import { LIMITS, TEXT_LIMITS, type CostCategory, type Override, type TaxClass } from '../engine/schema.ts';
import type { Driver } from '../engine/units.ts';
import type { Action } from '../state/state.ts';
import { ConfidenceMark, LineTags } from './Tags.tsx';
import { NumberField, TextField } from './controls.tsx';
import { amount, amountDigits, currencySymbol, date, money, number, percent, unitPrice } from './format.ts';
import { MISSING_LABELS, TAG_MEANINGS, VALIDITY_LABELS } from './labels.ts';
import { focusField } from './Summary.tsx';
import { AmountHead, AmountRow } from './table.tsx';

type Dispatch = (action: Action) => void;

const UNIT_LABELS: Readonly<Record<Exclude<Driver, 'one'>, string>> = {
  area: 'מחיר למ"ר',
  staff: 'עלות למשרה מלאה',
  revenue: 'אחוז מהמחזור',
};

/* ---------- One line ---------- */

function calculation(line: CostLine, currency: string): string | null {
  const { driver, quantity, unit_price: unit } = line;
  if (unit === null || driver === 'one') return null;
  if (driver === 'revenue') {
    const share = unit.min === unit.max ? percent(unit.typical) : `${percent(unit.typical)} (טווח ${percent(unit.min)} עד ${percent(unit.max)})`;
    return quantity === null ? `${share} מהמחזור` : `${share} × מחזור חודשי של ${unitPrice(quantity, currency)}`;
  }
  const one = driver === 'area' ? 'מ"ר' : 'משרות מלאות';
  return `${number(quantity ?? 0)} ${one} × ${unitPrice(unit.typical, currency)}`;
}

function taxText({ item, tax }: CostLine, currency: string): string {
  const { status, tax_name: name, rate, recoverable } = item.tax_treatment;
  if (status === 'exempt') return `פטור מ${name}`;
  if (status === 'out_of_scope') return `לא חל ${name}`;
  if (status === 'unknown' || rate === null) return `${name}: השיעור לא ידוע, ולכן לא נוסף`;
  const added = tax === null ? '' : ` (${money(tax.typical, currency)})`;
  return recoverable
    ? `${name} ${percent(rate, 3)}${added} מנוכה, ולכן אינו נכלל בסכום`
    : `${name} ${percent(rate, 3)}${added} אינו מנוכה, ונוסף בשורת הסיכום`;
}

function validityText({ item }: CostLine): string | null {
  if (item.as_of_date === null) return null;
  if (item.layer === 'manual') return `הוזן ב-${date(item.as_of_date)}`;
  const period = [
    item.valid_from !== null && item.valid_from !== item.as_of_date ? `בתוקף מ-${date(item.valid_from)}` : '',
    item.valid_until === null ? '' : `עד ${date(item.valid_until)}`,
  ].filter(Boolean);
  return [`נאסף ב-${date(item.as_of_date)}`, period.join(' '), VALIDITY_LABELS[item.validity]].filter(Boolean).join(' · ');
}

function SourceLinks({ ids }: { readonly ids: readonly string[] }): JSX.Element | null {
  const sources = ids.flatMap((id) => REFERENCE.sources[id] ?? []);
  if (sources.length === 0) return null;
  return (
    <ul className="source-links">
      {sources.map((source) => (
        <li key={source.url}>
          <a href={source.url} target="_blank" rel="noopener noreferrer">
            {source.title}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Detail({ term, children }: { readonly term: string; readonly children: ReactNode }): JSX.Element | null {
  if (children === null || children === '') return null;
  return (
    <div>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

interface LineProps {
  readonly line: CostLine;
  /** Local currency: amounts are typed in the money that is paid there. */
  readonly currency: string;
  readonly minorDigits: number;
  readonly today: string;
  readonly dispatch: Dispatch;
}

function Line({ line, currency, minorDigits, today, dispatch }: LineProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const { item, driver, unit_price: unit, override } = line;
  const { typical_value: typical, min_value: min, max_value: max } = item;
  const detailsId = `details-${line.id}`;
  const symbol = currencySymbol(currency);
  const bounds = { min: 0, max: maxTyped(currency), decimals: minorDigits };

  const write = (value: number | null, mode: Override['mode']): void => {
    const override: Override | null = value === null ? null : { mode, amount: value, note: line.override?.note ?? '', edited_on: today };
    dispatch({ type: 'set_override', item: line.id, override });
  };
  const unitValue = unit && (driver === 'revenue' ? Math.round(unit.typical * 1e6) / 1e4 : unit.typical);
  const single = min !== null && min === max;

  return (
    <>
      <tr role="row" className="line" data-missing={line.cost === null ? '' : undefined}>
        <th role="rowheader" scope="row" className="cell-name">
          <button
            type="button"
            className="line-toggle"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {item.name}
          </button>
          <LineTags line={line} />
          {line.missing !== null && (
            <span className="line-hint">
              {MISSING_LABELS[line.missing]}.{item.note !== null && ` ${item.note}.`}
            </span>
          )}
        </th>
        <td role="cell" className="cell-min number">
          {min !== null && !single && amount(min, minorDigits)}
        </td>
        <td role="cell" className="cell-amount">
          <NumberField
            id={`amount-${line.id}`}
            label={`${item.name}, ${item.category === 'opex' ? 'סכום חודשי' : 'סכום חד-פעמי'} ב-${currency}`}
            hideLabel
            optional
            value={typical}
            bounds={bounds}
            digits={override ? minorDigits : amountDigits(typical ?? 0, minorDigits)}
            placeholder="הזינו"
            suffix={symbol}
            onChange={(value) => {
              write(value, 'total');
            }}
          />
        </td>
        <td role="cell" className="cell-max number">
          {max !== null && !single && amount(max, minorDigits)}
        </td>
      </tr>
      {(override !== null || line.custom) && (
        <tr role="row" className="line-extra">
          <td role="cell" colSpan={4}>
            <div className="line-edit">
              {override && (
                <TextField
                  label={`מקור הסכום: ${item.name}`}
                  value={override.note}
                  maxLength={TEXT_LIMITS.note}
                  placeholder="למשל: הצעת מחיר, חוזה, חשבון קודם"
                  onChange={(note) => {
                    dispatch({ type: 'set_override', item: line.id, override: { ...override, note } });
                  }}
                />
              )}
              {override && !line.custom && (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    dispatch({ type: 'set_override', item: line.id, override: null });
                  }}
                >
                  חזרה לנתון המקורי
                </button>
              )}
              {line.custom && (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    dispatch({ type: 'remove_item', id: line.id });
                  }}
                >
                  הסרת הסעיף
                </button>
              )}
            </div>
          </td>
        </tr>
      )}
      <tr role="row" className="line-extra" id={detailsId} hidden={!open}>
        <td role="cell" colSpan={4}>
          {open && (
            <div className="line-details">
              <dl>
                <Detail term="מה כלול">{line.about}</Detail>
                <Detail term="חישוב">{calculation(line, currency)}</Detail>
                <Detail term="שיטה">{item.layer === 'manual' ? null : item.method}</Detail>
                <Detail term="הערה">{item.layer === 'manual' || line.missing !== null ? null : item.note}</Detail>
                <Detail term="תוקף">{validityText(line)}</Detail>
                <Detail term="מס">{taxText(line, currency)}</Detail>
                {line.sources.length > 0 && (
                  <Detail term="מקורות">
                    <SourceLinks ids={line.sources} />
                  </Detail>
                )}
              </dl>
              {driver !== 'one' && (
                <NumberField
                  className="field-short"
                  label={UNIT_LABELS[driver]}
                  optional
                  value={unitValue}
                  bounds={driver === 'revenue' ? { min: 0, max: 100, decimals: 2 } : { ...bounds, decimals: Math.max(2, minorDigits) }}
                  suffix={driver === 'revenue' ? '%' : symbol}
                  hint="עריכה כאן שומרת על החישוב לפי גודל העסק."
                  onChange={(value) => {
                    write(value, 'unit');
                  }}
                />
              )}
            </div>
          )}
        </td>
      </tr>
    </>
  );
}

/* ---------- One table ---------- */

const TITLES: Readonly<Record<CostCategory, { readonly title: string; readonly total: string }>> = {
  capex: { title: 'עלויות פתיחה, חד-פעמיות (CAPEX)', total: 'סך עלות הפתיחה' },
  opex: { title: 'הוצאות חודשיות שוטפות (OPEX)', total: 'סך ההוצאה החודשית' },
};

function nextCustomId(lines: readonly CostLine[]): string {
  const taken = new Set(lines.map((line) => line.id));
  for (let index = 1; ; index += 1) {
    const id = `custom-${String(index)}`;
    if (!taken.has(id)) return id;
  }
}

interface TableProps {
  readonly category: CostCategory;
  readonly result: ScenarioResult;
  readonly today: string;
  readonly dispatch: Dispatch;
}

function AddLine({ category, result, dispatch }: Omit<TableProps, 'today'>): JSX.Element | null {
  const taxId = useId();
  const [name, setName] = useState('');
  const [taxed, setTaxed] = useState(true);
  const custom = result.lines.filter((line) => line.custom);
  if (custom.length >= LIMITS.custom_items) return null;

  const add = (title: string, taxClass: TaxClass): void => {
    if (title === '') return;
    const id = nextCustomId(result.lines);
    dispatch({ type: 'add_item', item: { id, name: title, category, tax_class: taxClass } });
    setName('');
    // The new row exists only after React has updated the page.
    window.requestAnimationFrame(() => {
      focusField(`amount-${id}`);
    });
  };
  const names = new Set(result.lines.map((line) => line.item.name));
  const suggestions = SUGGESTED_ITEMS[category].filter((item) => !names.has(item.name));
  return (
    <form
      className="add-line"
      onSubmit={(event) => {
        event.preventDefault();
        add(name, taxed ? 'goods' : 'untaxed');
      }}
    >
      <TextField key={custom.length} label="הוספת סעיף" value={name} maxLength={TEXT_LIMITS.name} placeholder="שם הסעיף" onChange={setName} />
      <label className="checkbox" htmlFor={taxId}>
        <input
          id={taxId}
          type="checkbox"
          checked={taxed}
          onChange={(event) => {
            setTaxed(event.currentTarget.checked);
          }}
        />
        חייב ב{result.tax.name}
      </label>
      <button type="submit" className="button" disabled={name === ''}>
        הוספה
      </button>
      {suggestions.length > 0 && (
        <p className="add-suggestions">
          נפוצים:{' '}
          {suggestions.map((item) => (
            <button
              key={item.name}
              type="button"
              className="link"
              onClick={() => {
                add(item.name, item.tax_class);
              }}
            >
              {item.name}
            </button>
          ))}
        </p>
      )}
    </form>
  );
}

function CostTable({ category, result, today, dispatch }: TableProps): JSX.Element {
  const titleId = useId();
  const { currency, minor_digits: minorDigits, tax } = result;
  const lines = result.lines.filter((line) => line.item.category === category);
  const groups = [...new Set(lines.map((line) => line.item.group))];
  const net = sumAmounts(lines.map((line) => line.net));
  const lostTax = sumAmounts(lines.filter((line) => !line.item.tax_treatment.recoverable).map((line) => line.tax));
  const { title, total } = TITLES[category];
  return (
    <div className="cost-table">
      <h3 id={titleId}>{title}</h3>
      <table role="table" aria-labelledby={titleId}>
        <AmountHead first="סעיף" />
        {groups.map((group) => (
          <tbody role="rowgroup" key={group}>
            <tr role="row" className="group">
              <th role="rowheader" scope="rowgroup" colSpan={4}>
                {group}
              </th>
            </tr>
            {lines
              .filter((line) => line.item.group === group)
              .map((line) => (
                <Line key={line.id} line={line} currency={currency} minorDigits={minorDigits} today={today} dispatch={dispatch} />
              ))}
          </tbody>
        ))}
        <tfoot role="rowgroup">
          {lostTax.max > 0 && (
            <>
              <AmountRow kind="total" label={`סך הסעיפים לפני ${tax.name}`} amounts={net} currency={currency} />
              <AmountRow kind="total" label={`${tax.name} שאינו מנוכה`} amounts={lostTax} currency={currency} />
            </>
          )}
          <AmountRow kind="grand-total" label={total} amounts={result[category]} currency={currency} />
        </tfoot>
      </table>
      <AddLine category={category} result={result} dispatch={dispatch} />
    </div>
  );
}

export function Breakdown({ result, today, dispatch }: Omit<TableProps, 'category'>): JSX.Element {
  const overrides = result.lines.filter((line) => line.override !== null).length;
  return (
    <section className="breakdown" aria-labelledby="breakdown-title" id="breakdown">
      <div className="section-head">
        <h2 id="breakdown-title">פירוט הסעיפים</h2>
        <p>
          אפשר לערוך כל סכום, והסיכומים מתעדכנים מיד. לחיצה על שם של סעיף פותחת את החישוב ואת המקורות. המטבע: {currencyName(result.currency)}, לפני{' '}
          {result.tax.name}.
        </p>
        {overrides > 1 && (
          <button
            type="button"
            className="button"
            onClick={() => {
              dispatch({ type: 'clear_overrides' });
            }}
          >
            ניקוי כל ההזנות ({number(overrides, 0)})
          </button>
        )}
      </div>
      <details className="legend">
        <summary>מה אומרות התגיות</summary>
        <dl>
          {TAG_MEANINGS.map(({ mark, label, meaning }) => (
            <div key={label}>
              <dt>
                <ConfidenceMark mark={mark} />
                {label}
              </dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
      </details>
      <CostTable category="capex" result={result} today={today} dispatch={dispatch} />
      <CostTable category="opex" result={result} today={today} dispatch={dispatch} />
    </section>
  );
}

const currencyNames = new Intl.DisplayNames('he', { type: 'currency' });
export function currencyName(code: string): string {
  return currencyNames.of(code) ?? code;
}
