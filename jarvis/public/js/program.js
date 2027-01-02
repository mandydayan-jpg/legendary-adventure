/** המסך כתוכנה בחלון משלו: מזעור, יציאה, וקישורים שנפתחים בדפדפן הרגיל ולא בתוך החלון. */
import { place, post } from './api.js';
import { h, toast } from './dom.js';

export const BROWSERS = { chrome: 'Chrome', edge: 'Edge' };

const inWindow = place === 'window';

const tell = (what, more) => post('/window', { do: what, ...more }).then(() => true, (error) => {
  toast(error.message, { bad: true });
  return false;
});

async function exit() {
  // את החלון סוגרת התוכנה. לשונית רק המשתמש יכול לסגור.
  if ((await tell('exit')) && !inWindow) document.body.replaceChildren(h('p', { class: 'goodbye' }, 'ג׳רוויס נסגר. אפשר לסגור את הלשונית הזו.'));
}

export const program = {
  inWindow,
  /** החלון לא נפתח, ולכן המסך פתוח בלשונית של הדפדפן הרגיל. */
  inTab: place === 'tab',

  /** החלון ממוזער, או שחלון אחר מסתיר אותו. */
  get away() {
    return inWindow && document.hidden;
  },

  show: () => tell('show'),
  hide: () => (inWindow ? tell('hide') : toast('המסך פתוח בדפדפן, ואפשר למזער אותו משם.')),
  exit: () => (place ? exit() : toast('כדי לסגור את ג׳רוויס סוגרים את החלון שבו הוא הופעל.')),
  open: (url) => tell('open', { url }),

  /** המיקרופון או המצלמה נחסמו. החלון נפתח מחדש, והשאלה חוזרת. */
  askAgain: () => tell('askAgain'),

  /** מעבר לדפדפן האחר: קולות אחרים וזיהוי דיבור אחר. */
  switchTo: (browser) => tell('switch', { browser }),
};

// במסך מלא אין כפתורים של חלון, ולכן הם חלק מהמסך עצמו.
if (place) {
  for (const box of document.getElementsByClassName('window-buttons')) {
    box.append(...[
      inWindow && h('button', { class: 'btn', type: 'button', title: 'כדי לחזור: שתי מחיאות כף, או לחיצה על הסמל של ג׳רוויס', onclick: program.hide }, 'מזעור'),
      h('button', { class: 'btn', type: 'button', onclick: program.exit }, 'יציאה'),
    ].filter(Boolean));
  }
}

if (inWindow) {
  for (const type of ['click', 'auxclick']) {
    document.addEventListener(type, (event) => {
      const link = event.target.closest?.('a[target="_blank"]');
      if (!link || event.button > 1) return;
      event.preventDefault();
      program.open(link.href);
    });
  }
}
