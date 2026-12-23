import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { cleanText } from '../engine/schema.ts';
import { parseNumber, type NumberBounds } from '../state/numbers.ts';
import { editable } from './format.ts';
import { NUMBER_PROBLEMS } from './labels.ts';
import type { Credit } from '../shared/protocol.ts';

/* ---------- Explanations ---------- */

const EDGE_GAP = 12;
const HOVER_DELAY_MS = 120;

/**
 * Explains a term. Opens on hover, keyboard focus or tap; closes with Escape,
 * and stays open while the pointer is over the text (WCAG 1.4.13).
 */
export function Tip({ about, children }: { readonly about: string; readonly children: ReactNode }): JSX.Element {
  const id = useId();
  const [open, setOpen] = useState(false);
  const bubble = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);

  const later = (next: boolean): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setOpen(next);
    }, HOVER_DELAY_MS);
  };
  useEffect(() => () => {
    window.clearTimeout(timer.current);
  }, []);

  // Keeps the bubble inside the window, whichever side of the page the term is on.
  useLayoutEffect(() => {
    const element = bubble.current;
    if (!open || !element) return undefined;
    const place = (): void => {
      element.style.setProperty('--shift', '0px');
      const { left, right } = element.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const shift = left < EDGE_GAP ? EDGE_GAP - left : right > width - EDGE_GAP ? width - EDGE_GAP - right : 0;
      element.style.setProperty('--shift', `${String(shift)}px`);
    };
    place();
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <span
      className="tip"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') later(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') later(false);
      }}
    >
      <button
        type="button"
        className="tip-button"
        aria-label={`הסבר: ${about}`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => {
          window.clearTimeout(timer.current);
          setOpen(!open);
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
        }}
      >
        <span aria-hidden="true">?</span>
      </button>
      {open && (
        <span ref={bubble} role="tooltip" id={id} className="tip-bubble">
          {children}
        </span>
      )}
    </span>
  );
}

/* ---------- Credits ---------- */

export function Credits({ credits }: { readonly credits: readonly Credit[] }): JSX.Element {
  return (
    <>
      {credits.map(({ text, url }, index) => (
        <Fragment key={url}>
          {index > 0 && ', '}
          <a href={url} target="_blank" rel="noopener noreferrer">
            <bdi>{text}</bdi>
          </a>
        </Fragment>
      ))}
    </>
  );
}

/* ---------- Fields ---------- */

interface FieldFrame {
  readonly label: string;
  readonly id?: string;
  /** The label stays available to screen readers. */
  readonly hideLabel?: boolean;
  readonly tip?: ReactNode;
  readonly hint?: ReactNode;
  readonly suffix?: string;
  readonly className?: string;
}

type NumberFieldProps = FieldFrame & {
  /** What the field shows while nobody types in it. */
  readonly value: number | null;
  readonly bounds: NumberBounds;
  /** Decimals to show; by default as many as the field accepts. */
  readonly digits?: number;
  readonly placeholder?: string;
  /** Describes the value for assistive technology, for example where it came from. */
  readonly describedBy?: string;
} & (
    | { readonly optional: true; readonly onChange: (value: number | null) => void }
    | { readonly optional?: false; readonly onChange: (value: number) => void }
  );

/**
 * Every valid keystroke is reported at once, so totals follow the typing. An
 * invalid text is never reported: the last valid value stays in force, and the
 * field says so once the user leaves it.
 */
export function NumberField(props: NumberFieldProps): JSX.Element {
  const { label, hideLabel = false, tip, hint, suffix, className = '', value, bounds, digits = bounds.decimals, placeholder, describedBy } = props;
  const ownId = useId();
  const id = props.id ?? ownId;
  const [draft, setDraft] = useState<string | null>(null);
  const [left, setLeft] = useState(false);

  const parsed = draft === null ? null : parseNumber(draft, bounds);
  const problem = parsed && !parsed.ok && !(props.optional === true && parsed.problem === 'empty') ? parsed.problem : null;
  const shown = left ? problem : null;
  const limit =
    shown === 'too_large' ? ` (עד ${editable(bounds.max, 0)})` : shown === 'too_small' ? ` (לפחות ${editable(bounds.min, bounds.decimals)})` : '';

  const settle = (): void => {
    setLeft(true);
    if (problem === null) setDraft(null);
  };

  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const described = [describedBy, hint === undefined ? undefined : hintId, shown === null ? undefined : errorId].filter(Boolean).join(' ');
  return (
    <div className={`field ${className}`}>
      <span className={hideLabel ? 'visually-hidden' : 'field-label'}>
        <label htmlFor={id}>{label}</label>
        {tip !== undefined && <Tip about={label}>{tip}</Tip>}
      </span>
      <span className="input-frame" data-invalid={shown === null ? undefined : ''}>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft ?? (value === null ? '' : editable(value, digits))}
          placeholder={placeholder}
          aria-invalid={shown !== null}
          aria-describedby={described === '' ? undefined : described}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
          onChange={(event) => {
            const text = event.currentTarget.value;
            setDraft(text);
            setLeft(false);
            const next = parseNumber(text, bounds);
            if (next.ok) props.onChange(next.value);
            else if (next.problem === 'empty' && props.optional === true) props.onChange(null);
          }}
          onBlur={settle}
          onKeyDown={(event) => {
            if (event.key === 'Enter') settle();
          }}
        />
        {suffix !== undefined && (
          <span className="input-suffix" aria-hidden="true">
            {suffix}
          </span>
        )}
      </span>
      {hint !== undefined && (
        <span id={hintId} className="field-hint">
          {hint}
        </span>
      )}
      {shown !== null && (
        <span id={errorId} className="field-error" role="alert">
          {NUMBER_PROBLEMS[shown]}
          {limit}.{value !== null && ` בחישוב נשאר ${editable(value, digits)}.`}
        </span>
      )}
    </div>
  );
}

type TextFieldProps = FieldFrame & {
  readonly value: string;
  readonly maxLength: number;
  readonly placeholder?: string;
  readonly suggestions?: readonly string[];
  readonly onChange: (value: string) => void;
};

/** Reports text without control characters or stray spaces, but lets the user type a space. */
export function TextField(props: TextFieldProps): JSX.Element {
  const { label, hideLabel = false, hint, className = '', value, maxLength, placeholder, suggestions, onChange } = props;
  const ownId = useId();
  const id = props.id ?? ownId;
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : 'field-label'}>
        {label}
      </label>
      <span className="input-frame">
        <input
          id={id}
          type="text"
          autoComplete="off"
          maxLength={maxLength}
          value={draft ?? value}
          placeholder={placeholder}
          list={suggestions ? `${id}-list` : undefined}
          aria-describedby={hint === undefined ? undefined : `${id}-hint`}
          onChange={(event) => {
            const text = event.currentTarget.value;
            setDraft(text);
            onChange(cleanText(text, maxLength));
          }}
          onBlur={() => {
            setDraft(null);
          }}
        />
      </span>
      {suggestions && (
        <datalist id={`${id}-list`}>
          {suggestions.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      )}
      {hint !== undefined && (
        <span id={`${id}-hint`} className="field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}

type SelectFieldProps = FieldFrame & {
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onChange: (value: string) => void;
};

export function SelectField(props: SelectFieldProps): JSX.Element {
  const { label, hideLabel = false, tip, hint, className = '', value, options, onChange } = props;
  const ownId = useId();
  const id = props.id ?? ownId;
  return (
    <div className={`field ${className}`}>
      <span className={hideLabel ? 'visually-hidden' : 'field-label'}>
        <label htmlFor={id}>{label}</label>
        {tip !== undefined && <Tip about={label}>{tip}</Tip>}
      </span>
      <span className="input-frame select-frame">
        <select
          id={id}
          value={value}
          aria-describedby={hint === undefined ? undefined : `${id}-hint`}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </span>
      {hint !== undefined && (
        <span id={`${id}-hint`} className="field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}

interface ChoiceProps<T extends string> {
  readonly legend: string;
  readonly tip?: ReactNode;
  readonly options: readonly { readonly value: T; readonly label: string; readonly detail: string }[];
  readonly value: T;
  readonly className?: string;
  readonly onChange: (value: T) => void;
}

export function Choice<T extends string>({ legend, tip, options, value, className = '', onChange }: ChoiceProps<T>): JSX.Element {
  const name = useId();
  return (
    <fieldset className={`choice ${className}`}>
      <legend className="field-label">
        {legend}
        {tip !== undefined && <Tip about={legend}>{tip}</Tip>}
      </legend>
      <div className="choice-options">
        {options.map((option) => (
          <label key={option.value} className="choice-option">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => {
                onChange(option.value);
              }}
            />
            <span className="choice-text">
              <span className="choice-label">{option.label}</span>
              <span className="choice-detail">{option.detail}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
