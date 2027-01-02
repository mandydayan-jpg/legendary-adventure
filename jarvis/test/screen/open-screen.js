import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before } from 'node:test';
import { chromium } from 'playwright';
import { SOURCES } from '../../server/news/sources.js';
import { feedRoutes } from '../fixtures/feeds.js';
import { fakeFetch, startTestServer } from '../helpers.js';

/** זמן מרבי לבדיקה אחת. במחשב איטי הטעינה של מנוע הידיים לוקחת זמן. */
export const LONG = { timeout: 60_000 };
const MEDIA = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
let browser;
before(async () => {
  browser = await chromium.launch({ args: MEDIA });
});
after(() => browser?.close());

/** דפדפן שהמיקרופון שלו משמיע קובץ, מההתחלה בכל פעם שהוא נפתח. */
async function browserWithSound(t, sound) {
  const dir = await mkdtemp(path.join(tmpdir(), 'jarvis-sound-'));
  const file = path.join(dir, 'mic.wav');
  await writeFile(file, sound);
  const own = await chromium.launch({ args: [...MEDIA, `--use-file-for-fake-audio-capture=${file}%noloop`] });
  t.after(async () => {
    await own.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return own;
}

/**
 * פותח את המסך, ורושם כל תקלה בדפדפן וכל פנייה לכתובת שמחוץ למחשב.
 * @param sound קובץ WAV שנשמע במיקרופון. ההרשאה כבר ניתנה.
 * @param prepare קוד שרץ בדף לפני המסך עצמו
 * @param query מה שמופיע בכתובת אחרי הסימן ?
 */
export async function openScreen(t, { awake = true, sound = null, prepare = () => {}, query = '', ...options } = {}) {
  const app = await startTestServer(t, { sources: SOURCES, fetchImpl: fakeFetch(feedRoutes(Date.now())), ...options });
  await Promise.all([app.server.news.refresh(), app.server.markets.refresh()]);
  const context = await (sound ? await browserWithSound(t, sound) : browser).newContext({ locale: 'he-IL', viewport: { width: 1440, height: 900 }, ...(sound && { permissions: ['microphone'] }) });
  t.after(() => context.close());
  const outside = [];
  const problems = [];
  await context.route((url) => url.origin !== app.base, (route) => {
    const request = route.request();
    if (request.resourceType() === 'image') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="5"/>' });
    outside.push(`${request.method()} ${request.url()}`);
    return route.abort();
  });
  await context.addInitScript(() => {
    localStorage.setItem('jarvis-hands-learned', 'yes');
    window.opened = [];
    window.open = (url) => window.opened.push(url);
  });
  await context.addInitScript(prepare);
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  await page.goto(`${app.base}/${query}`);
  await page.waitForFunction(() => document.querySelectorAll('.panel').length > 5);
  const screen = {
    ...app, page, outside, problems,
    async say(text) {
      await page.fill('#command-text', text);
      await page.press('#command-text', 'Enter');
    },
    /** מעיר את המסך ועוצר את התדריך, כדי שלא יפריע לבדיקה. */
    async wake() {
      await page.click('#wake');
      await page.waitForSelector('body[data-stage="active"]');
      await page.keyboard.press('Escape');
    },
    /** לחיצה שנוצרה בקוד, כמו לחיצה של תנועת יד. */
    clickByCode: (selector) => page.$eval(selector, (element) => element.click()),
  };
  if (awake) await screen.wake();
  return screen;
}
