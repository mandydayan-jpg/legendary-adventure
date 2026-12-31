/** שגיאה עם הודעה שמותר ונכון להציג למשתמש כמו שהיא. */
export class UserError extends Error {
  constructor(message, { status = 400, code = 'user_error' } = {}) {
    super(message);
    this.name = 'UserError';
    this.status = status;
    this.code = code;
  }
}

/** תקלה של שירות ה-AI, עם הסבר. lasting: ניסיון חוזר לא יפתור אותה, למשל מפתח שנמחק. */
export class AiError extends UserError {
  constructor(message, { lasting = false } = {}) {
    super(message, { status: 502, code: 'ai_error' });
    this.lasting = lasting;
  }
}

/** תיאור קצר של תקלה טכנית, בלי ערימת קריאות. */
export function describeError(error) {
  if (!error) return 'שגיאה לא ידועה';
  if (error instanceof UserError) return error.message;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'לא התקבלה תשובה בזמן';
  const code = error.code || error.cause?.code;
  const known = {
    ENOTFOUND: 'הכתובת לא נמצאה (ייתכן שאין חיבור לאינטרנט)',
    EAI_AGAIN: 'אין חיבור לאינטרנט כרגע',
    ECONNREFUSED: 'החיבור נדחה',
    ECONNRESET: 'החיבור נותק',
    ETIMEDOUT: 'לא התקבלה תשובה בזמן',
    EACCES: 'אין הרשאה לבצע את הפעולה',
    EPERM: 'אין הרשאה לבצע את הפעולה',
    ENOENT: 'הקובץ או התוכנה לא נמצאו',
    ENOSPC: 'אין מקום פנוי בדיסק',
  };
  if (known[code]) return known[code];
  return error.message === 'fetch failed' ? 'החיבור לאתר נכשל' : error.message || String(error);
}
