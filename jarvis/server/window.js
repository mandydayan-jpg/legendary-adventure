import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { macScript, runProcess } from './actions/platform.js';

/**
 * החלון של התוכנה: המסך של ג׳רוויס לבדו, במסך מלא, בלי שורת כתובת ובלי לשוניות.
 * את החלון מפעיל Chrome או Edge שמותקן במחשב, כי רק שם יש גם זיהוי דיבור בעברית וגם קולות בעברית.
 * הוא פועל עם תיקייה משלו, ולכן הוא לא רואה את הסיסמאות, ההיסטוריה והתוספים של הדפדפן הרגיל.
 */
export const BROWSERS = { chrome: 'Chrome', edge: 'Edge' };

const MAC_APPS = { chrome: 'Google Chrome.app', edge: 'Microsoft Edge.app' };
const WINDOWS_FILES = { chrome: ['Google', 'Chrome', 'Application', 'chrome.exe'], edge: ['Microsoft', 'Edge', 'Application', 'msedge.exe'] };
const LINUX_FILES = { chrome: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'], edge: ['microsoft-edge', 'microsoft-edge-stable'] };
const ANSWER_MS = 5_000;
const CLOSE_MS = 4_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** הדפדפנים שמותקנים ויכולים להפעיל את החלון: שם ומיקום. */
export function findBrowsers({ system = process.platform, env = process.env, home = homedir(), exists = existsSync } = {}) {
  if (env.JARVIS_BROWSER) return { chrome: env.JARVIS_BROWSER };
  const join = system === 'win32' ? path.win32.join : path.posix.join;
  const places = {
    win32: (name) => [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean).map((root) => join(root, ...WINDOWS_FILES[name])),
    darwin: (name) => ['/', home].map((root) => join(root, 'Applications', MAC_APPS[name])),
    linux: (name) => LINUX_FILES[name].map((file) => join('/usr/bin', file)),
  }[system] ?? (() => []);
  const found = {};
  for (const name of Object.keys(BROWSERS)) {
    const place = places(name).find((file) => exists(file));
    if (place) found[name] = place;
  }
  return found;
}

/**
 * באיזה דפדפן לפתוח.
 * @param preferred מה שנבחר בהגדרות
 * @param standard הדפדפן הרגיל של המחשב, אם ידוע
 * @param hebrewVoice האם מותקן במחשב קול בעברית
 */
export function chooseBrowser(installed, { preferred = '', standard = '', hebrewVoice = false, system = process.platform } = {}) {
  if (installed[preferred]) return preferred;
  const names = Object.keys(installed);
  if (names.length < 2) return names[0] ?? null;
  // ב-Windows הקולות בעברית של Edge מגיעים איתו, ו-Chrome מקריא רק בקול שמותקן במחשב.
  if (system === 'win32' && !hebrewVoice) return 'edge';
  return standard || 'chrome';
}

/** הדפדפן הרגיל של Windows, והאם מותקן בו קול בעברית. */
async function aboutWindows() {
  const query = (...args) => runProcess('reg.exe', ['query', ...args], { timeoutMs: 5_000, maxOutput: 200_000 }).then(({ stdout }) => stdout, () => '');
  const [choice, voices] = await Promise.all([
    query('HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId'),
    query('HKLM\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices\\Tokens'),
  ]);
  return { standard: /MSEdgeHTM/i.test(choice) ? 'edge' : /ChromeHTML/i.test(choice) ? 'chrome' : '', hebrewVoice: /heIL/i.test(voices) };
}

export const aboutComputer = () => (process.platform === 'win32' ? aboutWindows() : Promise.resolve({}));

export const windowArguments = (url, profile) => [
  `--app=${url}`,
  `--user-data-dir=${profile}`,
  '--start-fullscreen',
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-crash-restore-bubble',
  '--disable-component-update',
  // שסיסמאות, היסטוריה ותוספים לא יגיעו לכאן מהחשבון. Edge יכול להתחבר אליו לבד.
  '--disable-sync',
  // בלי חיפוש מסכים ורמקולים ברשת הביתית. ב-Mac הוא מקפיץ שאלה על גישה לרשת.
  '--disable-features=MediaRouter',
  // כדי שההקראה תישמע גם אחרי התעוררות במחיאות כף, בלי לחיצה.
  '--autoplay-policy=no-user-gesture-required',
  // כדי שההקראה וההאזנה לא יאטו כשהחלון ממוזער.
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
];

/** Windows ו-Linux: החלון נשלט בערוץ פרטי שרק התהליך הזה מחובר אליו. כשהערוץ נסגר, גם החלון נסגר. */
function openPiped(file, url, profile) {
  const child = spawn(file, [...windowArguments(url, profile), '--remote-debugging-pipe'], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const [, , , requests, replies] = child.stdio;
  const waiting = new Map();
  let count = 0;
  let rest = '';
  let before = 'fullscreen';
  let running = true;
  const gone = new Promise((resolve) => {
    const end = () => {
      running = false;
      for (const reply of waiting.values()) reply({ error: { message: 'החלון נסגר' } });
      resolve();
    };
    child.once('error', end);
    child.once('exit', end);
  });
  for (const stream of [requests, replies]) stream.on('error', () => {});
  replies.setEncoding('utf8').on('data', (chunk) => {
    const messages = (rest + chunk).split('\0');
    rest = messages.pop();
    for (const message of messages) {
      const { id, ...answer } = JSON.parse(message);
      waiting.get(id)?.(answer);
    }
  });

  const ask = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    const id = (count += 1);
    const timer = setTimeout(() => waiting.get(id)?.({ error: { message: 'החלון לא ענה' } }), ANSWER_MS);
    waiting.set(id, ({ result, error }) => {
      clearTimeout(timer);
      waiting.delete(id);
      if (error) reject(new Error(`${method}: ${error.message}`));
      else resolve(result);
    });
    requests.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  async function screen() {
    const { targetInfos } = await ask('Target.getTargets');
    return targetInfos.find((info) => info.type === 'page' && info.url.startsWith(url));
  }
  async function find() {
    const target = await screen();
    if (!target) throw new Error('החלון לא נמצא');
    const { targetId } = target;
    return { targetId, ...(await ask('Browser.getWindowForTarget', { targetId })) };
  }
  const change = (windowId, windowState) => ask('Browser.setWindowBounds', { windowId, bounds: { windowState } });

  return {
    isRunning: async () => running,
    /** הדפדפן יכול להישאר פעיל ברקע גם אחרי שהחלון נסגר. null: הוא לא עונה, ואי אפשר לדעת. */
    isOpen: async () => running && screen().then(Boolean, () => null),
    /** @returns false אם הוא כבר היה ממוזער */
    async hide() {
      const { windowId, bounds } = await find();
      if (bounds.windowState === 'minimized') return false;
      before = bounds.windowState;
      // ממסך מלא אי אפשר לעבור ישר למזעור.
      if (before !== 'normal') await change(windowId, 'normal');
      await change(windowId, 'minimized');
      return true;
    },
    /** מחזיר את החלון לפני כל החלונות האחרים. Windows מרשה את זה רק לחלון שחוזר ממזעור. */
    async show() {
      await this.hide();
      const { windowId, targetId } = await find();
      await change(windowId, 'normal');
      if (before !== 'normal') await change(windowId, before);
      // שהמקלדת תעבוד מיד, בלי ללחוץ קודם על המסך.
      const { sessionId } = await ask('Target.attachToTarget', { targetId, flatten: true });
      await ask('Page.bringToFront', {}, sessionId);
      await ask('Target.detachFromTarget', { sessionId });
    },
    async close() {
      if (!running) return;
      ask('Browser.close').catch(() => {});
      await Promise.race([gone, sleep(CLOSE_MS)]);
      requests.destroy();
      replies.destroy();
    },
    file,
    pid: child.pid,
  };
}

/** @returns false כשהתהליך כבר לא קיים */
function signal(pid, name) {
  try {
    return process.kill(pid, name);
  } catch {
    return false;
  }
}

async function stopProcess(pid) {
  signal(pid, 'SIGTERM');
  for (let waited = 0; signal(pid, 0) && waited < CLOSE_MS; waited += 100) await sleep(100);
}

/** windows(1): החלון של ג׳רוויס אם רואים אותו עכשיו. windows(0): גם כשהוא מוסתר, או בשולחן עבודה אחר. */
const onMac = (pid) => `ObjC.import('CoreGraphics');
  const jarvis = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid});
  const windows = (which) => ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(which, 0)))
    .filter((window) => window.kCGWindowOwnerPID === ${pid} && window.kCGWindowLayer === 0 && window.kCGWindowBounds.Height > 200);
  const wait = (seconds) => $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(seconds));`;

/**
 * ב-Mac מסך מלא הוא שולחן עבודה נפרד, והוא נשאר על המסך גם אחרי שהתוכנה שבו הוסתרה.
 * חלון ריק וקטן, שנפתח לרגע ומקבל את המקלדת, מחזיר את המסך לשולחן העבודה הרגיל.
 * הוא נפתח במסך שבו ג׳רוויס נמצא, ומסומן כחלון שלא מצטרף למסך מלא (1 << 9). בלי זה הוא נפתח מעל ג׳רוויס, וכלום לא זז.
 */
const MAC_HIDE = `const me = $.NSApplication.sharedApplication;
  me.setActivationPolicy(1);
  const { X, Y, Height } = (windows(1)[0] ?? windows(0)[0]).kCGWindowBounds;
  const bottom = $.NSScreen.screens.objectAtIndex(0).frame.size.height - Y - Height;
  const spot = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(X, bottom, 1, 1), 0, 2, false);
  spot.setCollectionBehavior((1 << 2) | (1 << 9));
  spot.makeKeyAndOrderFront(null);
  me.activateIgnoringOtherApps(true);
  wait(0.8);
  jarvis.hide;`;

/**
 * קודם מפסיקים להסתיר, ורק אחר כך עוברים אליו. כשעושים את שני הדברים יחד, ה-Mac עובר לתוכנה ומשאיר על המסך את שולחן העבודה.
 * אם זה קרה בכל זאת, עוברים לרגע לתוכנה אחרת (הסקריפט הזה), כי ה-Mac לא מחליף מסך כשעוברים לתוכנה שכבר פעילה.
 */
const MAC_SHOW = `const me = $.NSApplication.sharedApplication;
  me.setActivationPolicy(1);
  let seen = false;
  for (let i = 0; i < 4 && !seen; i += 1) {
    if (i) me.activateIgnoringOtherApps(true);
    jarvis.unhide;
    wait(0.4);
    jarvis.activateWithOptions(3);
    for (let j = 0; j < 12 && !seen; j += 1) {
      wait(0.1);
      seen = windows(1).length > 0;
    }
  }
  seen`;

/**
 * Mac: החלון נפתח דרך המערכת, כדי שהרשאת המיקרופון תהיה של הדפדפן ולא של מי שהפעיל אותו.
 * אין אליו ערוץ פרטי, ולכן שולטים בתוכנה עצמה: להסתיר, להחזיר ולסגור.
 */
async function openOnMac(app, url, profile) {
  // סימון שמופיע רק בתהליך הראשי של הדפדפן, כדי למצוא אותו.
  const mark = `--jarvis-window=${createHash('sha256').update(profile).digest('hex').slice(0, 16)}`;
  const find = async () => Number((await runProcess('/usr/bin/pgrep', ['-f', '--', mark])).stdout.trim().split('\n')[0]);
  const left = await find(); // חלון שנשאר מהפעלה קודמת שנקטעה
  if (left) await stopProcess(left);
  const opened = await runProcess('/usr/bin/open', ['-n', '-a', app, '--args', ...windowArguments(url, profile), mark], { timeoutMs: 60_000 });
  if (opened.code !== 0) throw new Error(opened.stderr.trim() || 'החלון לא נפתח');
  let pid = 0;
  for (let i = 0; i < 20 && !pid; i += 1) {
    pid = await find();
    if (!pid) await sleep(250);
  }
  if (!pid) throw new Error('החלון לא נמצא אחרי הפתיחה');
  const run = (script) => macScript(`${onMac(pid)} ${script}`);
  return {
    isRunning: async () => signal(pid, 0),
    /**
     * ב-Mac הדפדפן ממשיך לפעול גם אחרי שהחלון נסגר, ולפעמים גם חלון סגור עוד נספר.
     * לכן פתוח הוא רק חלון שרואים עכשיו, או כזה שהוסתר במזעור. null: הספירה נכשלה, ואי אפשר לדעת.
     */
    isOpen: async () => signal(pid, 0) && run('windows(jarvis.isHidden ? 0 : 1).length').then((count) => Number(count) > 0, () => null),
    hide: () => run(MAC_HIDE),
    async show() {
      if ((await run(MAC_SHOW)) !== 'true') throw new Error('החלון לא חזר למסך');
    },
    close: () => stopProcess(pid),
    file: app,
    pid,
  };
}

const profileOf = (dataDir, name) => path.join(dataDir, `window-${name}`);

/** @returns החלון שנפתח: show, hide ו-close, isOpen שנשאל רק כשהמסך התנתק, והתוכנה שמפעילה אותו: file ו-pid. */
export async function openWindow({ name, file, url, dataDir }) {
  const profile = profileOf(dataDir, name);
  mkdirSync(profile, { recursive: true });
  return process.platform === 'darwin' ? openOnMac(file, url, profile) : openPiped(file, url, profile);
}

/**
 * מוחק את מה שנבחר כשהדפדפן שאל על המיקרופון והמצלמה, כדי שהוא ישאל שוב.
 * בחלון אין שורת כתובת, ולכן אין בו דרך אחרת לבטל חסימה. עובד רק כשהחלון סגור.
 */
export function forgetPermissions(name, dataDir) {
  const file = path.join(profileOf(dataDir, name), 'Default', 'Preferences');
  const preferences = JSON.parse(readFileSync(file, 'utf8'));
  const choices = preferences.profile?.content_settings?.exceptions ?? {};
  // האחרון: הדפדפן חוסם לבד אחרי שסוגרים את השאלה כמה פעמים בלי לענות.
  for (const key of ['media_stream_mic', 'media_stream_camera', 'permission_autoblocking_data']) delete choices[key];
  writeFileSync(file, JSON.stringify(preferences));
}
