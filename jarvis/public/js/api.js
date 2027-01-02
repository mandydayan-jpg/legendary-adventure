/** תקלה עם הודעה שמותר להציג. */
export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api(method, url, body) {
  let response;
  try {
    response = await fetch(`/api${url}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('אין חיבור לשרת. כדאי לסגור את ג׳רוויס ולפתוח אותו שוב.', 0, 'offline');
  }
  if (response.status === 401) {
    // השרת הופעל מחדש, והמסך צריך מפתח חדש.
    location.reload();
    return new Promise(() => {});
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(data?.message ?? `השרת החזיר שגיאה ${response.status}`, response.status, data?.error);
  return data;
}

export const get = (url) => api('GET', url);
export const post = (url, body = {}) => api('POST', url, body);

/** המסך שהתוכנה פתחה: window בחלון משלה, tab בלשונית. ריק כשהמסך נפתח בדרך אחרת. */
export const place = new URLSearchParams(location.search).get('program') ?? '';
const SCREEN = crypto.randomUUID();

/** המסך נסגר או נטען מחדש. בלי זה השרת לא יודע אם הוא רק התנתק לרגע. */
window.addEventListener('pagehide', () => navigator.sendBeacon(`/api/goodbye?screen=${SCREEN}`));

/**
 * עדכונים חיים. אחרי ניתוק הדפדפן מתחבר לבד, ואז נטענת תמונת מצב מלאה.
 * onReplaced: ג׳רוויס נפתח במסך אחר, והמסך הזה צריך להשתתק.
 */
export function connectEvents({ onOpen, onLost, onReplaced, handlers }) {
  const source = new EventSource(`/api/events?${new URLSearchParams({ screen: SCREEN, program: place })}`);
  source.addEventListener('open', onOpen);
  source.addEventListener('replaced', () => {
    source.close();
    onReplaced();
  });
  source.addEventListener('error', () => {
    onLost();
    if (source.readyState !== EventSource.CLOSED) return;
    // הערוץ נסגר לגמרי, למשל כי השרת הופעל מחדש. בקשה רגילה תטען את המסך מחדש אם המפתח התחלף.
    setTimeout(async () => {
      await get('/state').catch(() => null);
      connectEvents({ onOpen, onLost, onReplaced, handlers });
    }, 3_000);
  });
  for (const [type, handler] of Object.entries(handlers)) source.addEventListener(type, (event) => handler(JSON.parse(event.data)));
  return source;
}
