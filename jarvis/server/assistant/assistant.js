import { findFiles, systemStatus } from '../actions/lookup.js';
import { webVersionOf } from '../actions/system.js';
import { SECRET_KEY } from '../brain/key.js';
import { UserError, describeError } from '../errors.js';
import { findInstrument, kindOf } from '../markets/names.js';
import { formatBytes, formatFullDate, formatTime } from '../text.js';
import { buildBriefing, categorySegments, marketSegments, newsSegments, watchlistSegments } from './briefing.js';
import { cleanCommand, parseCommand, TO_COMPOSE } from './commands.js';
import { splitRequests } from './several.js';
import { quoteSentence, storySentence } from './speech.js';

const line = (text, extra = {}, panel = null) => ({ segments: [{ panel, text }], ...extra });

/** משפט שיש בו יותר מפקודה קצרה אחת. אם הכללים לא הסתדרו איתו, ה-AI מנסה. */
const isLong = (text) => cleanCommand(text).split(/\s+/).length >= 4;
/** בקשה עם פעולה נוספת בסוף: "מצא כתבה על חלל ותפתח אותה". הכללים היו קוראים את הסוף כחלק מהחיפוש. */
const SECOND_REQUEST = /\s(?:ואז|ואחר כך|ואחרי זה)\s|\sו(?:גם\s+)?(?:ת(?:פתח|פעיל|סגו?ר|חפש|מצא|שלח|כתו?ב|רשו?ם|שמו?ר|עביר|עתיק|מחק|וסיף|צלם|נעל|כבה|קריא|ספר|סכם|גיד|ראה)|ל(?:פתוח|הפעיל|סגור|חפש|מצוא|שלוח|כתוב|שמור|העביר|העתיק|מחוק|הוסיף|סכם)|פתח|הפעל|סגור|חפש|מצא|שלח|כתוב|רשום|שמור|העבר|העתק|מחק|הוסף|צלם|סכם)|\sו(?:מה|כמה|איך|למה|איפה|מתי|האם)\s/;
const FREE_ENDING = new Set(['open_url', 'web_search', 'open_app', 'close_app', 'create_folder']);
const endsFreely = (intent) => (intent.type === 'action' ? FREE_ENDING.has(intent.action) : ['files', 'newsTopic', 'unknownSite', 'watch'].includes(intent.type));
/** "כתוב לאמא ברכה ליום הולדת" הוא בקשה לנסח, ולא הכתבה של הטקסט. עם נקודתיים זו הכתבה. */
const asksToCompose = (intent, text) => intent.type === 'message' && (/^(?:כתוב|כתבי|תכתוב|תכתבי|לכתוב)\s/.test(cleanCommand(text)) || TO_COMPOSE.test(intent.text)) && !text.includes(':');
/** הודעה שהכללים לא יכולים להשלים לבד: כמה נמענים, קובץ, או "שלח לה" בלי שם. */
const isPartialMessage = (intent) => (intent.type === 'sendLimit' ? intent.reason !== 'channel' : intent.type === 'message' && !intent.to && intent.text !== '');
/** בקשות שהכללים מזהים, אבל ה-AI מבין טוב יותר. */
const needsBrain = (intent, text) => intent.open || (endsFreely(intent) && SECOND_REQUEST.test(text)) || asksToCompose(intent, text) || isPartialMessage(intent);

const SEND_LIMITS = {
  channel: 'אפשר לשלוח רק ב-WhatsApp ובמייל.',
  file: 'אפשר לשלוח רק טקסט, בלי קבצים ותמונות.',
  several: 'כל הודעה נשלחת לאדם אחד. אפשר לבקש כל אחת בנפרד.',
};

/** כמה זמן "תפתח את הכתבה השנייה" מתייחס לתשובה האחרונה. אחר כך הכוונה היא לסיפורים שבראש המסך. */
const LISTED_MS = 10 * 60_000;

/** מה נאמר כשהבקשה היא על המסך עצמו. את הפעולה מבצע המסך. */
const SCREEN = { handsOn: 'מפעיל את המצלמה לשליטה בידיים.', handsOff: 'המצלמה כבויה.', handsTutorial: null, tidy: 'הפאנלים חזרו למקום.', minimize: null, exit: null };

/**
 * מחבר בין מה שנאמר או נכתב לבין היכולות של המערכת.
 * כל תשובה היא רשימת משפטים להצגה ולהקראה, ולצידה נתונים שהמסך יודע להציג.
 */
export class Assistant {
  #deps;
  #listed = { at: 0 };

  constructor({ settings, contacts, news, markets, engine, platform, paths, brain = null, now = Date.now }) {
    this.#deps = { settings, contacts, news, markets, engine, platform, paths, brain, now };
  }

  briefing() {
    const { settings, news, markets, engine, now } = this.#deps;
    this.#list({});
    return {
      segments: buildBriefing({
        displayName: settings.get().displayName,
        news: news.getSnapshot(),
        markets: markets.getSnapshot(),
        waiting: engine.list().filter((item) => item.state === 'awaiting_first' || item.state === 'awaiting_second').length,
        now: now(),
      }),
    };
  }

  /** @param run מזהה שהמסך נתן לבקשה, כדי לזהות את התשובה של ה-AI כשהיא מגיעה. */
  async handle(input, { run } = {}) {
    const text = String(input ?? '').trim();
    if (!text) throw new UserError('לא התקבל טקסט');
    if (text.length > 5_000) throw new UserError('הטקסט ארוך מדי');
    // מפתח שהודבק בשורת הבקשה לא ממשיך לשום מקום: לא ל-AI, לא לחיפוש ולא להודעה.
    if (SECRET_KEY.test(text)) return line('זה נראה כמו מפתח של AI, ולכן לא העברתי אותו הלאה. מפתח מדביקים רק כאן, בהגדרות.', { open: 'ai' });
    const { contacts, settings, brain } = this.#deps;
    const context = { contacts, watchlist: settings.get().watchlist };
    const intent = parseCommand(text, context);
    const several = !intent || endsFreely(intent) ? splitRequests(text, context) : null;
    if (several?.complete) return this.#answerAll(several.intents);
    const askBrain = brain?.isReady() ? () => {
      this.#list({ byBrain: true });
      return brain.start(text, { id: run });
    } : null;
    // "תפתח את הראשונה" אחרי תשובה של ה-AI: רק הוא יודע אילו כתבות הוא הציג.
    const followsBrain = intent?.type === 'openStory' && this.#recent().byBrain;
    if (askBrain && (!intent || several || followsBrain || needsBrain(intent, text))) return askBrain();
    if (several) return this.#answerAll(several.intents);
    if (!intent) return this.#unknown(text);
    const { unresolved = false, ...answer } = await this.#attempt(intent);
    return unresolved && askBrain && isLong(text) ? askBrain() : answer;
  }

  async #attempt(intent) {
    try {
      return await this.#answer(intent);
    } catch (error) {
      if (error instanceof UserError) return line(error.message, { failed: true });
      throw error;
    }
  }

  /** כמה בקשות במשפט אחד מתבצעות לפי הסדר. בקשה שנכשלה לא עוצרת את הבאות. */
  async #answerAll(intents) {
    const parts = [];
    for (const intent of intents) parts.push(await this.#attempt(intent));
    return { segments: parts.flatMap(({ segments }) => segments), parts };
  }

  #answer(intent) {
    switch (intent.type) {
      case 'briefing': return this.briefing();
      case 'stop': return this.#stop(intent);
      case 'approveBySpeech': return line('אישור ניתן רק בלחיצה על המסך, כדי ששום דבר לא יצא בטעות.', {}, 'approvals');
      case 'help': return line('אלה הדברים שאפשר לבקש.', { open: 'help' });
      case 'ai': return this.#ai();
      case 'greeting': return line('כאן. מה לעשות?');
      case 'thanks': return line('בשמחה.');
      case 'farewell': return line(intent.night ? 'לילה טוב.' : 'להתראות.');
      case 'refresh': return this.#refresh();
      case 'screen': return SCREEN[intent.what] ? line(SCREEN[intent.what], { screen: intent.what }) : { segments: [], screen: intent.what };
      case 'time': return line(`השעה ${formatTime(this.#deps.now())}.`);
      case 'date': return line(`היום ${formatFullDate(this.#deps.now())}.`);
      case 'system': return this.#system();
      case 'news': return this.#news(intent);
      case 'newsTopic': return this.#newsTopic(intent);
      case 'openStory': return this.#openStory(intent);
      case 'markets': return { segments: marketSegments(this.#deps.markets.getSnapshot(), this.#deps.now()) };
      case 'watchlist': return { segments: watchlistSegments(this.#deps.markets.getSnapshot(), this.#deps.now()) };
      case 'quote': return this.#quote(intent);
      case 'watch': return this.#watch(intent);
      case 'files': return this.#files(intent);
      case 'message': return this.#message(intent);
      case 'sendLimit': return line(SEND_LIMITS[intent.reason]);
      case 'unknownRest': return line(`את ההמשך אני לא מכיר: "${intent.text}".`, { failed: true });
      case 'noReminders': return line('תזכורות עוד לא קיימות במערכת הזו. אפשר לשמור פתק, למשל: "רשום פתק: להתקשר מחר".');
      case 'unknownSite': return line(`הכתובת של "${intent.name}" לא מוכרת לי. אפשר לכתוב כתובת מלאה או לחפש.`, { unresolved: true, suggestions: [{ label: `חיפוש בגוגל: ${intent.name}`, command: `חפש בגוגל ${intent.name}` }] });
      case 'action': return this.#action(intent.action, intent.params);
      default: throw new Error(`כוונה לא מוכרת: ${intent.type}`);
    }
  }

  /** @param origin תמיד 'user' כאן, כי הבקשה נכתבה או נאמרה ישירות. */
  async #action(action, params) {
    const { engine } = this.#deps;
    const item = await engine.propose({ action, params, origin: 'user' });
    if (item.state === 'failed' && item.result.code === 'app_not_found') {
      const url = webVersionOf(params.name);
      if (url) {
        const opened = await engine.propose({ action: 'open_url', params: { url }, origin: 'user' });
        return line(`התוכנה לא מותקנת במחשב, ולכן נפתח האתר שלה. ${opened.result.message}`);
      }
      return line(item.result.message.replace(/^הפעולה נכשלה: /, ''), { unresolved: true, failed: true, suggestions: [{ label: `חיפוש בגוגל: ${params.name}`, command: `חפש בגוגל ${params.name}` }] });
    }
    return describeProposal(item);
  }

  #stop({ cancel }) {
    const { engine, brain } = this.#deps;
    brain?.stop();
    if (!cancel) return { segments: [], stopSpeech: true };
    const cancelled = engine.cancelAll();
    const text = cancelled === 0 ? 'נעצר.' : cancelled === 1 ? 'נעצר. פעולה אחת בוטלה, ושום דבר לא בוצע.' : `נעצר. ${cancelled} פעולות בוטלו, ושום דבר לא בוצע.`;
    return line(text, { stopSpeech: true });
  }

  #refresh() {
    const { news, markets } = this.#deps;
    // הרענון רץ ברקע, והתוצאה מגיעה למסך כשהיא מוכנה.
    Promise.allSettled([news.refresh(), markets.refresh()]);
    return line('מרענן את החדשות והשווקים.');
  }

  async #system() {
    const status = await systemStatus({ paths: this.#deps.paths });
    const parts = [
      `עומס המעבד ${status.cpuPercent === null ? 'לא ידוע' : `${status.cpuPercent}%`}`,
      `בשימוש ${formatBytes(status.memoryUsed)} זיכרון מתוך ${formatBytes(status.memoryTotal)}`,
      `פנויים בדיסק ${formatBytes(status.diskFree)} מתוך ${formatBytes(status.diskTotal)}`,
    ];
    return line(`${parts.join('. ')}.`, { system: status }, 'system');
  }

  #news({ category }) {
    const { news, now } = this.#deps;
    const snapshot = news.getSnapshot();
    this.#list({ stories: category ? snapshot.categories[category] : undefined });
    return { segments: category && snapshot.updatedAt ? categorySegments(snapshot, category) : newsSegments(snapshot, now()) };
  }

  async #newsTopic({ query }) {
    let found;
    try {
      found = await this.#deps.news.search(query);
    } catch (error) {
      throw new UserError(`אי אפשר לחפש חדשות כרגע: ${describeError(error)}`);
    }
    const { items, inTitle, total } = found;
    const [first] = items;
    this.#list({ stories: items });
    if (!first) return line(`לא נמצאו כתבות על "${query}" מהיומיים האחרונים.`, { unresolved: true });
    const topic = { query, ...found };
    if (!inTitle) return line(`ביומיים האחרונים אין כותרת עם "${query}". אלה הכתבות הקרובות ביותר ש-Google News מצא.`, { topic, unresolved: true }, 'topic');
    if (total === 1) return line(`נמצאה כתבה אחת על "${query}", מ-${first.outlets[0].name}: ${first.title}`, { topic }, 'topic');
    const lead = first.outlets.length > 1 ? `הסיפור הגדול: ${storySentence(first)}` : `הסיפור החדש ביותר, מ-${first.outlets[0].name}: ${first.title}`;
    return line(`נמצאו ${total} כתבות על "${query}". ${lead}`, { topic }, 'topic');
  }

  /** מה הוצג בתשובה האחרונה: "תפתח את השנייה" אחרי "מה חדש בכלכלה" היא השנייה בכלכלה. */
  #list({ stories, byBrain = false }) {
    this.#listed = { stories, byBrain, at: this.#deps.now() };
  }

  #recent() {
    return this.#deps.now() - this.#listed.at < LISTED_MS ? this.#listed : {};
  }

  async #openStory({ index }) {
    const { stories = this.#deps.news.getSnapshot().top } = this.#recent();
    const story = stories[index];
    if (!story) throw new UserError('אין כרגע כתבה במספר הזה');
    const answer = await this.#action('open_url', { url: story.link });
    return answer.failed ? answer : { ...answer, segments: [{ panel: null, text: `נפתחה הכתבה: ${story.title}` }] };
  }

  async #quote({ symbol, name }) {
    const { markets, now } = this.#deps;
    const quote = await markets.lookup(symbol);
    const entry = { symbol, name: name || quote.fullName || symbol, kind: kindOf(symbol), quote };
    const shownIn = (list) => list.some((shown) => shown.symbol === symbol);
    const { overview, watchlist } = markets.getSnapshot();
    return line(quoteSentence(entry, now()), { quote: entry }, shownIn(watchlist) ? 'watchlist' : shownIn(overview) ? 'markets' : null);
  }

  async #watch({ op, query }) {
    const { markets, settings } = this.#deps;
    const instrument = findInstrument(query, settings.get().watchlist);
    if (!instrument) throw new UserError(`הסימול של "${query}" לא מוכר לי. אפשר לכתוב סימול באנגלית, למשל NVDA או TEVA.TA.`);
    if (op === 'remove') {
      markets.removeFromWatchlist(instrument.symbol);
      return line(`${instrument.name || instrument.symbol} הוסר מרשימת המעקב.`, {}, 'watchlist');
    }
    const added = await markets.addToWatchlist(instrument.symbol, instrument.name);
    return line(`${added.name} (${added.symbol}) ברשימת המעקב.`, {}, 'watchlist');
  }

  async #files({ query, kind = null, remove = false }) {
    const { platform, paths } = this.#deps;
    const found = await findFiles(query, { platform, paths });
    const items = kind ? found.items.filter((item) => item.kind === kind) : found.items;
    const partial = found.complete ? '' : ' החיפוש נעצר לפני שעבר על כל התיקיות.';
    if (!items.length) return line(`${kind === 'folder' ? 'לא נמצאה תיקייה' : 'לא נמצא קובץ'} עם השם "${query}" בתיקיות של המשתמש.${partial}`, { unresolved: true });
    const count = items.length === 1 ? 'נמצא פריט אחד' : `נמצאו ${items.length} פריטים${found.total > items.length && !kind ? ` ראשונים מתוך ${found.total}` : ''}`;
    const how = remove ? ' כדי למחוק צריך ללחוץ על "לסל המיחזור" ליד הקובץ.' : '';
    return line(`${count}.${how}${partial}`, { files: { query, items, complete: found.complete } }, 'files');
  }

  async #message({ channel, to, subject = '', text, unknown }) {
    const { contacts } = this.#deps;
    const compose = { channel, to, subject, text };
    if (!to) return line('למי לשלוח?', { compose });
    if (unknown) return line(`אין איש קשר בשם "${to}". אפשר להשלים כאן מספר או כתובת, או להוסיף באנשי הקשר.`, { compose: { ...compose, to: '' } });
    const matches = contacts.find(to);
    if (matches.length > 1) return line(`יש כמה אנשי קשר שמתאימים ל"${to}". צריך לבחור למי לשלוח.`, { compose: { ...compose, to: '', candidates: matches.map(({ id, name }) => ({ id, name })) } });
    const recipient = matches[0]?.name ?? to;
    if (!text) return line(`${channel === 'email' ? 'מייל' : 'הודעה'} אל ${recipient}. מה לכתוב?`, { compose: { ...compose, to: recipient } });
    return this.#action(channel === 'email' ? 'send_email' : 'send_whatsapp', { to: matches[0]?.id ?? to, subject, text });
  }

  /** את המפתח מדביקים רק בהגדרות, ולכן כל בקשה על ה-AI עצמו פותחת אותן. */
  #ai() {
    const { brain } = this.#deps;
    if (!brain?.isReady()) return line('ה-AI עוד לא מחובר. השלבים מופיעים כאן, אחד אחרי השני.', { open: 'ai' });
    return line(brain.problem() ?? 'ה-AI מחובר. כאן אפשר לבדוק את החיבור, להחליף מפתח או לנתק.', { open: 'ai' });
  }

  /** מגיע לכאן רק כשאין AI מחובר, כי הוא היה מקבל את הבקשה. */
  #unknown(text) {
    const query = cleanCommand(text);
    return line('את הבקשה הזו אני לא מכיר. אפשר לומר "עזרה" כדי לראות מה אפשר לבקש, או לחפש באינטרנט.', {
      failed: true,
      suggestions: [
        { label: 'מה אפשר לבקש?', command: 'עזרה' },
        ...(query.length <= 200 ? [{ label: 'חיפוש בגוגל', command: `חפש בגוגל ${query}` }] : []),
        ...(this.#deps.brain ? [{ label: 'חיבור AI', command: 'תחבר לי AI' }] : []),
      ],
    });
  }
}

/** מה לומר על פעולה שהוצעה: בוצעה, נכשלה, או מחכה לאישור. */
export function describeProposal(item) {
  if (item.state === 'done' || item.state === 'handed_off') return line(`${item.result.message.replace(/[\s.]+$/, '')}.`, { result: item });
  if (item.state === 'failed') return line(item.result.message, { failed: true, result: item });
  const text = item.level === 2 ? `${item.preview.summary}. הכול מוכן, ושום דבר לא יקרה בלי שני אישורים על המסך.` : `${item.preview.summary}. צריך אישור על המסך.`;
  return line(text, { approval: item }, 'approvals');
}
