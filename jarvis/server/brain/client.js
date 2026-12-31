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

const TIMEOUT_MS = 3 * 60_000;

/** כשהמודל מסרב לבקשה, השירות עצמו מנסה פעם אחת במודל חלופי, ומחזיר תשובה אחת. */
export const WITH_FALLBACK = Object.freeze({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });

/** בלי מפתח, הספרייה משתמשת בכניסה הקיימת במחשב (ant auth login) או במשתנה הסביבה ANTHROPIC_API_KEY. */
export function createClient({ apiKey, baseURL }) {
  return new Anthropic({ ...(apiKey ? { apiKey } : {}), baseURL, timeout: TIMEOUT_MS });
}

// הסדר חשוב: תקלת זמן היא סוג של תקלת חיבור.
const EXPLANATIONS = [
  [AuthenticationError, 'מפתח ה-AI לא התקבל. אפשר להחליף אותו בהגדרות.'],
  [PaymentRequiredError, 'בחשבון ה-AI אין יתרה. מוסיפים אותה ב-platform.claude.com.'],
  [PermissionDeniedError, 'לחשבון ה-AI הזה אין הרשאה להשתמש במודל.'],
  [NotFoundError, 'המודל לא זמין לחשבון ה-AI הזה.'],
  [RateLimitError, 'נשלחו יותר מדי בקשות ל-AI בזמן קצר. אפשר לנסות שוב בעוד דקה.'],
  [APIConnectionTimeoutError, 'ה-AI לא ענה בזמן. אפשר לנסות שוב.'],
  [APIConnectionError, 'אין חיבור לשירות ה-AI. כדאי לבדוק את החיבור לאינטרנט.'],
];

/** הסבר בעברית לתקלה של שירות ה-AI, או null כשהתקלה לא משם. */
export function describeAiError(error) {
  const known = EXPLANATIONS.find(([type]) => error instanceof type);
  if (known) return known[1];
  if (!(error instanceof APIError)) return null;
  if (error.status >= 500) return 'שירות ה-AI לא זמין כרגע. אפשר לנסות שוב בעוד כמה דקות.';
  return `שירות ה-AI דחה את הבקשה${error.apiMessage ? `: ${error.apiMessage}` : '.'}`;
}
