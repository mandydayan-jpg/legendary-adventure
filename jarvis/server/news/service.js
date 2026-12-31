import { setTimeout as wait } from 'node:timers/promises';
import { describeError } from '../errors.js';
import { USER_AGENT, readLimited } from '../http.js';
import { runLimited } from '../parallel.js';
import { buildStories, titleKey } from './cluster.js';
import { domainOf, isTranslatedSite, outletDisplayName, outletId, withoutSiteName } from './outlets.js';
import { decodeBody, parseFeed, parseGoogleNewsItem } from './parse.js';
import { CATEGORIES, SOURCES, searchSource } from './sources.js';

const FETCH_TIMEOUT_MS = 12_000;
const BUSY_WAIT_MS = 1_000;
const MAX_FEED_BYTES = 8_000_000;
const PARALLEL = 8;
const KEEP_ANSWER_MS = 3 * 3_600_000;
const MAX_TIME_CHECKS = 40; // בכל רענון. כתבה שכבר נבדקה לא נבדקת שוב
const STORIES_PER_CATEGORY = 4;
const TOP_STORIES = 5;
const TOPIC_STORIES = 12;
const SUMMARY_LENGTH = 220;
const RANKED_ITEMS = 40; // מהמקום הזה והלאה, המיקום ב-Google News כבר לא מעיד על חשיבות
const INDEX_PAGE = /כל הכתבות והמידע הקשורים| - עמוד \d+$/; // עמוד שמרכז כתבות ישנות, ולא כתבה

export async function fetchFeed(source, { fetchImpl = fetch, now = Date.now() } = {}) {
  const response = await fetchImpl(source.url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw Object.assign(new Error(`האתר החזיר שגיאה ${response.status}`), { busy: response.status === 429 || response.status >= 500 });
  const bytes = await readLimited(response, MAX_FEED_BYTES);
  return parseFeed(decodeBody(bytes, response.headers.get('content-type') || ''), { now });
}

/** קיצור בסוף מילה בלבד, עם שלוש נקודות שמראות שהטקסט קוצר. */
export function shorten(text, max = SUMMARY_LENGTH) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6)).replace(/[\s,.;:–-]+$/, '')}…`;
}

function toMentions(source, items) {
  const outlet = outletId({ name: source.name, url: source.site ?? source.url });
  const own = { outlet, outletName: outletDisplayName(outlet, source.name) };
  const mentions = [];
  items.forEach((item, position) => {
    const base = {
      feed: source.id,
      lang: source.lang,
      category: source.category,
      specific: source.specific,
      images: item.images,
      prominence: 0,
    };
    if (source.kind !== 'google') {
      const summary = item.summary === item.title ? '' : shorten(item.summary);
      mentions.push({ ...base, ...own, title: withoutSiteName(item.title, own.outletName), link: item.link, publishedAt: item.publishedAt, summary, group: null, viaAggregator: false });
      return;
    }
    const parsed = parseGoogleNewsItem(item);
    if (!parsed.outletName) return;
    const fromGoogle = { ...base, summary: '', group: `${source.id}#${position}`, viaAggregator: true };
    const lead = {
      ...fromGoogle,
      outletName: parsed.outletName,
      outletUrl: parsed.outletUrl,
      title: withoutSiteName(parsed.title, parsed.outletName),
      link: parsed.link,
      publishedAt: item.publishedAt,
      prominence: source.prominence * Math.max(0, 1 - position / RANKED_ITEMS),
    };
    mentions.push(lead);
    for (const { outletName, title: fullTitle, link } of parsed.related) {
      const title = withoutSiteName(fullTitle, outletName);
      if (title === lead.title && outletName === lead.outletName) continue; // הרשימה כוללת גם את הכתבה הראשית
      // Google News נותן שעה רק לכתבה הראשית. לכתבות הקשורות אין שעה, ולכן היא לא מומצאת.
      mentions.push({ ...fromGoogle, outletName, title, link, publishedAt: null, groupPublishedAt: item.publishedAt });
    }
  });
  return mentions;
}

function byHost(sources) {
  const hosts = new Map();
  for (const source of sources) {
    const { host } = new URL(source.url);
    hosts.set(host, [...(hosts.get(host) ?? []), source]);
  }
  return [...hosts.values()];
}

/** שם אתר שהופיע פעם אחת עם כתובת מזוהה גם כשהוא מופיע בלי כתובת. */
function assignOutlets(mentions) {
  const learned = new Map();
  for (const { outletName, outletUrl } of mentions) {
    const domain = outletUrl && domainOf(outletUrl);
    if (domain) learned.set(outletName.toLowerCase(), domain);
  }
  return mentions
    .map(({ outletUrl, ...mention }) => {
      const domain = learned.get(mention.outletName.toLowerCase());
      const outlet = mention.outlet ?? outletId({ name: mention.outletName, url: outletUrl ?? (domain ? `https://${domain}` : null) });
      return { ...mention, outlet, outletName: outletDisplayName(outlet, mention.outletName) };
    })
    .filter(({ outlet, outletName }) => !isTranslatedSite(outlet, outletName));
}

function selectBigStories(stories, minOutlets) {
  const isBig = (story) => story.outlets.length >= Math.max(2, minOutlets + (CATEGORIES[story.category]?.minOutletsOffset ?? 0));
  const big = stories.filter(isBig);
  const top = big.filter((story) => story.outlets.length >= minOutlets).slice(0, TOP_STORIES);
  const categories = {};
  for (const id of Object.keys(CATEGORIES)) {
    const own = big.filter((story) => story.category === id);
    // הפאנל של התחום לא חוזר על סיפורים שמופיעים למעלה, ולכן נשלחים גם הבאים אחריהם.
    categories[id] = own.slice(0, STORIES_PER_CATEGORY + own.filter((story) => top.includes(story)).length);
  }
  return { top, categories };
}

export class NewsService {
  #settings;
  #fetchImpl;
  #sources;
  #now;
  #onUpdate;
  #running = null;
  #health = new Map();
  #answers = new Map();
  #times = new Map();
  #snapshot = { updatedAt: null, top: [], categories: {} };

  constructor({ settings, fetchImpl = fetch, sources = SOURCES, now = Date.now, onUpdate = () => {} }) {
    this.#settings = settings;
    this.#fetchImpl = fetchImpl;
    this.#sources = sources;
    this.#now = now;
    this.#onUpdate = onUpdate;
  }

  #enabledSources() {
    const { disabledSources, english } = this.#settings.get().news;
    return this.#sources.filter((source) => (english || source.lang !== 'en') && !disabledSources.includes(source.id));
  }

  getSnapshot() {
    return { ...this.#snapshot, refreshing: this.#running !== null };
  }

  getSources() {
    const enabled = new Set(this.#enabledSources().map((source) => source.id));
    return this.#sources.map(({ id, name, lang, category }) => {
      const health = this.#health.get(id) ?? { status: 'unknown' };
      return { id, name, lang, category, enabled: enabled.has(id), ...health, shownFrom: health.status === 'error' ? (this.#answerOf(id)?.at ?? null) : null };
    });
  }

  /** התשובה האחרונה של המקור, כל עוד היא לא ישנה מדי. */
  #answerOf(id) {
    const answer = this.#answers.get(id);
    return answer && this.#now() - answer.at <= KEEP_ANSWER_MS ? answer : null;
  }

  /** רענון אחד בכל רגע נתון. קריאות מקבילות מחכות לאותו רענון. */
  refresh() {
    this.#running ??= this.#refresh().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  /** @returns המקורות שדיווחו על עומס רגעי. */
  async #read(sources) {
    const busy = [];
    // לכל אתר פנייה אחת בכל רגע. כמה פניות יחד גורמות ל-Google News לחסום חלק מהן.
    await runLimited(byHost(sources), PARALLEL, async (sameHost) => {
      let unreachable = null;
      for (const source of sameHost) {
        const checkedAt = this.#now();
        try {
          if (unreachable) throw unreachable; // אתר שלא הגיב לא יגיב גם לפנייה הבאה, ואין טעם לחכות שוב
          const items = await fetchFeed(source, { fetchImpl: this.#fetchImpl, now: checkedAt });
          this.#answers.set(source.id, { mentions: toMentions(source, items), at: checkedAt });
          this.#health.set(source.id, { status: items.length ? 'ok' : 'empty', items: items.length, checkedAt });
        } catch (error) {
          if (error.name === 'TimeoutError') unreachable = error;
          if (error.busy) busy.push(source);
          this.#health.set(source.id, { status: 'error', error: describeError(error), checkedAt });
        }
      }
    });
    return busy;
  }

  async #refresh() {
    const sources = this.#enabledSources();
    const busy = await this.#read(sources);
    if (busy.length) await this.#read(busy); // עומס רגעי חולף לרוב תוך שניות, ובינתיים כל השאר כבר ענו
    const answered = sources.filter(({ id }) => this.#health.get(id).status !== 'error').length;
    // אם אף מקור לא ענה, נשארת התמונה האחרונה עם השעה המקורית שלה.
    if (answered > 0) {
      const now = this.#now();
      // מקור שלא ענה הפעם משתתף עם התשובה האחרונה שלו, כדי שתקלה רגעית לא תעלים סיפורים מהמסך.
      const mentions = assignOutlets(sources.flatMap(({ id }) => this.#answerOf(id)?.mentions ?? []));
      const { minOutlets } = this.#settings.get().news;
      await this.#findTimes(mentions, minOutlets, now);
      const stories = this.#stories(mentions, now).filter((story) => story.publishedAt);
      this.#snapshot = { updatedAt: now, ...selectBigStories(stories, minOutlets) };
    }
    this.#snapshot.sourcesOk = answered;
    this.#snapshot.sourcesTotal = sources.length;
    this.#onUpdate(this.getSnapshot());
    return this.getSnapshot();
  }

  #stories(mentions, now) {
    const timed = mentions.map((mention) => (mention.publishedAt || !this.#times.has(mention.link) ? mention : { ...mention, publishedAt: this.#times.get(mention.link), timeChecked: true }));
    return buildStories(timed, { now });
  }

  /**
   * Google News נותן שעה רק לכתבה הראשית בכל קבוצה, וכתבה קשורה יכולה להיות בת שבוע.
   * לכן לפני שכותרת כזאת מוצגת, השעה שלה נבדקת בחיפוש של הכותרת המדויקת.
   */
  async #findTimes(mentions, minOutlets, now) {
    const links = new Set(mentions.map(({ link }) => link));
    for (const link of this.#times.keys()) if (!links.has(link)) this.#times.delete(link);
    try {
      for (let left = MAX_TIME_CHECKS; left > 0;) {
        const candidates = this.#stories(mentions, now).filter((story) => story.publishedAt || story.unchecked);
        const { top, categories } = selectBigStories(candidates, minOutlets);
        const articles = [...new Set([top, ...Object.values(categories)].flat())].map((story) => story.unchecked).filter(Boolean).slice(0, left);
        if (!articles.length) return;
        for (const article of articles) this.#times.set(article.link, await this.#timeOf(article));
        left -= articles.length;
      }
    } catch {
      // בלי תשובה מ-Google News, מוצגות כותרות אחרות של אותם סיפורים שהשעה שלהן ידועה.
    }
  }

  /** השעה שבה הכתבה פורסמה, או null אם היא לא נמצאה בשבוע האחרון. */
  async #timeOf({ title, outletName, lang }) {
    const found = await this.#articles(searchSource(`"${title.replaceAll('"', ' ')}"`, { days: 7, lang }));
    return found.find((article) => article.publishedAt && article.outletName === outletName && titleKey(article.title) === titleKey(title))?.publishedAt ?? null;
  }

  /**
   * סיפורים מהיומיים האחרונים על נושא אחד. קודם אלה שיותר אתרים כתבו עליהם, עם עדיפות קטנה לחדשים.
   * כשאתר אחד בלבד כתב על כל סיפור, הסדר הוא מהחדש לישן.
   * inTitle: הנושא מופיע בכותרות. אם אין אף כותרת כזאת, מוחזרות הכתבות הקרובות ביותר לפי Google News, בסדר שלו.
   * total: כמה כתבות נמצאו. hidden: כמה סיפורים קטנים לא נכללו ברשימה.
   */
  async search(query) {
    const named = await this.#find(searchSource(query, { inTitle: true }));
    const inTitle = named.length > 0;
    const articles = inTitle ? named : await this.#find(searchSource(query));
    const stories = inTitle
      ? buildStories(articles, { now: this.#now(), maxAgeHours: 72, freshHours: 72 })
      : articles.map((article) => ({ ...article, outlets: [{ name: article.outletName }] }));
    const items = stories.slice(0, TOPIC_STORIES).map(({ title, link, outlets, publishedAt }) => ({ title, link, outlets: outlets.map(({ name }) => ({ name })), publishedAt }));
    return { inTitle, total: articles.length, hidden: stories.length - items.length, items };
  }

  /** חיפוש שמישהו מחכה לתשובה שלו. אם האתר עמוס לרגע, מנסים שוב פעם אחת. */
  async #find(source) {
    try {
      return await this.#articles(source);
    } catch (error) {
      if (!error.busy) throw error;
    }
    await wait(BUSY_WAIT_MS);
    return this.#articles(source);
  }

  async #articles(source) {
    const items = await fetchFeed(source, { fetchImpl: this.#fetchImpl, now: this.#now() });
    return assignOutlets(toMentions(source, items)).filter(({ title }) => !INDEX_PAGE.test(title));
  }
}
