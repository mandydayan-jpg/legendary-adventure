import { createHash } from 'node:crypto';

/**
 * מקבץ כותרות שונות על אותו אירוע לסיפור אחד, ומדרג את הסיפורים לפי גודלם.
 * הכול חישוב פשוט על הטקסט המקורי. שום טקסט לא נוצר כאן.
 *
 * אתר נספר בסיפור רק אם הכותרת שלו קשורה ישירות לכותרת המרכזית. קשר דרך כותרת שלישית לא מספיק,
 * כי כך מתחברים בטעות אירועים שונים.
 */

// הספים נקבעו על יותר מאלף כותרות אמיתיות בכל שפה. עדיף לפספס חיבור מאשר לחבר בטעות שני אירועים שונים.
const MIN_SIMILARITY = { he: { 2: 0.6, 3: 0.38, more: 0.36 }, en: { 2: 0.6, 3: 0.5, more: 0.36 } }; // לפי מספר המילים המשותפות
const MIN_SHARED_IN_GROUP = 0.65; // משקל המילים המשותפות כש-Google News כבר קישר בין הכתבות
const MIN_CORPUS = 1000; // מונע ממילה להיחשב שכיחה רק כי נטענו מעט כותרות

const STOP_WORDS = new Set(
  `של על את עם לא כי גם או אם זה זו זאת הוא היא הם הן אני אנחנו יש אין כל עוד אחרי לפני בין עד מה מי איך למה כמה כך כמו יותר פחות רק כבר
   היום אתמול מחר נגד אל אך אבל הזה הזאת האם להיות היה היתה הייתה היו יהיה תהיה יהיו שנה שנים לאחר בעקבות תוך צפו תיעוד בלעדי דיווח מבזק עדכון
   חדש חדשה חדשים אחד אחת שני שתי ידי ליד מול בגלל למרות כאשר כדי אותו אותה שלו שלה שלהם
   the a an and or of to in on at for from by with as is are was were be been has have had will would can could should it its this that these those
   he she they his her their you your we our not no new more most after before over under about into than then says say said how what why who when where
   up down out off amid live update updates watch video`.split(/\s+/),
);

/** קיצורים נפוצים, כדי שכותרת עם ת"א וכותרת עם "תל אביב" יתחברו. */
const ABBREVIATIONS = Object.entries({
  'ת"א': 'תל אביב', 'ב"ש': 'באר שבע', 'פ"ת': 'פתח תקווה', 'ר"ג': 'רמת גן', 'ראשל"צ': 'ראשון לציון', 'ארה"ב': 'ארצות הברית', 'רה"מ': 'ראש הממשלה',
  'יו"ש': 'יהודה ושומרון', 'ביהמ"ש': 'בית המשפט', 'ביה"ח': 'בית החולים', 'ביה"ס': 'בית הספר',
}).map(([short, full]) => [new RegExp(`(?<![\\p{L}\\p{N}])([והבלמשכ]{0,2})${short.replace('"', '["״]')}(?![\\p{L}\\p{N}])`, 'gu'), `$1${full}`]);

/** צירופים שהם שם אחד. בלי זה "תל אביב" נספר כשתי מילים משותפות. */
const PHRASES = [
  'תל אביב', 'באר שבע', 'ראשון לציון', 'פתח תקווה', 'רמת גן', 'כפר סבא', 'בית שמש', 'קריית שמונה', 'קריית גת', 'בני ברק', 'בת ים', 'מודיעין עילית',
  'ניו יורק', 'לוס אנג\'לס', 'ארצות הברית', 'רצועת עזה', 'יהודה ושומרון', 'הבית הלבן', 'וול סטריט', 'ערב הסעודית', 'דרום קוריאה', 'צפון קוריאה',
  'ראש הממשלה', 'ראש ממשלת', 'ראש העיר', 'בית המשפט', 'בית משפט', 'בית ספר', 'בית הספר', 'בית חולים', 'בית החולים', 'מזג האוויר', 'שוק ההון', 'ליגת העל', 'ליגת האלופות',
  'new york', 'los angeles', 'white house', 'prime minister', 'supreme court', 'wall street', 'united states', 'united kingdom', 'middle east', 'north korea', 'south korea',
  'hong kong', 'saudi arabia', 'federal reserve', 'premier league', 'champions league',
].map((phrase) => {
  const words = phrase.replace(/'/g, '').split(' ');
  return [new RegExp(`(?<![\\p{L}\\p{N}])([והבלמשכ]{0,2})${words.join('[\\s-]+')}(?![\\p{L}\\p{N}])`, 'gu'), `$1${words.join('')}`];
});

const HEBREW_WORD = /^[\u05d0-\u05ea]+$/;
const PREFIXES = new Set('והבלמשכ');

export function tokenize(title) {
  let text = title.toLowerCase().replace(/[\u0591-\u05c7]/g, '');
  for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
  text = text
    .replace(/(?<![\p{L}\p{N}])([a-z]{1,2})-(\d{1,4})(?!\d)/gu, '$1$2') // F-35 ו-F35 הם אותו דבר
    .replace(/(?<=\p{L})["'׳״‘’“”`](?=\p{L})/gu, '');
  for (const [pattern, replacement] of PHRASES) text = text.replace(pattern, replacement);
  const words = text.split(/[^\p{L}\p{N}]+/u);
  const tokens = new Set();
  for (let word of words) {
    if (!word || STOP_WORDS.has(word)) continue;
    if (/^\d{1,2}$/.test(word)) continue; // מספרים קטנים משתנים תוך כדי האירוע (3 פצועים, 5 פצועים)
    if (/^[a-z]+$/.test(word) && word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) word = word.slice(0, -1);
    if (word.length > 1) tokens.add(word);
  }
  return [...tokens];
}

/** "בממשלה" ו"הממשלה" הן אותה מילה - אבל רק אם "ממשלה" באמת מופיעה בכותרות. */
function stripPrefix(token, vocabulary) {
  let current = token;
  for (let i = 0; i < 2; i += 1) {
    const rest = current.slice(1);
    if (!HEBREW_WORD.test(current) || rest.length < 3 || !PREFIXES.has(current[0]) || !vocabulary.has(rest)) break;
    current = rest;
  }
  return current;
}

/** אותה כותרת, גם אם הפיסוק או האותיות הגדולות שונים. */
export const titleKey = (title) => title.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();

/** אותה כותרת מאותו אתר שהגיעה מכמה פידים היא כותרת אחת. */
function mergeDuplicates(mentions) {
  const byKey = new Map();
  for (const mention of mentions) {
    const key = `${mention.outlet}|${titleKey(mention.title)}`;
    const existing = byKey.get(key);
    const headline = existing ?? { ...mention, groups: new Set(), votes: [] };
    if (!existing) byKey.set(key, headline);
    if (mention.group) headline.groups.add(mention.group);
    if (mention.category) headline.votes.push({ feed: mention.feed, category: mention.category, specific: mention.specific });
    headline.prominence = Math.max(headline.prominence, mention.prominence);
    if (!headline.images.length) headline.images = mention.images;
    headline.summary ||= mention.summary;
    // קישור ישיר לאתר עדיף על קישור דרך Google News.
    if (!mention.viaAggregator && headline.viaAggregator) {
      headline.link = mention.link;
      headline.viaAggregator = false;
    }
    if (mention.publishedAt && (!headline.publishedAt || mention.publishedAt < headline.publishedAt)) headline.publishedAt = mention.publishedAt;
    if ((mention.groupPublishedAt ?? 0) > (headline.groupPublishedAt ?? 0)) headline.groupPublishedAt = mention.groupPublishedAt;
  }
  return [...byKey.values()];
}

/** מילה נדירה ("קובה") מעידה על קשר הרבה יותר ממילה שמופיעה בכל מקום ("ישראל"). */
function weighTokens(headlines) {
  const raw = headlines.map((headline) => tokenize(headline.title));
  const vocabulary = new Set(raw.flat());
  const frequency = new Map();
  const tokens = raw.map((list) => [...new Set(list.map((token) => stripPrefix(token, vocabulary)))]);
  for (const token of tokens.flat()) frequency.set(token, (frequency.get(token) ?? 0) + 1);
  const corpus = Math.max(MIN_CORPUS, headlines.length);
  headlines.forEach((headline, i) => {
    headline.tokens = new Map(tokens[i].map((token) => [token, Math.log(corpus / frequency.get(token)) / Math.log(corpus)]));
    headline.norm = Math.hypot(...headline.tokens.values());
  });
}

/** מידת הדמיון בין שתי כותרות, או 0 כשאין מספיק כדי לומר שהן על אותו אירוע. */
function relation(a, b) {
  const [small, large] = a.tokens.size <= b.tokens.size ? [a, b] : [b, a];
  let shared = 0;
  let sum = 0;
  let dot = 0;
  for (const [token, weight] of small.tokens) {
    if (!large.tokens.has(token)) continue;
    shared += 1;
    sum += weight;
    dot += weight * weight;
  }
  const similarity = dot / (a.norm * b.norm);
  const limits = MIN_SIMILARITY[a.lang];
  // בכותרת של שתי מילים אין מספיק כדי לזהות אירוע.
  if (shared >= 2 && small.tokens.size > 2 && similarity >= (limits[shared] ?? limits.more)) return similarity;
  // הקבוצות של Google News רחבות מהאירוע עצמו, ולכן נדרשת גם מילה משמעותית משותפת.
  return sum >= MIN_SHARED_IN_GROUP && [...a.groups].some((group) => b.groups.has(group)) ? similarity : 0;
}

/** @returns {Map} לכל כותרת, הכותרות שקשורות אליה ומידת הדמיון. */
function connect(headlines) {
  const links = new Map(headlines.map((headline) => [headline, new Map()]));
  const index = new Map();
  for (const headline of headlines) {
    const candidates = new Set();
    for (const token of headline.tokens.keys()) {
      if (!index.has(token)) index.set(token, []);
      for (const other of index.get(token)) candidates.add(other);
      index.get(token).push(headline);
    }
    for (const other of candidates) {
      const score = relation(headline, other);
      if (score === 0) continue;
      links.get(headline).set(other, score);
      links.get(other).set(headline, score);
    }
  }
  return links;
}

/**
 * בכל סיבוב נבחרת הכותרת שהכי הרבה אתרים קשורים אליה ישירות. היא הכותרת המרכזית, והקשורות אליה הן הסיפור.
 * @returns רשימות של כותרות, ובכל אחת המרכזית ראשונה ואחריה האחרות מהקרובה לרחוקה.
 */
function groupByEvent(headlines) {
  weighTokens(headlines);
  const links = connect(headlines);
  const size = new Map();
  const measure = (headline) => {
    const related = [...links.get(headline)].filter(([other]) => size.has(other));
    const outlets = new Set([headline.outlet, ...related.map(([other]) => other.outlet)]);
    // בין כותרות שוות, עדיפה כזו שהגיעה ישירות מהאתר, כי יש לה תקציר ותמונה.
    size.set(headline, outlets.size * 1000 + (headline.viaAggregator ? 0 : 500) + related.reduce((sum, [, score]) => sum + score, 0));
  };
  for (const headline of headlines) size.set(headline, 0);
  headlines.forEach(measure);

  const events = [];
  while (size.size) {
    let lead = null;
    for (const [headline, value] of size) if (lead === null || value > size.get(lead)) lead = headline;
    const related = [...links.get(lead)].filter(([other]) => size.has(other)).sort((a, b) => b[1] - a[1]).map(([other]) => other);
    const event = [lead, ...related];
    events.push(event);
    for (const headline of event) size.delete(headline);
    for (const other of new Set(event.flatMap((headline) => [...links.get(headline).keys()]))) if (size.has(other)) measure(other);
  }
  return events;
}

const CATEGORY_PRIORITY = ['sport', 'tech', 'science', 'culture', 'business', 'israel', 'world'];

/**
 * התחום הוא זה שהכי הרבה פידים שייכו אליו את הסיפור, ובשוויון זה שכלל יותר כתבות עליו.
 * פיד ראשי של אתר מכיל הכול, ולכן הוא קובע רק כשאף פיד ייעודי לא כלל את הסיפור.
 */
function categoryOf(event) {
  const votes = event.flatMap((headline) => headline.votes);
  const specific = votes.filter((vote) => vote.specific);
  const counted = specific.length ? specific : votes;
  const strength = (category) => {
    const own = counted.filter((vote) => vote.category === category);
    return new Set(own.map((vote) => vote.feed)).size * 1000 + own.length;
  };
  const best = Math.max(0, ...CATEGORY_PRIORITY.map(strength));
  const category = best === 0 ? 'general' : CATEGORY_PRIORITY.find((candidate) => strength(candidate) === best);
  // Google News מציג סיפורי טכנולוגיה גם תחת עסקים, ושם יש להם יותר כתבות.
  return category === 'business' && strength('tech') > 0 ? 'tech' : category;
}

function toStory(event, now, freshHours) {
  // השעה שמוצגת היא של הכותרת עצמה. כשהשעה של הכותרת המרכזית לא ידועה, מוצגת הקרובה אליה ביותר שהשעה שלה ידועה.
  const firstTimed = event.findIndex((headline) => headline.publishedAt);
  const lead = event[Math.max(firstTimed, 0)];
  const unchecked = event.slice(0, firstTimed < 0 ? event.length : firstTimed).find((headline) => !headline.timeChecked);
  const outlets = new Map();
  for (const headline of [lead, ...event]) {
    if (!outlets.has(headline.outlet)) outlets.set(headline.outlet, { id: headline.outlet, name: headline.outletName, title: headline.title, link: headline.link });
  }
  const times = event.map((headline) => headline.publishedAt).filter(Boolean);
  const latest = times.length ? Math.max(...times) : null;
  const recency = latest ? 15 * Math.max(0, 1 - (now - latest) / (freshHours * 3_600_000)) : 0;
  return {
    id: createHash('sha256').update(`${lead.outlet}|${lead.title}`).digest('hex').slice(0, 16),
    title: lead.title,
    link: lead.link,
    summary: lead.summary,
    images: event.find((headline) => headline.images.length)?.images ?? [],
    lang: lead.lang,
    category: categoryOf(event),
    outlets: [...outlets.values()],
    publishedAt: lead.publishedAt ?? null,
    unchecked: unchecked ? { link: unchecked.link, title: unchecked.title, outletName: unchecked.outletName, lang: unchecked.lang } : null,
    score: outlets.size * 10 + Math.max(...event.map((headline) => headline.prominence)) + recency,
  };
}

/**
 * @param freshHours אחרי כמה שעות סיפור כבר לא מקבל עדיפות על היותו חדש
 * @returns סיפורים ממוינים מהגדול לקטן. publishedAt הוא השעה של הכותרת שמוצגת.
 * unchecked היא כותרת מרכזית ממנה, שתוצג במקומה אם השעה שלה תימצא.
 */
export function buildStories(mentions, { now = Date.now(), maxAgeHours = 36, freshHours = 12 } = {}) {
  const oldest = now - maxAgeHours * 3_600_000;
  const isFresh = ({ publishedAt, groupPublishedAt }) => (publishedAt ?? groupPublishedAt ?? now) >= oldest;
  const byLanguage = groupBy(mentions, (mention) => mention.lang);
  const stories = [...byLanguage.values()].flatMap((group) => groupByEvent(mergeDuplicates(group).filter(isFresh)).map((event) => toStory(event, now, freshHours)));
  return stories.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

function groupBy(items, keyOf) {
  const map = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}
