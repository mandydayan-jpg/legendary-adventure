import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPlatform, launch, runProcess } from '../server/actions/platform.js';
import { tempDir } from './helpers.js';

// הבדיקות כאן רצות על מערכת ההפעלה האמיתית, ולכן התוצאה שלהן תקפה רק למערכת שבה הן רצו.
const platform = createPlatform();
const isWindows = process.platform === 'win32';
const node = process.execPath;

test('תוכנה מקבלת ארגומנטים בדיוק כמו שהם, בלי מעטפת באמצע', async () => {
  const tricky = ['שלום עולם', 'a"b', "c'd", '$(whoami)', '%PATH%', '; rm -rf /', '`id`', '& calc'];
  const result = await runProcess(node, ['-e', 'console.log(JSON.stringify(process.argv.slice(1)))', ...tricky]);
  assert.deepEqual(JSON.parse(result.stdout), tricky);
});

test('תוכנה שנתקעת נעצרת, וגם התהליכים שהיא פתחה', async () => {
  const started = Date.now();
  const result = await runProcess(node, ['-e', 'require("child_process").spawn(process.execPath,["-e","setTimeout(()=>{},60000)"],{stdio:"inherit"});setTimeout(()=>{},60000)'], { timeoutMs: 700 });
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - started < 15_000);
});

test('פלט ארוך מקוצר ומסומן', async () => {
  const result = await runProcess(node, ['-e', 'process.stdout.write("x".repeat(500000))'], { maxOutput: 1_000 });
  assert.equal(result.truncated, true);
});

test('כישלון מיידי של תוכנה מדווח', async () => {
  await assert.rejects(launch(node, ['-e', 'process.exit(2)']), /קוד 2/);
  await assert.rejects(launch('jarvis-no-such-program'), { code: 'ENOENT' });
});

test('תיקיות המשתמש נמצאות באמת במחשב', async () => {
  const folders = await platform.knownFolders();
  for (const folder of Object.values(folders)) assert.ok(path.isAbsolute(folder) && existsSync(folder), folder);
  if (isWindows || process.platform === 'darwin') assert.ok(folders.desktop && folders.documents && folders.downloads);
});

test('פקודה: עברית יוצאת תקינה, וקוד שגיאה מדווח', async () => {
  const hebrew = await platform.shell(isWindows ? "Write-Output 'שלום עולם'" : "echo 'שלום עולם'", { cwd: homedir() });
  assert.equal(hebrew.stdout.trim(), 'שלום עולם');
  assert.equal(hebrew.code, 0, hebrew.stderr);
  const failed = await platform.shell(isWindows ? "Get-Item 'C:\\jarvis-no-such-file'" : 'ls /jarvis-no-such-file');
  assert.notEqual(failed.code, 0);
  assert.match(failed.stderr, /jarvis-no-such-file/);
  assert.doesNotMatch(failed.stderr, /CLIXML/);
});

test('תוכנה שלא קיימת לא נפתחת ולא נסגרת', { skip: isWindows || process.platform === 'darwin' ? false : 'נבדק ב-Windows וב-Mac' }, async () => {
  assert.equal(await platform.openApp(["jarvis no such app '; exit 0 #"]), null);
  assert.equal(await platform.closeApp(['jarvis no such app']), 'not_running');
});

test('Windows: סל מיחזור, מקשי שמע וצילום מסך', { skip: isWindows ? false : 'רק ב-Windows' }, async (t) => {
  const dir = realpathSync.native(tempDir(t));
  const odd = path.join(dir, "שם עם 'גרש' ו-$env");
  mkdirSync(odd);
  writeFileSync(path.join(odd, 'a.txt'), 'x');
  assert.equal(await platform.hasRecycleBin(path.join(odd, 'a.txt')), true);
  await platform.volume('mute');
  await platform.volume('mute');
  const file = path.join(odd, 'screen.png');
  await platform.screenshot(file);
  assert.ok(existsSync(file));
});
