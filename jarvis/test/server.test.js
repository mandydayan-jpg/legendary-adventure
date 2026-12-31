import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { ActivityLog } from '../server/activity-log.js';
import { JsonStore } from '../server/store.js';
import { Settings } from '../server/settings.js';
import { startTestServer, tempDir } from './helpers.js';

/** בקשה גולמית, כדי לשלוט בכותרות שדפדפן לא נותן לשנות. */
function raw(port, { method = 'GET', url = '/api/state', headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('אתר זר לא יכול לפנות למערכת', async (t) => {
  const { server, cookie, base, calls } = await startTestServer(t);
  const { port } = server;
  assert.equal((await raw(port, { headers: { host: 'evil.example', cookie } })).status, 403, 'DNS rebinding');
  assert.equal((await raw(port, { headers: { host: `127.0.0.1:${port}` } })).status, 401, 'בלי מפתח');
  assert.equal((await raw(port, { headers: { host: `127.0.0.1:${port}`, cookie: 'jarvis_session=wrong' } })).status, 401);
  const post = (headers) => raw(port, { method: 'POST', url: '/api/actions', headers: { host: `127.0.0.1:${port}`, cookie, ...headers } });
  assert.equal((await post({})).status, 403, 'בלי Origin');
  assert.equal((await post({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ origin: 'null' })).status, 403);
  assert.equal((await post({ origin: `http://127.0.0.1:${port + 1}` })).status, 403);
  assert.equal((await raw(port, { headers: { host: `127.0.0.1:${port}`, cookie, 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await raw(port, { headers: { host: `localhost:${port}`, cookie, 'sec-fetch-site': 'same-origin' } })).status, 200);
  assert.equal(calls.length, 0);
  const page = await fetch(base);
  assert.match(page.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const policy = page.headers.get('content-security-policy').split('; ');
  assert.ok(policy.includes("script-src 'self' 'wasm-unsafe-eval'"), 'קוד רק מהמחשב עצמו');
  assert.ok(policy.includes("connect-src 'self'"), 'המסך לא יכול לשלוח מידע לשרת אחר');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
});

test('זיהוי הידיים מגיע כולו מהמחשב עצמו, ותחת אותם כללי אבטחה', async (t) => {
  const { base } = await startTestServer(t);
  for (const [file, type] of [['/vendor/hands/vision_bundle.mjs', /javascript/], ['/vendor/hands/wasm/vision_wasm_module_internal.wasm', /wasm/], ['/models/hand_landmarker.task', /octet-stream/], ['/js/hands/worker.js', /javascript/]]) {
    const response = await fetch(`${base}${file}`);
    await response.body.cancel();
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get('content-type'), type, file);
    // בלי זה הספרייה הייתה שולחת נתוני שימוש ל-Google.
    assert.match(response.headers.get('content-security-policy'), /connect-src 'self';/, file);
  }
});

test('הפעולה כולה דרך השרת: שליחה רק אחרי שני אישורים נפרדים', async (t) => {
  const app = await startTestServer(t);
  await app.post('/api/contacts', { name: 'דנה', phone: '0501234567' });
  const { approval } = await app.say('שלח הודעה לדנה: אני בדרך');
  assert.equal(approval.state, 'awaiting_first');
  assert.equal(approval.level, 2);
  assert.equal(JSON.stringify(approval).includes('wa.me'), false);

  const wrong = await app.post(`/api/approvals/${approval.id}/first`, { digest: 'x' });
  assert.equal(wrong.status, 409);
  const first = await app.post(`/api/approvals/${approval.id}/first`, { digest: approval.digest });
  assert.equal(first.body.approval.state, 'awaiting_second');
  const listed = await app.get('/api/state');
  assert.equal(JSON.stringify(listed.body).includes(first.body.secondToken), false, 'המפתח השני לא נחשף ברשימה');
  const early = await app.post(`/api/approvals/${approval.id}/second`, { digest: approval.digest, token: first.body.secondToken });
  assert.equal(early.status, 409);
  assert.match(early.body.message, /מהר מדי/);
  await new Promise((resolve) => setTimeout(resolve, 1_600));
  const second = await app.post(`/api/approvals/${approval.id}/second`, { digest: approval.digest, token: first.body.secondToken });
  assert.equal(second.body.approval.state, 'handed_off');
  assert.match(second.body.approval.result.openUrl, /^https:\/\/wa\.me\/972501234567\?text=/);
  const again = await app.post(`/api/approvals/${approval.id}/second`, { digest: approval.digest, token: first.body.secondToken });
  assert.equal(again.status, 409, 'אי אפשר לשלוח פעמיים באותו אישור');
  const { log } = (await app.get('/api/state')).body;
  assert.equal(log[0].status, 'handed_off');
});

test('עצור הכול מבטל את כל מה שממתין', async (t) => {
  const app = await startTestServer(t);
  await app.say('הרץ פקודה: echo 1');
  await app.say('כבה את המחשב');
  const stopped = await app.say('עצור הכול');
  assert.match(stopped.segments[0].text, /2 פעולות בוטלו/);
  assert.equal(stopped.stopSpeech, true);
  assert.deepEqual((await app.get('/api/state')).body.approvals.map((item) => item.state), ['cancelled', 'cancelled']);
  assert.equal(app.calls.length, 0);
});

test('אישור בקול לא מאשר כלום', async (t) => {
  const app = await startTestServer(t);
  await app.say('כבה את המחשב');
  for (const words of ['מאשר', 'כן', 'אשר']) assert.match((await app.say(words)).segments[0].text, /רק בלחיצה/);
  assert.equal((await app.get('/api/state')).body.approvals[0].state, 'awaiting_first');
  assert.equal(app.calls.length, 0);
});

test('עדכונים חיים מגיעים למסך, בלי המפתח של האישור השני', async (t) => {
  const app = await startTestServer(t);
  const controller = new AbortController();
  const stream = await fetch(`${app.base}/api/events`, { headers: { cookie: app.cookie }, signal: controller.signal });
  let received = '';
  const reading = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of stream.body) received += decoder.decode(chunk, { stream: true });
  })().catch(() => {});
  const { approval } = await app.say('כבה את המחשב');
  const first = await app.post(`/api/approvals/${approval.id}/first`, { digest: approval.digest });
  for (let i = 0; i < 50 && !received.includes('awaiting_second'); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  controller.abort();
  await reading;
  assert.match(received, /event: approval\ndata: \{.*"awaiting_second"/);
  assert.equal(received.includes(first.body.secondToken), false);
});

test('סיסמאות לא חוזרות אף פעם מהשרת, ונשמרות רק בקובץ הפרטי', async (t) => {
  const app = await startTestServer(t);
  const saved = await app.request('PATCH', '/api/settings', { email: { host: 'smtp.gmail.com', user: 'me@gmail.com', pass: 'very-secret-1' }, ai: { apiKey: 'sk-ant-secret-2' } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.email.passSet, true);
  assert.equal(saved.body.mailReady, true);
  const everything = JSON.stringify([saved.body, (await app.get('/api/state')).body]);
  assert.doesNotMatch(everything, /secret/);
  const file = path.join(app.dataDir, 'settings.json');
  assert.match(readFileSync(file, 'utf8'), /very-secret-1/);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('מפתח AI שהודבק נשמר נקי, ומפתח שלא יכול לעבוד נדחה עם הסבר מדויק', async (t) => {
  const app = await startTestServer(t);
  const save = (apiKey) => app.request('PATCH', '/api/settings', { ai: { apiKey } });
  for (const key of ['sk-ant-Abc_1-2', 'AIzaSyAbc_1-2', 'AQ.Ab8RN_1-2']) {
    const [start, end] = [key.slice(0, 7), key.slice(7)];
    for (const pasted of [key, `  ${key}\n`, `\u200f${start}\u200e${end}\u202c\ufeff`, `${start}\n${end}`, `${start}\u00a0${end}`, `GEMINI_API_KEY="${key}"`, `המפתח שלי: ${key} תודה`, `curl "https://example.com/v1" \\\n  -H 'x-goog-api-key: ${key}' \\\n  -X POST`]) {
      assert.equal((await save(pasted)).status, 200);
      assert.equal(app.server.settings.get().ai.apiKey, key, JSON.stringify(pasted));
    }
  }
  const saved = app.server.settings.get().ai.apiKey;
  for (const [wrong, expected] of [
    ['המפתח שלי', /לא נראה כמו מפתח/], ['sk-ant-אבג', /לא נראה כמו מפתח/], [`AIza${'x'.repeat(500)}`, /לא נראה כמו מפתח/],
    ['sk-ant-••••', /מקוצר/], ['sk-ant-api03-abc...xyz', /מקוצר/], ['...a1B2', /מקוצר/], ['AIzaSyA…', /מקוצר/],
    ['sk-ant-admin01-abc', /מפתח ניהול/], ['sk-ant-oat01-abc', /קוד כניסה/],
    ['sk-proj-abc', /שירות AI אחר/], ['gsk_abc', /שירות AI אחר/], ['xai-abc', /שירות AI אחר/],
    [5, /צריך להיות טקסט/], [null, /צריך להיות טקסט/],
  ]) {
    const { status, body } = await save(wrong);
    assert.equal(status, 400, String(wrong));
    assert.match(body.message, expected);
  }
  assert.equal(app.server.settings.get().ai.apiKey, saved);
  assert.equal((await save('')).body.ai.apiKeySet, false);
});

test('הגדרות: שדה לא מוכר או ערך לא תקין נדחים, ושום דבר לא נשמר', async (t) => {
  const app = await startTestServer(t);
  const bad = [
    { nope: 1 }, { news: { minOutlets: 0 } }, { news: { minOutlets: 2.5 } }, { voice: { rate: 'fast' } }, { voice: null }, [],
    { email: { host: 'smtp.example.com/x' } }, { watchlist: [] }, '{"__proto__":{"x":1}}', { displayName: 'a\nb' },
  ];
  for (const body of bad) {
    const { status } = await app.request('PATCH', '/api/settings', body);
    assert.equal(status, 400, JSON.stringify(body));
  }
  assert.equal(existsSync(path.join(app.dataDir, 'settings.json')), false);
  assert.equal(app.errors.length, 0);
});

test('בקשות פגומות מקבלות תשובה מסודרת', async (t) => {
  const app = await startTestServer(t);
  assert.equal((await app.post('/api/command', '{broken')).status, 400);
  assert.equal((await app.post('/api/command', {})).status, 400);
  assert.equal((await app.post('/api/command', { text: 'x'.repeat(250_000) })).status, 413);
  assert.equal((await app.post('/api/actions', { action: 'format_disk' })).status, 400);
  assert.equal((await app.post('/api/actions', { action: 'open_url' })).status, 400);
  assert.equal((await app.post('/api/approvals/nope/first', {})).status, 404);
  assert.equal((await app.get('/api/nope')).status, 404);
  assert.equal(app.errors.length, 0);
});

test('אנשי קשר דרך השרת', async (t) => {
  const app = await startTestServer(t);
  const { body: dana } = await app.post('/api/contacts', { name: 'דנה', phone: '050-1234567' });
  assert.equal(dana.phone, '972501234567');
  assert.equal((await app.post('/api/contacts', { name: 'דנה', phone: '0521234567' })).status, 400);
  const updated = await app.request('PUT', `/api/contacts/${dana.id}`, { name: 'דנה', email: 'dana@example.com' });
  assert.equal(updated.body.phone, '');
  assert.equal((await app.request('DELETE', `/api/contacts/${dana.id}`)).status, 200);
  assert.deepEqual((await app.get('/api/state')).body.contacts, []);
});

test('קובץ נתונים פגום נשמר בצד, והמערכת עולה עם ברירות מחדל', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'settings.json');
  writeFileSync(file, '{"displayName": "x"');
  assert.equal(new Settings(file).get().displayName, '');
  assert.equal(readdirSync(dir).filter((name) => name.includes('.corrupt-')).length, 1);
});

test('הגדרות ישנות מקבלות שדות חדשים בלי לאבד את הקיים', (t) => {
  const file = path.join(tempDir(t), 'settings.json');
  writeFileSync(file, JSON.stringify({ displayName: 'נועה', voice: { rate: 1.2 }, ai: { apiKey: 'sk-ant-x', summaries: true } }));
  const settings = new Settings(file).get();
  assert.equal(settings.displayName, 'נועה');
  assert.equal(settings.voice.rate, 1.2);
  assert.equal(settings.voice.clapWake, true);
  assert.equal(settings.news.minOutlets, 3);
  assert.equal(settings.ai.apiKey, 'sk-ant-x');
  assert.equal(settings.ai.autoSummaries, false, 'בגרסה הקודמת זה היה פועל בלי שבחרו בזה');
});

test('כתיבה שנכשלת לא פוגעת בקובץ הקיים', (t) => {
  const file = path.join(tempDir(t), 'data.json');
  const store = new JsonStore(file, []);
  store.set([1]);
  const circular = [];
  circular.push(circular);
  assert.throws(() => store.set(circular));
  assert.deepEqual(store.get(), [1]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [1]);
});

test('יומן הפעולות נשמר, ושורה קטועה לא מפילה אותו', (t) => {
  const file = path.join(tempDir(t), 'activity.jsonl');
  const log = new ActivityLog(file);
  log.add({ title: 'א', status: 'done' });
  log.add({ title: 'ב', status: 'failed', detail: 'סיבה' });
  writeFileSync(file, `${readFileSync(file, 'utf8')}{"title": "קט`);
  const reopened = new ActivityLog(file);
  assert.deepEqual(reopened.recent().map((entry) => entry.title), ['ב', 'א']);
  reopened.add({ title: 'ג', status: 'done' });
  assert.deepEqual(new ActivityLog(file).recent().map((entry) => entry.title), ['ג', 'ב', 'א']);
});
