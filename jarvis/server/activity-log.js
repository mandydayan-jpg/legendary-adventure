import { appendFileSync, existsSync, readFileSync, renameSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const MAX_FILE_BYTES = 2_000_000;
const KEEP_IN_MEMORY = 200;

/** יומן מקומי של כל מה שהמערכת עשתה: מה בוצע, מתי ומה הייתה התוצאה. */
export class ActivityLog {
  #file;
  #entries = [];
  #onEntry;

  constructor(file, { onEntry = () => {} } = {}) {
    this.#file = file;
    this.#onEntry = onEntry;
    this.#load();
  }

  #load() {
    if (!existsSync(this.#file)) return;
    const content = readFileSync(this.#file, 'utf8');
    if (content && !content.endsWith('\n')) appendFileSync(this.#file, '\n'); // סוגר שורה קטועה, כדי שהבאה לא תידבק אליה
    const lines = content.split('\n').filter(Boolean).slice(-KEEP_IN_MEMORY);
    for (const line of lines) {
      try {
        this.#entries.push(JSON.parse(line));
      } catch {
        // שורה שנקטעה באמצע כתיבה (למשל בהפסקת חשמל) לא מפילה את היומן.
      }
    }
  }

  add({ title, status, detail = '' }) {
    const entry = { id: randomUUID(), at: new Date().toISOString(), title, status, detail };
    if (existsSync(this.#file) && statSync(this.#file).size > MAX_FILE_BYTES) {
      renameSync(this.#file, `${this.#file}.1`);
    }
    appendFileSync(this.#file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    this.#entries.push(entry);
    if (this.#entries.length > KEEP_IN_MEMORY) this.#entries.shift();
    this.#onEntry(entry);
    return entry;
  }

  recent(limit = 50) {
    return this.#entries.slice(-limit).reverse();
  }
}
