import { constants } from 'node:fs';
import { copyFile, cp, lstat, mkdir, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import trash from 'trash';
import { UserError, describeError } from '../errors.js';
import { defineAction } from './define.js';
import { checkNewName } from './paths.js';

// פתיחה של קובץ כזה מפעילה תוכנה, ולכן היא דורשת שני אישורים.
const RUNS_CODE = new Set(
  ('exe msi msix appx bat cmd com scr pif ps1 psm1 vbs vbe js jse ws wsf wsh hta cpl msc reg lnk url inf jar ' +
    'sh bash zsh command tool app pkg mpkg dmg workflow scpt applescript desktop appimage run deb rpm py pyw rb pl').split(' '),
);
const runsCode = (target) => RUNS_CODE.has(path.extname(target).slice(1).toLowerCase());

const exists = (target) => lstat(target).then(() => true, () => false);
const pad = (value) => String(value).padStart(2, '0');

export function timestamp(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

export function createFileActions({ platform, paths }) {
  const pathField = (label, value) => ({ label, value, kind: 'code' });

  async function destination({ from, folder, name }) {
    const source = await paths.existing(from);
    const target = folder ? (await paths.existing(folder, 'folder')).path : path.dirname(source.path);
    const to = path.join(target, name ? checkNewName(name) : path.basename(source.path));
    if (to === source.path) throw new UserError('הפריט כבר נמצא שם');
    // בשינוי של אותיות גדולות וקטנות בלבד, מערכת הקבצים רואה ביעד את המקור עצמו.
    const renamesItself = paths.isInside(to, source.path) && paths.isInside(source.path, to);
    if (!renamesItself) await paths.assertVacant(to);
    if (source.isFolder && !renamesItself && paths.isInside(to, source.path)) throw new UserError('אי אפשר להכניס תיקייה לתוך עצמה');
    await paths.assertChangeable(to);
    return { source, to, isFolder: source.isFolder };
  }

  return [
    defineAction({
      id: 'open_folder',
      title: 'פתיחת תיקייה',
      minApprovals: 0,
      async validate({ path: input }) {
        const folder = await paths.existing(input, 'folder');
        if (runsCode(folder.path)) throw new UserError('זו תוכנה ולא תיקייה. אפשר לפתוח אותה לפי השם.');
        return { path: folder.path };
      },
      preview: ({ path: target }) => ({ summary: `פתיחת התיקייה ${path.basename(target) || target}`, fields: [pathField('תיקייה', target)] }),
      async run({ path: target }) {
        await platform.openPath(target);
        return { message: `נפתחה התיקייה: ${await paths.label(target)}` };
      },
    }),

    defineAction({
      id: 'open_file',
      title: 'פתיחת קובץ',
      minApprovals: 1,
      approvalsFor: ({ runsCode: risky }) => (risky ? 2 : 1),
      async validate({ path: input }) {
        const file = await paths.existing(input, 'file');
        // קיצור דרך נבדק לפי היעד האמיתי שלו.
        const real = await realpath(file.path);
        return { path: file.path, runsCode: runsCode(file.path) || runsCode(real) };
      },
      preview: ({ path: target, runsCode: risky }) => ({
        summary: `פתיחת הקובץ ${path.basename(target)}`,
        confirm: 'כן, לפתוח את הקובץ',
        fields: [pathField('קובץ', target)],
        warnings: risky ? ['הקובץ הזה מפעיל תוכנה. כדאי לפתוח אותו רק אם ידוע מאיפה הוא הגיע.'] : [],
      }),
      async run({ path: target }) {
        await platform.openPath(target);
        return { message: `נפתח: ${path.basename(target)}` };
      },
    }),

    defineAction({
      id: 'create_note',
      title: 'שמירת פתק',
      minApprovals: 0,
      approvalsFor: (params, origin) => (origin === 'ai' ? 1 : 0),
      editable: ['text'],
      validate({ text }) {
        const content = typeof text === 'string' ? text.trim() : '';
        if (!content) throw new UserError('מה לכתוב בפתק?');
        if (content.length > 20_000) throw new UserError('הפתק ארוך מדי');
        return { text: content };
      },
      preview: ({ text }) => ({ summary: 'שמירת פתק', fields: [{ label: 'תוכן', value: text, kind: 'text' }] }),
      async run({ text }) {
        const { documents, desktop } = await platform.knownFolders();
        const parent = documents ?? desktop ?? paths.home;
        const folder = path.join(parent, 'Jarvis');
        await mkdir(folder, { recursive: true });
        const base = `פתק ${timestamp()}`;
        for (let attempt = 1; attempt <= 20; attempt += 1) {
          const file = path.join(folder, `${base}${attempt > 1 ? ` (${attempt})` : ''}.txt`);
          try {
            await writeFile(file, `${text}\n`, { flag: 'wx' });
            return { message: `הפתק נשמר: ${await paths.label(file)}`, path: file };
          } catch (error) {
            if (error.code !== 'EEXIST') throw error;
          }
        }
        throw new UserError('לא נמצא שם פנוי לפתק');
      },
    }),

    defineAction({
      id: 'create_folder',
      title: 'יצירת תיקייה',
      minApprovals: 1,
      async validate({ folder, name }) {
        const parent = await paths.existing(folder || 'desktop', 'folder');
        const target = await paths.vacant(path.join(parent.path, checkNewName(name)));
        await paths.assertChangeable(target);
        return { path: target };
      },
      preview: ({ path: target }) => ({ summary: `יצירת התיקייה ${path.basename(target)}`, fields: [pathField('מיקום', target)] }),
      async run({ path: target }) {
        await mkdir(target);
        return { message: `נוצרה התיקייה: ${await paths.label(target)}`, path: target };
      },
    }),

    defineAction({
      id: 'copy_item',
      title: 'העתקה',
      minApprovals: 1,
      async validate(input) {
        const { source, to, isFolder } = await destination(input);
        await paths.assertNotSecret(source.path);
        return { from: source.path, to, isFolder };
      },
      preview: ({ from, to }) => ({ summary: `העתקה של ${path.basename(from)}`, fields: [pathField('מ', from), pathField('אל', to)] }),
      async run({ from, to, isFolder }) {
        await paths.assertVacant(to);
        try {
          if (isFolder) await cp(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
          else await copyFile(from, to, constants.COPYFILE_EXCL);
        } catch (error) {
          const partial = error.code !== 'EEXIST' && (await exists(to));
          throw partial ? new UserError(`${describeError(error)}. ייתכן שחלק מהתוכן כבר הועתק אל ${to}`) : error;
        }
        return { message: `הועתק אל ${await paths.label(to)}`, path: to };
      },
    }),

    defineAction({
      id: 'move_item',
      title: 'העברה או שינוי שם',
      minApprovals: 1,
      async validate(input) {
        const { source, to } = await destination(input);
        await paths.assertChangeable(source.path);
        return { from: source.path, to };
      },
      preview: ({ from, to }) => ({
        summary: path.dirname(from) === path.dirname(to) ? `שינוי השם של ${path.basename(from)}` : `העברה של ${path.basename(from)}`,
        fields: [pathField('מ', from), pathField('אל', to)],
      }),
      async run({ from, to }) {
        const renamesItself = paths.isInside(to, from) && paths.isInside(from, to);
        if (!renamesItself) await paths.assertVacant(to);
        try {
          await rename(from, to);
        } catch (error) {
          if (error.code === 'EXDEV') throw new UserError('היעד נמצא בכונן אחר. אפשר להעתיק לשם, ואז להעביר את המקור לסל המיחזור.');
          throw error;
        }
        return { message: `עכשיו זה נמצא ב-${await paths.label(to)}`, path: to };
      },
    }),

    defineAction({
      id: 'trash_item',
      title: 'העברה לסל המיחזור',
      minApprovals: 2,
      async validate({ path: input }) {
        const item = await paths.existing(input);
        await paths.assertChangeable(item.path);
        if (platform.hasRecycleBin && !(await platform.hasRecycleBin(item.path))) {
          throw new UserError('לכונן הזה אין סל מיחזור, והמחיקה הייתה סופית. לכן הפעולה לא מתבצעת.');
        }
        return { path: item.path, isFolder: item.isFolder, size: item.isFolder ? null : item.size };
      },
      preview: ({ path: target, isFolder, size }) => ({
        summary: `העברת ${isFolder ? 'התיקייה' : 'הקובץ'} ${path.basename(target)} לסל המיחזור`,
        confirm: 'כן, להעביר לסל המיחזור',
        fields: [pathField(isFolder ? 'תיקייה' : 'קובץ', target)],
        warnings: [
          ...(isFolder ? ['כל מה שנמצא בתוך התיקייה יעבור לסל יחד איתה'] : []),
          ...(size > 1_000_000_000 ? ['הקובץ גדול מאוד. אם אין לו מקום בסל המיחזור, המחשב עלול למחוק אותו לצמיתות'] : []),
        ],
      }),
      async run({ path: target }) {
        await paths.assertChangeable(target);
        if (!(await exists(target))) throw new UserError('הפריט כבר לא נמצא שם');
        await trash([target], { glob: false });
        if (await exists(target)) throw new UserError('הפריט לא הועבר לסל המיחזור');
        return { message: `עבר לסל המיחזור: ${path.basename(target)}. אפשר לשחזר אותו משם.` };
      },
    }),
  ];
}
