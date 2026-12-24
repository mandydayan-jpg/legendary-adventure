import type { JSX } from 'react';
import type { CostLine } from '../engine/compute.ts';
import { date } from './format.ts';
import { SCOPE_LABELS, confidenceTag, markOf, type Mark } from './labels.ts';

/** Filled, half, empty and dashed circles: the marks differ by shape, not only by colour. */
export function ConfidenceMark({ mark }: { readonly mark: Mark }): JSX.Element {
  return (
    <svg className="mark" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      {mark === 'manual' && <rect x="1.5" y="1.5" width="9" height="9" className="mark-fill" />}
      {mark === 'verified' && <circle cx="6" cy="6" r="4.75" className="mark-fill" />}
      {mark === 'benchmark' && (
        <>
          <circle cx="6" cy="6" r="4.25" className="mark-line" />
          <path d="M6,1.75a4.25,4.25 0 0 1 0,8.5z" className="mark-fill" />
        </>
      )}
      {mark === 'estimate' && <circle cx="6" cy="6" r="4.25" className="mark-line" />}
      {mark === 'unknown' && <circle cx="6" cy="6" r="4.25" className="mark-line" strokeDasharray="2 2" />}
    </svg>
  );
}

/** How local a value is and how far it can be trusted. */
export function LineTags({ line }: { readonly line: CostLine }): JSX.Element {
  const { item } = line;
  const known = item.layer === 'reference' || item.layer === 'estimate';
  return (
    <span className="tags">
      <span className="tag">
        <ConfidenceMark mark={markOf(item)} />
        {confidenceTag(line)}
      </span>
      {known && (
        <span className="tag">
          {SCOPE_LABELS[item.location_scope]}
          {item.data_place !== null && `: ${item.data_place}`}
        </span>
      )}
      {known && item.validity === 'expired' && item.valid_until !== null && <span className="tag tag-alert">פג תוקף ב-{date(item.valid_until)}</span>}
      {known && item.validity === 'expiring' && item.valid_until !== null && <span className="tag">בתוקף עד {date(item.valid_until)}</span>}
      {known && item.validity === 'not_yet' && item.valid_from !== null && <span className="tag">בתוקף מ-{date(item.valid_from)}</span>}
    </span>
  );
}
