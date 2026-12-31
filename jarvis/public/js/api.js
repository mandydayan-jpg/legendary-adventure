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
    throw new ApiError('אין חיבור לשרת. כדאי לבדוק שהחלון של ג׳רוויס פתוח במחשב.', 0, 'offline');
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

/** עדכונים חיים. אחרי ניתוק הדפדפן מתחבר לבד, ואז נטענת תמונת מצב מלאה. */
export function connectEvents({ onOpen, onLost, handlers }) {
  const source = new EventSource('/api/events');
  source.addEventListener('open', onOpen);
  source.addEventListener('error', () => {
    onLost();
    if (source.readyState !== EventSource.CLOSED) return;
    // הערוץ נסגר לגמרי, למשל כי השרת הופעל מחדש. בקשה רגילה תטען את המסך מחדש אם המפתח התחלף.
    setTimeout(async () => {
      await get('/state').catch(() => null);
      connectEvents({ onOpen, onLost, handlers });
    }, 3_000);
  });
  for (const [type, handler] of Object.entries(handlers)) source.addEventListener(type, (event) => handler(JSON.parse(event.data)));
  return source;
}
