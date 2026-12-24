import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import type { PlaceRef } from '../engine/reference.ts';
import { LIMITS, type LocationSelection } from '../engine/schema.ts';
import { countryName } from '../geo/names.ts';
import { chainOf, placeAt } from '../geo/places.ts';
import { assignPlace, chainFor, selectPoint, withRadius } from '../geo/selection.ts';
import { NumberField, SelectField } from './controls.tsx';
import { distance } from './format.ts';
import { GeocoderError, addressAt, findAddress, type GeocoderProblem } from './geocoder.ts';
import { SCOPE_LABELS } from './labels.ts';
import {
  EXAMPLES,
  coordinatesText,
  fullName,
  inputText,
  openStreetMapUrl,
  selectExample,
  suggest,
  toSelection,
  type SearchProblem,
  type Suggestion,
} from './places.ts';
import { canLocate } from './platform.ts';

const SEARCH_PROBLEMS: Readonly<Record<SearchProblem, string>> = {
  latitude: 'קו רוחב חייב להיות בין 85- ל-85',
  longitude: 'קו אורך חייב להיות בין 180- ל-180',
  swapped: 'נראה שהקואורדינטות הפוכות. כתבו קודם קו רוחב ואחריו קו אורך',
  no_city: 'לא זיהינו עיר בסוף הכתובת. כתבו עיר ומדינה, למשל: הרצל 10, תל אביב, ישראל',
  no_match: 'לא נמצא מקום בשם הזה. נסו שם של עיר קרובה, שם באנגלית או קואורדינטות',
};
const GEOCODER_PROBLEMS: Readonly<Record<GeocoderProblem, string>> = {
  busy: 'יותר מדי חיפושים בזמן קצר. נסו שוב בעוד דקה',
  offline: 'אין חיבור לשרת. אפשר לסמן על המפה או להזין קואורדינטות',
  unavailable: 'שירות הכתובות לא זמין כרגע. אפשר לסמן על המפה או להזין קואורדינטות',
};
const AT_SEA = 'הנקודה בים הפתוח. בחרו נקודה ביבשה';
const AREA_NAMES: Readonly<Record<PlaceRef['scope'], string>> = { neighborhood: 'השכונה', city: 'העיר', region: 'המחוז', country: 'המדינה' };

type Lookup =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'done'; readonly list: readonly Suggestion[] }
  | { readonly status: 'failed'; readonly problem: GeocoderProblem };

function describeSuggestion(suggestion: Suggestion): { title: string; detail: string; tag: string } {
  switch (suggestion.kind) {
    case 'point':
      return { title: coordinatesText(suggestion.point), detail: 'נקודה לפי קואורדינטות', tag: 'קואורדינטות' };
    case 'place':
      return { title: suggestion.hit.label, detail: suggestion.hit.detail, tag: SCOPE_LABELS[suggestion.hit.scope] };
    case 'typed':
      return { title: suggestion.address, detail: `הרחוב לא ייבדק; הנתונים יהיו לפי ${suggestion.city.label}`, tag: 'כתובת' };
    case 'lookup':
      return { title: suggestion.address, detail: 'איתור הכתובת המדויקת בשירות מפות', tag: 'חיפוש' };
    case 'found':
      return { title: suggestion.result.label, detail: coordinatesText(suggestion.result), tag: suggestion.result.exact ? 'כתובת' : 'רחוב, בלי מספר' };
  }
}

const keyOf = (suggestion: Suggestion): string => {
  const { title, detail } = describeSuggestion(suggestion);
  return `${suggestion.kind}|${title}|${detail}`;
};

interface SearchFieldProps {
  readonly location: LocationSelection | null;
  readonly geocoding: boolean;
  readonly onSelect: (location: LocationSelection) => void;
}

/** An editable combobox (WAI-ARIA pattern): the focus stays in the field and the arrows move through the list. */
function SearchField({ location, geocoding, onSelect }: SearchFieldProps): JSX.Element {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const [lookup, setLookup] = useState<Lookup>({ status: 'idle' });
  const [message, setMessage] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const query = useDeferredValue(draft ?? '');
  const suggestions = useMemo(() => suggest(query, geocoding), [query, geocoding]);
  const list = lookup.status === 'done' ? lookup.list : suggestions.list;
  const open = draft !== null && list.length > 0 && lookup.status !== 'loading';

  const problem =
    message ??
    (lookup.status === 'failed'
      ? GEOCODER_PROBLEMS[lookup.problem]
      : draft !== null && lookup.status === 'idle' && suggestions.problem !== null && query === draft
        ? SEARCH_PROBLEMS[suggestions.problem]
        : null);
  const status =
    lookup.status === 'loading' ? 'מחפשים את הכתובת…' : open ? `${String(list.length)} הצעות. חצים למעבר, Enter לבחירה` : '';

  const reset = (): void => {
    request.current?.abort();
    setLookup({ status: 'idle' });
    setActive(-1);
    setMessage(null);
  };
  const close = (): void => {
    reset();
    setDraft(null);
  };

  const askServer = async (address: string): Promise<void> => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLookup({ status: 'loading' });
    setActive(-1);
    try {
      const results = await findAddress(address, controller.signal);
      if (controller.signal.aborted) return;
      const found = results.map((result): Suggestion => ({ kind: 'found', result }));
      setLookup({ status: 'done', list: found });
      if (found.length === 0) setMessage('הכתובת לא נמצאה. בדקו את האיות, או סמנו את הנקודה על המפה');
    } catch (error) {
      if (controller.signal.aborted) return;
      setLookup({ status: 'failed', problem: error instanceof GeocoderError ? error.problem : 'unavailable' });
    }
  };

  const choose = (suggestion: Suggestion): void => {
    if (suggestion.kind === 'lookup') {
      void askServer(suggestion.address);
      return;
    }
    const selection = toSelection(suggestion);
    if (!selection) {
      setMessage(AT_SEA);
      return;
    }
    close();
    onSelect(selection);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      if (draft !== null) event.preventDefault();
      close();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (draft === null) return;
      // The list on screen may lag behind fast typing or a paste, so the choice is made from the text itself.
      const current = lookup.status === 'done' ? lookup.list : suggest(draft, geocoding).list;
      const chosen = current[Math.max(0, active)];
      if (chosen) choose(chosen);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && open) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + list.length + (current === -1 && step === -1 ? 1 : 0)) % list.length);
    }
  };

  const optionId = (index: number): string => `${id}-option-${String(index)}`;
  return (
    <div className="field search">
      <label htmlFor={id} className="field-label">
        מיקום
      </label>
      <span className="input-frame" data-invalid={problem === null ? undefined : ''}>
        <input
          ref={input}
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          maxLength={160}
          placeholder="כתובת, שכונה, עיר, מדינה או קואורדינטות"
          value={draft ?? (location ? inputText(location) : '')}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
          aria-invalid={problem !== null}
          aria-describedby={problem === null ? undefined : `${id}-problem`}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
          onChange={(event) => {
            reset();
            setDraft(event.currentTarget.value);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            // A lookup in progress survives a tap outside the field, so its answer is not lost.
            if (lookup.status === 'idle' && problem === null) setDraft(null);
          }}
        />
      </span>
      <span role="status" className={lookup.status === 'loading' ? 'field-hint' : 'visually-hidden'}>
        {status}
      </span>
      <ul id={`${id}-list`} role="listbox" aria-label="הצעות מיקום" className="options" hidden={!open}>
        {open &&
          list.map((suggestion, index) => {
            const { title, detail, tag } = describeSuggestion(suggestion);
            return (
              // The keyboard reaches the options through the field, as the combobox pattern prescribes.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={keyOf(suggestion)}
                id={optionId(index)}
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                onPointerDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  choose(suggestion);
                }}
              >
                <span className="option-title">
                  <bdi>{title}</bdi>
                </span>
                <span className="option-tag">{tag}</span>
                <span className="option-detail">
                  <bdi>{detail}</bdi>
                </span>
              </li>
            );
          })}
      </ul>
      {problem !== null && (
        <span id={`${id}-problem`} className="field-error" role="alert">
          {problem}.
        </span>
      )}
    </div>
  );
}

/** Which place and which country a point belongs to, when more than one answer is reasonable. */
function PointDetails({ location, onSelect }: { readonly location: LocationSelection; readonly onSelect: (location: LocationSelection) => void }): JSX.Element | null {
  const { lat, lon, country, place_id: placeId } = location;
  const around = useMemo(() => placeAt({ lat, lon }, country), [lat, lon, country]);
  if (!around) return null;

  const places = [...new Set([placeId, around.place_id, ...around.other_places])].filter((id) => id !== null);
  const countries = [country, ...around.alternatives].toSorted();
  return (
    <>
      {countries.length > 1 && (
        <SelectField
          label="מדינה"
          hint="הנקודה קרובה לגבול. בדקו שזו המדינה הנכונה."
          value={country}
          options={countries.map((code) => ({ value: code, label: countryName(code) }))}
          onChange={(code) => {
            const moved = selectPoint({ lat, lon }, { radius: location.radius_m, country: code });
            if (moved) onSelect({ ...moved.selection, kind: location.kind, address: location.address, address_verified: location.address_verified });
          }}
        />
      )}
      {places.length > 0 && (
        <SelectField
          label="הנתונים לפי"
          hint="גבולות הערים מקורבים. אם הזיהוי שגוי, בחרו מקום אחר."
          value={placeId ?? ''}
          options={[
            ...places.map((id) => ({ value: id, label: chainOf(id, country).slice(0, 2).map((level) => level.name).join(', ') })),
            { value: '', label: `מחוץ לעיר: נתוני ${countryName(country)} בלבד` },
          ]}
          onChange={(id) => {
            onSelect(assignPlace(location, id === '' ? null : id));
          }}
        />
      )}
      {placeId === null && around.near && (
        <p className="field-hint">
          העיר הקרובה: {around.near.name}, במרחק {distance(around.near.distance_m)}. הנקודה מחוץ לעיר, לכן הנתונים ברמת המדינה.
        </p>
      )}
    </>
  );
}

/**
 * Asks the service for the address of a point. Only on request, because the
 * exact location then leaves the device.
 */
function AddressOfPoint({ location, onSelect }: { readonly location: LocationSelection; readonly onSelect: (location: LocationSelection) => void }): JSX.Element {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const ask = async (): Promise<void> => {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setMessage(null);
    try {
      const result = await addressAt(location.lat, location.lon, controller.signal);
      if (controller.signal.aborted) return;
      // The point stays where the user put it, and so does the place they chose for its data. The service adds a name and settles the country.
      const named = result && selectPoint(location, { radius: location.radius_m, address: result.label, country: result.country ?? location.country });
      if (named) onSelect(named.selection.country === location.country ? assignPlace(named.selection, location.place_id) : named.selection);
      else setMessage('לא נמצאה כתובת ליד הנקודה הזאת');
    } catch (error) {
      if (controller.signal.aborted) return;
      setMessage(GEOCODER_PROBLEMS[error instanceof GeocoderError ? error.problem : 'unavailable']);
    }
    setLoading(false);
  };
  return (
    <p>
      <button type="button" className="link" disabled={loading} onClick={() => void ask()}>
        {loading ? 'מאתרים כתובת…' : 'איתור הכתובת של הנקודה'}
      </button>
      {message !== null && (
        <span className="field-error" role="alert">
          {' '}
          {message}.
        </span>
      )}
    </p>
  );
}

const RADIUS_BOUNDS = { min: LIMITS.radius_m.min, max: LIMITS.radius_m.max, decimals: 0 };

interface LocationPickerProps {
  readonly location: LocationSelection | null;
  readonly isExample: boolean;
  readonly geocoding: boolean;
  readonly onSelect: (location: LocationSelection) => void;
}

export function LocationPicker({ location, isExample, geocoding, onSelect }: LocationPickerProps): JSX.Element {
  const [message, setMessage] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const locate = (): void => {
    setLocating(true);
    setMessage(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        const found = selectPoint({ lat: coords.latitude, lon: coords.longitude });
        if (found) onSelect(found.selection);
        else setMessage(AT_SEA);
      },
      () => {
        setLocating(false);
        setMessage('לא קיבלנו מיקום מהדפדפן. חפשו לפי שם או סמנו על המפה');
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const located = location !== null && (location.kind === 'point' || location.address_verified);
  return (
    <div className="picker">
      <SearchField location={location} geocoding={geocoding} onSelect={onSelect} />

      <div className="examples">
        <span className="examples-label" id="examples-label">
          {isExample ? 'זו דוגמה. הקלידו מקום משלכם, או נסו:' : 'דוגמאות:'}
        </span>
        <ul aria-labelledby="examples-label">
          {EXAMPLES.map((example) => (
            <li key={example.label}>
              <button
                type="button"
                className="link"
                onClick={() => {
                  const selection = selectExample(example);
                  if (selection) onSelect(selection);
                }}
              >
                {example.label} {example.radius !== null && <bdi dir="ltr">{example.query}</bdi>}
              </button>
            </li>
          ))}
          {canLocate && (
            <li>
              <button type="button" className="link" onClick={locate} disabled={locating}>
                {locating ? 'מאתרים…' : 'המיקום שלי'}
              </button>
            </li>
          )}
        </ul>
      </div>
      {message !== null && (
        <p className="field-error" role="alert">
          {message}.
        </p>
      )}

      {location && (
        <div className="located">
          <p>
            <strong>{fullName(location)}</strong>
            <br />
            רמת הבחירה: {SCOPE_LABELS[location.precision]}.{' '}
            <a href={openStreetMapUrl(location)} target="_blank" rel="noopener noreferrer">
              <bdi dir="ltr">{coordinatesText(location)}</bdi> ב-OpenStreetMap
            </a>
          </p>
          {location.kind === 'address' && !location.address_verified && (
            <p className="field-hint">
              הכתובת לא אומתה: הסימון במפה הוא מרכז {AREA_NAMES[chainFor(location)[0]?.scope ?? 'country']}, ומשם גם הנתונים. לנקודה המדויקת סמנו על המפה או
              הזינו קואורדינטות.
            </p>
          )}
          {geocoding && location.kind === 'point' && <AddressOfPoint key={coordinatesText(location)} location={location} onSelect={onSelect} />}
          {located && <PointDetails location={location} onSelect={onSelect} />}
          <NumberField
            key={`${String(location.lat)}|${String(location.lon)}`}
            className="field-short"
            label="רדיוס סביב הנקודה"
            optional
            value={location.radius_m}
            bounds={RADIUS_BOUNDS}
            placeholder="ללא"
            suffix="מ'"
            hint="אם יש נתונים לכמה שכונות ברדיוס, הם יאוחדו לטווח אחד."
            onChange={(radius) => {
              onSelect(withRadius(location, radius));
            }}
          />
        </div>
      )}
    </div>
  );
}
