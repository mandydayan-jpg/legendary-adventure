import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { localIsoDate } from '../engine/dates.ts';
import { Plan, activeScenario, emptyPlan } from '../state/state.ts';
import { loadSaved } from '../state/storage.ts';
import { App } from './App.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { EXAMPLES, selectExample, warmUpSearch } from './places.ts';
import { readServerConfig, startWithState } from './platform.ts';
import './styles.css';

/** The plan as it is now. It outlives the page component, so a crash there does not lose it. */
let current: Plan | null = null;

function start(data: unknown): void {
  const container = document.getElementById('app');
  if (!container) throw new Error('The page has no #app element');
  const carried = Plan.safeParse(data);
  const saved = loadSaved();
  const [firstExample] = EXAMPLES;
  const example = emptyPlan(firstExample ? selectExample(firstExample) : null);
  const initial = carried.success ? carried.data : (saved ?? example);

  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary title="העמוד לא הוצג בגלל תקלה." advice="הנתונים שהזנתם עדיין כאן. אם ניסיון נוסף לא עוזר, טענו את העמוד מחדש.">
        <App
          startWith={() => current ?? initial}
          example={activeScenario(example).location}
          remembered={saved !== null}
          today={localIsoDate(new Date())}
          server={readServerConfig()}
          onPlan={(plan) => {
            current = plan;
          }}
        />
      </ErrorBoundary>
    </StrictMode>,
  );
  warmUpSearch();
}

startWithState(start, () => current);
