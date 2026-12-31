import { asOf, formatDay, formatTime, greeting, sameDay } from '../text.js';
import { changePhrase, storySentence } from './speech.js';

const HEADLINE_SYMBOLS = ['^GSPC', '^IXIC', '^TA125.TA', 'ILS=X', 'BTC-USD'];
const STORIES_TO_READ = 3;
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
  if (business) segments.push({ panel: 'business', storyId: business.id, text: `בכלכלה: ${storySentence(business)}` });
  return segments;
}

export function marketSegments(markets, now) {
  const entries = [...markets.overview, ...markets.watchlist];
  const withQuote = entries.filter((entry) => entry.quote);
  if (!withQuote.length) return [{ panel: 'markets', text: markets.refreshing ? 'נתוני השווקים עדיין נטענים.' : 'אין כרגע נתונים מהשווקים.' }];
  const headline = markets.overview.filter((entry) => HEADLINE_SYMBOLS.includes(entry.symbol) && entry.quote);
  const segments = [];
  if (headline.length) {
    const today = headline.filter((entry) => sameDay(entry.quote.marketTime, now));
    const older = headline.filter((entry) => !today.includes(entry));
    const phrase = (list) => list.map((entry) => `${entry.name}, ${changePhrase(entry.quote.changePct)}`).join('. ');
    const parts = [];
    if (today.length) parts.push(`בשווקים: ${phrase(today)}.`);
    if (older.length) parts.push(`ביום המסחר האחרון: ${phrase(older)}.`);
    segments.push({ panel: 'markets', text: parts.join(' ') });
  }
  const unusual = [...new Map(entries.filter((entry) => entry.unusual && now - entry.quote.marketTime < 24 * 3_600_000).map((entry) => [entry.symbol, entry])).values()];
  if (unusual.length) {
    segments.push({ panel: 'markets', text: `תנועות חריגות: ${unusual.slice(0, 4).map((entry) => `${entry.name}, ${changePhrase(entry.quote.changePct)}`).join('. ')}.` });
  }
  return segments;
}
