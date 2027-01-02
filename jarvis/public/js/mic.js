/** המיקרופון על המסך: בקשת ההרשאה, הוכחה שהוא באמת שומע, והסבר כשמשהו לא בסדר. */
import { $, h } from './dom.js';
import { program } from './program.js';
import { canListen, speechService } from './voice.js';

const LATER_KEY = 'jarvis-mic-later';
const CLAPS_MS = 1_200;
const NOTE_MS = 8_000;

const button = (label, onclick, kind = '') => h('button', { class: `btn ${kind}`, type: 'button', onclick }, label);

/** איזה מיקרופון נשמע עכשיו וכמה חזק. את הפס מזיז showLevel. */
const meter = (label) => [h('p', { class: 'state on' }, 'המיקרופון פועל'), h('div', { class: 'mic-level', 'aria-hidden': 'true' }), h('p', { class: 'hint' }, h('bdi', null, label))];

/** מצב המיקרופון, למסך ההמתנה ולהגדרות. */
export function micStatus(talk) {
  const { mic, permission } = talk;
  if (mic.problem) return [h('p', { class: 'warning' }, mic.problem), button('לנסות שוב', () => talk.allow())];
  if (mic.on) return meter(mic.label);
  if (permission === 'denied' && program.inWindow) return [h('p', { class: 'warning' }, 'המיקרופון חסום, כי כך נבחר כשהופיעה השאלה אם לאשר אותו. המסך ייפתח מחדש, והשאלה תופיע שוב.'), button('לשאול אותי שוב', program.askAgain)];
  if (permission === 'denied') return [h('p', { class: 'warning' }, 'המיקרופון חסום בדפדפן. לוחצים על הסמל שליד הכתובת, בראש החלון, ומאשרים אותו.')];
  if (permission === 'prompt') return [button('להפעיל מיקרופון', () => talk.allow())];
  return [];
}

/** עוצמה של 0 עד 1, לפי דציבלים: כמו שהאוזן שומעת. */
export function showLevel(level) {
  const shown = Math.max(0, 1 + Math.log10(level + 1e-6) / 3);
  for (const bar of document.getElementsByClassName('mic-level')) bar.style.setProperty('--level', shown.toFixed(2));
  return shown;
}

/** הכרטיס במסך ההמתנה. */
export function createMicCard({ talk, getVoice }) {
  const card = $('mic-card');
  let claps = 0;
  let timer = 0;
  let note = '';

  const words = canListen
    ? ` את המילים מזהה שירות הדיבור ${speechService()}, ולכן מה שנאמר נשלח אליו.`
    : ' הדפדפן הזה לא מזהה מילים, ולכן את הבקשות כותבים.';
  const invitation = () => [
    h('h2', null, 'להעיר במחיאות כף, ולעצור את ההקראה בדיבור'),
    h('p', null, 'צריך לאשר את המיקרופון פעם אחת.'),
    h('p', { class: 'hint' }, 'מחיאות כף, והרגע שבו מתחילים לדבר, מזוהים במחשב הזה.', words),
    h('div', { class: 'buttons' }, button('להפעיל מיקרופון', () => talk.allow(), 'solid'), button('לא עכשיו', () => { localStorage.setItem(LATER_KEY, 'yes'); draw(); })),
  ];

  const used = () => Boolean(getVoice()?.clapWake || getVoice()?.bargeIn);
  const inviting = () => used() && talk.permission === 'prompt' && !talk.mic.on && !talk.mic.problem && localStorage.getItem(LATER_KEY) !== 'yes';

  function draw() {
    const content = inviting() ? invitation() : used() ? micStatus(talk) : [];
    card.replaceChildren(...content, ...(note && talk.mic.on ? [h('p', { class: 'note', role: 'status' }, note)] : []));
    card.hidden = content.length === 0;
    $('wake-hint').textContent = talk.mic.on && !talk.mic.problem ? 'שתי מחיאות כף, לחיצה או מקש רווח' : 'לחיצה או מקש רווח';
  }

  function say(text) {
    note = text;
    clearTimeout(timer);
    if (text) timer = setTimeout(() => say(''), NOTE_MS);
    draw();
  }

  return {
    draw,
    /** עוד לא ענו אם לאשר את המיקרופון. */
    get inviting() {
      return inviting();
    },
    /** נשמעה מחיאה. אם המסך לא התעורר אחריה, מסבירים מה חסר. */
    clap() {
      claps += 1;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const heard = claps;
        claps = 0;
        say(heard === 1 ? 'נשמעה מחיאה אחת. צריך שתיים, אחת אחרי השנייה.' : 'נשמעו כמה מחיאות. צריך בדיוק שתיים, עם רגע של שקט לפניהן ואחריהן.');
      }, CLAPS_MS);
    },
    /** המסך התעורר, ואין מה להסביר. */
    clear() {
      claps = 0;
      say('');
    },
  };
}
