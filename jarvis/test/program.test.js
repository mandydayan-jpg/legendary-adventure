import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EventHub } from '../server/events.js';
import { Program } from '../server/program.js';
import { chooseBrowser, findBrowsers, forgetPermissions } from '../server/window.js';
import { fakeComputer, startTestServer, tempDir } from './helpers.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** חיבור של מסך אחד לערוץ העדכונים. */
function screen() {
  const listeners = [];
  return {
    text: '',
    ended: false,
    writeHead() {},
    write(chunk) { this.text += chunk; },
    end(chunk = '') {
      this.text += chunk;
      this.ended = true;
    },
    on: (type, listener) => listeners.push(listener),
    drop: () => listeners.forEach((listener) => listener()),
  };
}

/** חלון מדומה. calls רושם מה ביקשו ממנו. */
function fakeWindows() {
  const opened = [];
  const calls = [];
  const start = async ({ name, url }) => {
    const mine = {
      name, url, open: true, file: `/apps/${name}`, pid: 1_000 + opened.length, visible: true,
      isRunning: async () => mine.running ?? mine.open,
      isOpen: async () => mine.open,
      async hide() {
        calls.push('hide');
        const moved = mine.visible;
        mine.visible = false;
        return moved;
      },
      async show() {
        calls.push('show');
        mine.visible = true;
      },
      async close() {
        calls.push('close');
        mine.open = false;
      },
    };
    opened.push(mine);
    return mine;
  };
  return { opened, calls, start };
}

/** תוכנה עם חלון מדומה ושעון שמתקדם רק בבדיקה. */
async function setup(t, { browsers = { chrome: '/apps/chrome', edge: '/apps/edge' }, platform = {} } = {}) {
  const computer = fakeComputer(t, { name: 'win32', ...platform });
  const windows = fakeWindows();
  const told = [];
  const errors = [];
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const program = new Program({
    platform: computer.platform, dataDir: computer.dataDir, end: async (code) => told.push(`end ${code}`), report: (type) => told.push(type),
    logger: { error: (error) => errors.push(error.message) }, find: () => browsers, about: async () => ({ hebrewVoice: true, standard: 'chrome' }), start: windows.start,
  });
  const hub = new EventHub();
  t.after(() => hub.close());
  program.attach({ url: 'http://127.0.0.1:4777', hub, settings: computer.settings });
  const pass = async (seconds) => {
    for (let i = 0; i < seconds; i += 1) {
      t.mock.timers.tick(1_000);
      for (let j = 0; j < 5; j += 1) await settle();
    }
  };
  const connect = (id, place = program.info() ? 'window' : 'tab') => {
    const res = screen();
    hub.subscribe(res, { screen: id, own: program.owns(place) });
    return res;
  };
  await program.open();
  return { ...computer, program, windows, told, errors, hub, pass, connect };
}

test('בחירת הדפדפן: מה שנבחר בהגדרות, אחר כך זה שיש בו קול בעברית, ואז הדפדפן הרגיל', () => {
  const both = { chrome: 'c', edge: 'e' };
  assert.equal(chooseBrowser(both, { preferred: 'chrome', hebrewVoice: false, system: 'win32' }), 'chrome');
  assert.equal(chooseBrowser(both, { standard: 'chrome', hebrewVoice: false, system: 'win32' }), 'edge');
  assert.equal(chooseBrowser(both, { standard: 'edge', hebrewVoice: true, system: 'win32' }), 'edge');
  assert.equal(chooseBrowser(both, { hebrewVoice: true, system: 'win32' }), 'chrome');
  assert.equal(chooseBrowser(both, { system: 'darwin' }), 'chrome');
  assert.equal(chooseBrowser({ edge: 'e' }, { preferred: 'chrome' }), 'edge');
  assert.equal(chooseBrowser({}), null);
});

test('הדפדפנים נמצאים בתיקיות הרגילות של Windows ושל Mac', () => {
  const only = (...files) => (file) => files.includes(file);
  const windows = { system: 'win32', home: 'C:\\Users\\dana', env: { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\dana\\AppData\\Local' } };
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const chrome = 'C:\\Users\\dana\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
  assert.deepEqual(findBrowsers({ ...windows, exists: only(edge, chrome) }), { chrome, edge });
  assert.deepEqual(findBrowsers({ ...windows, exists: () => false }), {});
  const mac = '/Users/dana/Applications/Google Chrome.app';
  assert.deepEqual(findBrowsers({ system: 'darwin', env: {}, home: '/Users/dana', exists: only(mac) }), { chrome: mac });
});

test('התוכנה נפתחת בחלון, ונסגרת יחד איתו', async (t) => {
  const app = await setup(t);
  assert.equal(app.windows.opened[0].url, 'http://127.0.0.1:4777/?program=window');
  assert.deepEqual(app.program.info(), { browser: 'chrome', others: ['edge'] });
  const page = app.connect('a');
  await app.pass(1);
  assert.deepEqual(app.told, ['opened']);

  // ניתוק קצר, או טעינה מחדש, לא סוגרים כלום.
  app.hub.goodbye('a');
  page.drop();
  await app.pass(4);
  const again = app.connect('b');
  await app.pass(20);
  // גם מחשב שישן שעות: החלון פתוח, והמסך רק מנותק.
  again.drop();
  await app.pass(700);
  assert.deepEqual(app.told, ['opened']);

  const last = app.connect('c');
  await app.pass(1);
  app.windows.opened[0].open = false;
  last.drop();
  await app.pass(7);
  assert.deepEqual(app.told, ['opened', 'end 0']);
});

test('ב-Mac הדפדפן ממשיך לפעול אחרי שהחלון נסגר, והתוכנה נסגרת בכל זאת', async (t) => {
  for (const tells of [true, false]) { // ההודעה של המסך שהוא נסגר לא תמיד מספיקה להגיע
    const app = await setup(t);
    const page = app.connect('a');
    await app.pass(1);
    Object.assign(app.windows.opened[0], { running: true, open: tells });
    if (tells) app.hub.goodbye('a');
    page.drop();
    await app.pass(7);
    assert.deepEqual(app.told, ['opened', 'end 0']);
    assert.deepEqual(app.windows.calls, ['close']);
    t.mock.timers.reset();
  }
});

test('כשאי אפשר לדעת אם החלון פתוח, התוכנה נשארת עד שהמסך נפרד, או עשר דקות', async (t) => {
  for (const [says, seconds] of [[true, 6], [false, 600]]) {
    const app = await setup(t);
    const page = app.connect('a');
    await app.pass(1);
    app.windows.opened[0].open = null;
    if (says) app.hub.goodbye('a');
    page.drop();
    await app.pass(seconds - 1);
    assert.deepEqual(app.told, ['opened']);
    await app.pass(1);
    assert.deepEqual(app.told, ['opened', 'end 0']);
    t.mock.timers.reset();
  }
});

test('חלון שעוד לא הופיע לא נחשב סגור, כל עוד הדפדפן פועל', async (t) => {
  const app = await setup(t);
  Object.assign(app.windows.opened[0], { running: true, open: false });
  await app.pass(20);
  app.connect('a');
  await app.pass(1);
  assert.equal(app.windows.opened.length, 1);
  assert.deepEqual(app.told, ['opened']);
});

test('חלון שלא עלה: עוד ניסיון אחד, ואז הדפדפן הרגיל. בלי מסך בכלל התוכנה לא נשארת ברקע', async (t) => {
  const app = await setup(t);
  app.windows.opened[0].open = false;
  await app.pass(6);
  assert.equal(app.windows.opened.length, 2);
  app.windows.opened[1].open = false;
  await app.pass(6);
  assert.deepEqual(app.calls, [['openUrl', 'http://127.0.0.1:4777/?program=tab']]);
  assert.equal(app.program.info(), null);
  await app.pass(180);
  assert.deepEqual(app.told, ['end 1']);
});

test('בלי Chrome ובלי Edge המסך נפתח בלשונית, ועדיין אפשר לסגור ולהעלות אותו', async (t) => {
  const app = await setup(t, { browsers: {} });
  assert.deepEqual(app.calls, [['openUrl', 'http://127.0.0.1:4777/?program=tab']]);
  app.connect('a');
  await app.pass(1);
  assert.deepEqual(app.told, ['opened']);
  await app.program.act({ do: 'show' });
  assert.equal(app.calls.length, 2);
  await app.program.act({ do: 'exit' });
  await app.pass(1);
  assert.deepEqual(app.told, ['opened', 'end 0']);
  await assert.rejects(app.program.act({ do: 'show' }), { status: 503 });
});

test('לחיצה נוספת על הסמל: מעלה את החלון, ואם הוא נסגר פותחת חדש', async (t) => {
  const app = await setup(t);
  await app.program.act({ do: 'show' }); // עוד לפני שהמסך עלה: אין מה להעלות, והוא בדרך
  const page = app.connect('a');
  await app.pass(1);
  await app.program.act({ do: 'hide' });
  await app.program.act({ do: 'show' });
  assert.deepEqual(app.windows.calls, ['hide', 'show']);
  // ב-Mac חלון בשולחן עבודה אחר לא נספר כפתוח. המסך מחובר, ולכן הוא קיים ורק מעלים אותו.
  app.windows.opened[0].open = false;
  await app.program.act({ do: 'show' });
  assert.deepEqual([app.windows.opened.length, app.windows.calls.length], [1, 3]);
  page.drop();
  await app.program.act({ do: 'show' });
  assert.equal(app.windows.opened.length, 2);
  // חלון שלא מגיב מוחלף.
  app.connect('b');
  await app.pass(1);
  app.windows.opened[1].show = async () => { throw new Error('לא ענה'); };
  await app.program.act({ do: 'show' });
  assert.equal(app.windows.opened.length, 3);
});

test('מה שנפתח במחשב לא נשאר מאחורי המסך המלא, וכשלא נפתח כלום המסך חוזר', async (t) => {
  const app = await setup(t, { platform: { openApp: async () => null } });
  app.connect('a');
  await app.program.act({ do: 'open', url: 'https://a.example/1' });
  assert.deepEqual(app.calls.at(-1).slice(0, 2), ['openUrl', 'https://a.example/1']);
  assert.deepEqual(app.windows.calls, ['hide']);
  await app.windows.opened[0].show();
  app.windows.calls.length = 0;
  assert.equal(await app.program.platform.openApp(['x']), null);
  assert.deepEqual(app.windows.calls, ['hide', 'show']);
  await assert.rejects(app.program.act({ do: 'open', url: 'file:///etc/passwd' }), { name: 'UserError' });
  // "סגור את כרום" מקבל את החלון של ג׳רוויס, כדי לא לסגור אותו.
  await app.program.platform.closeApp(['Chrome']);
  assert.deepEqual(app.calls.at(-1), ['closeApp', ['Chrome'], app.windows.opened[0]]);
});

test('מעבר לדפדפן השני נשמר ופותח את החלון מחדש', async (t) => {
  const app = await setup(t);
  await app.program.act({ do: 'switch', browser: 'edge' });
  await app.pass(1);
  assert.equal(app.windows.opened[0].open, false);
  assert.equal(app.windows.opened[1].name, 'edge');
  assert.equal(app.settings.get().window.browser, 'edge');
  // חלון חדש שנפתח כשהתוכנה ברקע מופיע ב-Windows מאחורי האחרים, ולכן היא מעלה אותו.
  app.windows.calls.length = 0;
  app.connect('a');
  await app.pass(3);
  assert.deepEqual(app.windows.calls, ['show']);
  await assert.rejects(app.program.act({ do: 'switch', browser: 'firefox' }), /לא מותקן/);
  await assert.rejects(app.program.act({ do: 'nonsense' }), { name: 'UserError' });
});

test('"לשאול אותי שוב" מוחק רק את הבחירה על המיקרופון והמצלמה', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'window-chrome', 'Default', 'Preferences');
  mkdirSync(path.dirname(file), { recursive: true });
  const blocked = { 'http://127.0.0.1:4777,*': { setting: 2 } };
  writeFileSync(file, JSON.stringify({ browser: { a: 1 }, profile: { content_settings: { exceptions: { media_stream_mic: blocked, media_stream_camera: blocked, sound: blocked } } } }));
  forgetPermissions('chrome', dir);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { browser: { a: 1 }, profile: { content_settings: { exceptions: { sound: blocked } } } });
});

test('רק מסך אחד פתוח: המסך של התוכנה מחליף את כל השאר', (t) => {
  const hub = new EventHub();
  t.after(() => hub.close());
  const [tab, program, late, next] = [screen(), screen(), screen(), screen()];
  hub.subscribe(tab, { screen: 'tab' });
  hub.subscribe(program, { screen: 'one', own: true });
  assert.match(tab.text, /event: replaced/);
  hub.subscribe(late, { screen: 'late' });
  assert.ok(late.ended);
  assert.match(late.text, /event: replaced/);
  assert.ok(!program.ended);
  // אותו מסך שהתחבר מחדש לא מחליף את עצמו, ומסך חדש של התוכנה כן.
  hub.subscribe(screen(), { screen: 'one', own: true });
  assert.ok(!program.ended);
  hub.subscribe(next, { screen: 'two', own: true });
  assert.ok(program.ended);
  hub.goodbye('one'); // מסך שהוחלף נסגר, והתוכנה נשארת
  assert.equal(hub.left, false);
  hub.goodbye('two');
  assert.equal(hub.left, true);
  assert.equal(hub.clientCount, 1);
});

test('בלי התוכנה כמה לשוניות יכולות להיות פתוחות, כמו קודם', (t) => {
  const hub = new EventHub();
  t.after(() => hub.close());
  const [a, b] = [screen(), screen()];
  hub.subscribe(a, { screen: 'a' });
  hub.subscribe(b, { screen: 'b' });
  hub.publish('news', {});
  for (const res of [a, b]) assert.match(res.text, /event: news/);
});

test('רק המסך של המערכת יכול לבקש מהחלון משהו', async (t) => {
  const asked = [];
  const program = { platform: {}, attach() {}, info: () => ({ browser: 'chrome', others: [] }), owns: (place) => place === 'window', act: async (what) => { asked.push(what); return { ok: true }; } };
  const app = await startTestServer(t, { program });
  assert.deepEqual((await app.get('/api/ping')).body, { app: 'jarvis', program: true });
  assert.deepEqual((await app.get('/api/state')).body.window, { browser: 'chrome', others: [] });
  assert.equal((await app.post('/api/window', { do: 'hide' })).status, 200);
  assert.equal((await app.post('/api/window', { do: 'exit' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${app.base}/api/window`, { method: 'POST', headers: { origin: app.base }, body: '{}' })).status, 401);
  assert.deepEqual(asked, [{ do: 'hide' }]);
  const without = await startTestServer(t);
  assert.equal((await without.post('/api/window', { do: 'hide' })).status, 404);
  assert.deepEqual((await without.get('/api/ping')).body, { app: 'jarvis', program: false });
});

test('השיחה ב-WhatsApp נפתחת מהחלון רק אחרי שני אישורים, ורק לכתובת של ההודעה עצמה', async (t) => {
  const app = await startTestServer(t);
  await app.post('/api/contacts', { name: 'דנה', phone: '050-1234567' });
  const { approval } = await app.say('שלח הודעה לדנה: אני בדרך');
  const open = () => app.post(`/api/approvals/${approval.id}/open`, { url: 'https://evil.example' });
  assert.equal((await open()).status, 409);
  const first = await app.post(`/api/approvals/${approval.id}/first`, { digest: approval.digest });
  assert.equal((await open()).status, 409);
  await new Promise((resolve) => setTimeout(resolve, first.body.approval.secondReadyAt - Date.now() + 50));
  await app.post(`/api/approvals/${approval.id}/second`, { digest: approval.digest, token: first.body.secondToken });
  assert.deepEqual(app.calls, []);
  assert.equal((await open()).status, 200);
  assert.deepEqual(app.calls.map(([name, url]) => [name, url.split('?')[0]]), [['openUrl', 'https://wa.me/972501234567']]);
});
