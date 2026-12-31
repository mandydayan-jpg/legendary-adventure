import { change } from './panels.js';
import { sparkline } from './charts.js';
import { $, externalLink, h } from './dom.js';
import { bytes, moment, price, reported, tidy } from './format.js';

/** חלון תוצאה: כתבות על נושא, קבצים שנמצאו, מחיר, או פלט של פקודה. */
export function createSpotlight({ propose }) {
  const dialog = $('spotlight');

  function open(title, ...content) {
    dialog.replaceChildren(
      h('header', null, h('h2', { id: 'spotlight-title' }, tidy(title)), h('button', { class: 'x', type: 'button', 'aria-label': 'סגירה', onclick: () => dialog.close() }, '×')),
      h('div', { class: 'content' }, content),
    );
    if (!dialog.open) dialog.show();
  }
  const section = (title, content) => h('section', { class: 'basis' }, h('h3', null, tidy(title)), content);

  const topicTitle = ({ query, inTitle }) => (inTitle ? `חדשות על ${query}` : `כתבות קרובות לנושא ${query}`);
  const articles = ({ items, hidden }) => [
    h('ul', { class: 'stories' }, items.map((item) => h(
      'li',
      { class: 'story' },
      h('h3', { dir: 'auto' }, externalLink(item.link, null, item.title)),
      h('p', { class: 'meta', title: item.outlets.map((outlet) => outlet.name).join(', ') }, reported(item)),
    ))),
    hidden > 0 && h('p', { class: 'notice' }, hidden === 1 ? 'סיפור קטן אחד לא מוצג.' : `${hidden} סיפורים קטנים לא מוצגים.`),
  ];

  const fileList = ({ items, complete }) => {
    const act = (label, action, params) => h('button', { class: 'btn', type: 'button', onclick: () => propose(action, params) }, label);
    return [
      h('ul', { class: 'files' }, items.map((item) => h(
        'li',
        null,
        h('div', null, h('b', { dir: 'auto' }, tidy(item.name)), h('p', { class: 'meta' }, `${item.kind === 'folder' ? 'תיקייה' : bytes(item.size)} · ${item.where} · ${item.modifiedAt ? moment(item.modifiedAt) : 'תאריך לא ידוע'}`)),
        h('div', { class: 'file-actions' }, item.kind === 'folder' ? act('פתיחה', 'open_folder', { path: item.path }) : act('פתיחה', 'open_file', { path: item.path }), act('לסל המיחזור', 'trash_item', { path: item.path })),
      ))),
      !complete && h('p', { class: 'notice' }, 'החיפוש נעצר לפני שעבר על כל התיקיות, וייתכן שיש עוד קבצים מתאימים.'),
    ];
  };

  const bigQuote = ({ symbol, kind, quote }) => [
    h('div', { class: 'big-quote' }, h('p', { class: 'num', dir: 'auto' }, price(quote, kind)), change(quote), sparkline(quote, kind)),
    h('p', { class: 'meta' }, `${quote.fullName || symbol} (${symbol}) · שעת המחיר ${moment(quote.marketTime)} · מקור: ${quote.provider}`),
  ];

  return {
    close: () => dialog.close(),
    get isOpen() {
      return dialog.open;
    },
    /** תוצאה של בקשה אחת, או של כמה בקשות במשפט אחד זו מתחת לזו. */
    results(answers) {
      // הקצר למעלה, כדי שמחיר לא ייעלם מתחת לרשימת כתבות.
      const found = [
        ...answers.map(({ quote }) => quote && [quote.name, bigQuote(quote)]),
        ...answers.map(({ topic }) => topic && [topicTitle(topic), articles(topic)]),
        ...answers.map(({ files }) => files && [`תוצאות עבור ${files.query}`, fileList(files)]),
      ].filter(Boolean);
      if (found.length === 1) open(...found[0]);
      else if (found.length) open('תוצאות', found.map((result) => section(...result)));
    },
    /** תשובה של ה-AI, ומתחתיה הנתונים האמיתיים שהיא נשענת עליהם. */
    ai({ question, text, quotes, topics, files }) {
      open(
        question,
        h('div', { class: 'ai-answer' }, h('span', { class: 'badge' }, 'תשובת AI'), text.split('\n').filter(Boolean).map((line) => h('p', { dir: 'auto' }, tidy(line)))),
        quotes.map((entry) => section(entry.name, bigQuote(entry))),
        topics.map((topic) => section(topicTitle(topic), articles(topic))),
        files && section(`קבצים: ${files.query}`, fileList(files)),
      );
    },
    output(title, message, text) {
      open(title, h('p', null, tidy(message)), text && h('pre', { dir: 'ltr' }, text));
    },
  };
}
