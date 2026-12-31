import { XMLParser } from 'fast-xml-parser';
import { decodeHTML } from 'entities';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false, // כותרת כמו "007" חייבת להישאר טקסט
  parseAttributeValue: false,
  trimValues: true,
});

const MAX_IMAGES = 3;

const asArray = (value) => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

function textOf(node) {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return textOf(node[0]);
  if (typeof node === 'object') return textOf(node['#text']);
  return String(node);
}

/** מסיר תגיות HTML ומפענח סימנים מיוחדים. לא משנה אף מילה. */
export function cleanText(html) {
  return decodeHTML(
    String(html)
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/?[a-z][^>]*>/gi, ' '),
  )
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function safeHttpUrl(value, { httpsOnly = false } = {}) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol === 'https:') return url.href;
    return url.protocol === 'http:' && !httpsOnly ? url.href : null;
  } catch {
    return null;
  }
}

/** תאריך לא תקין, חסר או עתידי מוחזר כ-null. לעולם לא מנחשים שעה. */
export function parseDate(value, now = Date.now()) {
  const raw = textOf(value).trim();
  if (!raw) return null;
  const time = Date.parse(raw);
  if (!Number.isFinite(time) || time > now + 5 * 60_000) return null;
  return time;
}

/** כתובות של תמונת הכתבה, מהגדולה לקטנה. הדפדפן עובר לבאה כשתמונה לא נטענת או קטנה מדי. */
function findImages(entry, html) {
  const candidates = [textOf(entry.image624X383), textOf(entry.image435X329)]; // כך mako מסמן גדלים של אותה תמונה
  const media = [...asArray(entry['media:content']), ...asArray(entry['media:group']).flatMap((group) => asArray(group?.['media:content']))];
  for (const item of media) {
    const isImage = item?.['@_medium'] === 'image' || /^image\//.test(item?.['@_type'] || '') || (!item?.['@_type'] && !item?.['@_medium']);
    if (isImage) candidates.push(item?.['@_url']);
  }
  for (const item of asArray(entry['media:thumbnail'])) candidates.push(item?.['@_url']);
  for (const item of asArray(entry.enclosure)) {
    if (/^image\//.test(item?.['@_type'] || '')) candidates.push(item?.['@_url']);
  }
  candidates.push(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i.exec(html)?.[1]);
  const urls = candidates.map((candidate) => safeHttpUrl(candidate && decodeHTML(candidate), { httpsOnly: true })).filter(Boolean);
  return [...new Set(urls.flatMap(largerFirst))].slice(0, MAX_IMAGES);
}

/** הפיד של ynet מקשר לגרסה בינונית של התמונה. באותו שרת יש גם גרסה גדולה. */
const largerFirst = (url) => (/^https:\/\/ynet-pic\d*\.yit\.co\.il\/.+_medium\.\w+$/.test(url) ? [url.replace(/_medium\.(\w+)$/, '_large.$1'), url] : [url]);

function linkOf(entry) {
  for (const link of asArray(entry.link)) {
    if (typeof link === 'string') return safeHttpUrl(link);
    const rel = link?.['@_rel'];
    if (link?.['@_href'] && (!rel || rel === 'alternate')) return safeHttpUrl(link['@_href']);
    if (link?.['#text']) return safeHttpUrl(link['#text']);
  }
  const guid = asArray(entry.guid)[0];
  return guid?.['@_isPermaLink'] === 'false' ? null : safeHttpUrl(textOf(guid));
}

/** קורא RSS 2.0, RSS 1.0 (RDF) ו-Atom. פריט בלי כותרת או בלי קישור נזרק. */
export function parseFeed(xml, { now = Date.now() } = {}) {
  const root = parser.parse(xml);
  const channel = asArray(root?.rss?.channel)[0];
  const entries = channel
    ? asArray(channel.item)
    : root?.['rdf:RDF']
      ? asArray(root['rdf:RDF'].item)
      : root?.feed
        ? asArray(root.feed.entry)
        : null;
  if (!entries) throw new Error('התשובה מהאתר אינה פיד חדשות תקין');

  const items = [];
  for (const entry of entries) {
    const title = cleanText(textOf(entry?.title));
    const link = entry && linkOf(entry);
    if (!title || !link) continue;
    const html = textOf(entry.description) || textOf(entry.summary) || textOf(entry['content:encoded']) || textOf(entry.content);
    items.push({
      title,
      link,
      html,
      summary: cleanText(html),
      publishedAt: parseDate(entry.pubDate ?? entry['dc:date'] ?? entry.published ?? entry.updated, now),
      images: findImages(entry, `${html} ${textOf(entry['content:encoded'])}`),
      source: {
        name: cleanText(textOf(entry.source)),
        url: safeHttpUrl(asArray(entry.source)[0]?.['@_url']),
      },
    });
  }
  return items;
}

const RELATED = /<a\b[^>]*?\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>(?:&nbsp;|\u00a0|\s)*<font\b[^>]*>([\s\S]*?)<\/font>/gi;

/**
 * Google News מצרף לכל סיפור את רשימת האתרים שמדווחים עליו.
 * זהו האיתות הטוב ביותר לכך שסיפור הוא באמת גדול.
 */
export function parseGoogleNewsItem(item) {
  const outletName = item.source.name;
  const suffix = outletName ? ` - ${outletName}` : '';
  const title = suffix && item.title.endsWith(suffix) ? item.title.slice(0, -suffix.length).trim() : item.title;
  const related = [];
  for (const [, href, linkText, name] of item.html.matchAll(RELATED)) {
    const link = safeHttpUrl(decodeHTML(href));
    const relatedTitle = cleanText(linkText);
    const relatedName = cleanText(name);
    if (link && relatedTitle && relatedName) related.push({ title: relatedTitle, link, outletName: relatedName });
  }
  return { ...item, title, summary: '', outletName, outletUrl: item.source.url, related };
}

/** פענוח לפי הקידוד שהאתר מצהיר עליו, כולל קידודים עבריים ישנים. */
export function decodeBody(bytes, contentType = '') {
  const fromHeader = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1];
  const head = Buffer.from(bytes.subarray(0, 200)).toString('latin1');
  const fromXml = /<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1];
  for (const label of [fromHeader, fromXml, 'utf-8']) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  throw new Error('קידוד לא נתמך');
}
