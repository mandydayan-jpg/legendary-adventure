import { isFromToday } from '../markets/service.js';
import { CATEGORIES } from '../news/sources.js';
import { asOf, formatDay, formatTime, greeting, joinHebrew } from '../text.js';
import { changePhrase, storySentence } from './speech.js';

const HEADLINE_SYMBOLS = ['^GSPC', '^IXIC', '^TA125.TA', 'ILS=X', 'BTC-USD'];
const STORIES_TO_READ = 3;
const STOCKS_TO_READ = 8;
const STALE_MS = 45 * 60_000;

/**
 * התדריך הקולי. נבנה רק מנתונים שנטענו. כשחסר נתון, התדריך אומר שהוא חסר.
 * כל קטע יודע לאיזה פאנל הוא שייך, כדי שהמסך ידגיש אותו בזמן ההקראה.
 */
export function buildBriefing({ displayName, news, markets, waiting, now }) {
  const segments = [
    { panel: 'greeting', text: `${greeting(now)}${displayName ? `, ${displayName}` : ''}. היום ${formatDay(now)}, והשעה ${formatTime(now)}.` },
    ...newsSegments(news, now),
    ...marketSegments(markets, now),
  ];
  if (waiting > 0) segments.push({ panel: 'approvals', text: waiting === 1 ? 'פעולה אחת ממתינה לאישור.' : `${waiting} פעולות ממתינות לאישור.` });
  return segments;
}

/** הפאנל שבו הסיפור מוצג: סיפור שמופיע למעלה לא חוזר בפאנל של התחום שלו. */
const panelOf = (story, news, category) => (news.top.some(({ id }) => id === story.id) ? 'news' : category);

/** הסיפורים הגדולים של תחום אחד. */
export function categorySegments(news, category) {
  const { title } = CATEGORIES[category];
  const stories = (news.categories[category] ?? []).slice(0, STORIES_TO_READ);
  if (!stories.length) return [{ panel: category, text: `בתחום ${title} אין כרגע סיפור שמופיע בכמה מקורות.` }];
  return stories.map((story, i) => ({ panel: panelOf(story, news, category), storyId: story.id, text: `${i === 0 ? `${title}: ` : ''}${storySentence(story)}` }));
}

export function newsSegments(news, now) {
  if (!news.updatedAt) {
    return [{ panel: 'news', text: news.refreshing ? 'החדשות עדיין נטענות.' : 'אין כרגע חיבור למקורות החדשות, ולכן אין חדשות להציג.' }];
  }
  const stories = news.top.slice(0, STORIES_TO_READ);
  const age = now - news.updatedAt > STALE_MS ? `${asOf(news.updatedAt, now)}.` : '';
  if (!stories.length) return [{ panel: 'news', text: `${age} כרגע אין סיפור שמופיע בכמה מקורות במקביל.`.trim() }];
  const intro = stories.length === 1 ? 'הסיפור הגדול עכשיו:' : 'הסיפורים הגדולים עכשיו:';
  const segments = stories.map((story, i) => ({ panel: 'news', storyId: story.id, text: `${i === 0 ? `${intro} ` : ''}${storySentence(story)}` }));
  if (age) segments[0].text = `${age} ${segments[0].text}`;
  const business = news.categories.business?.find((story) => !stories.some((read) => read.id === story.id));
  if (business) segments.push({ panel: panelOf(business, news, 'business'), storyId: business.id, text: `בכלכלה: ${storySentence(business)}` });
  return segments;
}

const moves = (entries) => entries.map((entry) => `${entry.name}, ${changePhrase(entry.quote.changePct)}`).join('. ');

/** שינוי של היום ושינוי מיום מסחר קודם לא נאמרים יחד. */
function movesSentence(title, entries, now) {
  const today = entries.filter((entry) => isFromToday(entry.quote, now));
  const older = entries.filter((entry) => !today.includes(entry));
  return [today.length && `${title}: ${moves(today)}.`, older.length && `ביום המסחר האחרון: ${moves(older)}.`].filter(Boolean).join(' ');
}

export function marketSegments(markets, now) {
  const entries = [...markets.overview, ...markets.watchlist];
  const withQuote = entries.filter((entry) => entry.quote);
  if (!withQuote.length) return [{ panel: 'markets', text: markets.refreshing ? 'נתוני השווקים עדיין נטענים.' : 'אין כרגע נתונים מהשווקים.' }];
  const headline = markets.overview.filter((entry) => HEADLINE_SYMBOLS.includes(entry.symbol) && entry.quote);
  const segments = headline.length ? [{ panel: 'markets', text: movesSentence('בשווקים', headline, now) }] : [];
  const unusual = [...new Map(entries.filter((entry) => entry.unusual && now - entry.quote.marketTime < 24 * 3_600_000).map((entry) => [entry.symbol, entry])).values()];
  if (unusual.length) {
    segments.push({ panel: 'markets', text: `תנועות חריגות: ${moves(unusual.slice(0, 4))}.` });
  }
  return segments;
}

/** "מה מצב המניות שלי": רק מה שברשימת המעקב. */
export function watchlistSegments({ watchlist, refreshing }, now) {
  const say = (text) => [{ panel: 'watchlist', text }];
  if (!watchlist.length) return say('רשימת המעקב ריקה. אפשר לומר, למשל: "הוסף את אנבידיה למעקב".');
  const priced = watchlist.filter((entry) => entry.quote);
  if (!priced.length) return say(refreshing ? 'נתוני המניות עדיין נטענים.' : 'אין כרגע נתונים על המניות ברשימת המעקב.');
  const read = priced.slice(0, STOCKS_TO_READ);
  const missing = watchlist.filter((entry) => !entry.quote).map((entry) => entry.name);
  const segments = say(movesSentence('ברשימת המעקב', read, now));
  if (priced.length > read.length) segments.push(...say('שאר המניות מופיעות על המסך.'));
  if (missing.length) segments.push(...say(`אין כרגע נתון על ${joinHebrew(missing)}.`));
  return segments;
}
