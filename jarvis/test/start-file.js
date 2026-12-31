/**
 * לוחץ על קובץ ההפעלה כמו שלוחצים עליו בפעם הראשונה, ובודק שהרכיבים יורדים ושהמסך עולה.
 * רץ ב-GitHub Actions על Windows ועל Mac: node test/start-file.js
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OFFLINE, isWindows, root, startAndStop } from './start-and-stop.js';

const home = mkdtempSync(path.join(tmpdir(), 'jarvis-start-'));
const options = { cwd: root, env: { ...process.env, JARVIS_HOME: home, NODE_OPTIONS: OFFLINE } };
const start = () => startAndStop(isWindows ? ['cmd.exe', ['/d', '/c', 'start-windows.bat']] : ['./start-mac.command', []], options);

assert.ok(!existsSync(path.join(root, 'node_modules')), 'הבדיקה הזו רצה על עותק נקי, בלי node_modules');
const first = await start();
assert.match(first.output, /Downloading the components/);
const second = await start();
assert.doesNotMatch(second.output, /Downloading the components/);
rmSync(home, { recursive: true, force: true });
console.log(`עלה בפעם הראשונה אחרי ${first.seconds} שניות, ובפעם השנייה אחרי ${second.seconds}.`);
process.exit(0);
