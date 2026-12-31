/** עזר לבדיקות שמפעילות קבצים אמיתיים: start-file.js ו-install-file.js. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const isWindows = process.platform === 'win32';

/** אפשרות ל-Node שחוסמת את הפנייה לאתרי החדשות והשווקים, ומדפיסה איזה Node רץ. */
export const OFFLINE = `--import=${new URL('./fixtures/offline.mjs', import.meta.url)}`;

/** פותח חלון ומחכה עד שמופיע בו הטקסט. */
export async function openUntil(pattern, [command, args], options) {
  const child = spawn(command, args, { ...options, detached: !isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  const opened = {
    output: '',
    async close() {
      if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
      else {
        try {
          process.kill(-child.pid);
        } catch (error) {
          if (!['ESRCH', 'EPERM'].includes(error.code)) throw error; // כבר נסגר לבד
        }
      }
      await exited;
    },
  };
  try {
    opened.match = await new Promise((resolve, reject) => {
      const fail = (reason) => reject(new Error(`${reason}:\n${opened.output}`));
      const read = (chunk) => {
        opened.output += chunk;
        const found = opened.output.match(pattern);
        if (found) resolve(found);
      };
      child.stdout.setEncoding('utf8').on('data', read);
      child.stderr.setEncoding('utf8').on('data', read);
      child.on('error', reject);
      child.on('close', (code) => fail(`נסגר עם קוד ${code}`));
      setTimeout(fail, 8 * 60_000, 'לא הופיע בזמן').unref();
    });
    return opened;
  } catch (error) {
    await opened.close();
    throw error;
  }
}

/**
 * מפעיל את המערכת, בודק שהמסך עולה, וסוגר.
 * @returns כל מה שהופיע בחלון עד שהמסך עלה, מצב המערכת, והזמן שזה לקח
 */
export async function startAndStop(command, options, whileOpen = () => {}) {
  const startedAt = Date.now();
  const opened = await openUntil(/Jarvis is running: (\S+)/, command, options);
  try {
    const seconds = Math.round((Date.now() - startedAt) / 1_000);
    const url = opened.match[1];
    const page = await fetch(url);
    assert.equal(page.status, 200);
    const cookie = page.headers.get('set-cookie').split(';')[0];
    assert.match(await page.text(), /<html lang="he" dir="rtl"/);
    const state = await fetch(`${url}/api/state`, { headers: { cookie } });
    assert.equal(state.status, 200);
    assert.equal((await fetch(`${url}/vendor/hands/vision_bundle.mjs`)).status, 200);
    await whileOpen();
    return { output: opened.output, state: await state.json(), seconds };
  } finally {
    await opened.close();
  }
}
