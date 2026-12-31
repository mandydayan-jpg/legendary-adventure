import { ring, sparkline } from './charts.js';
import { externalLink, h } from './dom.js';
import { NO_DATA, STATES, ago, bytes, moment, number, price, reported, tidy } from './format.js';

/**
 * כל פונקציה כאן מתארת פאנל אחד: {id, title, className, span, source, stamp, content}.
 * הלוח מצייר את המסגרת, ובתחתית שלה את המקור והשעה.
 */

/** התמונה הראשונה שנטענת ורחבה מספיק. תמונה זעירה הייתה נמתחת ומיטשטשת. */
function image([first, ...others], className, minWidth) {
  const next = ({ target }) => (others.length ? target.setAttribute('src', others.shift()) : target.remove());
  const check = (event) => event.target.naturalWidth < minWidth && next(event);
  return first && h('img', { class: className, src: first, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: next, onload: check });
}

const direction = (story) => (story.lang === 'en' ? 'ltr' : 'rtl');

/** תקציר שנכתב על ידי AI תמיד מסומן ככזה. */
const aiSummary = (story) => story.ai && h('p', { class: 'ai-summary' }, h('span', { class: 'badge' }, 'תקציר AI'), ' ', tidy(story.ai));

function hero(story) {
  return h(
    'article',
    { class: 'hero', dataset: { story: story.id } },
    image(story.images, 'hero-image', 300),
    h('h3', { dir: direction(story) }, externalLink(story.link, null, story.title)),
    story.summary && h('p', { class: 'summary', dir: direction(story) }, story.summary),
    aiSummary(story),
    h('p', { class: 'meta' }, h('b', null, `${story.outlets.length} מקורות`), ` · ${ago(story.latestPublishedAt)}`),
    h('ul', { class: 'outlets' }, story.outlets.slice(0, 8).map((outlet) => h('li', null, externalLink(outlet.link, { title: outlet.title }, outlet.name))), story.outlets.length > 8 && h('li', { class: 'more' }, `ועוד ${story.outlets.length - 8}`)),
  );
}

export function storyRow(story) {
  return h(
    'li',
    { class: 'story', dataset: { story: story.id } },
    h('h3', { dir: direction(story) }, externalLink(story.link, null, story.title)),
    h('p', { class: 'meta', title: story.outlets.map((outlet) => outlet.name).join(', ') }, reported(story)),
    aiSummary(story),
  );
}

const empty = (text) => h('p', { class: 'empty' }, text);

function newsState(news) {
  if (news.updatedAt) return null;
  return news.refreshing ? 'טוען חדשות…' : 'אין כרגע חיבור למקורות החדשות';
}

export function topPanel(news) {
  const [first, ...rest] = news.top;
  const waiting = newsState(news);
  return {
    id: 'news',
    title: 'הסיפורים הגדולים',
    className: 'top',
    span: 2,
    source: news.updatedAt ? `${news.sourcesOk} מתוך ${news.sourcesTotal} מקורות ענו` : '',
    stamp: news.updatedAt ? `עודכן ${moment(news.updatedAt)}` : '',
    content: waiting ? empty(waiting) : first ? [hero(first), rest.length > 0 && h('ol', { class: 'stories' }, rest.map(storyRow))] : empty('כרגע אין סיפור שמופיע בכמה מקורות במקביל'),
  };
}

export function categoryPanels(news, categories) {
  const waiting = newsState(news);
  const read = new Set(news.top.map((story) => story.id));
  return Object.entries(categories).map(([id, { title }]) => {
    // סיפור שכבר מופיע למעלה לא חוזר כאן, אלא אם אין אחר בתחום.
    const all = news.categories[id] ?? [];
    const fresh = all.filter((story) => !read.has(story.id));
    const stories = (fresh.length ? fresh : all).slice(0, 3);
    return {
      id,
      title,
      className: 'category',
      content: stories.length ? [image(stories[0].images, 'category-image', 200), h('ul', { class: 'stories' }, stories.map(storyRow))] : empty(waiting ?? 'אין כרגע סיפור גדול בתחום'),
    };
  });
}

export function change(quote) {
  if (quote.changePct === null) return h('span', { class: 'change' }, NO_DATA);
  const flat = Math.abs(quote.changePct) < 0.005;
  const up = quote.changePct > 0;
  const word = flat ? 'ללא שינוי' : up ? 'עלייה' : 'ירידה';
  return h('span', { class: `change ${flat ? '' : up ? 'up' : 'down'}`, dir: 'ltr' }, h('i', { 'aria-hidden': 'true' }, flat ? '■' : up ? '▲' : '▼'), h('span', { class: 'sr' }, word), `${number(Math.abs(quote.changePct))}%`);
}

function quoteRow(entry, onRemove) {
  const { quote } = entry;
  const status = entry.error ? h('span', { class: 'warn', title: entry.error }, quote ? 'לא התעדכן' : NO_DATA) : entry.unusual ? h('span', { class: 'warn' }, 'תנועה חריגה') : null;
  return h(
    'tr',
    { dataset: { symbol: entry.symbol } },
    h('th', { scope: 'row' }, h('span', { class: 'name', title: quote?.fullName || entry.symbol }, entry.name), h('span', { class: 'at' }, quote && h('span', { title: 'שעת המחיר' }, moment(quote.marketTime)), ' ', status)),
    h('td', { class: 'chart' }, quote && sparkline(quote, entry.kind)),
    h('td', { class: 'price' }, quote && [h('span', { class: 'num', dir: 'auto' }, price(quote, entry.kind)), change(quote)]),
    onRemove && h('td', { class: 'remove' }, h('button', { class: 'x', type: 'button', 'aria-label': `הסרת ${entry.name} מהרשימה`, title: 'הסרה', onclick: () => onRemove(entry) }, '×')),
  );
}

const quoteTable = (entries, label, onRemove) =>
  h(
    'table',
    { class: 'quotes', 'aria-label': label },
    h('thead', { class: 'sr' }, h('tr', null, ['שם ושעת המחיר', 'גרף יומי', 'מחיר ושינוי יומי', ...(onRemove ? ['הסרה'] : [])].map((name) => h('th', { scope: 'col' }, name)))),
    h('tbody', null, entries.map((entry) => quoteRow(entry, onRemove))),
  );

export function marketsPanel(markets) {
  const any = markets.overview.some((entry) => entry.quote);
  return {
    id: 'markets',
    title: 'שווקים',
    className: 'markets',
    source: 'מקור: Yahoo Finance. ייתכן עיכוב',
    stamp: markets.updatedAt ? `עודכן ${moment(markets.updatedAt)}` : '',
    content: any ? quoteTable(markets.overview, 'שווקים') : empty(markets.refreshing ? 'טוען מחירים…' : 'אין כרגע נתונים מהשווקים'),
  };
}

export function watchlistPanel(markets, { onAdd, onRemove }) {
  const form = h(
    'form',
    { class: 'add', onsubmit: (event) => { event.preventDefault(); onAdd(event.target.elements.symbol.value, event.target); } },
    h('input', { name: 'symbol', type: 'text', dir: 'auto', maxlength: 20, required: true, autocomplete: 'off', placeholder: 'NVDA', 'aria-label': 'סימול או שם של מניה להוספה' }),
    h('button', { class: 'btn', type: 'submit' }, 'הוספה'),
  );
  return {
    id: 'watchlist',
    title: 'המניות שלי',
    className: 'watchlist',
    source: markets.watchlist.length ? 'מקור: Yahoo Finance. ייתכן עיכוב' : '',
    content: [markets.watchlist.length ? quoteTable(markets.watchlist, 'המניות שלי', onRemove) : empty('עוד אין מניות ברשימה. אפשר להוסיף לפי סימול באנגלית, או לפי שם של חברה מוכרת.'), form],
  };
}

export function computerPanel(status, battery) {
  const base = { id: 'system', title: 'המחשב', className: 'computer' };
  if (!status) return { ...base, content: empty('מודד…') };
  const memory = status.memoryUsed === null ? null : (status.memoryUsed / status.memoryTotal) * 100;
  const disk = status.diskTotal ? ((status.diskTotal - status.diskFree) / status.diskTotal) * 100 : null;
  return {
    ...base,
    source: battery ? `סוללה ${battery.percent}%${battery.charging ? ', בטעינה' : ''}` : '',
    stamp: `נמדד ${moment(status.measuredAt)}`,
    content: h('div', { class: 'rings' }, ring(status.cpuPercent, 'מעבד', 'עומס'), ring(memory, 'זיכרון', `${bytes(status.memoryUsed)} מתוך ${bytes(status.memoryTotal)}`), ring(disk, 'דיסק', `${bytes(status.diskFree)} פנויים`)),
  };
}

export function logRow(entry) {
  return h('li', { class: `log ${entry.status}` }, h('span', { class: 'log-state' }, STATES[entry.status] ?? entry.status), h('span', { class: 'log-title' }, tidy(entry.title)), h('span', { class: 'log-time num', dir: 'ltr' }, moment(entry.at)), entry.detail && h('p', null, tidy(entry.detail)));
}

export function activityPanel(log) {
  return { id: 'activity', title: 'פעולות אחרונות', className: 'activity', content: log.length ? h('ul', { class: 'logs' }, log.slice(0, 4).map(logRow)) : empty('עוד לא בוצעו פעולות') };
}
