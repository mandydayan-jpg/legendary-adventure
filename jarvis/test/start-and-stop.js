/** עזר לבדיקות שמפעילות את התוכנה עצמה: start-file.js ו-install-file.js. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ping } from '../server/running.js';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const isWindows = process.platform === 'win32';
export const URL_OPEN = 'http://127.0.0.1:4777';

/** אפשרות ל-Node שחוסמת את הפנייה לאתרי החדשות והשווקים, ומדפיסה איזה Node רץ. */
export const OFFLINE = `--import=${new URL('./fixtures/offline.mjs', import.meta.url)}`;

/**
 * מריץ קובץ כמו בלחיצה כפולה, עד שחלון הפקודות נסגר.
 * @param until ביטוי שאחריו סוגרים את החלון, כשהוא מחכה למישהו שילחץ
 * @returns קוד היציאה, מה שהופיע בחלון, וכמה שניות עברו
 */
export async function run([command, args], options, { until = null } = {}) {
  const startedAt = Date.now();
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => (isWindows ? spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']) : child.kill());
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      if (until?.test(output)) stop();
    });
  }
  const timer = setTimeout(stop, 8 * 60_000);
  const code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
  clearTimeout(timer);
  return { code, output, seconds: Math.round((Date.now() - startedAt) / 1_000) };
}

/** מה שהתוכנה רשמה לעצמה בתיקיית הנתונים, כדי להבין למה הפעלה נכשלה. */
export function readLog(dataDir) {
  const file = path.join(dataDir, 'jarvis.log');
  return existsSync(file) ? `\n--- jarvis.log\n${readFileSync(file, 'utf8')}` : '';
}

/** המסך עלה בחלון של התוכנה, והוא עובד. @returns מצב המערכת */
export async function checkOpen() {
  const page = await fetch(URL_OPEN);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<html lang="he" dir="rtl"/);
  const response = await fetch(`${URL_OPEN}/api/state`, { headers: { cookie: page.headers.get('set-cookie').split(';')[0] } });
  assert.equal(response.status, 200);
  const state = await response.json();
  assert.ok(state.window, 'המסך נפתח בלשונית ולא בחלון של התוכנה');
  assert.equal((await fetch(`${URL_OPEN}/vendor/hands/vision_bundle.mjs`)).status, 200);
  return state;
}

/** מחכה שהתוכנה תעלה, או שלא יישאר ממנה כלום. */
export async function waitUntil(what, seconds = 60) {
  const end = Date.now() + seconds * 1_000;
  while (Boolean(await ping(4777)) !== (what === 'open')) {
    assert.ok(Date.now() < end, what === 'open' ? 'התוכנה לא עלתה' : 'התוכנה לא נסגרה');
    await sleep(250);
  }
}

/** סוגר את החלון בכוח, כאילו הדפדפן שמפעיל אותו קרס. */
export function killWindow(dataDir) {
  const profile = path.join(dataDir, 'window-');
  if (isWindows) spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like ('*' + $env:PROFILE_DIR + '*') -and $_.Name -match '^(chrome|msedge)' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"], { env: { ...process.env, PROFILE_DIR: profile } });
  else spawnSync('pkill', ['-f', '--', `--user-data-dir=${profile}`]);
}
