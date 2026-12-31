import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { AiError } from '../errors.js';
import { isCut } from './key.js';

const SERVICE_URL = 'https://generativelanguage.googleapis.com';
const TIMEOUT_MS = 3 * 60_000;
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const ROUNDS = 3;
const LONGEST_WAIT = 15 * SECOND;

/**
 * המודלים שכלולים במסלול החינמי, מהחזק לקל. לכל אחד מכסה משלו, ולכן כשאחד לא זמין עוברים לבא אחריו.
 * האחרון הוא שם ש-Google מעבירה תמיד למודל חדש, למקרה שכל השאר כבר הוצאו משימוש.
 */
const MODELS = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest'];

/** תקלה של מודל אחד. restFor: כמה זמן לא לחזור אליו. */
class ModelError extends AiError {
  constructor(message, { restFor, ...options }) {
    super(message, options);
    this.restFor = restFor;
  }
}

/** "34.07s" */
const milliseconds = (duration) => Number.parseFloat(duration) * SECOND || MINUTE;

/** התקלות לפי התיעוד של Google: קוד, הודעה באנגלית, ורשימת פרטים שלכל אחד מהם סוג. */
function explain(status, { message = '', details = [] }, apiKey) {
  const detail = (type) => details.find((entry) => entry['@type']?.endsWith(`.${type}`));
  const reason = detail('ErrorInfo')?.reason ?? '';
  const lasting = (text, restFor) => (restFor ? new ModelError(text, { lasting: true, restFor }) : new AiError(text, { lasting: true }));
  if (status === 401 || reason === 'API_KEY_INVALID') {
    return lasting(isCut(apiKey)
      ? 'חסר חלק מהמפתח של Gemini. צריך להעתיק את כולו, עם כפתור ההעתקה שבאתר.'
      : 'Google לא מכירה את המפתח הזה. מפתח שנוצר עכשיו מתחיל לעבוד רק אחרי דקה בערך, ואז לוחצים על "בדיקת החיבור". אם הוא לא חדש, כדאי להעתיק אותו שוב או ליצור מפתח חדש.');
  }
  if (status === 402) return lasting('ב-Google נגמרה היתרה ששולמה מראש. אחרי שמוסיפים יתרה ב-Google AI Studio, ה-AI חוזר לעבוד.');
  if (status === 403) {
    if (/verif/i.test(`${reason} ${message}`)) return lasting('Google רוצה לאמת את הפרויקט של המפתח הזה לפני שימוש חינמי. האימות נעשה פעם אחת עם הטלפון, לפי השלבים של Gemini שבהגדרות ה-AI.');
    return lasting(`Google לא מאפשרת להשתמש ב-Gemini עם המפתח הזה. אפשר לנסות מפתח חדש מ-Google AI Studio.${message ? ` הסיבה שהיא נתנה: ${message}` : ''}`);
  }
  if (/location is not supported|not available in your country/i.test(message)) return lasting('Google לא מאפשרת להשתמש ב-Gemini מהמקום הזה. אם פועל במחשב VPN, כדאי לכבות אותו.');
  if (/\bspend(?:ing)? cap\b/i.test(message)) return lasting('הפרויקט ב-Google הגיע לתקרת ההוצאה שנקבעה לו. אפשר לשנות אותה ב-Google AI Studio.');
  if (status === 404) return lasting('המודלים של Gemini לא זמינים למפתח הזה.', HOUR);
  if (status === 429) {
    const quotas = detail('QuotaFailure')?.violations?.map(({ quotaId }) => quotaId).join(' ') ?? '';
    if (/limit:\s*0(?![\d.])/.test(message)) return lasting('המסלול החינמי של Gemini לא פתוח לפרויקט של המפתח הזה. מצב הפרויקט מופיע ב-Google AI Studio, בעמוד Projects.', HOUR);
    if (/PerDay|Daily/.test(quotas)) return lasting('המכסה של Gemini להיום נגמרה. היא מתחדשת כל יום בחצות לפי שעון קליפורניה, בדרך כלל ב-10:00 בבוקר בישראל.', 10 * MINUTE);
    return new ModelError('נשלחו יותר מדי בקשות ל-Gemini בזמן קצר. אפשר לנסות שוב בעוד דקה.', { restFor: milliseconds(detail('RetryInfo')?.retryDelay) });
  }
  if (status >= 500) return new ModelError('Gemini עמוס כרגע. אפשר לנסות שוב בעוד כמה דקות.', { restFor: 5 * SECOND });
  return new AiError(`Gemini דחה את הבקשה${message ? `: ${message}` : '.'}`);
}

/** חתימה של מודל אחר לא מתקבלת. זה הסימון שהכלי הרשמי של Google שולח במקומה. */
const FOREIGN_SIGNATURE = 'skip_thought_signature_validator';

/** השיחה במבנה של Google. מה שהמודל החזיר נשלח אליו שוב בדיוק כמו שהתקבל. */
function toContents(messages, model) {
  const calls = new Map();
  const toPart = (block) => {
    if (block.type === 'tool_result') {
      const { id, name } = calls.get(block.tool_use_id);
      const result = JSON.parse(block.content);
      return { functionResponse: { ...(id && { id }), name, response: block.is_error ? { error: result } : result } };
    }
    if (!block.part) return { text: block.text };
    if (block.type === 'tool_use') calls.set(block.id, block.part.functionCall);
    return block.model === model || !block.part.thoughtSignature ? block.part : { ...block.part, thoughtSignature: FOREIGN_SIGNATURE };
  };
  return messages.map(({ role, content }) => ({ role: role === 'user' ? 'user' : 'model', parts: content.map(toPart) }));
}

const toBody = ({ system, tools, messages, effort, maxTokens, schema }, model) => ({
  systemInstruction: { parts: [{ text: system }] },
  contents: toContents(messages, model),
  ...(tools && { tools: [{ functionDeclarations: tools.map(({ name, description, input_schema }) => ({ name, description, parametersJsonSchema: input_schema })) }] }),
  generationConfig: { maxOutputTokens: maxTokens, thinkingConfig: { thinkingLevel: effort }, ...(schema && { responseMimeType: 'application/json', responseJsonSchema: schema }) },
  store: false, // בלי לשמור את השיחה ביומן של הפרויקט ב-Google AI Studio
});

const REFUSED = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION']);

/** התשובה באותו מבנה כמו של Claude, וכל חלק ממנה זוכר את המקור שלו ומאיזה מודל הוא. */
function read({ candidates: [candidate] = [], promptFeedback }, model) {
  const content = (candidate?.content?.parts ?? []).map((part) => {
    const { functionCall: call, text, thought } = part;
    if (call) return { type: 'tool_use', id: call.id ?? randomUUID(), name: call.name, input: call.args ?? {}, part, model };
    return { type: typeof text === 'string' && !thought ? 'text' : 'other', text, part, model };
  });
  const reason = candidate?.finishReason;
  const has = (type) => content.some((block) => block.type === type);
  let stop_reason = 'schema_enforcement_failed'; // תשובה ריקה או משובשת
  if (promptFeedback?.blockReason || REFUSED.has(reason)) stop_reason = 'refusal';
  else if (reason === 'MAX_TOKENS') stop_reason = 'max_tokens';
  else if (reason === 'STOP' && has('tool_use')) stop_reason = 'tool_use';
  else if (reason === 'STOP' && has('text')) stop_reason = 'end_turn';
  return { content, stop_reason, text: content.filter(({ type }) => type === 'text').map(({ text }) => text).join('') };
}

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return {}; // דף של אתר אחר, למשל מסך כניסה של רשת אלחוטית
  }
};

/** חיבור ל-Gemini, לפי המבנה הרשמי של generateContent. */
export function createGemini({ apiKey, baseURL = SERVICE_URL, now = Date.now }) {
  const resting = new Map(); // מודל -> { until, error }

  async function send(request, model, { signal, deadline }) {
    const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const once = async () => {
      const response = await fetch(`${baseURL}/v1/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(toBody(request, model)),
        signal: stop,
      });
      return { status: response.status, body: parse(await response.text()) };
    };
    let answer;
    try {
      answer = await once().catch(() => pause(SECOND, undefined, { signal: stop }).then(once));
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new AiError(deadline.aborted ? 'Gemini לא ענה בזמן. אפשר לנסות שוב.' : 'אין חיבור לשירות של Gemini. כדאי לבדוק את החיבור לאינטרנט.');
    }
    if (answer.status !== 200) throw explain(answer.status, answer.body.error ?? {}, apiKey);
    return read(answer.body, model);
  }

  return {
    /** פונה למודל הראשון שזמין. כשאף אחד לא זמין ואחד מהם חוזר ממש עוד מעט, מחכה לו ומנסה שוב. */
    async ask(request, { signal, timeout = TIMEOUT_MS } = {}) {
      const deadline = AbortSignal.timeout(timeout);
      for (let round = 1; ; round += 1) {
        for (const model of MODELS) {
          if (resting.get(model)?.until > now()) continue;
          try {
            return await send(request, model, { signal, deadline });
          } catch (error) {
            if (!(error instanceof ModelError)) throw error;
            resting.set(model, { until: now() + error.restFor, error });
          }
        }
        const { until, error } = [...resting.values()].reduce((first, other) => (other.until < first.until ? other : first));
        const wait = until - now();
        if (round === ROUNDS || wait > LONGEST_WAIT) throw error;
        await pause(Math.max(wait, SECOND), undefined, { signal });
      }
    },
  };
}
