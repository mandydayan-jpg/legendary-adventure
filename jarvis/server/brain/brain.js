import { randomUUID } from 'node:crypto';
import { describeProposal } from '../assistant/assistant.js';
import { AiError, UserError } from '../errors.js';
import { createClaude } from './claude.js';
import { createGemini } from './gemini.js';
import { readKey, serviceOf } from './key.js';
import { plainText, toSegments } from './plain.js';
import { describeMoment, SYSTEM_PROMPT } from './prompt.js';
import { createSummaries } from './summaries.js';
import { createTools } from './tools.js';

const MAX_STEPS = 12;
const MAX_TOKENS = 16_000;
const TEST_TIMEOUT_MS = 60_000;
const IDLE_MS = 20 * 60_000;
const MAX_EXCHANGES = 20;

const STOPPED = {
  max_tokens: 'התשובה של ה-AI נקטעה באמצע. אפשר לבקש משהו ממוקד יותר.',
  refusal: 'ה-AI לא מטפל בבקשה הזו.',
  model_context_window_exceeded: 'השיחה עם ה-AI התארכה מדי. אפשר לשאול שוב, והיא תתחיל מחדש.',
};

const aborted = (signal) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

/**
 * מוח ה-AI. אופציונלי: בלי מפתח שום דבר לא נשלח, ושאר המערכת עובדת כרגיל.
 * בקשה מתחילה ב-start, וההתקדמות והתשובה מגיעות למסך באירועי 'ai'.
 */
export function createBrain({ settings, contacts, news, markets, engine, platform, paths, events, onProblem = () => {}, logger = console, baseURL, signIn = process.env.JARVIS_AI_SIGN_IN === '1', now = Date.now }) {
  const tools = createTools({ settings, contacts, news, markets, engine, platform, paths, logger, now });
  const isReady = () => signIn || settings.get().ai.apiKey !== '';

  /** השירות נשאר אותו אובייקט כל עוד המפתח לא הוחלף, ולכן הוא זוכר מה כבר ידוע על המפתח. */
  let service = null;
  function connect() {
    if (!isReady()) throw new UserError('ה-AI לא מחובר. את המפתח מדביקים בהגדרות, בחלק של ה-AI.');
    const { apiKey: saved, model } = settings.get().ai;
    if (service?.saved !== saved || service.model !== model) {
      const apiKey = readKey(saved);
      const create = apiKey && serviceOf(apiKey) === 'Gemini' ? createGemini : createClaude;
      service = { saved, model, ...create({ apiKey, model, baseURL, now }) };
    }
    return service;
  }

  let failure = null; // תקלה במפתח או בחשבון: { apiKey, message }
  const { apiKey: savedBefore } = settings.get().ai;
  try {
    readKey(savedBefore);
  } catch (error) {
    failure = { apiKey: savedBefore, message: error.message }; // גרסה קודמת שמרה מפתחים בלי לבדוק איך הם נראים
  }
  /** למה ה-AI לא עובד, או null. מפתח חדש מתחיל נקי. */
  const problem = () => (failure?.apiKey === settings.get().ai.apiKey ? failure.message : null);

  function noteResult(apiKey, message) {
    if (apiKey !== settings.get().ai.apiKey) return; // המפתח הוחלף בזמן שהבקשה הייתה בדרך
    const before = problem();
    failure = message && { apiKey, message };
    if (problem() !== before) onProblem();
  }

  /** כל פנייה ל-AI עוברת כאן: בלי מפתח שום דבר לא יוצא, והמסך יודע אם החיבור באמת עובד. */
  async function contact(request, options) {
    const { ask: send, saved } = connect();
    try {
      const response = await send(request, options);
      noteResult(saved, null);
      return response;
    } catch (error) {
      if (error.lasting) noteResult(saved, error.message);
      throw error;
    }
  }

  const summaries = createSummaries({ settings, news, events, isReady, contact, logger });

  /** בדיקת החיבור שולחת בדיוק את אותו מבנה של שאלה, ולכן אם היא הצליחה גם שאלות יעבדו. */
  const ask = (messages, options) => contact({ system: SYSTEM_PROMPT, tools: tools.definitions, messages, effort: 'medium', maxTokens: MAX_TOKENS }, options);
  const question = (text) => ({ role: 'user', content: [{ type: 'text', text: describeMoment({ now: now(), platform }) }, { type: 'text', text }] });

  let current = null;
  let latest = null; // העדכון האחרון, למסך שהתחבר מחדש באמצע
  let conversation = null;

  function publish(run, update) {
    if (current !== run) return;
    latest = { id: run.id, ...update };
    events.publish('ai', latest);
  }

  function finish(run, answer) {
    publish(run, { status: 'done', answer });
    if (current === run) current = null;
  }

  /** ההיסטוריה רק מתארכת. שיחה ארוכה או ישנה, או של מפתח אחר, מתחלפת בחדשה ולא נערכת. */
  function openConversation() {
    const current = connect();
    if (conversation?.service !== current || conversation.exchanges >= MAX_EXCHANGES || now() - conversation.lastAt > IDLE_MS) {
      conversation = { service: current, messages: [], userText: '', articles: [], exchanges: 0, lastAt: now() };
    }
    return conversation;
  }

  function present(question, text, shown) {
    const clean = plainText(text);
    const { quotes, topics, files, focus, system } = shown;
    return { segments: toSegments(clean), ai: { question, text: clean, quotes, topics, files }, focus, system };
  }

  async function think(run, text) {
    const { signal } = run.controller;
    const talk = openConversation();
    const turn = {
      signal,
      // הנמען של הודעה נבדק מול מה שנכתב בשיחה הזו, ולא מול מה שה-AI אומר.
      userText: `${talk.userText}\n${text}`,
      articles: talk.articles,
      shown: { quotes: [], topics: [], files: null, focus: null, system: null },
      remember(article) {
        const known = talk.articles.findIndex((entry) => entry.url === article.url);
        return `a${known >= 0 ? known + 1 : talk.articles.push(article)}`;
      },
      wait: (promise) => Promise.race([promise, aborted(signal)]),
      onProgress: (message) => publish(run, { status: 'working', text: message }),
      onApproval: (item) => publish(run, { status: 'waiting', answer: describeProposal(item) }),
    };
    turn.onProgress('חושב…');
    const messages = [...talk.messages, question(text)];

    let retried = false;
    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (connect() !== talk.service) throw new UserError('המפתח הוחלף באמצע הבקשה. אפשר לשאול שוב.');
      const response = await ask(messages, { signal });
      if (response.stop_reason === 'schema_enforcement_failed' && !retried) {
        retried = true; // התשובה הזו נזרקת כמו שהיא, ושום כלי מתוכה לא רץ
        continue;
      }
      messages.push({ role: 'assistant', content: response.content });
      if (response.stop_reason === 'end_turn') {
        const reply = response.text.trim();
        if (!reply) throw new UserError('ה-AI החזיר תשובה ריקה. אפשר לנסות שוב.');
        Object.assign(talk, { messages, userText: turn.userText, exchanges: talk.exchanges + 1, lastAt: now() });
        return present(text, reply, turn.shown);
      }
      if (response.stop_reason === 'pause_turn') continue;
      if (response.stop_reason !== 'tool_use') {
        if (response.stop_reason === 'model_context_window_exceeded') conversation = null;
        throw new UserError(STOPPED[response.stop_reason] ?? 'ה-AI עצר לפני שסיים. אפשר לנסות שוב.');
      }
      const results = [];
      // אחד אחרי השני, כי פעולה יכולה להיות תלויה בזו שלפניה.
      for (const call of response.content.filter((block) => block.type === 'tool_use')) results.push(await tools.run(call, turn));
      messages.push({ role: 'user', content: results });
    }
    throw new UserError('הבקשה דרשה יותר מדי צעדים, ולכן ה-AI נעצר. מה שכבר בוצע מופיע ביומן הפעילות.');
  }

  async function execute(run, text) {
    try {
      finish(run, await think(run, text));
    } catch (error) {
      if (run.controller.signal.aborted) return;
      const isKnown = error instanceof UserError;
      if (!isKnown) logger.error(error);
      finish(run, {
        segments: [{ panel: null, text: isKnown ? error.message : 'משהו השתבש ב-AI. אפשר לנסות שוב.' }],
        failed: true,
        suggestions: [
          ...(problem() ? [{ label: 'הגדרות ה-AI', command: 'הגדרות AI' }] : []),
          ...(text.length <= 200 ? [{ label: 'חיפוש בגוגל', command: `חפש בגוגל ${text}` }] : []),
        ],
      });
    }
  }

  function stop() {
    if (!current) return;
    const run = current;
    run.controller.abort();
    finish(run, null);
  }

  return {
    isReady,
    problem,
    /** לאיזה AI המפתח שייך, או null כשאין מפתח. */
    service: () => (isReady() ? serviceOf(settings.get().ai.apiKey || 'sk-ant-') : null),
    stop,
    latest: () => latest,
    addSummaries: summaries.addTo,
    summarize: summaries.update,

    /** בקשה חדשה מחליפה בקשה קודמת שעוד לא הסתיימה. פעולה שכבר ממתינה לאישור נשארת על המסך. */
    start(text, { id = randomUUID() } = {}) {
      stop();
      current = { id, controller: new AbortController() };
      execute(current, text);
      return { segments: [], thinking: true };
    },

    /** שאלה אמיתית וקטנה. מסתיים בשקט כשהחיבור עובד. אחרת מסביר מה הבעיה, והמסך זוכר אותה עד שהחיבור יעבוד. */
    async test() {
      const { apiKey } = settings.get().ai;
      try {
        await ask([question('Connection test. Reply with the word OK.')], { timeout: TEST_TIMEOUT_MS, maxRetries: 1 });
      } catch (error) {
        if (error instanceof AiError) noteResult(apiKey, error.message);
        throw error;
      }
    },

    close() {
      stop();
      summaries.close();
    },
  };
}
