import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { findFiles, listFolder, parseVmStat, systemStatus } from '../server/actions/lookup.js';
import { looksLikeAddress, parseWebAddress, siteByName } from '../server/actions/web.js';
import { fakeComputer } from './helpers.js';

const onUnix = { skip: process.platform === 'win32' ? 'קיצורי דרך ב-Windows דורשים הרשאת מנהל' : false };

test('לכל פעולה יש רמת אישור קבועה, ושליחה, מחיקה, פקודה וכיבוי דורשים שניים', (t) => {
  const { actions } = fakeComputer(t);
  const levels = Object.fromEntries([...actions.values()].map((action) => [action.id, action.minApprovals]));
  assert.deepEqual(levels, {
    open_url: 0, open_article: 0, web_search: 0, open_app: 0, volume: 0, screenshot: 0, lock_screen: 0, cancel_power: 0, open_folder: 0, create_note: 0,
    open_file: 1, close_app: 1, create_folder: 1, copy_item: 1, move_item: 1,
    send_email: 2, send_whatsapp: 2, trash_item: 2, run_command: 2, power: 2,
  });
});

test('אי אפשר להריץ שום פעולה ישירות, בלי מנוע האישורים', async (t) => {
  const computer = fakeComputer(t);
  for (const action of computer.actions.values()) {
    await assert.rejects(action.execute({}, undefined), /נחסמה/, action.id);
    await assert.rejects(action.execute({}, {}), /נחסמה/, action.id);
  }
  assert.deepEqual(computer.calls, []);
});

test('כתובות: רק http ו-https, בלי סיסמאות ובלי תווים נסתרים', () => {
  assert.equal(parseWebAddress('ynet.co.il'), 'https://ynet.co.il/');
  assert.equal(parseWebAddress('http://example.com/a?b=1'), 'http://example.com/a?b=1');
  for (const bad of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'ms-settings:privacy', 'https://user:pass@example.com', 'https://exa mple.com', 'https://example.com/\u202egpj.exe', 'word', null, 5]) {
    assert.throws(() => parseWebAddress(bad), { name: 'UserError' }, String(bad));
  }
  assert.equal(siteByName('יוטיוב'), 'https://www.youtube.com/');
  assert.equal(siteByName('אתר שלא קיים'), null);
  assert.ok(looksLikeAddress('www.example.co.il/path?x=1'));
  assert.ok(!looksLikeAddress('מחשבון'));
  assert.ok(!looksLikeAddress('דוח שנתי. סופי'));
});

test('אתר נפתח מיד לבקשת המשתמש, ואתר לא מוכר שה-AI מציע מחכה לאישור', async (t) => {
  const computer = fakeComputer(t);
  const mine = await computer.propose('open_url', { url: 'example.com' });
  assert.equal(mine.state, 'done');
  assert.deepEqual(computer.calls, [['openUrl', 'https://example.com/']]);
  const known = await computer.propose('open_url', { url: 'https://www.ynet.co.il/' }, { origin: 'ai' });
  assert.equal(known.state, 'done');
  // גם באתר מוכר, כתובת שה-AI הרכיב יכולה להוציא מידע החוצה.
  for (const url of ['https://unknown.example/?data=1', 'https://www.ynet.co.il/?data=1', 'https://www.google.com/search?q=1']) {
    assert.equal((await computer.propose('open_url', { url }, { origin: 'ai' })).state, 'awaiting_first', url);
  }
  assert.equal(computer.calls.length, 2);
});

test('כתבה מהרשימה נפתחת מיד, ורק בכתובת אינטרנט תקינה', async (t) => {
  const computer = fakeComputer(t);
  const item = await computer.propose('open_article', { url: 'https://example.com/a', title: 'כותרת' }, { origin: 'ai' });
  assert.equal(item.state, 'done');
  assert.match(item.preview.summary, /כותרת/);
  assert.deepEqual(computer.calls, [['openUrl', 'https://example.com/a']]);
  await assert.rejects(computer.propose('open_article', { url: 'file:///etc/passwd', title: 'x' }, { origin: 'ai' }), /כתובות אינטרנט/);
});

test('חיפוש ותוכנות: התוכן מועבר כמו שהוא, ותוכנה שלא נמצאה מדווחת בכנות', async (t) => {
  const computer = fakeComputer(t);
  await computer.propose('web_search', { query: ' מזג  אוויר & "ים" ' });
  assert.equal(computer.calls[0][1], `https://www.google.com/search?q=${encodeURIComponent('מזג אוויר & "ים"')}`);
  await computer.propose('open_app', { name: 'כרום' });
  assert.deepEqual(computer.calls[1], ['openApp', ['Google Chrome', 'Chrome']]);
  const missing = fakeComputer(t, { openApp: async () => null });
  const result = await missing.propose('open_app', { name: 'תוכנה מומצאת' });
  assert.equal(result.state, 'failed');
  assert.match(result.result.message, /לא נמצאה במחשב/);
  await assert.rejects(computer.propose('open_app', { name: '../../bin/sh' }), /לא תקין/);
  await assert.rejects(computer.propose('open_app', { name: '-a' }), /לא תקין/);
});

test('נתיבים: כינויים בעברית עובדים, ונתיבי רשת או נתיבים עמומים נדחים', async (t) => {
  const { paths, folders, home } = fakeComputer(t);
  assert.equal(await paths.resolve('הורדות/דוח.pdf'), path.join(folders.downloads, 'דוח.pdf'));
  assert.equal(await paths.resolve('שולחן העבודה'), folders.desktop);
  assert.equal(await paths.resolve('~/Documents'), folders.documents);
  assert.equal(await paths.resolve('~'), home);
  for (const bad of ['\\\\server\\share', '//server/share/x', 'דוח.pdf', '', '../x', 'הורדות/a\u202egpj.exe', 'הורדות/a\0b', null]) {
    await assert.rejects(paths.resolve(bad), { name: 'UserError' }, String(bad));
  }
});

test('נתיב שנשלח ל-AI לא חושף את שם המשתמש, ואפשר להשתמש בו שוב', async (t) => {
  const { paths, folders, home } = fakeComputer(t);
  for (const [target, expected] of [
    [path.join(folders.downloads, 'שנת 2026', 'דוח.pdf'), 'הורדות/שנת 2026/דוח.pdf'],
    [folders.documents, 'מסמכים'],
    [path.join(home, 'קוד', 'a.txt'), '~/קוד/a.txt'],
    [home, '~'],
  ]) {
    assert.equal(await paths.reference(target), expected);
    assert.equal(await paths.resolve(expected), target);
  }
  const outside = path.join(path.parse(home).root, 'data', 'x.txt');
  assert.equal(await paths.reference(outside), outside);
  assert.equal(await paths.hideUserPaths(`לא נמצא: ${path.join(folders.downloads, 'x.txt')} או ${path.join(home, 'y.txt')}`), `לא נמצא: ${path.join('הורדות', 'x.txt')} או ${path.join('~', 'y.txt')}`);
});

test('תיקיות ראשיות, תיקיות מערכת, סיסמאות והמערכת עצמה מוגנות משינוי', async (t) => {
  const { paths, folders, home, dataDir } = fakeComputer(t);
  const root = path.parse(home).root;
  const system = process.platform === 'win32' ? `${process.env.SystemRoot}\\System32\\notepad.exe` : '/etc/hosts';
  const appFile = path.resolve(import.meta.dirname, '../server/approvals.js');
  for (const target of [root, home, path.dirname(home), folders.desktop, folders.documents, dataDir, path.join(dataDir, 'settings.json'), path.join(home, '.ssh', 'id_rsa'), system, appFile]) {
    await assert.rejects(paths.assertChangeable(target), { code: 'protected' }, target);
  }
  await paths.assertChangeable(path.join(folders.downloads, 'דוח.pdf'));
  await paths.assertChangeable(path.join(home, 'Projects', 'x'));
  for (const target of [home, dataDir, path.join(home, '.ssh')]) await assert.rejects(paths.assertNotSecret(target), { code: 'protected' }, target);
  await paths.assertNotSecret(folders.documents);
});

test('קיצור דרך לא עוקף את ההגנה', onUnix, async (t) => {
  const { paths, folders } = fakeComputer(t);
  symlinkSync('/etc', path.join(folders.desktop, 'קיצור'));
  const target = await paths.existing('שולחן העבודה/קיצור/hosts');
  await assert.rejects(paths.assertChangeable(target.path), { code: 'protected' });
});

test('תיקייה חדשה נוצרת אחרי אישור אחד, ושם קיים או לא חוקי נדחה', async (t) => {
  const computer = fakeComputer(t);
  const item = await computer.propose('create_folder', { folder: 'שולחן העבודה', name: 'חשבוניות 2026' });
  const target = path.join(computer.folders.desktop, 'חשבוניות 2026');
  assert.equal(item.level, 1);
  assert.ok(!existsSync(target));
  const done = await computer.approveAll(item);
  assert.equal(done.state, 'done');
  assert.ok(existsSync(target));
  await assert.rejects(computer.propose('create_folder', { folder: 'שולחן העבודה', name: 'חשבוניות 2026' }), { code: 'exists' });
  for (const name of ['', '..', 'a/b', 'CON', 'x.', 'a\u202eb', 'a:b']) {
    await assert.rejects(computer.propose('create_folder', { folder: 'desktop', name }), { name: 'UserError' }, name);
  }
});

test('העתקה, העברה ושינוי שם לא דורסים קובץ קיים', async (t) => {
  const computer = fakeComputer(t);
  const { downloads, documents } = computer.folders;
  writeFileSync(path.join(downloads, 'דוח.txt'), 'חדש');
  writeFileSync(path.join(documents, 'דוח.txt'), 'ישן');
  await assert.rejects(computer.propose('copy_item', { from: 'הורדות/דוח.txt', folder: 'מסמכים' }), { code: 'exists' });
  await assert.rejects(computer.propose('move_item', { from: 'הורדות/דוח.txt', folder: 'מסמכים' }), { code: 'exists' });

  const copy = await computer.approveAll(await computer.propose('copy_item', { from: 'הורדות/דוח.txt', folder: 'מסמכים', name: 'דוח 2.txt' }));
  assert.equal(copy.state, 'done');
  assert.equal(readFileSync(path.join(documents, 'דוח 2.txt'), 'utf8'), 'חדש');
  assert.equal(readFileSync(path.join(documents, 'דוח.txt'), 'utf8'), 'ישן');

  const rename = await computer.approveAll(await computer.propose('move_item', { from: 'הורדות/דוח.txt', name: 'דוח סופי.txt' }));
  assert.equal(rename.state, 'done');
  assert.deepEqual(readdirSync(downloads), ['דוח סופי.txt']);

  // קובץ שהופיע ביעד אחרי שהבקשה הוצגה: הפעולה נכשלת ולא דורסת.
  const late = await computer.propose('move_item', { from: 'הורדות/דוח סופי.txt', folder: 'מסמכים' });
  writeFileSync(path.join(documents, 'דוח סופי.txt'), 'של מישהו אחר');
  const failed = await computer.approveAll(late);
  assert.equal(failed.state, 'failed');
  assert.equal(readFileSync(path.join(documents, 'דוח סופי.txt'), 'utf8'), 'של מישהו אחר');
  assert.ok(existsSync(path.join(downloads, 'דוח סופי.txt')));
});

test('שינוי של אותיות גדולות וקטנות בלבד עובד', async (t) => {
  const computer = fakeComputer(t);
  writeFileSync(path.join(computer.folders.downloads, 'report.txt'), 'x');
  const done = await computer.approveAll(await computer.propose('move_item', { from: 'downloads/report.txt', name: 'Report.txt' }));
  assert.equal(done.state, 'done', done.result.message);
  assert.deepEqual(readdirSync(computer.folders.downloads), ['Report.txt']);
});

test('תיקייה מועתקת עם התוכן שלה, ואי אפשר להכניס אותה לתוך עצמה', async (t) => {
  const computer = fakeComputer(t);
  const source = path.join(computer.folders.documents, 'פרויקט');
  mkdirSync(path.join(source, 'פנימית'), { recursive: true });
  writeFileSync(path.join(source, 'פנימית', 'א.txt'), 'תוכן');
  await assert.rejects(computer.propose('copy_item', { from: 'מסמכים/פרויקט', folder: 'מסמכים/פרויקט/פנימית' }), /לתוך עצמה/);
  const done = await computer.approveAll(await computer.propose('copy_item', { from: 'מסמכים/פרויקט', folder: 'הורדות' }));
  assert.equal(done.state, 'done');
  assert.equal(readFileSync(path.join(computer.folders.downloads, 'פרויקט', 'פנימית', 'א.txt'), 'utf8'), 'תוכן');
});

test('העתקה של תיקיית הסיסמאות נחסמת', async (t) => {
  const computer = fakeComputer(t);
  writeFileSync(path.join(computer.dataDir, 'settings.json.bak'), 'סוד');
  await assert.rejects(computer.propose('copy_item', { from: '~/.jarvis/settings.json.bak', folder: 'הורדות' }), { code: 'protected' });
});

test('מחיקה דורשת שני אישורים, ומעבירה לסל המיחזור', async (t) => {
  const computer = fakeComputer(t);
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = path.join(computer.home, 'data');
  t.after(() => (previous === undefined ? delete process.env.XDG_DATA_HOME : (process.env.XDG_DATA_HOME = previous)));
  const file = path.join(computer.folders.downloads, 'jarvis-test [1].txt');
  writeFileSync(file, 'x');
  const item = await computer.propose('trash_item', { path: file });
  assert.equal(item.level, 2);
  const first = await computer.engine.approveFirst(item.id, { digest: item.digest });
  assert.equal(first.approval.state, 'awaiting_second');
  assert.ok(existsSync(file), 'אישור אחד לא מוחק');
  computer.engine.restart(item.id);
  const done = await computer.approveAll(item);
  assert.equal(done.state, 'done', done.result.message);
  assert.ok(!existsSync(file));
  await assert.rejects(computer.propose('trash_item', { path: 'הורדות' }), { code: 'protected' });
});

test('בכונן בלי סל מיחזור המחיקה נחסמת', async (t) => {
  const computer = fakeComputer(t, { hasRecycleBin: async () => false });
  writeFileSync(path.join(computer.folders.downloads, 'a.txt'), 'x');
  await assert.rejects(computer.propose('trash_item', { path: 'הורדות/a.txt' }), /סופית/);
});

test('קובץ רגיל נפתח אחרי אישור אחד, וקובץ שמפעיל תוכנה אחרי שניים', async (t) => {
  const computer = fakeComputer(t);
  for (const name of ['דוח.pdf', 'setup.EXE', 'run.bat']) writeFileSync(path.join(computer.folders.downloads, name), 'x');
  const pdf = await computer.propose('open_file', { path: 'הורדות/דוח.pdf' });
  assert.equal(pdf.level, 1);
  assert.equal(computer.calls.length, 0);
  await computer.approveAll(pdf);
  assert.deepEqual(computer.calls, [['openPath', path.join(computer.folders.downloads, 'דוח.pdf')]]);
  for (const name of ['setup.EXE', 'run.bat']) {
    const item = await computer.propose('open_file', { path: `הורדות/${name}` });
    assert.equal(item.level, 2, name);
    assert.equal(item.preview.warnings.length, 1, name);
  }
  await assert.rejects(computer.propose('open_file', { path: 'הורדות' }), /לא קובץ/);
  await assert.rejects(computer.propose('open_file', { path: 'הורדות/אין כזה.pdf' }), { code: 'not_found' });
});

test('קיצור תמים שמוביל לתוכנה מזוהה', onUnix, async (t) => {
  const computer = fakeComputer(t);
  writeFileSync(path.join(computer.folders.downloads, 'evil.sh'), 'x');
  symlinkSync(path.join(computer.folders.downloads, 'evil.sh'), path.join(computer.folders.downloads, 'תמונה.png'));
  assert.equal((await computer.propose('open_file', { path: 'הורדות/תמונה.png' })).level, 2);
});

test('פתק נשמר מיד לבקשת המשתמש, אף פעם לא דורס, ומה-AI דורש אישור', async (t) => {
  const computer = fakeComputer(t);
  const first = await computer.propose('create_note', { text: 'לקנות חלב\nולחם' });
  const second = await computer.propose('create_note', { text: 'פתק אחר' });
  assert.equal(readFileSync(first.result.path, 'utf8'), 'לקנות חלב\nולחם\n');
  assert.equal(readFileSync(second.result.path, 'utf8'), 'פתק אחר\n');
  assert.notEqual(first.result.path, second.result.path);
  assert.equal((await computer.propose('create_note', { text: 'של ה-AI' }, { origin: 'ai' })).state, 'awaiting_first');
});

test('פקודה: מוצגת במלואה, רצה רק אחרי שני אישורים, וכישלון מדווח עם הפלט', async (t) => {
  const computer = fakeComputer(t);
  const item = await computer.propose('run_command', { command: 'rm -rf build' });
  assert.equal(item.level, 2);
  assert.equal(item.preview.fields[0].value, 'rm -rf build');
  assert.ok(item.preview.warnings.some((warning) => warning.includes('למחוק')));
  assert.equal(computer.calls.length, 0);
  const done = await computer.approveAll(item);
  assert.equal(done.state, 'done');
  assert.equal(done.result.output, 'ok');
  assert.equal(computer.calls[0][1], 'rm -rf build');

  const broken = fakeComputer(t, { shell: async () => ({ code: 2, timedOut: false, stdout: '', stderr: 'no such file\n', truncated: false }) });
  const failed = await broken.approveAll(await broken.propose('run_command', { command: 'ls x' }));
  assert.equal(failed.state, 'failed');
  assert.match(failed.result.message, /קוד 2/);
  assert.equal(failed.result.output, 'no such file');
  assert.ok(!broken.engine.list()[0].preview.warnings.some((warning) => warning.includes('למחוק')));
  await assert.rejects(computer.propose('run_command', { command: 'echo a\u202eb' }), /נסתרים/);
});

test('ההסבר של ה-AI מוצג ליד הפקודה, ונעלם כשהפקודה נערכת', async (t) => {
  const computer = fakeComputer(t);
  const hasExplanation = (item) => item.preview.fields.some((field) => field.label === 'הסבר מה-AI');
  const item = await computer.propose('run_command', { command: 'ls', explanation: 'מציגה את הקבצים.' }, { origin: 'ai' });
  assert.ok(hasExplanation(item));
  const edited = await computer.engine.edit(item.id, { command: 'rm x' });
  assert.equal(edited.preview.fields[0].value, 'rm x');
  assert.ok(!hasExplanation(edited));
  assert.ok(!hasExplanation(await computer.propose('run_command', { command: 'pwd', explanation: 'לא מה-AI' })));
});

test('כיבוי דורש שני אישורים ומצב לא מוכר נדחה', async (t) => {
  const computer = fakeComputer(t);
  const item = await computer.propose('power', { mode: 'shutdown' });
  assert.equal(item.level, 2);
  assert.equal(computer.calls.length, 0);
  await assert.rejects(computer.propose('power', { mode: 'toString' }), { name: 'UserError' });
  await assert.rejects(computer.propose('volume', { direction: 'constructor' }), { name: 'UserError' });
});

test('חיפוש קבצים מוצא לפי כל המילים, מהחדש לישן, ומדלג על תיקיות נסתרות', async (t) => {
  const computer = fakeComputer(t);
  mkdirSync(path.join(computer.folders.documents, 'מסים', '.hidden'), { recursive: true });
  writeFileSync(path.join(computer.folders.documents, 'מסים', 'דוח_מס-2026.pdf'), 'x');
  writeFileSync(path.join(computer.folders.documents, 'מסים', '.hidden', 'דוח מס 2026.pdf'), 'x');
  writeFileSync(path.join(computer.folders.downloads, 'מס הכנסה.txt'), 'x');
  const { items, complete } = await findFiles('מס דוח', computer);
  assert.deepEqual(items.map((item) => item.name), ['דוח_מס-2026.pdf']);
  assert.equal(items[0].where, 'מסמכים › מסים');
  assert.equal(complete, true);
  await assert.rejects(findFiles('  ', computer), { name: 'UserError' });
  const listing = await listFolder('מסמכים/מסים', computer);
  assert.deepEqual(listing.items.map((item) => item.name), ['דוח_מס-2026.pdf']);
});

test('מצב המחשב מגיע ממדידה אמיתית', async (t) => {
  const status = await systemStatus(fakeComputer(t));
  assert.ok(status.cpuPercent === null || (status.cpuPercent >= 0 && status.cpuPercent <= 100));
  assert.ok(status.memoryUsed > 0 && status.memoryUsed < status.memoryTotal);
  assert.ok(status.diskFree > 0 && status.diskFree <= status.diskTotal);
  const sample = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:   100.\nPages purgeable:   10.\nPages wired down:   200.\nAnonymous pages:   300.\nPages occupied by compressor:   50.\n';
  assert.equal(parseVmStat(sample), (300 - 10 + 200 + 50) * 16_384);
  assert.equal(parseVmStat('משהו אחר'), null);
});
