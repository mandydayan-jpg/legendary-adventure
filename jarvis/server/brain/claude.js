import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  AuthenticationError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
} from '@anthropic-ai/sdk';
import { AiError } from '../errors.js';
import { isCut } from './key.js';

const TIMEOUT_MS = 3 * 60_000;

/** כשהמודל מסרב לבקשה, השירות עצמו מנסה פעם אחת במודל חלופי, ומחזיר תשובה אחת. */
const WITH_FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

const messageOf = (error) => (typeof error.apiMessage === 'string' ? error.apiMessage : '');

/** תקלות במפתח או בחשבון. ניסיון חוזר לא יפתור אותן, ולכן הן מוצגות עד שהחיבור חוזר לעבוד. */
const ACCOUNT_PROBLEMS = [
  [(error) => error instanceof PaymentRequiredError || /credit balance/i.test(messageOf(error)), 'בחשבון של Claude אין יתרה. אחרי שמוסיפים אותה באתר שלו, ה-AI חוזר לעבוד.'],
  // תקרה שהשירות קבע מגיעה עם קוד. לתקרה שנקבעה בחשבון אין קוד, אלא רק תחילת הודעה קבועה.
  [(error) => error.errorCode === 'enforced_spend_limit_reached' || messageOf(error).startsWith('You have reached your specified'), 'החשבון של Claude הגיע לתקרת ההוצאה החודשית שלו. אפשר לבדוק אותה באתר שלו, או לחכות לתחילת החודש הבא.'],
  [(error) => error instanceof PermissionDeniedError, 'למפתח הזה של Claude אין הרשאה לבקשה. אפשר לבדוק את ההרשאות שלו באתר, או ליצור מפתח חדש.'],
  [(error) => error instanceof NotFoundError, 'המודל לא זמין לחשבון הזה של Claude.'],
];

// הסדר חשוב: תקלת זמן היא סוג של תקלת חיבור.
const PASSING_PROBLEMS = [
  [RateLimitError, 'נשלחו יותר מדי בקשות ל-Claude בזמן קצר. בחשבון חדש המגבלה יכולה להיות נמוכה, והיא עולה עם הזמן. אפשר לנסות שוב בעוד דקה.'],
  [APIConnectionTimeoutError, 'Claude לא ענה בזמן. אפשר לנסות שוב.'],
  [APIConnectionError, 'אין חיבור לשירות של Claude. כדאי לבדוק את החיבור לאינטרנט.'],
];

function explain(error, apiKey) {
  if (!(error instanceof APIError)) return error;
  if (error instanceof AuthenticationError) {
    return new AiError(isCut(apiKey)
      ? 'חסר חלק מהמפתח של Claude. צריך להעתיק את כולו, עם כפתור ההעתקה שבאתר.'
      : 'Claude לא מכיר את המפתח הזה. ייתכן שהוא נמחק, הושבת או שפג התוקף שלו. אפשר ליצור מפתח חדש ולהדביק אותו כאן.', { lasting: true });
  }
  const lasting = ACCOUNT_PROBLEMS.find(([matches]) => matches(error))?.[1];
  if (lasting) return new AiError(lasting, { lasting: true });
  const passing = PASSING_PROBLEMS.find(([type]) => error instanceof type)?.[1];
  if (passing) return new AiError(passing);
  if (error.status >= 500) return new AiError('השירות של Claude לא זמין כרגע. אפשר לנסות שוב בעוד כמה דקות.');
  return new AiError(`Claude דחה את הבקשה${error.apiMessage ? `: ${error.apiMessage}` : '.'}`);
}

/** מפתח של כל הארגון חייב לציין באיזה workspace להשתמש. */
const needsWorkspace = (error) => error.status === 400 && messageOf(error).includes('anthropic-workspace-id');
const NO_WORKSPACE = 'המפתח הזה של Claude נוצר לכל הארגון, ולא נמצא workspace שאפשר להשתמש בו. צריך ליצור מפתח חדש, וב-Scope לבחור workspace ולא Organization.';

/** חיבור ל-Claude. בלי מפתח, הספרייה משתמשת בכניסה הקיימת במחשב (ant auth login) או במשתנה הסביבה ANTHROPIC_API_KEY. */
export function createClaude({ apiKey, model, baseURL }) {
  let client = new Anthropic({ ...(apiKey ? { apiKey } : {}), baseURL, timeout: TIMEOUT_MS });

  const send = ({ system, tools, messages, effort, maxTokens, schema }, options) => client.beta.messages.create({
    model,
    max_tokens: maxTokens,
    system,
    ...(tools && { tools, cache_control: { type: 'ephemeral' } }),
    output_config: { effort, ...(schema && { format: { type: 'json_schema', schema } }) },
    messages,
    ...WITH_FALLBACK,
  }, options);

  /** ה-workspace הראשי של הארגון, ואם אין אליו גישה אז הראשון ברשימה. */
  async function chooseWorkspace(options) {
    const { data } = await client.beta.organization.workspaces.list({ include_default: true, limit: 1_000 }, options);
    const workspace = data.find(({ name }) => name === 'Default') ?? data[0];
    if (!workspace) throw new AiError(NO_WORKSPACE, { lasting: true });
    client = client.withOptions({ defaultHeaders: { 'anthropic-workspace-id': workspace.id } });
  }

  return {
    async ask(request, options) {
      try {
        const { content, stop_reason } = await send(request, options).catch(async (error) => {
          if (!needsWorkspace(error)) throw error;
          await chooseWorkspace(options);
          return send(request, options);
        });
        return { content, stop_reason, text: content.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n') };
      } catch (error) {
        throw explain(error, apiKey);
      }
    },
  };
}
