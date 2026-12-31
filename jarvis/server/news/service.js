import { describeError } from '../errors.js';
import { USER_AGENT, readLimited } from '../http.js';
import { runLimited } from '../parallel.js';
import { buildStories } from './cluster.js';
import { domainOf, outletDisplayName, outletId } from './outlets.js';
import { cleanText, decodeBody, parseFeed, parseGoogleNewsItem } from './parse.js';
import { CATEGORIES, SOURCES } from './sources.js';

const FETCH_TIMEOUT_MS = 12_000;
const MAX_FEED_BYTES = 8_000_000;
const PARALLEL = 8;
const STORIES_PER_CATEGORY = 4;
const TOP_STORIES = 5;
const SUMMARY_LENGTH = 220;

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
  const outlet = outletId({ name: source.name, url: source.url });
  const own = { outlet, outletName: outletDisplayName(outlet, source.name) };
  const mentions = [];
  items.forEach((item, position) => {
    const base = {
      lang: source.lang,
      category: source.category,
      specific: source.specific,
      publishedAt: item.publishedAt,
      image: item.image,
      position,
    };
    if (source.kind !== 'google') {
      const summary = item.summary === item.title ? '' : shorten(item.summary);
      mentions.push({ ...base, ...own, title: item.title, link: item.link, summary, group: null, viaAggregator: false });
      return;
    }
    const parsed = parseGoogleNewsItem(item);
    if (!parsed.outletName) return;
    const group = `${source.id}#${position}`;
    mentions.push({
      ...base,
      outletName: parsed.outletName,
      outletUrl: parsed.outletUrl,
      title: parsed.title,
      link: parsed.link,
      summary: '',
      group,
      viaAggregator: true,
    });
    for (const related of parsed.related) {
      mentions.push({ ...base, outletName: related.outletName, title: related.title, link: related.link, summary: '', group, viaAggregator: true });
    }
  });
  return mentions;
}

/** שם אתר שהופיע פעם אחת עם כתובת מזוהה גם כשהוא מופיע בלי כתובת. */
function assignOutlets(mentions) {
  const learned = new Map();
  for (const { outletName, outletUrl } of mentions) {
    const domain = outletUrl && domainOf(outletUrl);
    if (domain) learned.set(outletName.toLowerCase(), domain);
  }
  return mentions.map(({ outletUrl, ...mention }) => ({
    ...mention,
    outlet: mention.outlet ?? outletId({ name: mention.outletName, url: outletUrl ?? (learned.has(mention.outletName.toLowerCase()) ? `https://${learned.get(mention.outletName.toLowerCase())}` : null) }),
  }));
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
    await runLimited(sources, PARALLEL, async (source) => {
      const checkedAt = this.#now();
      try {
        const items = await fetchFeed(source, { fetchImpl: this.#fetchImpl, now: checkedAt });
        mentions.push(...toMentions(source, items));
        succeeded += 1;
        this.#health.set(source.id, { status: items.length ? 'ok' : 'empty', items: items.length, checkedAt });
      } catch (error) {
        this.#health.set(source.id, { status: 'error', error: describeError(error), checkedAt });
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

  /** חדשות על נושא אחד (למשל מניה), בלי סינון הגודל, מהחדש לישן. */
  async search(source) {
    const items = await fetchFeed(source, { fetchImpl: this.#fetchImpl, now: this.#now() });
    return items
      .map(parseGoogleNewsItem)
      .filter((item) => item.outletName)
      .map(({ title, link, outletName, publishedAt }) => ({ title: cleanText(title), link, outletName, publishedAt }))
      .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
  }
}
