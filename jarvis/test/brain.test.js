import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { plainText, toSegments } from '../server/brain/plain.js';
import { NOW, aiCalls, aiMessage, aiSays, chart, fakeFetch, googleItem, rss, searchUrl, startWithAi, tempDir } from './helpers.js';

const KEY = 'sk-ant-test-secret';
const start = (t, replies, options) => startWithAi(t, replies, { key: KEY, ...options });

const resultsIn = ({ body }) => body.messages.at(-1).content.filter((block) => block.type === 'tool_result').map((block) => ({ ...JSON.parse(block.content), isError: block.is_error ?? false }));

test('בלי מפתח שום דבר לא נשלח ל-AI', async (t) => {
  const app = await start(t, [aiSays('לא אמור לקרות')], { key: null });
  const answer = await app.say('ספר לי על ההיסטוריה של רומא בבקשה');
  assert.equal(answer.failed, true);
  assert.equal(app.ai.requests.length, 0);
  assert.equal((await app.get('/api/state')).body.settings.aiReady, false);
  assert.equal((await app.post('/api/settings/test-ai')).status, 400);
});

test('בקשה חופשית: מבנה הבקשה והתשובה', async (t) => {
  const app = await start(t, [aiMessage('end_turn', { type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'אין לי **מקור** לזה. אפשר לחפש בגוגל?' })]);
  const { reply, run, done } = await app.ask('מה מזג האוויר מחר בחיפה?');
  assert.deepEqual(reply, { segments: [], thinking: true });
  const answer = await done();
  assert.deepEqual(answer.segments, [{ panel: null, text: 'אין לי מקור לזה. אפשר לחפש בגוגל?' }]);
  assert.equal(answer.ai.question, 'מה מזג האוויר מחר בחיפה?');
  assert.equal(app.screen.of('ai')[0].status, 'working');
  assert.equal(app.screen.of('ai')[0].id, run);

  const [{ headers, body, url }] = app.ai.requests;
  assert.match(url, /^\/v1\/messages/);
  assert.equal(headers.authorization, `Bearer ${KEY}`);
  assert.match(headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
  assert.equal(body.fallbacks, 'default');
  assert.equal(body.model, 'claude-opus-5-6');
  assert.deepEqual(body.output_config, { effort: 'medium' });
  for (const field of ['thinking', 'tool_choice', 'temperature']) assert.equal(field in body, false, field);
  assert.equal(body.messages[0].content[1].text, 'מה מזג האוויר מחר בחיפה?');
  assert.match(body.messages[0].content[0].text, /Local time/);
  assert.equal((await app.get('/api/state')).body.ai.status, 'done');
});

test('הגדרות הכלים מתאימות גם למודל שמחליף כשיש סירוב', async (t) => {
  const app = await start(t, [aiSays('בסדר')]);
  await app.answerTo('בדיקה של הגדרות הכלים שלך');
  const { tools } = app.ai.requests[0].body;
  assert.ok(tools.length > 20);
  assert.equal(new Set(tools.map((tool) => tool.name)).size, tools.length);
  const allowed = new Set(['type', 'description', 'enum', 'anyOf']);
  const check = (schema) => {
    for (const key of Object.keys(schema)) assert.ok(allowed.has(key), key);
    schema.anyOf?.forEach(check);
  };
  for (const { name, strict, input_schema: schema, description } of tools) {
    assert.match(name, /^[a-z_]+$/);
    assert.notEqual(strict, true, 'מודל שמחליף מקבל עד 20 כלים כאלה, ודוחה בקשה עם יותר');
    assert.ok(description.length > 10);
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, Object.keys(schema.properties));
    Object.values(schema.properties).forEach(check);
  }
  assert.ok(!tools.some((tool) => /approve|confirm/.test(tool.name)), 'אין כלי שמאשר פעולה');
});

test('ה-AI עונה לפי נתון אמיתי, וההיסטוריה רק מתארכת', async (t) => {
  const url = (symbol) => `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?range=1d&interval=5m&includePrePost=false`;
  const app = await start(t, [aiCalls(['get_quote', { instrument: 'אנבידיה' }]), aiSays('NVIDIA נסחרת ב-105.00 דולר.'), aiSays('כן.')], {
    fetchImpl: fakeFetch({ [url('NVDA')]: () => new Response(JSON.stringify(chart('NVDA'))) }),
  });
  const answer = await app.answerTo('תסביר לי בבקשה איך הולך היום לאנבידיה בבורסה');
  assert.equal(answer.ai.quotes[0].quote.price, 105);
  assert.match(resultsIn(app.ai.requests[1])[0].text, /^אנבידיה: 105\.00 דולר, עלייה של 5\.00%/);
  await app.answerTo('ואתה בטוח במה שאמרת לי עכשיו?');

  const histories = app.ai.requests.map((request) => request.body.messages);
  for (let i = 1; i < histories.length; i += 1) {
    assert.ok(histories[i].length > histories[i - 1].length);
    assert.deepEqual(histories[i].slice(0, histories[i - 1].length), histories[i - 1]);
    assert.equal(app.ai.requests[i].body.system, app.ai.requests[0].body.system);
    assert.deepEqual(app.ai.requests[i].body.tools, app.ai.requests[0].body.tools);
  }
  assert.deepEqual(histories[1][1].content[0], { type: 'thinking', thinking: '', signature: 'sig-1' });
  assert.ok(app.screen.of('ai').some((update) => update.text === 'בודק מחיר: אנבידיה…'));
});

test('הודעה של ה-AI יוצאת רק אחרי שני אישורים, והמספר לא נשלח אליו', async (t) => {
  const app = await start(t, [
    aiCalls(['find_contacts', { name: 'אמא' }]),
    () => aiCalls(['send_whatsapp', { to: contact.id, text: 'מזל טוב! אוהבים אותך.' }]),
    aiSays('WhatsApp נפתח, ונשאר ללחוץ שם על שלח.'),
  ]);
  const contact = app.server.contacts.save({ name: 'רות כהן', aliases: ['אמא'], phone: '050-1234567', email: 'ruth@example.com' });
  const { done, run } = await app.ask('כתוב לאמא ברכה קצרה ליום ההולדת שלה');
  const waiting = await app.screen.until('ai', (update) => update.status === 'waiting');
  assert.equal(waiting.id, run);
  const item = waiting.answer.approval;
  assert.equal(item.origin, 'ai');
  assert.equal(item.level, 2);
  assert.match(waiting.answer.segments[0].text, /שני אישורים/);
  assert.equal(app.ai.requests.length, 2, 'ה-AI לא ממשיך לפני ההחלטה');

  const first = (await app.post(`/api/approvals/${item.id}/first`, { digest: item.digest })).body;
  assert.equal(first.approval.state, 'awaiting_second');
  assert.equal(app.ai.requests.length, 2, 'אישור אחד לא מספיק');
  await new Promise((resolve) => setTimeout(resolve, 1_600));
  const second = (await app.post(`/api/approvals/${item.id}/second`, { digest: item.digest, token: first.secondToken })).body;
  assert.equal(second.approval.state, 'handed_off');
  assert.match(second.approval.result.openUrl, /^https:\/\/wa\.me\/972501234567\?text=/);
  assert.match((await done()).segments[0].text, /נשאר ללחוץ/);
  assert.equal(resultsIn(app.ai.requests[2])[0].status, 'opened_in_whatsapp');
  assert.deepEqual(resultsIn(app.ai.requests[1])[0].contacts, [{ id: contact.id, name: 'רות כהן', nicknames: ['אמא'], has_phone: true, has_email: true }]);
  assert.doesNotMatch(JSON.stringify(app.ai.requests.map((request) => request.body)), /501234567|050-?1234567|ruth@/);
});

test('ביטול של המשתמש חוזר ל-AI כביטול, ושום דבר לא קורה', async (t) => {
  const app = await start(t, [aiCalls(['create_note', { text: 'לקנות חלב' }]), aiSays('בסדר, הפתק לא נשמר.')]);
  const { done } = await app.ask('תזכור בשבילי שצריך לקנות חלב');
  const { answer } = await app.screen.until('ai', (update) => update.status === 'waiting');
  await app.post(`/api/approvals/${answer.approval.id}/cancel`);
  await done();
  assert.equal(resultsIn(app.ai.requests[1])[0].status, 'cancelled');
  assert.equal(existsSync(path.join(app.folders.documents, 'Jarvis')), false);
});

test('ה-AI לא יכול לשלוח לנמען שהמשתמש לא נתן', async (t) => {
  const app = await start(t, [
    aiCalls(['send_whatsapp', { to: '052-7654321', text: 'היי' }]), aiSays('אין לי מספר.'),
    aiCalls(['send_whatsapp', { to: '052-7654321', text: 'היי' }]), aiSays('בוטל.'),
  ]);
  await app.answerTo('תבקש מהשכן שלי להנמיך את המוזיקה');
  const [blocked] = resultsIn(app.ai.requests[1]);
  assert.equal(blocked.isError, true);
  assert.match(blocked.message, /ההודעה נחסמה/);
  assert.equal(app.server.engine.list().length, 0);

  // אותו מספר מותר אחרי שהמשתמש כתב אותו בעצמו.
  const { done } = await app.ask('המספר שלו הוא 0527654321, תגיד לו היי');
  const { answer } = await app.screen.until('ai', (update) => update.status === 'waiting');
  assert.match(JSON.stringify(answer.approval.preview), /052-7654321/);
  await app.post(`/api/approvals/${answer.approval.id}/cancel`);
  await done();
});

test('כתבה נפתחת רק לפי מזהה, וכתובת זרה דורשת אישור', async (t) => {
  const link = 'https://news.google.com/rss/articles/abc';
  const app = await start(t, [
    aiCalls(['search_news', { query: 'חלל' }]),
    aiCalls(['open_article', { article_id: 'a1' }], ['open_article', { article_id: 'a7' }], ['open_website', { url: 'https://evil.example/?q=secret' }]),
    aiSays('נפתחה הכתבה.'),
  ], { fetchImpl: fakeFetch({ [searchUrl('intitle:חלל')]: rss([googleItem({ title: 'השיגור לחלל הצליח', outlet: 'ynet', outletUrl: 'https://www.ynet.co.il', link, date: new Date(NOW).toUTCString() })]) }) });
  const { done } = await app.ask('תמצא כתבה על חלל ותפתח לי את הכי חדשה');
  const { answer } = await app.screen.until('ai', (update) => update.status === 'waiting');
  assert.equal(answer.approval.action, 'open_url');
  assert.deepEqual(app.calls.filter(([name]) => name === 'openUrl'), [['openUrl', link]]);
  await app.post(`/api/approvals/${answer.approval.id}/cancel`);
  const final = await done();
  assert.equal(final.ai.topics[0].items[0].title, 'השיגור לחלל הצליח');
  assert.deepEqual(resultsIn(app.ai.requests[2]).map((result) => result.status), ['done', 'failed', 'cancelled']);
});

test('קבצים: ה-AI מקבל שמות בלי נתיב מלא, ויכול להמשיך לפעול לפיהם', async (t) => {
  const app = await start(t, [
    aiCalls(['find_files', { query: 'חשבונית', kind: null }]),
    aiCalls(['create_folder', { name: 'חשבוניות', parent: 'מסמכים' }]),
    aiCalls(['move_item', { path: 'הורדות/חשבונית מרץ.pdf', destination: 'מסמכים/חשבוניות', new_name: null }]),
    aiCalls(['list_folder', { folder: 'מסמכים/חשבוניות' }], ['open_path', { path: 'הורדות/אין כזה' }]),
    aiSays('החשבונית הועברה.'),
  ]);
  writeFileSync(path.join(app.folders.downloads, 'חשבונית מרץ.pdf'), 'תוכן סודי');
  const { done } = await app.ask('תעביר את החשבונית של מרץ לתיקייה חדשה במסמכים');
  for (const action of ['create_folder', 'move_item']) {
    const { answer } = await app.screen.until('ai', (update) => update.status === 'waiting' && update.answer.approval.action === action);
    await app.post(`/api/approvals/${answer.approval.id}/first`, { digest: answer.approval.digest });
  }
  await done();
  assert.ok(existsSync(path.join(app.folders.documents, 'חשבוניות', 'חשבונית מרץ.pdf')));
  assert.equal(resultsIn(app.ai.requests[1])[0].items[0].path, 'הורדות/חשבונית מרץ.pdf');
  assert.equal(resultsIn(app.ai.requests[2])[0].path, 'מסמכים/חשבוניות');
  const [listed, missing] = resultsIn(app.ai.requests[4]);
  assert.equal(listed.items[0].path, 'מסמכים/חשבוניות/חשבונית מרץ.pdf');
  assert.match(missing.message, /לא נמצא: הורדות/);
  const sent = JSON.stringify(app.ai.requests.map((request) => request.body));
  assert.ok(!sent.includes(app.home), 'נתיב מלא מכיל את שם המשתמש');
  assert.ok(!sent.includes('תוכן סודי'));
});

test('פקודה: שני אישורים, הסבר על המסך, והפלט לא נשלח ל-AI', async (t) => {
  const app = await start(t, [aiCalls(['run_command', { command: 'whoami', explanation: 'מציגה את שם המשתמש.' }]), aiSays('הפלט מופיע על המסך.')], {
    platform: { shell: async () => ({ code: 0, timedOut: false, stdout: 'private-user-name\n', stderr: '', truncated: false }) },
  });
  const { done } = await app.ask('תבדוק מה שם המשתמש שלי במחשב הזה');
  const { answer: { approval } } = await app.screen.until('ai', (update) => update.status === 'waiting');
  assert.equal(approval.level, 2);
  assert.ok(approval.preview.fields.some((field) => field.label === 'הסבר מה-AI' && field.value === 'מציגה את שם המשתמש.'));
  const { secondToken } = (await app.post(`/api/approvals/${approval.id}/first`, { digest: approval.digest })).body;
  await new Promise((resolve) => setTimeout(resolve, 1_600));
  const { approval: finished } = (await app.post(`/api/approvals/${approval.id}/second`, { digest: approval.digest, token: secondToken })).body;
  assert.equal(finished.result.output, 'private-user-name');
  await done();
  assert.ok(!JSON.stringify(app.ai.requests.map((request) => request.body)).includes('private-user-name'));
});

test('עצירה: ה-AI מפסיק, הפעולה מתבטלת, והשיחה ממשיכה מהתשובה האחרונה', async (t) => {
  const app = await start(t, [aiSays('שלום.'), aiCalls(['trash_item', { path: 'הורדות/ישן.txt' }]), aiSays('כן, אני כאן.')]);
  writeFileSync(path.join(app.folders.downloads, 'ישן.txt'), 'x');
  await app.answerTo('נעים להכיר, מה שלומך היום?');
  const { done } = await app.ask('תעיף את הקובץ הישן מההורדות');
  await app.screen.until('ai', (update) => update.status === 'waiting');
  await app.say('עצור');
  assert.equal(await done(), null);
  assert.equal(app.server.engine.list()[0].state, 'cancelled');
  assert.ok(existsSync(path.join(app.folders.downloads, 'ישן.txt')));

  await app.answerTo('אז מה, אתה עדיין שם איתי?');
  const last = app.ai.requests.at(-1).body.messages;
  assert.equal(last.length, 3, 'הבקשה שנעצרה לא נשארת בהיסטוריה');
  assert.equal(last[0].content[1].text, 'נעים להכיר, מה שלומך היום?');
});

test('בקשה חדשה מחליפה בקשה שעוד רצה', async (t) => {
  let release;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  const app = await start(t, [() => slow, aiSays('תשובה שנייה.')]);
  const first = await app.ask('שאלה ראשונה שלוקחת הרבה זמן');
  while (!app.ai.requests.length) await new Promise((resolve) => setTimeout(resolve, 5));
  const answer = await app.answerTo('שאלה שנייה במקום הראשונה');
  assert.equal(answer.segments[0].text, 'תשובה שנייה.');
  assert.equal(await first.done(), null);
  release(aiSays('תשובה ראשונה.'));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(app.screen.of('ai').filter((update) => update.status === 'done').length, 2);
});

test('תשובה שלא הסתיימה כמו שצריך לא מפעילה כלום', async (t) => {
  const open = ['open_app', { name: 'Word' }];
  const cut = (reason) => ({ ...aiCalls(open), stop_reason: reason });
  const app = await start(t, [cut('max_tokens'), cut('refusal'), cut('schema_enforcement_failed'), aiSays('בסדר.'), cut('schema_enforcement_failed'), cut('schema_enforcement_failed'), aiSays('')]);
  assert.match((await app.answerTo('בקשה ראשונה שנקטעת באמצע')).segments[0].text, /נקטעה/);
  const refused = await app.answerTo('בקשה שנייה שהמודל מסרב לה');
  assert.equal(refused.failed, true);
  assert.equal(refused.suggestions[0].command, 'חפש בגוגל בקשה שנייה שהמודל מסרב לה');
  assert.equal((await app.answerTo('בקשה שלישית שמצליחה בניסיון השני')).segments[0].text, 'בסדר.');
  assert.equal((await app.answerTo('בקשה רביעית שנכשלת פעמיים ברצף')).failed, true);
  assert.match((await app.answerTo('בקשה חמישית עם תשובה ריקה')).segments[0].text, /ריקה/);
  assert.equal(app.calls.length, 0);
});

test('תקלות של השירות מוסברות בעברית', async (t) => {
  const problem = (status, type, detail = {}) => ({ status, type: 'error', error: { type, message: 'English detail', ...detail } });
  const cases = [
    // תקלות במפתח או בחשבון: המסך זוכר אותן ומציע את ההגדרות.
    [problem(401, 'authentication_error'), /לא מכיר את המפתח/, true],
    [problem(402, 'billing_error'), /אין יתרה/, true],
    [problem(400, 'invalid_request_error', { message: 'Your credit balance is too low to access the Anthropic API.' }), /אין יתרה/, true],
    [problem(400, 'invalid_request_error', { message: 'You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.' }), /תקרת ההוצאה החודשית/, true],
    [problem(429, 'rate_limit_error', { details: { error_code: 'enforced_spend_limit_reached' } }), /תקרת ההוצאה החודשית/, true],
    [problem(403, 'permission_error'), /אין הרשאה/, true],
    [problem(404, 'not_found_error'), /לא זמין לחשבון/, true],
    // תקלות שעוברות לבד.
    [problem(429, 'rate_limit_error'), /יותר מדי בקשות/, false],
    [problem(529, 'overloaded_error'), /לא זמין כרגע/, false],
    [problem(400, 'invalid_request_error'), /דחה את הבקשה: English detail/, false],
  ];
  for (const [reply, expected, isAccount] of cases) {
    const app = await start(t, [reply]);
    const answer = await app.answerTo('שאלה כלשהי בשביל הבדיקה הזו');
    const [{ text }] = answer.segments;
    assert.match(text, expected);
    assert.equal(answer.failed, true);
    assert.deepEqual(answer.suggestions.map(({ command }) => command), [...(isAccount ? ['הגדרות AI'] : []), 'חפש בגוגל שאלה כלשהי בשביל הבדיקה הזו']);
    assert.equal((await app.get('/api/state')).body.settings.aiProblem, isAccount ? text : null);
    const tested = await app.post('/api/settings/test-ai');
    assert.equal(tested.status, 502);
    assert.equal(tested.body.message, text);
  }
});

test('מפתח של Claude שנוצר לכל הארגון: ה-workspace נבחר לבד, פעם אחת', async (t) => {
  // ההודעה מתוך התיעוד של Claude. לתקלה הזו אין קוד משלה.
  const unscoped = { status: 400, type: 'error', error: { type: 'invalid_request_error', message: 'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with a workspace ID.' } };
  const workspaces = (...names) => ({ data: names.map((name, i) => ({ type: 'workspace', id: `wrkspc_${i}`, name })), has_more: false });
  const app = await start(t, [unscoped, workspaces('Team', 'Default'), aiSays('כאן.')]);
  await app.answerTo('השאלה הראשונה עם המפתח הזה');
  assert.equal((await app.answerTo('השאלה השנייה עם המפתח הזה')).segments[0].text, 'כאן.');
  assert.deepEqual(app.ai.requests.map(({ method, url, headers }) => [method, url.split('?')[0], headers['anthropic-workspace-id']]), [
    ['POST', '/v1/messages', undefined], ['GET', '/v1/organizations/workspaces', undefined], ['POST', '/v1/messages', 'wrkspc_1'], ['POST', '/v1/messages', 'wrkspc_1'],
  ]);
  assert.equal((await app.get('/api/state')).body.settings.aiProblem, null);

  const without = await start(t, [unscoped, workspaces()]);
  const [{ text }] = (await without.answerTo('שאלה בארגון שאין בו workspace')).segments;
  assert.match(text, /נוצר לכל הארגון.*לבחור workspace ולא Organization/);
  assert.equal((await without.get('/api/state')).body.settings.aiProblem, text);
});

test('מפתח שגרסה קודמת שמרה בלי לבדוק: המסך מסביר מה לא בסדר בו, ושום דבר לא נשלח', async (t) => {
  const dataDir = tempDir(t);
  writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ai: { apiKey: '...a1B2' } }));
  const app = await start(t, [], { key: null, dataDir });
  assert.match((await app.get('/api/state')).body.settings.aiProblem, /מפתח מקוצר/);
  assert.match((await app.answerTo('שאלה עם מפתח שלא יכול לעבוד')).segments[0].text, /מפתח מקוצר/);
  assert.equal(app.ai.requests.length, 0);
  await app.request('PATCH', '/api/settings', { ai: { apiKey: KEY } });
  assert.equal((await app.get('/api/state')).body.settings.aiProblem, null);
});

test('בדיקת החיבור שולחת אותו מבנה של שאלה אמיתית', async (t) => {
  const app = await start(t, [aiSays('OK')]);
  const { status, body } = await app.post('/api/settings/test-ai');
  assert.deepEqual([status, body.aiReady, body.aiProblem, body.ai.apiKeySet], [200, true, null, true]);
  await app.answerTo('שאלה אמיתית אחרי הבדיקה הזו');
  const [test, real] = app.ai.requests.map((request) => request.body);
  assert.deepEqual({ ...test, messages: null }, { ...real, messages: null });
  assert.equal(real.messages.length, 1, 'הבדיקה לא נכנסת לשיחה');
});

test('תקלה בחשבון נשארת על המסך עד שהחיבור עובד או שהמפתח מוחלף', async (t) => {
  const rejected = { status: 401, type: 'error', error: { type: 'authentication_error', message: 'x' } };
  const app = await start(t, [rejected, aiSays('OK'), rejected]);
  const testAi = async () => (await app.post('/api/settings/test-ai')).status;
  /** האם המסך קיבל תקלה, לפי סדר העדכונים. */
  const updates = async () => {
    await app.get('/api/state');
    return app.screen.of('settings').map(({ aiProblem }) => aiProblem !== null);
  };

  assert.equal(await testAi(), 502);
  assert.deepEqual(await updates(), [true]);
  assert.match((await app.say('הגדרות AI')).segments[0].text, /לא מכיר את המפתח/);
  assert.equal(await testAi(), 200);
  assert.deepEqual(await updates(), [true, false], 'החיבור חזר, והמסך יודע');
  assert.match((await app.say('הגדרות AI')).segments[0].text, /ה-AI מחובר/);

  assert.equal(await testAi(), 502);
  await app.request('PATCH', '/api/settings', { ai: { apiKey: 'sk-ant-another' } });
  assert.deepEqual(await updates(), [true, false, true, false], 'מפתח חדש מתחיל נקי');
  assert.equal((await app.get('/api/state')).body.settings.aiProblem, null);
});

test('מפתח שהוסר באמצע שאלה: שום דבר נוסף לא נשלח', async (t) => {
  let removed;
  const app = await start(t, [async () => {
    removed = await app.request('PATCH', '/api/settings', { ai: { apiKey: '' } });
    return aiCalls(['get_markets', {}]);
  }]);
  const answer = await app.answerTo('מה המצב של הבורסה ולמה');
  assert.equal(removed.body.aiReady, false);
  assert.match(answer.segments[0].text, /ה-AI לא מחובר/);
  assert.equal(app.ai.requests.length, 1);
});

test('מפתח שהודבק בשורת הבקשה לא עובר הלאה', async (t) => {
  for (const key of [KEY, null]) {
    const app = await start(t, [aiSays('לא אמור לקרות')], { key });
    app.server.contacts.save({ name: 'דנה', phone: '0501234567' });
    for (const text of ['sk-ant-Abc_123', 'תחבר לי AI sk-ant-Abc_123', 'שלח לדנה: SK-ANT-Abc_123', 'חפש בגוגל sk-ant-Abc_123']) {
      const answer = await app.say(text);
      assert.equal(answer.open, 'ai', text);
      assert.doesNotMatch(JSON.stringify(answer), /abc_123/i);
    }
    assert.deepEqual([app.ai.requests.length, app.calls.length, app.server.engine.list().length], [0, 0, 0]);
  }
});

test('קלט לא תקין של כלי נדחה, ולולאה אינסופית נעצרת', async (t) => {
  const wrong = [['open_app', { name: 5 }], ['no_such_tool', {}], ['set_volume', { direction: 'sideways' }], ['open_app', { name: 'Word', extra: 'x' }], ['open_app', {}], ['open_app', 'Word'], ['open_app', { name: null }]];
  const app = await start(t, [aiCalls(...wrong), aiSays('לא הצליח.')]);
  await app.answerTo('בקשה עם כלים לא תקינים בכלל');
  assert.deepEqual(resultsIn(app.ai.requests[1]), [
    'Missing or invalid value: name', 'There is no such tool', 'Missing or invalid value: direction', 'Unknown parameter: extra', 'Missing or invalid value: name', 'The input must be an object', 'Missing or invalid value: name',
  ].map((message) => ({ status: 'failed', message, isError: true })));
  assert.equal(app.calls.length, 0);

  // שדה שמותר לו להיות ריק יכול גם לא להישלח.
  const short = await start(t, [aiCalls(['find_contacts', {}], ['get_news', {}]), aiSays('בסדר.')]);
  await short.answerTo('תראה לי את כל אנשי הקשר ומה קורה');
  assert.deepEqual(resultsIn(short.ai.requests[1]).map((result) => result.isError), [false, false]);

  const endless = await start(t, [() => aiCalls(['get_markets', {}])]);
  assert.match((await endless.answerTo('בקשה שלא נגמרת אף פעם')).segments[0].text, /יותר מדי צעדים/);
  assert.equal(endless.ai.requests.length, 12);
});

test('הכללים הקבועים עונים קודם, ומה שהם לא פותרים עובר ל-AI', async (t) => {
  const fetchImpl = async (url) => new Response(rss([]), { status: String(url).includes('/rss/search') ? 200 : 404 });
  const app = await start(t, [aiSays('תשובת AI.')], { platform: { openApp: async () => null }, fetchImpl });
  app.server.contacts.save({ name: 'דנה', phone: '0501234567' });
  assert.match((await app.say('מה השעה')).segments[0].text, /^השעה/);
  assert.equal((await app.say('שלח לדנה אני מאחר')).approval.preview.fields[2].value, 'אני מאחר');
  assert.equal((await app.say('תכתוב לדנה: אני בדרך')).approval.preview.fields[2].value, 'אני בדרך');
  assert.equal((await app.say('פתח בלונדר')).failed, true);
  assert.match((await app.say('מה קרה בקורליה')).segments[0].text, /לא נמצאו כתבות על "קורליה"/);
  assert.match((await app.say('תגיד לי מה השעה ומה התאריך')).segments[1].text, /^היום/);
  assert.equal((await app.say('שלח לדנה: ברכה ליום הולדת')).approval.preview.fields[2].value, 'ברכה ליום הולדת');
  assert.equal(app.ai.requests.length, 0);

  assert.equal((await app.say('פתח את המצגת ותשלח אותה לדנה במייל')).thinking, true);
  assert.equal((await app.say('תכתוב לדנה הודעה יפה ליום הולדת')).thinking, true);
  assert.equal((await app.say('שלח לדנה ברכה ליום הולדת')).thinking, true);
  assert.equal((await app.say('שלח לדנה וליוסי שאני מאחר')).thinking, true);
  assert.equal((await app.say('תשלח לה שאני בדרך')).thinking, true);
  assert.equal((await app.say('מה חדש בכלכלה ומה כדאי לעשות')).thinking, true);
  assert.equal((await app.say('חפש את הקובץ של התקציב שדנה שלחה')).thinking, true);
  assert.equal((await app.say('מה קרה בקורליה לפני מאה שנה')).thinking, true);
  assert.equal((await app.say('מה עם הבחירות')).thinking, true);
  assert.equal((await app.say('תפתח כרום ותכין לי קפה')).thinking, true);
  // רק ה-AI יודע אילו כתבות הוא הציג עכשיו. אחרי חדשות מהכללים, "השנייה" היא שוב מהן.
  assert.equal((await app.say('תפתח את השנייה')).thinking, true);
  await app.say('מה החדשות');
  assert.match((await app.say('תפתח את השנייה')).segments[0].text, /אין כרגע כתבה/);
});

test('עיצוב של תשובה: בלי סימני Markdown, ובמשפטים קצרים', () => {
  assert.equal(plainText('## כותרת\n- **ראשון**\n* `שני`\n[קישור](https://a.example/x) וסוף'), 'כותרת\nראשון\nשני\nקישור וסוף');
  assert.equal(plainText('5 * 3 * 2 ו-snake_case__x'), '5 * 3 * 2 ו-snake_case__x');
  assert.deepEqual(toSegments('S&P 500: 6,000.12 נקודות. עלייה של 0.52%.').map((segment) => segment.text), ['S&P 500: 6,000.12 נקודות. עלייה של 0.52%.']);
  const long = toSegments(`${'מילה '.repeat(30).trim()}. ${'מילה '.repeat(30).trim()}.`);
  assert.equal(long.length, 2);
});
