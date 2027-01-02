/**
 * לוחץ על קובץ ההפעלה כמו שלוחצים עליו בפעם הראשונה, ובודק שהרכיבים יורדים, שהחלון של התוכנה עולה, ושהיא נסגרת איתו.
 * רץ ב-GitHub Actions על Windows ועל Mac: node test/start-file.js
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { askRunning } from '../server/running.js';
import { OFFLINE, URL_OPEN, checkOpen, isWindows, killWindow, readLog, root, run, waitUntil } from './start-and-stop.js';

const home = mkdtempSync(path.join(tmpdir(), 'jarvis-start-'));
const options = { cwd: root, env: { ...process.env, JARVIS_HOME: home, NODE_OPTIONS: OFFLINE } };
const start = async (...args) => {
  const result = await run(isWindows ? ['cmd.exe', ['/d', '/c', 'start-windows.bat', ...args]] : ['./start-mac.command', args], options);
  assert.equal(result.code, 0, result.output + readLog(home));
  return result;
};

assert.ok(!existsSync(path.join(root, 'node_modules')), 'הבדיקה הזו רצה על עותק נקי, בלי node_modules');

// הפעלה ראשונה. חלון הפקודות נסגר לבד, והתוכנה ממשיכה לפעול.
const first = await start();
assert.match(first.output, /Downloading the components[^]*Jarvis is running/);
const { window } = await checkOpen();

// לחיצה נוספת על הסמל מעלה את החלון שכבר פתוח.
await askRunning(URL_OPEN, 'hide');
const second = await start('min');
assert.doesNotMatch(second.output, /Downloading the components/);
await checkOpen();

// החלון נסגר: שום דבר לא נשאר פועל ברקע.
killWindow(home);
await waitUntil('closed');
const third = await start('min');
await checkOpen();
await start('close');
await waitUntil('closed', 1);

rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
console.log(`החלון (${window.browser}) עלה בפעם הראשונה אחרי ${first.seconds} שניות, ובהפעלה רגילה אחרי ${third.seconds}.`);
process.exit(0);
