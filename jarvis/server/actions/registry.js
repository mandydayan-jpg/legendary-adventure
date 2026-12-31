import { createFileActions } from './files.js';
import { createMessageActions } from './messages.js';
import { createSystemActions } from './system.js';
import { createWebActions } from './web.js';

/** כל הפעולות שהמערכת יודעת לבצע. מה שלא נמצא כאן, אי אפשר להפעיל. */
export function createActions({ platform, paths, settings, contacts }) {
  const all = [
    ...createWebActions({ platform }),
    ...createSystemActions({ platform, paths }),
    ...createFileActions({ platform, paths }),
    ...createMessageActions({ settings, contacts }),
  ];
  const actions = new Map(all.map((action) => [action.id, action]));
  if (actions.size !== all.length) throw new Error('יש שתי פעולות עם אותו מזהה');
  return actions;
}
