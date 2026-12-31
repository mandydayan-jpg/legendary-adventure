import { describeError } from '../errors.js';
import { USER_AGENT, readLimited } from '../http.js';
import { runLimited } from '../parallel.js';
import { buildStories } from './cluster.js';
import { domainOf, isTranslatedSite, outletDisplayName, outletId, withoutSiteName } from './outlets.js';
import { decodeBody, parseFeed, parseGoogleNewsItem } from './parse.js';
import { CATEGORIES, SOURCES, searchSource } from './sources.js';

const FETCH_TIMEOUT_MS = 12_000;
const MAX_FEED_BYTES = 8_000_000;
const PARALLEL = 8;
const STORIES_PER_CATEGORY = 4;
const TOP_STORIES = 5;
const SUMMARY_LENGTH = 220;
const RANKED_ITEMS = 40; // מהמקום הזה והלאה, המיקום ב-Google News כבר לא מעיד על חשיבות
const INDEX_PAGE = /כל הכתבות והמידע הקשורים| - עמוד \d+$/; // עמוד שמרכז כתבות ישנות, ולא כתבה

export async function fetchFeed(source, { fetchImpl = fetch, now = Date.now() } = {}) {
  const response = await fetchImpl(source.url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`האתר החזיר שגיאה ${response.status}`);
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
      image: item.image,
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

export function selectBigStories(stories, minOutlets) {
  const isBig = (story) => story.outlets.length >= Math.max(2, minOutlets + (CATEGORIES[story.category]?.minOutletsOffset ?? 0));
  const big = stories.filter(isBig);
  const categories = {};
  for (const id of Object.keys(CATEGORIES)) categories[id] = big.filter((story) => story.category === id).slice(0, STORIES_PER_CATEGORY);
  return { top: big.filter((story) => story.outlets.length >= minOutlets).slice(0, TOP_STORIES), categories };
}

export class NewsService {
  #settings;
  #fetchImpl;
  #sources;
  #now;
  #onUpdate;
  #running = null;
  #health = new Map();
  #snapshot = { updatedAt: null, top: [], categories: {}, scanned: 0 };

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
    return this.#sources.map(({ id, name, lang, category }) => ({ id, name, lang, category, enabled: enabled.has(id), ...(this.#health.get(id) || { status: 'unknown' }) }));
  }

  /** רענון אחד בכל רגע נתון. קריאות מקבילות מחכות לאותו רענון. */
  refresh() {
    this.#running ??= this.#refresh().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #refresh() {
    const mentions = [];
    let succeeded = 0;
    const sources = this.#enabledSources();
    // לכל אתר פנייה אחת בכל רגע. כמה פניות יחד גורמות ל-Google News לחסום חלק מהן.
    await runLimited(byHost(sources), PARALLEL, async (sameHost) => {
      let unreachable = null;
      for (const source of sameHost) {
        const checkedAt = this.#now();
        try {
          if (unreachable) throw unreachable; // אתר שלא הגיב לא יגיב גם לפנייה הבאה, ואין טעם לחכות שוב
          const items = await fetchFeed(source, { fetchImpl: this.#fetchImpl, now: checkedAt });
          mentions.push(...toMentions(source, items));
          succeeded += 1;
          this.#health.set(source.id, { status: items.length ? 'ok' : 'empty', items: items.length, checkedAt });
        } catch (error) {
          if (error.name === 'TimeoutError') unreachable = error;
          this.#health.set(source.id, { status: 'error', error: describeError(error), checkedAt });
        }
      }
    });
    // אם אף מקור לא ענה, נשארת התמונה האחרונה עם השעה המקורית שלה.
    if (succeeded > 0) {
      const now = this.#now();
      const stories = buildStories(assignOutlets(mentions), { now });
      this.#snapshot = {
        updatedAt: now,
        scanned: mentions.length,
        ...selectBigStories(stories, this.#settings.get().news.minOutlets),
      };
    }
    this.#snapshot.sourcesOk = succeeded;
    this.#snapshot.sourcesTotal = sources.length;
    this.#onUpdate(this.getSnapshot());
    return this.getSnapshot();
  }

  /**
   * כתבות מהיומיים האחרונים על נושא אחד, בלי סינון הגודל.
   * inTitle: הנושא מופיע בכותרות, והן מסודרות מהחדשה לישנה.
   * אם אין אף כותרת כזאת, מוחזרות הכתבות הקרובות ביותר לפי Google News, בסדר שלו.
   */
  async search(query) {
    const inTitle = await this.#articles(searchSource(query, { inTitle: true }));
    if (inTitle.length) return { inTitle: true, items: inTitle.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0)) };
    return { inTitle: false, items: await this.#articles(searchSource(query, { inTitle: false })) };
  }

  async #articles(source) {
    const items = await fetchFeed(source, { fetchImpl: this.#fetchImpl, now: this.#now() });
    return assignOutlets(toMentions(source, items))
      .filter(({ title }) => !INDEX_PAGE.test(title))
      .map(({ title, link, outletName, publishedAt }) => ({ title, link, outletName, publishedAt }));
  }
}
