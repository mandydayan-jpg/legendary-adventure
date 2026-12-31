import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EXAMPLES } from '../public/js/examples.js';
import { parseCommand } from '../server/assistant/commands.js';
import { Contacts } from '../server/contacts.js';
import { tempDir } from './helpers.js';

function setup(t) {
  const contacts = new Contacts(path.join(tempDir(t), 'contacts.json'));
  contacts.save({ name: 'דנה כהן', phone: '0501234567', email: 'dana@example.com' });
  contacts.save({ name: 'לירון', phone: '0501234568' });
  contacts.save({ name: 'אמא', phone: '0501234569' });
  return (text) => parseCommand(text, { contacts, watchlist: [{ symbol: 'LUMI.TA', name: 'לאומי' }] });
}

const action = (name, params = {}) => ({ type: 'action', action: name, params });
const whatsapp = (to, text, unknown = false) => ({ type: 'message', channel: 'whatsapp', to, text, unknown });
const email = (to, subject, text, unknown = false) => ({ type: 'message', channel: 'email', to, subject, text, unknown });

test('פקודות נפוצות בעברית מובנות נכון', (t) => {
  const parse = setup(t);
  const expected = {
    'עצור הכול': { type: 'stop', cancel: true },
    'שקט': { type: 'stop', cancel: false },
    'Wake up, daddy\'s home.': { type: 'briefing' },
    'ג\'רוויס, מה חדש?': { type: 'briefing' },
    'בוקר טוב': { type: 'briefing' },
    'חדשות': { type: 'news', category: null },
    'חדשות ספורט': { type: 'news', category: 'sport' },
    'מה חדש בכלכלה?': { type: 'news', category: 'business' },
    'מה קורה בעולם': { type: 'news', category: 'world' },
    'חדשות על בנק ישראל': { type: 'newsTopic', query: 'בנק ישראל' },
    'פתח את הכתבה השנייה': { type: 'openStory', index: 1 },
    'מה מצב הבורסה': { type: 'markets' },
    'מה שער הדולר?': { type: 'quote', symbol: 'ILS=X', name: 'דולר / שקל' },
    'מה המחיר של NVDA': { type: 'quote', symbol: 'NVDA', name: 'אנבידיה' },
    'לאומי': { type: 'quote', symbol: 'LUMI.TA', name: 'לאומי' },
    'הוסף את NVDA לרשימת המעקב': { type: 'watch', op: 'add', query: 'NVDA' },
    'הסר את טסלה מהרשימה': { type: 'watch', op: 'remove', query: 'טסלה' },
    'פתח ynet': action('open_url', { url: 'https://www.ynet.co.il/' }),
    'תפתח את יוטיוב בבקשה': action('open_url', { url: 'https://www.youtube.com/' }),
    'פתח את האתר example.com': action('open_url', { url: 'example.com' }),
    'פתח אתר מומצא': { type: 'unknownSite', name: 'מומצא' },
    'פתח כרום': action('open_app', { name: 'כרום' }),
    'פתח את תיקיית ההורדות': action('open_folder', { path: 'ההורדות' }),
    'פתח תיקיית חשבוניות': { type: 'files', query: 'חשבוניות', kind: 'folder' },
    'חפש קובץ חוזה': { type: 'files', query: 'חוזה' },
    'חפש מזג אוויר בירושלים': action('web_search', { query: 'מזג אוויר בירושלים' }),
    'סגור את כרום': action('close_app', { name: 'כרום' }),
    'כבה את המחשב': action('power', { mode: 'shutdown' }),
    'סגור את המחשב': action('power', { mode: 'shutdown' }),
    'הפעל מחדש את המחשב': action('power', { mode: 'restart' }),
    'בטל כיבוי': action('cancel_power'),
    'נעל את המחשב': action('lock_screen'),
    'צלם מסך': action('screenshot'),
    'הנמך את הווליום': action('volume', { direction: 'down' }),
    'מה מצב המחשב': { type: 'system' },
    'צור תיקייה חדשה בשם חשבוניות במסמכים': action('create_folder', { name: 'חשבוניות', folder: 'מסמכים' }),
    'הפעל את הידיים': { type: 'screen', what: 'handsOn' },
    'שליטה בידיים': { type: 'screen', what: 'handsOn' },
    'כבה את המצלמה': { type: 'screen', what: 'handsOff' },
    'הדרכה': { type: 'screen', what: 'handsTutorial' },
    'איך מזיזים את הפאנלים?': { type: 'screen', what: 'handsTutorial' },
    'סדר את המסך': { type: 'screen', what: 'tidy' },
    'סגור מצלמה': action('close_app', { name: 'מצלמה' }),
    'תזכיר לי מחר להתקשר': { type: 'noReminders' },
    'מה השעה': { type: 'time' },
  };
  for (const [text, intent] of Object.entries(expected)) assert.deepEqual(parse(text), intent, text);
});

test('הודעות: הנמען והתוכן מופרדים נכון, והתוכן לא משתנה', (t) => {
  const parse = setup(t);
  const expected = {
    'שלח הודעה לדנה אני מאחר בעשר דקות': whatsapp('דנה', 'אני מאחר בעשר דקות'),
    'שלח וואטסאפ לדנה כהן: שלום, מה שלומך?': whatsapp('דנה כהן', 'שלום, מה שלומך?'),
    'שלח ללירון שלום מה נשמע': whatsapp('לירון', 'שלום מה נשמע'),
    'תכתוב לאמא שאני בדרך': whatsapp('אמא', 'אני בדרך'),
    'שלח לאמא שבת שלום!': whatsapp('אמא', 'שבת שלום!'),
    'שלח לדנה בוואטסאפ שזה מוכן.': whatsapp('דנה', 'זה מוכן.'),
    'שלח הודעה לדנה בוואטסאפ מה קורה': whatsapp('דנה', 'מה קורה'),
    'שלח הודעה לדנה: תודה': whatsapp('דנה', 'תודה'),
    'שלח הודעה ל-050-7654321 היי': whatsapp('050-7654321', 'היי'),
    'שלח הודעה ל 052 765 4321 היי': whatsapp('052 765 4321', 'היי'),
    'שלח הודעה לדנה': whatsapp('דנה', ''),
    'שלח ליוסי שאני מאחר': whatsapp('יוסי', 'אני מאחר', true),
    'שלח מייל לדנה נושא פגישה תוכן נפגש מחר': email('דנה', 'פגישה', 'נפגש מחר'),
    'שלח מייל ל-a@b.com: שלום': email('a@b.com', '', 'שלום'),
  };
  for (const [text, intent] of Object.entries(expected)) assert.deepEqual(parse(text), intent, text);
  assert.equal(parse('שלח הודעה לדנה: שורה 1\nשורה  2').text, 'שורה 1\nשורה  2');
});

test('פקודת מחשב ופתק נשארים מילה במילה', (t) => {
  const parse = setup(t);
  assert.deepEqual(parse('הרץ פקודה: dir ".\\a  b" .'), action('run_command', { command: 'dir ".\\a  b" .' }));
  assert.deepEqual(parse('הרץ פקודה echo `date`?'), action('run_command', { command: 'echo `date`?' }));
  assert.deepEqual(parse('רשום פתק: מה לקנות? תודה'), action('create_note', { text: 'מה לקנות? תודה' }));
});

test('כל דוגמה שמופיעה במסך העזרה ובמדריך היא בקשה שעובדת', (t) => {
  const parse = setup(t);
  const guide = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const rows = guide.slice(guide.indexOf('## מה אפשר לבקש'), guide.indexOf('## מה דורש אישור')).split('\n').filter((line) => line.startsWith('| ')).slice(2);
  const fromGuide = rows.flatMap((row) => row.split('|')[2].split('·')).map((example) => example.trim());
  assert.ok(fromGuide.length > 15);
  for (const example of [...EXAMPLES.flatMap(([, examples]) => examples), ...fromGuide]) {
    // "הרץ פקודה: " הוא התחלה, וההמשך נכתב על ידי מי שמבקש.
    assert.ok(parse(example.endsWith(': ') ? `${example}dir` : example), example);
  }
});

test('משפט לא מוכר לא הופך לפעולה', (t) => {
  const parse = setup(t);
  for (const text of ['מה דעתך על החיים', 'כתוב לי שיר', 'תשלח לי את הקובץ', 'כמה עולה אייפון', 'אני אוהב את כבה', '', '   ', 'אל תכבה את המחשב', 'אל תשלח לדנה כלום', 'מה יקרה אם אמחק את הקובץ']) {
    assert.equal(parse(text), null, text);
  }
});
