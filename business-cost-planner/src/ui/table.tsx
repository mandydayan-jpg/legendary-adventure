import type { JSX, ReactNode } from 'react';
import type { Amounts } from '../engine/compute.ts';
import { minorToNumber } from '../engine/money.ts';
import { money, number } from './format.ts';

/** Heading shared by the tables that show a range with a typical value in the middle. */
export function AmountHead({ first }: { readonly first: string }): JSX.Element {
  return (
    <thead role="rowgroup">
      <tr role="row">
        <th role="columnheader" scope="col" className="cell-name">
          {first}
        </th>
        <th role="columnheader" scope="col" className="cell-min">
          מינימום
        </th>
        <th role="columnheader" scope="col" className="cell-amount">
          ערך מייצג
        </th>
        <th role="columnheader" scope="col" className="cell-max">
          מקסימום
        </th>
      </tr>
    </thead>
  );
}

interface AmountRowProps {
  readonly label: ReactNode;
  readonly amounts: Amounts | null;
  readonly currency: string;
  readonly kind: 'line' | 'total' | 'grand-total';
  /** Stands in for a missing amount. */
  readonly empty?: string;
}

/** A calculated row. A range of one value shows it once. On a narrow screen the last cell shows both ends of the range. */
export function AmountRow({ label, amounts, currency, kind, empty = '' }: AmountRowProps): JSX.Element {
  const whole = (minor: number): string => number(minorToNumber(minor, currency), 0);
  const ranged = amounts !== null && amounts.min !== amounts.max;
  return (
    <tr role="row" className={kind}>
      <th role="rowheader" scope="row" className="cell-name">
        {label}
      </th>
      <td role="cell" className="cell-min number">
        {ranged && whole(amounts.min)}
      </td>
      <td role="cell" className="cell-amount number">
        {amounts ? money(amounts.typical, currency) : empty}
      </td>
      <td role="cell" className="cell-max number" data-min={ranged ? whole(amounts.min) : undefined}>
        {ranged && whole(amounts.max)}
      </td>
    </tr>
  );
}
