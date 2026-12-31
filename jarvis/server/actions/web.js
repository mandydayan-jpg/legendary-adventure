import { UserError } from '../errors.js';
import { defineAction } from './define.js';
import { hasHiddenCharacters } from './paths.js';

/** אתרים מוכרים לפי שם. כל אתר אחר נפתח רק לפי כתובת מפורשת. */
export const SITES = [
  { url: 'https://www.google.com/', names: ['גוגל', 'google', 'דפדפן', 'אינטרנט'] },
  { url: 'https://mail.google.com/', names: ['גימייל', 'ג׳ימייל', 'gmail'] },
  { url: 'https://calendar.google.com/', names: ['יומן', 'יומן גוגל', 'google calendar'] },
  { url: 'https://drive.google.com/', names: ['דרייב', 'גוגל דרייב', 'google drive'] },
  { url: 'https://www.google.com/maps', names: ['מפות', 'גוגל מפות', 'google maps'] },
  { url: 'https://translate.google.com/', names: ['תרגום', 'גוגל תרגום', 'google translate'] },
  { url: 'https://www.waze.com/', names: ['וויז', 'waze'] },
  { url: 'https://www.youtube.com/', names: ['יוטיוב', 'youtube'] },
  { url: 'https://web.whatsapp.com/', names: ['וואטסאפ ווב', 'ווצאפ ווב', 'whatsapp web'] },
  { url: 'https://web.telegram.org/', names: ['טלגרם ווב', 'telegram web'] },
  { url: 'https://open.spotify.com/', names: ['ספוטיפיי ווב', 'spotify web'] },
  { url: 'https://www.facebook.com/', names: ['פייסבוק', 'facebook'] },
  { url: 'https://www.instagram.com/', names: ['אינסטגרם', 'instagram'] },
  { url: 'https://www.tiktok.com/', names: ['טיקטוק', 'טיק טוק', 'tiktok'] },
  { url: 'https://x.com/', names: ['טוויטר', 'איקס', 'twitter'] },
  { url: 'https://www.linkedin.com/', names: ['לינקדאין', 'linkedin'] },
  { url: 'https://www.netflix.com/', names: ['נטפליקס', 'netflix'] },
  { url: 'https://he.wikipedia.org/', names: ['ויקיפדיה', 'wikipedia'] },
  { url: 'https://www.ynet.co.il/', names: ['ynet', 'ויינט', 'וואינט'] },
  { url: 'https://www.walla.co.il/', names: ['וואלה', 'walla'] },
  { url: 'https://www.mako.co.il/', names: ['מאקו', 'mako'] },
  { url: 'https://www.maariv.co.il/', names: ['מעריב', 'maariv'] },
  { url: 'https://www.israelhayom.co.il/', names: ['ישראל היום', 'israel hayom'] },
  { url: 'https://www.haaretz.co.il/', names: ['הארץ', 'haaretz'] },
  { url: 'https://www.globes.co.il/', names: ['גלובס', 'globes'] },
  { url: 'https://www.calcalist.co.il/', names: ['כלכליסט', 'calcalist'] },
  { url: 'https://www.themarker.com/', names: ['דה מרקר', 'themarker'] },
  { url: 'https://www.bizportal.co.il/', names: ['ביזפורטל', 'bizportal'] },
  { url: 'https://www.tradingview.com/', names: ['טריידינג ויו', 'tradingview'] },
  { url: 'https://finance.yahoo.com/', names: ['יאהו פיננסים', 'yahoo finance'] },
  { url: 'https://www.amazon.com/', names: ['אמזון', 'amazon'] },
  { url: 'https://www.aliexpress.com/', names: ['עלי אקספרס', 'אליאקספרס', 'aliexpress'] },
  { url: 'https://www.yad2.co.il/', names: ['יד 2', 'יד2', 'yad2'] },
  { url: 'https://www.gov.il/', names: ['אתר הממשלה', 'gov.il'] },
  { url: 'https://github.com/', names: ['גיטהאב', 'github'] },
  { url: 'https://claude.ai/', names: ['קלוד', 'claude'] },
  { url: 'https://gemini.google.com/', names: ['ג׳מיני', 'ג׳ימני', 'גימני', 'gemini'] },
  { url: 'https://chatgpt.com/', names: ['צ׳אט gpt', 'צאט gpt', 'chatgpt'] },
];

const plain = (name) => String(name ?? '').trim().toLowerCase().replace(/[׳'’`]/g, '׳');
const BY_NAME = new Map(SITES.flatMap((site) => site.names.map((name) => [plain(name), site.url])));
const KNOWN_ADDRESSES = new Set(SITES.map((site) => site.url));

export const siteByName = (name) => BY_NAME.get(plain(name)) ?? BY_NAME.get(plain(name).replace(/^ה/, '')) ?? null;

/** כתובת אינטרנט תקינה בלבד. כתובות מסוג אחר (קבצים, הגדרות מערכת, סקריפטים) נדחות. */
export function parseWebAddress(input) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text || text.length > 4_000 || /\s/.test(text) || hasHiddenCharacters(text)) throw new UserError('הכתובת לא תקינה');
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new UserError('הכתובת לא תקינה');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UserError('אפשר לפתוח רק כתובות אינטרנט (http או https)');
  if (url.username || url.password) throw new UserError('כתובת עם שם משתמש או סיסמה לא נפתחת');
  if (!url.hostname.includes('.') && url.hostname !== 'localhost') throw new UserError('הכתובת לא תקינה');
  return url.href;
}

/** האם הטקסט נראה כמו כתובת אתר ולא כמו שם של תוכנה. */
export function looksLikeAddress(text) {
  return /^(https?:\/\/)?[a-z0-9\u05d0-\u05ea-]+(\.[a-z0-9\u05d0-\u05ea-]+)+(:\d+)?([/?#]\S*)?$/i.test(String(text ?? '').trim());
}

export function createWebActions({ platform }) {
  return [
    defineAction({
      id: 'open_url',
      title: 'פתיחת אתר',
      minApprovals: 0,
      // ה-AI פותח לבד רק דף בית מוכר. בכל כתובת אחרת אפשר להסתיר מידע שיישלח לאתר.
      approvalsFor: ({ url }, origin) => (origin === 'ai' && !KNOWN_ADDRESSES.has(url) ? 1 : 0),
      validate: ({ url }) => ({ url: parseWebAddress(url) }),
      preview: ({ url }) => ({
        summary: `פתיחת האתר ${new URL(url).hostname}`,
        fields: [{ label: 'כתובת', value: url, kind: 'code' }],
      }),
      async run({ url }) {
        await platform.openUrl(url);
        return { message: `נפתח: ${new URL(url).hostname}` };
      },
    }),
    // הקישור תמיד מגיע ממקור החדשות עצמו. ה-AI בוחר כתבה לפי מזהה, ולא כותב כתובת.
    defineAction({
      id: 'open_article',
      title: 'פתיחת כתבה',
      minApprovals: 0,
      validate: ({ url, title }) => ({ url: parseWebAddress(url), title: String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) }),
      preview: ({ url, title }) => ({ summary: `פתיחת הכתבה: ${title}`, fields: [{ label: 'כתובת', value: url, kind: 'code' }] }),
      async run({ url, title }) {
        await platform.openUrl(url);
        return { message: `נפתחה הכתבה: ${title}` };
      },
    }),
    defineAction({
      id: 'web_search',
      title: 'חיפוש באינטרנט',
      minApprovals: 0,
      validate({ query }) {
        const text = typeof query === 'string' ? query.trim().replace(/\s+/g, ' ') : '';
        if (!text) throw new UserError('מה לחפש?');
        if (text.length > 300) throw new UserError('החיפוש ארוך מדי');
        return { query: text };
      },
      preview: ({ query }) => ({ summary: `חיפוש בגוגל: ${query}`, fields: [{ label: 'חיפוש', value: query }] }),
      async run({ query }) {
        await platform.openUrl(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
        return { message: `נפתח חיפוש בגוגל: ${query}` };
      },
    }),
  ];
}
