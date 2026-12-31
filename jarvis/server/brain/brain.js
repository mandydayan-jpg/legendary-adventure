import { randomUUID } from 'node:crypto';
import { describeProposal } from '../assistant/assistant.js';
import { UserError } from '../errors.js';
import { createClient, describeAccountProblem, describeAiError, WITH_FALLBACK } from './client.js';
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

  let failure = null; // תקלה במפתח או בחשבון: { apiKey, message }
  /** למה ה-AI לא עובד, או null. מפתח חדש מתחיל נקי. */
  const problem = () => (failure?.apiKey === settings.get().ai.apiKey ? failure.message : null);

  function noteResult(apiKey, message) {
    if (apiKey !== settings.get().ai.apiKey) return; // המפתח הוחלף בזמן שהבקשה הייתה בדרך
    const before = problem();
    failure = message && { apiKey, message };
    if (problem() !== before) onProblem();
  }

  /** כל פנייה ל-AI עוברת כאן: בלי מפתח שום דבר לא יוצא, והמסך יודע אם החיבור באמת עובד. */
  async function contact(send) {
    if (!isReady()) throw new UserError('ה-AI לא מחובר. את המפתח מדביקים בהגדרות, בחלק של ה-AI.');
    const { apiKey } = settings.get().ai;
    try {
      const response = await send(createClient({ apiKey, baseURL }));
      noteResult(apiKey, null);
      return response;
    } catch (error) {
      const message = describeAccountProblem(error);
      if (message) noteResult(apiKey, message);
      throw error;
    }
  }

  const summaries = createSummaries({ settings, news, events, isReady, contact, logger });

  /** בדיקת החיבור שולחת בדיוק את אותו מבנה של שאלה, ולכן אם היא הצליחה גם שאלות יעבדו. */
  const ask = (messages, options) => contact((client) => client.beta.messages.create({
    model: settings.get().ai.model,
    max_tokens: MAX_TOKENS,
    system: SYSTEM_PROMPT,
    tools: tools.definitions,
    output_config: { effort: 'medium' },
    cache_control: { type: 'ephemeral' },
    messages,
    ...WITH_FALLBACK,
  }, options));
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

  /** ההיסטוריה רק מתארכת. שיחה ארוכה או ישנה מתחלפת בחדשה, ולא נערכת. */
  function openConversation({ apiKey, model }) {
    const key = `${apiKey}\n${model}`;
    if (!conversation || conversation.key !== key || conversation.exchanges >= MAX_EXCHANGES || now() - conversation.lastAt > IDLE_MS) {
      conversation = { key, messages: [], userText: '', articles: [], exchanges: 0, lastAt: now() };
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
    const talk = openConversation(settings.get().ai);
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
      const response = await ask(messages, { signal });
      if (response.stop_reason === 'schema_enforcement_failed' && !retried) {
        retried = true; // התשובה הזו נזרקת כמו שהיא, ושום כלי מתוכה לא רץ
        continue;
      }
      messages.push({ role: 'assistant', content: response.content });
      if (response.stop_reason === 'end_turn') {
        const reply = response.content.filter((block) => block.type === 'text').map((block) => block.text).join('\n').trim();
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
      const message = error instanceof UserError ? error.message : describeAiError(error);
      if (!message) logger.error(error);
      finish(run, {
        segments: [{ panel: null, text: message ?? 'משהו השתבש ב-AI. אפשר לנסות שוב.' }],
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

    /** שאלה אמיתית וקטנה. מסתיים בשקט כשהחיבור עובד, ואחרת מסביר מה הבעיה. */
    async test() {
      try {
        await ask([question('Connection test. Reply with the word OK.')], { timeout: TEST_TIMEOUT_MS, maxRetries: 1 });
      } catch (error) {
        const message = describeAiError(error);
        if (!message) throw error;
        throw new UserError(message, { status: 502 });
      }
    },

    close() {
      stop();
      summaries.close();
    },
  };
}
