import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.js';
import { defineAction } from './define.js';
import { timestamp } from './files.js';
import { hasHiddenCharacters } from './paths.js';

/** שמות נפוצים בעברית, והשמות שלהם במחשב. שם שלא מופיע כאן נשלח כמו שהוא. */
const APPS = [
  { say: ['מחשבון', 'calculator'], find: ['מחשבון', 'Calculator'] },
  { say: ['פנקס רשימות', 'נוטפד', 'notepad'], find: ['פנקס רשימות', 'Notepad', 'TextEdit'] },
  { say: ['וורד', 'word'], find: ['Word', 'Microsoft Word'] },
  { say: ['אקסל', 'excel'], find: ['Excel', 'Microsoft Excel'] },
  { say: ['פאוורפוינט', 'פאוור פוינט', 'מצגות', 'powerpoint'], find: ['PowerPoint', 'Microsoft PowerPoint'] },
  { say: ['אאוטלוק', 'outlook'], find: ['Outlook', 'Microsoft Outlook'] },
  { say: ['מייל', 'דואר', 'mail'], find: ['Outlook', 'Microsoft Outlook', 'Mail'], site: 'https://mail.google.com/' },
  { say: ['כרום', 'גוגל כרום', 'chrome', 'google chrome'], find: ['Google Chrome', 'Chrome'] },
  { say: ['אדג׳', 'אדג', 'edge'], find: ['Microsoft Edge'] },
  { say: ['פיירפוקס', 'firefox'], find: ['Firefox'] },
  { say: ['ספארי', 'safari'], find: ['Safari'] },
  { say: ['וואטסאפ', 'ווטסאפ', 'ווצאפ', 'וואצאפ', 'whatsapp'], find: ['WhatsApp'], site: 'https://web.whatsapp.com/' },
  { say: ['טלגרם', 'telegram'], find: ['Telegram', 'Telegram Desktop'], site: 'https://web.telegram.org/' },
  { say: ['זום', 'zoom'], find: ['Zoom', 'Zoom Workplace', 'zoom.us'] },
  { say: ['טימס', 'teams'], find: ['Microsoft Teams', 'Teams'] },
  { say: ['ספוטיפיי', 'ספוטיפי', 'spotify'], find: ['Spotify'], site: 'https://open.spotify.com/' },
  { say: ['דיסקורד', 'discord'], find: ['Discord'] },
  { say: ['סלאק', 'slack'], find: ['Slack'] },
  { say: ['הגדרות', 'settings'], find: ['הגדרות', 'Settings', 'System Settings'] },
  { say: ['סייר הקבצים', 'סייר קבצים', 'file explorer', 'finder'], find: ['סייר הקבצים', 'File Explorer', 'Finder'] },
  { say: ['צייר', 'paint'], find: ['צייר', 'Paint'] },
  { say: ['מצלמה', 'camera'], find: ['מצלמה', 'Camera', 'Photo Booth'] },
  { say: ['מנהל המשימות', 'task manager'], find: ['מנהל המשימות', 'Task Manager', 'Activity Monitor'] },
  { say: ['טרמינל', 'terminal'], find: ['Terminal', 'Windows PowerShell'] },
  { say: ['פתקיות', 'sticky notes'], find: ['פתקים נדבקים', 'Sticky Notes', 'Stickies'] },
];
const plain = (name) => name.trim().toLowerCase().replace(/[׳'’`]/g, '׳');
const APP_BY_NAME = new Map(APPS.flatMap((app) => app.say.map((name) => [plain(name), app])));
/** "המחשבון" הוא "מחשבון". */
const appOf = (name) => APP_BY_NAME.get(plain(name)) ?? APP_BY_NAME.get(plain(name).replace(/^ה/, '')) ?? null;
const namesToFind = (name) => appOf(name)?.find ?? [name];

export const isKnownApp = (name) => appOf(String(name ?? '')) !== null;
/** גרסת האינטרנט של תוכנה, למקרה שהיא לא מותקנת. */
export const webVersionOf = (name) => appOf(String(name ?? ''))?.site ?? null;

function checkAppName(name) {
  const clean = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (!clean) throw new UserError('איזו תוכנה?');
  if (clean.length > 80 || /[\\/:"<>|*?]/.test(clean) || clean.startsWith('-') || hasHiddenCharacters(clean)) throw new UserError('שם התוכנה לא תקין');
  return clean;
}

const COMMAND_WARNINGS = [
  [/(^|[^\w-])(rm|del|erase|rd|rmdir|remove-item|ri|unlink|shred|clear-content|format|format-volume|diskpart|mkfs\S*|dd|cipher)(?![\w-])/i, 'הפקודה הזו יכולה למחוק מידע לצמיתות'],
  [/(^|[^\w-])(shutdown|restart-computer|stop-computer|reboot|poweroff|halt)(?![\w-])/i, 'הפקודה הזו יכולה לכבות את המחשב'],
  [/(^|[^\w-])(reg|set-itemproperty|new-itemproperty|set-executionpolicy|bcdedit|netsh|schtasks|sc|new-service|systemctl|launchctl|chmod|chown|icacls|takeown|sudo|runas)(?![\w-])/i, 'הפקודה הזו יכולה לשנות הגדרות או הרשאות'],
  [/(^|[^\w-])(curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|iex|invoke-expression|start-bitstransfer|certutil|bitsadmin|scp|ssh|ftp)(?![\w-])/i, 'הפקודה הזו יכולה להוריד או לשלוח מידע דרך האינטרנט'],
];

const POWER_LABELS = { shutdown: 'כיבוי המחשב', restart: 'הפעלה מחדש של המחשב', sleep: 'מעבר למצב שינה' };
const VOLUME_LABELS = { up: 'הגברת השמע', down: 'הנמכת השמע', mute: 'השתקה או ביטול השתקה' };

export function createSystemActions({ platform, paths }) {
  const oneOf = (value, options, message) => {
    if (!Object.hasOwn(options, value)) throw new UserError(message);
    return value;
  };

  return [
    defineAction({
      id: 'open_app',
      title: 'פתיחת תוכנה',
      minApprovals: 0,
      validate: ({ name }) => ({ name: checkAppName(name) }),
      preview: ({ name }) => ({ summary: `פתיחת ${name}`, fields: [{ label: 'תוכנה', value: name }] }),
      async run({ name }) {
        const opened = await platform.openApp(namesToFind(name));
        if (!opened) throw new UserError(`לא נמצאה במחשב תוכנה בשם "${name}"`, { code: 'app_not_found' });
        return { message: `נפתח: ${opened}` };
      },
    }),

    defineAction({
      id: 'close_app',
      title: 'סגירת תוכנה',
      minApprovals: 1,
      validate: ({ name }) => ({ name: checkAppName(name) }),
      preview: ({ name }) => ({
        summary: `סגירת ${name}`,
        fields: [{ label: 'תוכנה', value: name }],
        warnings: ['כדאי לוודא שהכול נשמר. התוכנה מקבלת בקשת סגירה רגילה, בלי סגירה בכוח.'],
      }),
      async run({ name }) {
        const status = await platform.closeApp(namesToFind(name));
        if (status === 'not_running') throw new UserError(`לא נמצא חלון פתוח של "${name}"`);
        if (status === 'still_open') return { message: `נשלחה בקשת סגירה, אבל ${name} עדיין פתוחה. ייתכן שהיא שואלת אם לשמור, או שיש לה עוד חלונות.` };
        return { message: `${name}: נשלחה בקשת סגירה` };
      },
    }),

    defineAction({
      id: 'volume',
      title: 'עוצמת שמע',
      minApprovals: 0,
      validate: ({ direction }) => ({ direction: oneOf(direction, VOLUME_LABELS, 'אפשר להגביר, להנמיך או להשתיק') }),
      preview: ({ direction }) => ({ summary: VOLUME_LABELS[direction], fields: [] }),
      async run({ direction }) {
        await platform.volume(direction);
        return { message: { up: 'השמע הוגבר', down: 'השמע הונמך', mute: 'מצב ההשתקה הוחלף' }[direction] };
      },
    }),

    defineAction({
      id: 'screenshot',
      title: 'צילום מסך',
      minApprovals: 0,
      validate: () => ({}),
      preview: () => ({ summary: 'צילום מסך', fields: [] }),
      async run() {
        const { pictures, desktop } = await platform.knownFolders();
        const folder = path.join(pictures ?? desktop ?? paths.home, 'Jarvis');
        await mkdir(folder, { recursive: true });
        const file = path.join(folder, `צילום מסך ${timestamp()}.png`);
        await platform.screenshot(file);
        return { message: `צילום המסך נשמר: ${await paths.label(file)}`, path: file };
      },
    }),

    defineAction({
      id: 'lock_screen',
      title: 'נעילת המחשב',
      minApprovals: 0,
      validate: () => ({}),
      preview: () => ({ summary: 'נעילת המחשב', fields: [] }),
      run: async () => ({ message: await platform.lock() }),
    }),

    defineAction({
      id: 'power',
      title: 'כיבוי, הפעלה מחדש או שינה',
      minApprovals: 2,
      validate: ({ mode }) => ({ mode: oneOf(mode, POWER_LABELS, 'אפשר לכבות, להפעיל מחדש או לעבור למצב שינה') }),
      preview: ({ mode }) => ({
        summary: POWER_LABELS[mode],
        confirm: { shutdown: 'כן, לכבות את המחשב', restart: 'כן, להפעיל מחדש', sleep: 'כן, למצב שינה' }[mode],
        fields: [],
        warnings: mode === 'sleep' ? [] : ['מה שלא נשמר בתוכנות פתוחות עלול ללכת לאיבוד'],
      }),
      run: async ({ mode }) => ({ message: await platform.power(mode) }),
    }),

    defineAction({
      id: 'cancel_power',
      title: 'ביטול כיבוי',
      minApprovals: 0,
      validate: () => ({}),
      preview: () => ({ summary: 'ביטול כיבוי מתוזמן', fields: [] }),
      async run() {
        await platform.cancelPower();
        return { message: 'הכיבוי בוטל' };
      },
    }),

    defineAction({
      id: 'run_command',
      title: 'הרצת פקודה',
      minApprovals: 2,
      editable: ['command'],
      validate({ command, explanation }, { origin }) {
        const text = typeof command === 'string' ? command.trim().replace(/\r\n?/g, '\n') : '';
        if (!text) throw new UserError('איזו פקודה להריץ?');
        if (text.length > 4_000) throw new UserError('הפקודה ארוכה מדי');
        // תו נסתר יכול לגרום לפקודה להיראות אחרת ממה שהיא באמת.
        if (hasHiddenCharacters(text.replace(/[\n\t]/g, ' '))) throw new UserError('הפקודה מכילה תווים נסתרים ולכן היא נחסמה');
        // ההסבר נכתב על ידי ה-AI. אחרי עריכה הוא כבר לא מתאר את הפקודה, ולכן הוא נמחק.
        return { command: text, explanation: origin === 'ai' ? String(explanation ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) : '' };
      },
      preview: ({ command, explanation }) => ({
        summary: `הרצת פקודה: ${command.length > 60 ? `${command.slice(0, 60)}…` : command}`,
        confirm: 'כן, להריץ את הפקודה',
        fields: [
          { label: 'פקודה', value: command, kind: 'code' },
          ...(explanation ? [{ label: 'הסבר מה-AI', value: explanation }] : []),
          { label: 'איפה', value: `${platform.shellName}, בתיקייה ${paths.home}` },
        ],
        warnings: ['הפקודה רצה עם כל ההרשאות של המשתמש במחשב', ...COMMAND_WARNINGS.filter(([pattern]) => pattern.test(command)).map(([, warning]) => warning)],
      }),
      async run({ command }) {
        const result = await platform.shell(command, { cwd: paths.home, timeoutMs: 60_000 });
        const text = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n');
        const output = `${text}${result.truncated ? '\n… (הפלט קוצר)' : ''}`;
        if (result.timedOut || result.code !== 0) {
          const error = new UserError(result.timedOut ? 'הפקודה נעצרה אחרי 60 שניות' : `הפקודה הסתיימה עם שגיאה (קוד ${result.code})`);
          error.output = output;
          throw error;
        }
        return { message: output ? 'הפקודה הסתיימה בהצלחה' : 'הפקודה הסתיימה בהצלחה, בלי פלט', output };
      },
    }),
  ];
}
