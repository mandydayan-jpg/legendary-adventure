/** ג׳רוויס שכבר פועל במחשב הזה: איך מוצאים אותו ואיך פונים אליו. */
const FIRST_PORT = 4777;
const LAST_PORT = 4786;

/** הפורטים שבהם ג׳רוויס יכול לפעול, לפי הסדר. */
export function ports(env = process.env) {
  const first = Number(env.JARVIS_PORT) || FIRST_PORT;
  return Array.from({ length: Math.max(1, LAST_PORT - first + 1) }, (_, i) => first + i);
}

/** @returns מה שג׳רוויס בפורט הזה עונה, או null כשאין שם ג׳רוויס. program: יש לו חלון משלו. */
export async function ping(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(2_000) });
    const answer = await response.json();
    return answer.app === 'jarvis' ? answer : null;
  } catch {
    return null;
  }
}

/** מבקש ממנו משהו, כמו שהמסך שלו מבקש: show או exit. */
export async function askRunning(url, what) {
  const page = await fetch(url, { signal: AbortSignal.timeout(5_000) });
  await page.body?.cancel();
  const response = await fetch(`${url}/api/window`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: page.headers.get('set-cookie')?.split(';')[0] ?? '', Origin: url },
    body: JSON.stringify({ do: what }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Jarvis answered ${response.status}`);
}

async function closeAt(port) {
  if (!(await ping(port))?.program) return;
  await askRunning(`http://127.0.0.1:${port}`, 'exit');
  for (let i = 0; i < 40 && (await ping(port)); i += 1) await new Promise((resolve) => setTimeout(resolve, 250));
}

/**
 * סוגר את ג׳רוויס שפועל, ומחכה שהוא ייסגר. גרסה ישנה, שלא יודעת להיסגר לבד, נשארת.
 * כל הפורטים יחד, כי ב-Windows לוקח שנייה או שתיים לגלות שפורט פנוי.
 */
export const closeRunning = () => Promise.all(ports().map(closeAt));
