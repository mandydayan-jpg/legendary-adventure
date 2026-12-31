import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * המידע האישי נשמר בתיקיית הבית ולא בתוך תיקיית הפרויקט,
 * כדי שלא יעלה בטעות ל-GitHub יחד עם הקוד.
 */
export function dataDirectory(env = process.env) {
  return env.JARVIS_HOME ? path.resolve(env.JARVIS_HOME) : path.join(homedir(), '.jarvis');
}

export function ensurePrivateDirectory(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') chmodSync(dir, 0o700);
  return dir;
}

/** ב-Windows אנטי-וירוס יכול להחזיק קובץ לרגע, ואז ההחלפה נכשלת. לכן מנסים שוב לפני שמדווחים על תקלה. */
function replaceFile(from, to) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt === 10) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 10);
    }
  }
}

/** קובץ JSON עם כתיבה אטומית: או שהכול נשמר, או שהקובץ הקודם נשאר. */
export class JsonStore {
  #file;
  #defaults;
  #value;

  constructor(file, defaults) {
    this.#file = file;
    this.#defaults = defaults;
    this.#value = this.#read();
  }

  #read() {
    if (!existsSync(this.#file)) return structuredClone(this.#defaults);
    try {
      return JSON.parse(readFileSync(this.#file, 'utf8'));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      // קובץ פגום נשמר בצד ולא נמחק, כדי שאפשר יהיה לשחזר ממנו.
      renameSync(this.#file, `${this.#file}.corrupt-${Date.now()}`);
      return structuredClone(this.#defaults);
    }
  }

  get() {
    return structuredClone(this.#value);
  }

  set(next) {
    const temp = `${this.#file}.${process.pid}.tmp`;
    try {
      writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      replaceFile(temp, this.#file);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
    this.#value = structuredClone(next);
  }
}
