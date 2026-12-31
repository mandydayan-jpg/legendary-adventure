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

const messageOf = (error) => (typeof error.apiMessage === 'string' ? error.apiMessage : '');

/** תקלות במפתח או בחשבון. ניסיון חוזר לא יפתור אותן, ולכן הן מוצגות עד שהחיבור חוזר לעבוד. */
const ACCOUNT_PROBLEMS = [
  [(error) => error instanceof AuthenticationError, 'מפתח ה-AI לא התקבל. ייתכן שהוא הועתק חלקית, נמחק או שפג התוקף שלו. אפשר ליצור מפתח חדש ולהדביק אותו בהגדרות.'],
  [(error) => error instanceof PaymentRequiredError || /credit balance/i.test(messageOf(error)), 'בחשבון ה-AI אין יתרה. אחרי שמוסיפים אותה באתר של Claude, ה-AI חוזר לעבוד.'],
  // תקרה שהשירות קבע מגיעה עם קוד. לתקרה שנקבעה בחשבון אין קוד, אלא רק תחילת הודעה קבועה.
  [(error) => error.errorCode === 'enforced_spend_limit_reached' || messageOf(error).startsWith('You have reached your specified'), 'חשבון ה-AI הגיע לתקרת ההוצאה החודשית שלו. אפשר לבדוק אותה באתר של Claude, או לחכות לתחילת החודש הבא.'],
  [(error) => error instanceof PermissionDeniedError, 'למפתח ה-AI הזה אין הרשאה לבקשה. אפשר לבדוק את ההרשאות שלו באתר של Claude.'],
  [(error) => error instanceof NotFoundError, 'המודל לא זמין לחשבון ה-AI הזה.'],
];

// הסדר חשוב: תקלת זמן היא סוג של תקלת חיבור.
const PASSING_PROBLEMS = [
  [RateLimitError, 'נשלחו יותר מדי בקשות ל-AI בזמן קצר. בחשבון חדש המגבלה יכולה להיות נמוכה, והיא עולה עם הזמן. אפשר לנסות שוב בעוד דקה.'],
  [APIConnectionTimeoutError, 'ה-AI לא ענה בזמן. אפשר לנסות שוב.'],
  [APIConnectionError, 'אין חיבור לשירות ה-AI. כדאי לבדוק את החיבור לאינטרנט.'],
];

/** הסבר בעברית לתקלה במפתח או בחשבון, או null כשהתקלה אחרת. */
export function describeAccountProblem(error) {
  if (!(error instanceof APIError)) return null;
  return ACCOUNT_PROBLEMS.find(([matches]) => matches(error))?.[1] ?? null;
}

/** הסבר בעברית לתקלה של שירות ה-AI, או null כשהתקלה לא משם. */
export function describeAiError(error) {
  if (!(error instanceof APIError)) return null;
  const known = describeAccountProblem(error) ?? PASSING_PROBLEMS.find(([type]) => error instanceof type)?.[1];
  if (known) return known;
  if (error.status >= 500) return 'שירות ה-AI לא זמין כרגע. אפשר לנסות שוב בעוד כמה דקות.';
  return `שירות ה-AI דחה את הבקשה${error.apiMessage ? `: ${error.apiMessage}` : '.'}`;
}
