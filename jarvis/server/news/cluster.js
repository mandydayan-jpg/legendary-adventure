import { createHash } from 'node:crypto';

/**
 * מקבץ כותרות שונות על אותו אירוע לסיפור אחד, ומדרג לפי כמה אתרים שונים דיווחו עליו.
 * הכול חישוב פשוט על הטקסט המקורי. שום טקסט לא נוצר כאן.
 */

// עדיף לפספס חיבור בין שתי כותרות מאשר לחבר בטעות שני אירועים שונים.
const SIMILARITY_THRESHOLD = 0.45;
const SHORT_TITLE_THRESHOLD = 0.6; // כשיש רק שתי מילים משותפות נדרש דמיון גבוה יותר

const STOP_WORDS = new Set(
  `של על את עם לא כי גם או אם זה זו זאת הוא היא הם הן אני אנחנו יש אין כל עוד אחרי לפני בין עד מה מי איך למה כמה כך כמו יותר פחות רק כבר
   היום אתמול מחר נגד אל אך אבל הזה הזאת האם להיות היה היתה הייתה היו יהיה תהיה יהיו שנה שנים לאחר בעקבות תוך צפו תיעוד בלעדי דיווח מבזק עדכון
   חדש חדשה חדשים אחד אחת שני שתי ידי ליד מול בגלל למרות כאשר כדי אותו אותה שלו שלה שלהם
   the a an and or of to in on at for from by with as is are was were be been has have had will would can could should it its this that these those
   he she they his her their you your we our not no new more most after before over under about into than then says say said how what why who when where
   up down out off amid live update updates watch video`.split(/\s+/),
);

/** צירופים שהם שם אחד. בלי זה "תל אביב" נספר כשתי מילים משותפות. */
const PHRASES = [
  'תל אביב', 'באר שבע', 'ראשון לציון', 'פתח תקווה', 'רמת גן', 'כפר סבא', 'בית שמש', 'קריית שמונה', 'קריית גת', 'בני ברק', 'בת ים', 'מודיעין עילית',
  'ניו יורק', 'לוס אנג\'לס', 'ארצות הברית', 'רצועת עזה', 'יהודה ושומרון', 'הבית הלבן', 'וול סטריט', 'ערב הסעודית', 'דרום קוריאה', 'צפון קוריאה',
  'ראש הממשלה', 'ראש ממשלת', 'ראש העיר', 'בית המשפט', 'בית משפט', 'בית ספר', 'בית חולים', 'בית החולים', 'מזג האוויר', 'שוק ההון', 'ליגת העל', 'ליגת האלופות',
  'new york', 'los angeles', 'white house', 'prime minister', 'supreme court', 'wall street', 'united states', 'united kingdom', 'middle east', 'north korea', 'south korea',
  'hong kong', 'saudi arabia', 'federal reserve', 'premier league', 'champions league',
].map((phrase) => {
  const words = phrase.replace(/'/g, '').split(' ');
  return [new RegExp(`(?<![\\p{L}\\p{N}])([והבלמשכ]{0,2})${words.join('\\s+')}(?![\\p{L}\\p{N}])`, 'gu'), `$1${words.join('')}`];
});

const HEBREW_WORD = /^[\u05d0-\u05ea]+$/;
const PREFIXES = new Set('והבלמשכ');

export function tokenize(title) {
  let text = title
    .toLowerCase()
    .replace(/[\u0591-\u05c7]/g, '')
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

class UnionFind {
  #parent = [];
  add() {
    this.#parent.push(this.#parent.length);
    return this.#parent.length - 1;
  }
  find(x) {
    while (this.#parent[x] !== x) {
      this.#parent[x] = this.#parent[this.#parent[x]];
      x = this.#parent[x];
    }
    return x;
  }
  union(a, b) {
    this.#parent[this.find(a)] = this.find(b);
  }
}

/** אותה כותרת מאותו אתר שהגיעה מכמה פידים היא אזכור אחד. */
function mergeDuplicates(mentions) {
  const byKey = new Map();
  const groups = new UnionFind();
  const groupIndex = new Map();
  for (const mention of mentions) {
    const key = `${mention.lang}|${mention.outlet}|${mention.title.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()}`;
    if (mention.group && !groupIndex.has(mention.group)) groupIndex.set(mention.group, groups.add());
    const group = mention.group ? groupIndex.get(mention.group) : groups.add();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...mention, group, votes: mention.category ? [{ category: mention.category, specific: mention.specific }] : [] });
      continue;
    }
    groups.union(group, existing.group);
    if (mention.category) existing.votes.push({ category: mention.category, specific: mention.specific });
    existing.position = Math.min(existing.position, mention.position);
    existing.image ||= mention.image;
    // קישור ישיר לאתר עדיף על קישור דרך Google News.
    if (!mention.viaAggregator && existing.viaAggregator) {
      existing.link = mention.link;
      existing.viaAggregator = false;
    }
    existing.summary ||= mention.summary;
    if (mention.publishedAt && (!existing.publishedAt || mention.publishedAt < existing.publishedAt)) existing.publishedAt = mention.publishedAt;
  }
  const units = new Map();
  for (const mention of byKey.values()) {
    const root = groups.find(mention.group);
    if (!units.has(root)) units.set(root, []);
    units.get(root).push(mention);
  }
  return [...units.values()];
}

function similarity(a, b) {
  const [small, large] = a.tokens.size <= b.tokens.size ? [a, b] : [b, a];
  let dot = 0;
  let shared = 0;
  for (const [token, weight] of small.tokens) {
    if (!large.tokens.has(token)) continue;
    dot += weight * weight;
    shared += 1;
  }
  if (shared < 2) return 0;
  const score = dot / (a.norm * b.norm);
  return shared === 2 && score < SHORT_TITLE_THRESHOLD ? 0 : score;
}

function groupByTopic(mentions) {
  const units = mergeDuplicates(mentions);
  const all = units.flat();

  const raw = new Map(all.map((mention) => [mention, tokenize(mention.title)]));
  const vocabulary = new Set([...raw.values()].flat());
  const frequency = new Map();
  for (const mention of all) {
    const tokens = [...new Set(raw.get(mention).map((token) => stripPrefix(token, vocabulary)))];
    raw.set(mention, tokens);
    for (const token of tokens) frequency.set(token, (frequency.get(token) || 0) + 1);
  }
  // מילה שמופיעה במעט כותרות שווה 1. מילים שמופיעות בכל מקום ("ישראל") שוות פחות.
  // הסף נדיב בכוונה, כדי שמילות המפתח של סיפור ענק לא ייחשבו למילים שכיחות.
  const common = Math.max(12, all.length * 0.025);
  const weightOf = (count) => (count <= common ? 1 : Math.max(0.25, Math.log(all.length / count) / Math.log(all.length / common)));
  for (const mention of all) {
    mention.tokens = new Map(raw.get(mention).map((token) => [token, weightOf(frequency.get(token))]));
    mention.norm = Math.sqrt([...mention.tokens.values()].reduce((sum, weight) => sum + weight * weight, 0));
  }

  const clusters = [];
  const index = new Map();
  const ordered = units.sort((a, b) => b.length - a.length || Math.min(...a.map((m) => m.position)) - Math.min(...b.map((m) => m.position)));
  for (const unit of ordered) {
    const candidates = new Set();
    for (const mention of unit) {
      for (const token of mention.tokens.keys()) {
        for (const cluster of index.get(token) || []) candidates.add(cluster);
      }
    }
    let best = null;
    let bestScore = SIMILARITY_THRESHOLD;
    for (const cluster of candidates) {
      let score = 0;
      for (const mention of unit) for (const member of cluster) score = Math.max(score, similarity(mention, member));
      if (score >= bestScore) {
        bestScore = score;
        best = cluster;
      }
    }
    const target = best || [];
    if (!best) clusters.push(target);
    for (const mention of unit) {
      target.push(mention);
      for (const token of mention.tokens.keys()) {
        if (!index.has(token)) index.set(token, new Set());
        index.get(token).add(target);
      }
    }
  }
  return clusters;
}

const CATEGORY_PRIORITY = ['sport', 'tech', 'science', 'culture', 'business', 'world', 'israel'];

/** פיד ראשי של אתר מכיל הכול, ולכן הוא קובע תחום רק כשאף פיד ייעודי לא כלל את הסיפור. */
function categoryOf(cluster) {
  const votes = cluster.flatMap((mention) => mention.votes);
  const specific = votes.filter((vote) => vote.specific);
  const counted = specific.length ? specific : votes;
  const count = (category) => counted.filter((vote) => vote.category === category).length;
  const best = Math.max(0, ...CATEGORY_PRIORITY.map(count));
  return best === 0 ? 'general' : CATEGORY_PRIORITY.find((category) => count(category) === best);
}

/** הכותרת שמוצגת היא כותרת אמיתית: זו שהכי דומה לשאר הכותרות בסיפור. */
function pickRepresentative(cluster) {
  let best = cluster[0];
  let bestScore = -1;
  for (const mention of cluster) {
    let score = mention.viaAggregator ? 0 : 0.15;
    if (cluster.length > 1) {
      for (const other of cluster) if (other !== mention) score += similarity(mention, other) / (cluster.length - 1);
    }
    if (score > bestScore) {
      best = mention;
      bestScore = score;
    }
  }
  return best;
}

function toStory(cluster, now) {
  const lead = pickRepresentative(cluster);
  const outlets = new Map();
  for (const mention of [lead, ...cluster]) {
    if (!outlets.has(mention.outlet)) outlets.set(mention.outlet, { id: mention.outlet, name: mention.outletName, title: mention.title, link: mention.link });
  }
  const times = cluster.map((mention) => mention.publishedAt).filter(Boolean);
  const latest = times.length ? Math.max(...times) : null;
  const ageHours = latest ? (now - latest) / 3_600_000 : 12;
  const recency = ageHours <= 3 ? 5 : ageHours <= 6 ? 3 : ageHours <= 12 ? 1 : 0;
  const prominence = Math.max(0, 5 - Math.min(...cluster.map((mention) => mention.position)) * 0.5);
  return {
    id: createHash('sha256').update(`${lead.outlet}|${lead.title}`).digest('hex').slice(0, 16),
    title: lead.title,
    link: lead.link,
    outletName: lead.outletName,
    summary: lead.summary,
    image: lead.image || cluster.find((mention) => mention.image)?.image || null,
    lang: lead.lang,
    category: categoryOf(cluster),
    outlets: [...outlets.values()],
    firstPublishedAt: times.length ? Math.min(...times) : null,
    latestPublishedAt: latest,
    score: outlets.size * 10 + prominence + recency,
  };
}

/** @returns סיפורים ממוינים מהגדול לקטן. */
export function buildStories(mentions, { now = Date.now(), maxAgeHours = 36 } = {}) {
  const oldest = now - maxAgeHours * 3_600_000;
  const fresh = mentions.filter((mention) => !mention.publishedAt || mention.publishedAt >= oldest);
  const byLanguage = groupBy(fresh, (mention) => mention.lang);
  const stories = [...byLanguage.values()].flatMap((group) => groupByTopic(group).map((cluster) => toStory(cluster, now)));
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
