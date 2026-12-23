import { useRef, useState, type JSX } from 'react';
import { MAX_IMPORT_BYTES, readFile, toCsv, toJson, type NamedResult } from '../state/files.ts';
import type { Action, Plan } from '../state/state.ts';
import { IMPORT_PROBLEMS } from './labels.ts';
import { canPrint, saveFile, type SaveOutcome } from './platform.ts';

const OUTCOMES: Readonly<Record<SaveOutcome, string>> = {
  saved: 'הקובץ נשמר.',
  declined: 'השמירה בוטלה.',
  busy: 'בקשת שמירה קודמת עדיין פתוחה. נסו שוב בעוד רגע.',
  copied: 'ההורדה חסומה כאן, ולכן התוכן הועתק ללוח.',
  failed: 'לא הצלחנו לשמור את הקובץ. נסו מדפדפן אחר.',
};

interface SaveAndExportProps {
  readonly plan: Plan;
  /** Computed only when a file is asked for. */
  readonly results: () => readonly NamedResult[];
  readonly today: string;
  readonly remember: boolean;
  /** Returns false when the browser refuses to store anything. */
  readonly onRemember: (on: boolean) => boolean;
  readonly dispatch: (action: Action) => void;
}

export function SaveAndExport({ plan, results, today, remember, onRemember, dispatch }: SaveAndExportProps): JSX.Element {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const report = (text: string | null, problem: string | null = null): void => {
    setMessage(text);
    setError(problem);
  };
  const save = async (extension: 'csv' | 'json', text: string, type: string): Promise<void> => {
    const outcome = await saveFile(`business-estimate-${today}.${extension}`, text, type);
    if (outcome === 'failed') report(null, OUTCOMES.failed);
    else report(OUTCOMES[outcome]);
  };
  const open = async (file: File): Promise<void> => {
    if (file.size > MAX_IMPORT_BYTES) {
      report(null, `${IMPORT_PROBLEMS.too_large}.`);
      return;
    }
    // Reading fails when the file was moved or deleted after it was chosen.
    const text = await file.text().catch(() => null);
    const outcome = text === null ? ({ ok: false, problem: 'unreadable' } as const) : readFile(text);
    if (outcome.ok) {
      dispatch({ type: 'load', plan: outcome.plan });
      report('האומדן נטען מהקובץ, והסכומים חושבו מחדש.');
    } else {
      report(null, `${IMPORT_PROBLEMS[outcome.problem]}.`);
    }
  };

  const empty = plan.scenarios.every((scenario) => scenario.location === null);
  return (
    <section className="save" aria-labelledby="save-title" id="save">
      <div className="section-head">
        <h2 id="save-title">שמירה וייצוא</h2>
        <p>החישוב והקבצים נוצרים בדפדפן שלכם. הסכומים והמיקום שהזנתם אינם נשלחים לשרת, למעט כתובת שביקשתם לאתר.</p>
      </div>
      <div className="save-actions">
        <button type="button" className="button" disabled={empty} onClick={() => void save('csv', toCsv(results()), 'text/csv;charset=utf-8')}>
          הורדת CSV
        </button>
        <button type="button" className="button" disabled={empty} onClick={() => void save('json', toJson(plan, results(), new Date()), 'application/json')}>
          הורדת JSON
        </button>
        {canPrint && (
          <button
            type="button"
            className="button"
            disabled={empty}
            onClick={() => {
              window.print();
            }}
          >
            הדפסה
          </button>
        )}
        <button type="button" className="button" onClick={() => picker.current?.click()}>
          פתיחת קובץ JSON
        </button>
        <input
          ref={picker}
          type="file"
          accept=".json,application/json"
          className="visually-hidden"
          tabIndex={-1}
          aria-label="קובץ JSON שיוצא מכאן"
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            // Clearing the field lets the same file be chosen again.
            if (file) void open(file).finally(() => { input.value = ''; });
          }}
        />
        <button
          type="button"
          className="button"
          onClick={() => {
            dispatch({ type: 'start_over' });
            report(null);
          }}
        >
          התחלה מחדש
        </button>
      </div>
      <p role="status" className="field-hint">
        {message}
      </p>
      {error !== null && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <label className="checkbox" htmlFor="remember">
        <input
          id="remember"
          type="checkbox"
          checked={remember}
          onChange={(event) => {
            const on = event.currentTarget.checked;
            if (!onRemember(on)) report(null, 'הדפדפן חוסם שמירה מקומית.');
            else report(on ? 'מעכשיו האומדן נשמר בדפדפן הזה.' : 'האומדן נמחק מהדפדפן.');
          }}
        />
        לזכור את האומדן בדפדפן הזה, כולל המיקום המדויק. כבוי כברירת מחדל.
      </label>
    </section>
  );
}
