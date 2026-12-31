import assert from 'node:assert/strict';
import test from 'node:test';
import { isFaithful, numbersIn } from '../server/brain/faithful.js';
import { aiMessage, fakeAi, fakeFetch, geminiSays, openScreen, rss, rssItem, startTestServer } from './helpers.js';

const OUTLETS = ['ynet', 'walla', 'mako', 'maariv'];
const sources = OUTLETS.map((id) => ({ id, name: id, url: `https://www.${id}.co.il/rss`, lang: 'he', category: 'israel', outlet: { id, name: id } }));

/** כל האתרים מדווחים על אותם סיפורים, ולכן כולם סיפורים גדולים. הראשון הוא החדש ביותר. */
const feeds = (titles) => Object.fromEntries(sources.map(({ id, url }) => [url, () => new Response(rss(titles.map((title, i) => rssItem({ title, link: `https://www.${id}.co.il/${i}`, date: new Date(Date.now() - i * 600_000).toUTCString() }))))]));

const summarize = (texts) => (body) => aiMessage('end_turn', { type: 'text', text: JSON.stringify({ summaries: JSON.parse(body.messages[0].content[0].text).map(({ id }, i) => ({ id, summary: texts[i] ?? null })) }) });

async function start(t, titles, replies, ai = { apiKey: 'sk-ant-test', autoSummaries: true }) {
  const api = await fakeAi(t, replies);
  const routes = feeds(titles);
  const app = await startTestServer(t, { createBrain: api.createBrain, sources, fetchImpl: fakeFetch(routes) });
  await app.request('PATCH', '/api/settings', { ai });
  return { ...app, api, routes, refresh: () => app.post('/api/news/refresh') };
}

const STORIES = [
  'רעידת אדמה בעוצמה 6.1 הורגשה בצפון הארץ',
  'הכנסת אישרה את תקציב המדינה בקריאה שלישית',
  'שביתה כללית במשק תחל ביום ראשון בבוקר',
  'נבחרת ישראל ניצחה בגמר אליפות אירופה בכדורסל',
];

test('תקצירים: רק לסיפורים הגדולים, פעם אחת, ורק כשיש מסך פתוח', async (t) => {
  const app = await start(t, STORIES, [summarize(['רעידת אדמה בעוצמה 6.1 הורגשה בצפון.', 'התקציב אושר בכנסת.', null])]);
  await app.refresh();
  assert.equal(app.api.requests.length, 0, 'בלי מסך פתוח לא משלמים על תקצירים');
  const screen = await openScreen(t, app);
  const { top } = await screen.until('news', (news) => news.top.some((story) => story.ai));
  assert.equal(top.length, 4);
  assert.deepEqual(top.map((story) => story.ai), ['רעידת אדמה בעוצמה 6.1 הורגשה בצפון.', 'התקציב אושר בכנסת.', undefined, undefined]);
  const [{ body }] = app.api.requests;
  assert.equal(body.output_config.effort, 'low');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.fallbacks, 'default');
  assert.equal(JSON.parse(body.messages[0].content[0].text).length, 3);
  await app.refresh();
  assert.equal(app.api.requests.length, 1, 'סיפור שכבר סוכם לא נשלח שוב');
  assert.equal((await app.get('/api/state')).body.news.top[0].ai, 'רעידת אדמה בעוצמה 6.1 הורגשה בצפון.');

  await app.request('PATCH', '/api/settings', { ai: { autoSummaries: false } });
  assert.equal((await app.get('/api/state')).body.news.top[0].ai, undefined);
});

test('תקצירים עם Gemini', async (t) => {
  const summary = ({ contents }) => geminiSays(JSON.stringify({ summaries: JSON.parse(contents[0].parts[0].text).map(({ id }) => ({ id, summary: 'הורגשה רעידת אדמה.' })) }));
  const app = await start(t, STORIES, [summary], { apiKey: 'AIzaSyTest', autoSummaries: true });
  const screen = await openScreen(t, app);
  await app.refresh();
  await screen.until('news', (news) => news.top[0]?.ai === 'הורגשה רעידת אדמה.');
  const { generationConfig, tools } = app.api.requests[0].body;
  assert.equal(generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(generationConfig.responseJsonSchema.required, ['summaries']);
  assert.deepEqual(generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(tools, undefined);
});

test('חיבור AI לבד לא שולח חדשות לסיכום. זה קורה רק אחרי שמפעילים', async (t) => {
  const app = await start(t, STORIES, [summarize(['הורגשה רעידת אדמה.'])], { apiKey: 'sk-ant-test' });
  const screen = await openScreen(t, app);
  await app.refresh();
  assert.equal((await app.get('/api/state')).body.settings.ai.autoSummaries, false);
  assert.equal(app.api.requests.length, 0);
  await app.request('PATCH', '/api/settings', { ai: { autoSummaries: true } });
  await screen.until('news', (news) => news.top[0]?.ai === 'הורגשה רעידת אדמה.');
  assert.equal(app.api.requests.length, 1);
});

test('תקציר עם מספר שלא מופיע בידיעות לא מוצג', async (t) => {
  const app = await start(t, STORIES.slice(0, 2), [summarize(['רעידת אדמה בעוצמה 6.4 הורגשה בצפון.', 'שלושה שרים התנגדו לתקציב.'])]);
  await openScreen(t, app);
  await app.refresh();
  while (!app.api.requests.length) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok((await app.get('/api/state')).body.news.top.every((story) => story.ai === undefined));
  await app.refresh();
  assert.equal(app.api.requests.length, 1);
});

test('אותו סיפור שאתר אחר מוביל עכשיו: התקציר נשאר, ולא משלמים עליו שוב', async (t) => {
  const app = await start(t, STORIES.slice(0, 1), [summarize(['הורגשה רעידת אדמה.']), summarize(['התקציב אושר.'])]);
  const screen = await openScreen(t, app);
  const lead = async () => (await app.get('/api/state')).body.news.top[0];
  await app.refresh();
  await screen.until('news', (news) => news.top[0]?.ai);
  const before = await lead();
  const [first] = sources;
  app.routes[first.url] = () => new Response(rss([rssItem({ title: 'בעוצמה 6.1: רעידת אדמה חזקה הורגשה הבוקר בצפון הארץ', link: `https://www.${first.id}.co.il/0`, date: new Date().toUTCString() })]));
  await app.refresh();
  const after = await lead();
  assert.notEqual(after.id, before.id);
  assert.deepEqual([after.ai, app.api.requests.length], [before.ai, 1]);

  // רק סיפור חדש באמת נשלח.
  Object.assign(app.routes, feeds(STORIES.slice(0, 2)));
  await app.refresh();
  await screen.until('news', (news) => news.top.length === 2 && news.top.every((story) => story.ai));
  assert.deepEqual(JSON.parse(app.api.requests[1].body.messages[0].content[0].text).map((story) => story.headlines[0].title), [STORIES[1]]);
  assert.equal(app.api.requests.length, 2);
});

test('תקלה בתקצירים לא פוגעת בחדשות, והניסיון הבא ברענון הבא', async (t) => {
  const app = await start(t, STORIES.slice(0, 1), [{ status: 401, type: 'error', error: { type: 'authentication_error', message: 'x' } }, summarize(['הורגשה רעידת אדמה.'])]);
  const screen = await openScreen(t, app);
  await app.refresh();
  while (!app.errors.length) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.match(app.errors[0], /לא מכיר את המפתח/);
  assert.equal((await app.get('/api/state')).body.news.top.length, 1);
  await app.refresh();
  await screen.until('news', (news) => news.top[0]?.ai === 'הורגשה רעידת אדמה.');
});

test('בדיקת המספרים מכירה ספרות, מילים ואותיות שימוש', () => {
  assert.deepEqual([...numbersIn('ב-1,200 מקומות, 3.5% ולשלושה אנשים')].sort(), ['1200', '3', '3.5']);
  assert.ok(isFaithful('3 בני אדם נפצעו', 'שלושה נפצעו בתאונה'));
  assert.ok(isFaithful('שלושה נפצעו', '3 injured in crash'));
  assert.ok(isFaithful('נאסף סכום של 2 מיליון', 'a sum of 2 million was raised'));
  assert.ok(isFaithful('הממשלה אישרה את ההצעה', 'הממשלה אישרה'));
  assert.ok(!isFaithful('ארבעה נפצעו', 'שלושה נפצעו'));
  assert.ok(!isFaithful('עשרות נפצעו', 'שלושה נפצעו'));
  assert.ok(!isFaithful('עלייה של 5%', 'עלייה חדה בבורסה'));
  assert.ok(!isFaithful('1,300 מפונים', '1,200 מפונים'));
});
