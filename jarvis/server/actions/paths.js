import { realpathSync } from 'node:fs';
import { lstat, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from '../errors.js';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const FOLDER_LABELS = Object.freeze({
  desktop: 'שולחן העבודה',
  documents: 'מסמכים',
  downloads: 'הורדות',
  pictures: 'תמונות',
  music: 'מוזיקה',
  videos: 'סרטונים',
});

const FOLDER_ALIASES = {
  desktop: ['שולחן העבודה', 'שולחן עבודה', 'דסקטופ', 'desktop'],
  documents: ['מסמכים', 'המסמכים', 'documents', 'my documents'],
  downloads: ['הורדות', 'ההורדות', 'downloads'],
  pictures: ['תמונות', 'התמונות', 'pictures'],
  music: ['מוזיקה', 'המוזיקה', 'שירים', 'music'],
  videos: ['סרטונים', 'הסרטונים', 'וידאו', 'סרטים', 'videos', 'movies'],
};

/** מזהה תיקייה מוכרת לפי שם בעברית או באנגלית. */
export function folderByAlias(name) {
  const wanted = String(name ?? '').trim().toLowerCase();
  return Object.keys(FOLDER_ALIASES).find((key) => FOLDER_ALIASES[key].includes(wanted)) ?? null;
}

// תווים שלא רואים או שהופכים את כיוון הטקסט. הם יכולים לגרום לשם קובץ להיראות כמו משהו אחר.
const HIDDEN_CHARACTERS = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
export const hasHiddenCharacters = (text) => HIDDEN_CHARACTERS.test(text);

const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** שם לפריט חדש. נבדק לפי הכללים המחמירים של Windows בכל המערכות. */
export function checkNewName(name) {
  const clean = String(name ?? '').trim();
  if (!clean || clean === '.' || clean === '..') throw new UserError('חסר שם');
  if (Buffer.byteLength(clean) > 200) throw new UserError('השם ארוך מדי');
  if (/[<>:"/\\|?*]/.test(clean) || hasHiddenCharacters(clean)) throw new UserError('השם מכיל תווים שאסור להשתמש בהם');
  if (clean.endsWith('.') || RESERVED_WINDOWS_NAMES.test(clean)) throw new UserError('השם הזה לא חוקי ב-Windows');
  return clean;
}

const canonicalIfExists = (target) => {
  try {
    return realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
};

/** תיקיות של מערכת ההפעלה עצמה, שהמערכת הזו לא משנה בהן כלום. */
function systemTrees(platformName, env) {
  if (platformName === 'win32') {
    const drive = env.SystemDrive || 'C:';
    return [
      env.SystemRoot || `${drive}\\Windows`,
      env.ProgramFiles || `${drive}\\Program Files`,
      env['ProgramFiles(x86)'] || `${drive}\\Program Files (x86)`,
      env.ProgramData || `${drive}\\ProgramData`,
      ...['$Recycle.Bin', 'Recovery', 'System Volume Information', 'Boot'].map((name) => `${drive}\\${name}`),
    ];
  }
  const shared = ['/bin', '/sbin', '/usr', '/etc', '/var', '/dev', '/opt', '/root'];
  if (platformName === 'darwin') return [...shared, '/System', '/Library', '/Applications', '/private', '/cores'];
  return [...shared, '/boot', '/lib', '/lib32', '/lib64', '/proc', '/run', '/srv', '/sys', '/snap'];
}

/**
 * פענוח נתיבים והגנה עליהם. כל פעולה על קבצים עוברת כאן,
 * וכל פעולה שמשנה משהו עוברת גם את assertChangeable.
 */
export function createPaths({ platform, dataDir, home = homedir(), appRoot = APP_ROOT, env = process.env }) {
  const isWindows = platform.name === 'win32';
  const ignoreCase = isWindows || platform.name === 'darwin';
  const realHome = canonicalIfExists(home);
  const fold = (target) => (ignoreCase ? target.toLowerCase() : target);

  /** האם child נמצא בתוך parent, או שהוא parent עצמו. */
  function isInside(child, parent) {
    const relative = path.relative(fold(parent), fold(child));
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  }

  async function resolve(input) {
    const text = typeof input === 'string' ? input.trim().replace(/^"(.*)"$/, '$1') : '';
    if (!text) throw new UserError('חסר נתיב');
    if (text.length > 2_000 || hasHiddenCharacters(text)) throw new UserError('הנתיב לא תקין');
    // נתיב רשת: אפילו בדיקה אם הוא קיים שולחת את פרטי הכניסה של Windows לשרת זר.
    if (/^[\\/]{2}/.test(text)) throw new UserError('נתיבי רשת לא נתמכים');
    if (/^~([\\/]|$)/.test(text)) return path.resolve(realHome, `.${path.sep}${text.slice(1).replace(/^[\\/]+/, '')}`);
    if (path.isAbsolute(text)) {
      if (isWindows && !/^[a-z]:[\\/]/i.test(text)) throw new UserError('צריך נתיב מלא, כולל אות הכונן');
      return path.resolve(text);
    }
    const [first, ...rest] = text.split(/[\\/]+/);
    const key = folderByAlias(first);
    if (!key) throw new UserError('צריך נתיב מלא, או שם של תיקייה מוכרת כמו "הורדות"');
    const folder = (await platform.knownFolders())[key];
    if (!folder) throw new UserError(`התיקייה "${FOLDER_LABELS[key]}" לא נמצאה במחשב הזה`);
    return path.resolve(folder, ...rest);
  }

  /** הנתיב האמיתי של ההורה, עם שם הפריט כפי שהוא. כך פעולה על קיצור לא נוגעת ביעד שלו. */
  async function canonical(target) {
    const parent = path.dirname(target);
    if (parent === target) return target;
    return path.join(await realpath(parent), path.basename(target));
  }

  async function existing(input, type = 'any') {
    const resolved = await resolve(input);
    try {
      const target = await canonical(resolved);
      await lstat(target);
      // stat ולא lstat, כדי לדעת אם קיצור מוביל לקובץ או לתיקייה.
      const info = await stat(target).catch(() => null);
      const isFolder = info?.isDirectory() ?? false;
      if (type === 'folder' && !isFolder) throw new UserError('זו לא תיקייה');
      if (type === 'file' && (!info || isFolder)) throw new UserError('זה לא קובץ');
      return { path: target, isFolder, size: info?.size ?? null, modifiedAt: info?.mtimeMs ?? null };
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new UserError(`לא נמצא: ${resolved}`, { code: 'not_found' });
      throw error;
    }
  }

  /** יעד לפריט חדש: ההורה חייב להיות קיים, ואסור שיהיה שם כבר משהו. */
  async function vacant(input) {
    const resolved = await resolve(input);
    checkNewName(path.basename(resolved));
    let target;
    try {
      target = await canonical(resolved);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new UserError(`התיקייה לא נמצאה: ${path.dirname(resolved)}`, { code: 'not_found' });
      throw error;
    }
    await assertVacant(target);
    return target;
  }

  async function assertVacant(target) {
    const taken = await lstat(target).then(() => true, (error) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (taken) throw new UserError(`כבר יש פריט בשם הזה, ולא דורסים אותו: ${target}`, { code: 'exists' });
  }

  const own = () => [canonicalIfExists(dataDir), canonicalIfExists(appRoot)];
  const inHome = (...names) => names.map((name) => path.join(realHome, name));

  /** סיסמאות ומפתחות גישה לא מועתקים למקום אחר, גם לא כחלק מתיקייה גדולה יותר. */
  async function assertNotSecret(target) {
    const secrets = [canonicalIfExists(dataDir), ...inHome('.ssh', '.gnupg', '.aws')];
    if (secrets.some((secret) => isInside(target, secret) || isInside(secret, target))) {
      throw new UserError(`יש כאן סיסמאות או מפתחות, ולכן המיקום מוגן: ${target}`, { code: 'protected' });
    }
  }

  async function assertChangeable(target) {
    const folders = Object.values(await platform.knownFolders()).map(canonicalIfExists);
    // פריט שמכיל את תיקיית הבית, תיקייה ראשית או את המערכת הזו.
    if ([realHome, ...folders, ...own()].some((important) => isInside(important, target))) {
      throw new UserError(`זו תיקייה ראשית ולכן היא מוגנת: ${target}`, { code: 'protected' });
    }
    const protectedTrees = [
      ...own(),
      ...(isInside(target, realHome) ? inHome('.ssh', '.gnupg', '.aws', 'AppData', 'Library') : systemTrees(platform.name, env)),
    ];
    if (path.dirname(target) === target || protectedTrees.some((tree) => isInside(target, tree))) {
      throw new UserError(`המיקום הזה שייך למערכת ולכן הוא מוגן: ${target}`, { code: 'protected' });
    }
  }

  /** חלקי הנתיב מתוך תיקייה מוכרת, למשל ["הורדות", "דוח.pdf"]. null כשהפריט מחוץ לכולן. */
  async function partsInKnownFolder(target) {
    for (const [key, folder] of Object.entries(await platform.knownFolders())) {
      const real = canonicalIfExists(folder);
      if (isInside(target, real)) return [FOLDER_LABELS[key], ...path.relative(real, target).split(path.sep).filter(Boolean)];
    }
    return null;
  }

  /** שם קצר וקריא: "הורדות › דוח.pdf" במקום נתיב מלא. */
  async function label(target) {
    return (await partsInKnownFolder(target))?.join(' › ') ?? target;
  }

  /** נתיב ש-resolve יודע לקרוא, בלי שם המשתמש במחשב: "הורדות/דוח.pdf" או "~/דוח.pdf". */
  async function reference(target) {
    const parts = await partsInKnownFolder(target);
    if (parts) return parts.join('/');
    return isInside(target, realHome) ? ['~', ...path.relative(realHome, target).split(path.sep).filter(Boolean)].join('/') : target;
  }

  /** מחליף נתיבים מלאים בתוך משפט בשמות קצרים, כדי ששם המשתמש במחשב לא יישלח החוצה. */
  async function hideUserPaths(text) {
    const folders = Object.entries(await platform.knownFolders()).map(([key, folder]) => [folder, FOLDER_LABELS[key]]);
    return [...folders, [home, '~']]
      .flatMap(([folder, name]) => [[folder, name], [canonicalIfExists(folder), name]])
      .sort(([a], [b]) => b.length - a.length)
      .reduce((result, [folder, name]) => result.replaceAll(folder, name), String(text));
  }

  return { home: realHome, resolve, existing, vacant, assertVacant, assertChangeable, assertNotSecret, isInside, label, reference, hideUserPaths };
}
