/**
 * לוחץ על קובץ ההפעלה כמו שלוחצים עליו בפעם הראשונה, ובודק שהרכיבים יורדים ושהמסך עולה.
 * רץ ב-GitHub Actions על Windows ועל Mac: node test/start-file.js
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const home = mkdtempSync(path.join(tmpdir(), 'jarvis-start-'));

/** @returns כל מה שהופיע בחלון עד שהמסך עלה, והזמן שזה לקח */
async function startAndStop() {
  const env = { ...process.env, JARVIS_HOME: home, NODE_OPTIONS: `--import=${new URL('./fixtures/offline.mjs', import.meta.url)}` };
  const [command, args] = isWindows ? ['cmd.exe', ['/d', '/c', 'start-windows.bat']] : ['./start-mac.command', []];
  const startedAt = Date.now();
  const child = spawn(command, args, { cwd: root, env, detached: !isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`לא עלה בזמן:\n${output}`)), 5 * 60_000);
      const read = (chunk) => {
        output += chunk;
        const found = output.match(/Jarvis is running: (\S+)/);
        if (found) {
          clearTimeout(timer);
          resolve(found[1]);
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('error', reject);
      child.on('exit', (code) => reject(new Error(`נסגר עם קוד ${code}:\n${output}`)));
    });
    const page = await fetch(url);
    assert.equal(page.status, 200);
    const cookie = page.headers.get('set-cookie').split(';')[0];
    assert.match(await page.text(), /<html lang="he" dir="rtl"/);
    const state = await fetch(`${url}/api/state`, { headers: { cookie } });
    assert.equal(state.status, 200);
    assert.equal((await fetch(`${url}/vendor/hands/vision_bundle.mjs`)).status, 200);
    return { output, seconds: Math.round((Date.now() - startedAt) / 1_000) };
  } finally {
    child.removeAllListeners('exit');
    if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
    else process.kill(-child.pid);
  }
}

assert.ok(!existsSync(path.join(root, 'node_modules')), 'הבדיקה הזו רצה על עותק נקי, בלי node_modules');
const first = await startAndStop();
assert.match(first.output, /Downloading the components/);
await new Promise((resolve) => setTimeout(resolve, 1_500));
const second = await startAndStop();
assert.doesNotMatch(second.output, /Downloading the components/);
rmSync(home, { recursive: true, force: true });
console.log(`עלה בפעם הראשונה אחרי ${first.seconds} שניות, ובפעם השנייה אחרי ${second.seconds}.`);
process.exit(0);
