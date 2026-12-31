import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { aiSays, chart, fakeFetch, geminiCalls, geminiError, geminiMessage, geminiSays, startWithAi } from './helpers.js';

const KEY = `AIzaSy${'x'.repeat(33)}`;
const start = (t, replies, options) => startWithAi(t, replies, { key: KEY, ...options });
/** כמה מודלים מנסים לפני שמוותרים. */
const MODELS = 6;

/** המודל שהבקשה נשלחה אליו. */
const modelOf = ({ url }) => url.match(/^\/v1\/models\/([\w.-]+):generateContent$/)[1];
const state = async (app) => (await app.get('/api/state')).body.settings;
const overloaded = () => geminiError(503, 'UNAVAILABLE', 'The model is overloaded. Please try again later.');
const dailyQuota = () => geminiError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota', ['QuotaFailure', { violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }], ['RetryInfo', { retryDelay: '12s' }]);
const minuteQuota = (retryDelay) => geminiError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota', ['QuotaFailure', { violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }], ['RetryInfo', { retryDelay }]);

test('מפתח של Gemini: הבקשה הולכת ל-Google במבנה שלה, והתשובה מוצגת', async (t) => {
  const app = await start(t, [geminiMessage('STOP', { text: 'אין לי **מקור** ' }, { text: 'לזה.' })]);
  const answer = await app.answerTo('מה מזג האוויר מחר בחיפה?');
  assert.deepEqual(answer.segments, [{ panel: null, text: 'אין לי מקור לזה.' }]);

  const [request] = app.ai.requests;
  const { headers, body, url } = request;
  assert.match(modelOf(request), /^gemini-/);
  assert.equal(headers['x-goog-api-key'], KEY);
  assert.equal(headers.authorization, undefined);
  assert.ok(!url.includes(KEY), 'המפתח לא נכנס לכתובת');
  assert.match(body.systemInstruction.parts[0].text, /You are Jarvis/);
  assert.equal(body.store, false);
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'medium' });
  assert.equal(body.contents.length, 1);
  assert.equal(body.contents[0].role, 'user');
  assert.match(body.contents[0].parts[0].text, /Local time/);
  assert.equal(body.contents[0].parts[1].text, 'מה מזג האוויר מחר בחיפה?');
  const [{ functionDeclarations }] = body.tools;
  assert.ok(functionDeclarations.length > 20);
  for (const { name, description, parametersJsonSchema, ...rest } of functionDeclarations) {
    assert.match(name, /^[a-z_]+$/);
    assert.ok(description.length > 10);
    assert.equal(parametersJsonSchema.type, 'object');
    assert.deepEqual(rest, {});
  }
  const { aiReady, aiService, aiProblem } = await state(app);
  assert.deepEqual({ aiReady, aiService, aiProblem }, { aiReady: true, aiService: 'Gemini', aiProblem: null });
});

test('Gemini עונה לפי נתון אמיתי, ומה שהוא החזיר נשלח אליו שוב בדיוק כמו שהתקבל', async (t) => {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/NVDA?range=1d&interval=5m&includePrePost=false';
  const calls = geminiCalls(['get_quote', { instrument: 'אנבידיה' }], ['open_app', {}]);
  const app = await start(t, [calls, geminiSays('NVIDIA נסחרת ב-105.00 דולר.'), geminiSays('כן.')], { fetchImpl: fakeFetch({ [url]: () => new Response(JSON.stringify(chart('NVDA'))) }) });
  const answer = await app.answerTo('תסביר לי בבקשה איך הולך היום לאנבידיה בבורסה');
  assert.equal(answer.ai.quotes[0].quote.price, 105);
  await app.answerTo('ואתה בטוח במה שאמרת לי עכשיו?');

  const histories = app.ai.requests.map(({ body }) => body.contents);
  assert.deepEqual(histories.map((contents) => contents.map(({ role }) => role)), [['user'], ['user', 'model', 'user'], ['user', 'model', 'user', 'model', 'user']]);
  for (let i = 1; i < histories.length; i += 1) assert.deepEqual(histories[i].slice(0, histories[i - 1].length), histories[i - 1]);
  const [, model, results] = histories[1];
  assert.deepEqual(model, calls.candidates[0].content);
  const [quote, wrong] = results.parts.map(({ functionResponse }) => functionResponse);
  assert.deepEqual([quote.id, quote.name], [model.parts[0].functionCall.id, 'get_quote']);
  assert.match(quote.response.text, /^אנבידיה: 105\.00 דולר/);
  assert.deepEqual(wrong, { id: model.parts[1].functionCall.id, name: 'open_app', response: { error: { status: 'failed', message: 'Missing or invalid value: name' } } });
});

test('פעולה ש-Gemini מבקש מחכה לאישור על המסך', async (t) => {
  // גם מודל שלא נותן מזהה לקריאה מקבל את התוצאה שלה.
  const call = geminiMessage('STOP', { functionCall: { name: 'create_note', args: { text: 'לקנות חלב' } } });
  const app = await start(t, [call, geminiSays('הפתק לא נשמר.')]);
  const { done } = await app.ask('תזכור בשבילי שצריך לקנות חלב');
  const { answer } = await app.screen.until('ai', (update) => update.status === 'waiting');
  assert.equal(answer.approval.origin, 'ai');
  assert.equal(app.ai.requests.length, 1, 'ה-AI לא ממשיך לפני ההחלטה');
  await app.post(`/api/approvals/${answer.approval.id}/cancel`);
  await done();
  assert.equal(existsSync(path.join(app.folders.documents, 'Jarvis')), false);
  const { functionResponse } = app.ai.requests[1].body.contents.at(-1).parts[0];
  assert.equal(functionResponse.name, 'create_note');
  assert.equal(functionResponse.response.status, 'cancelled');
  assert.equal('id' in functionResponse, false);
});

test('מודל שהמכסה שלו נגמרה או שהוא לא זמין: עוברים למודל הבא, והשיחה נמשכת', async (t) => {
  const app = await start(t, [geminiCalls(['get_markets', {}], ['find_contacts', {}]), dailyQuota(), overloaded(), geminiError(404, 'NOT_FOUND'), geminiSays('הנה.')]);
  // המודל הראשון עונה, ובאמצע השאלה המכסה שלו נגמרת. גם השניים שאחריו לא זמינים, והרביעי מסיים.
  const answer = await app.answerTo('מה המצב של הבורסה ולמה זה קרה');
  assert.equal(answer.segments[0].text, 'הנה.');
  const models = app.ai.requests.map(modelOf);
  assert.equal(new Set(models.slice(1)).size, 4, 'כל מודל נוסה פעם אחת');
  assert.equal(models[0], models[1]);
  const signatures = app.ai.requests.map(({ body }) => body.contents[1]?.parts.map(({ thoughtSignature }) => thoughtSignature));
  assert.match(signatures[1][0], /^signature-/);
  assert.deepEqual(signatures.slice(2), Array(3).fill(['skip_thought_signature_validator', undefined]), 'חתימה של מודל אחר לא נשלחת');

  // בשאלה הבאה לא חוזרים למודל שהמכסה שלו נגמרה.
  await app.answerTo('ומה עוד כדאי לי לדעת על זה');
  assert.ok(!models.slice(1, 2).includes(modelOf(app.ai.requests.at(-1))));
  assert.equal((await state(app)).aiProblem, null);
});

test('כשכל המודלים עמוסים מחכים רגע ומנסים שוב', async (t) => {
  const app = await start(t, [minuteQuota('0.2s'), ...Array.from({ length: MODELS - 1 }, overloaded), geminiSays('הנה.')]);
  assert.equal((await app.answerTo('שאלה בשעה שבה השירות עמוס')).segments[0].text, 'הנה.');
  const models = app.ai.requests.map(modelOf);
  assert.equal(models.length, MODELS + 1);
  assert.equal(models.at(-1), models[0], 'חוזרים למודל שמתפנה ראשון');
});

test('תקלות של Google מוסברות בעברית, ונשארות על המסך כשניסיון חוזר לא יעזור', async (t) => {
  const reason = (name) => ['ErrorInfo', { reason: name, domain: 'googleapis.com' }];
  const cases = [
    // [תשובה, הסבר, נשאר על המסך, כמה בקשות נשלחו]
    [geminiError(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', reason('API_KEY_INVALID')), /לא מכירה את המפתח/, true, 1],
    [geminiError(401, 'UNAUTHENTICATED', 'API key not valid.', reason('ACCESS_TOKEN_TYPE_UNSUPPORTED')), /לא מכירה את המפתח/, true, 1],
    [geminiError(402, 'RESOURCE_EXHAUSTED', 'Your Prepay credit balance is depleted.'), /נגמרה היתרה/, true, 1],
    [geminiError(403, 'PERMISSION_DENIED', 'Project 123456789012 must be verified before it can use the Gemini API Free tier.'), /לאמת את הפרויקט/, true, 1],
    [geminiError(403, 'PERMISSION_DENIED', 'x', reason('FREE_TIER_VERIFICATION_REQUIRED')), /לאמת את הפרויקט/, true, 1],
    [geminiError(403, 'PERMISSION_DENIED', 'Your API key was reported as leaked. Please use another API key.'), /מפתח חדש.*reported as leaked/, true, 1],
    [geminiError(400, 'FAILED_PRECONDITION', 'User location is not supported for the API use.'), /VPN/, true, 1],
    [geminiError(429, 'RESOURCE_EXHAUSTED', 'Your project has exceeded its spending cap.'), /תקרת ההוצאה/, true, 1],
    [geminiError(404, 'NOT_FOUND'), /לא זמינים למפתח/, true, MODELS],
    [dailyQuota(), /נגמרה/, true, MODELS],
    [geminiError(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: x'), /המסלול החינמי של Gemini לא פתוח/, true, MODELS],
    [minuteQuota('40s'), /יותר מדי בקשות/, false, MODELS],
    [geminiError(400, 'INVALID_ARGUMENT'), /דחה את הבקשה: English detail/, false, 1],
    [{ status: 418, page: 'not from Google' }, /^Gemini דחה את הבקשה\.$/, false, 1],
  ];
  for (const [reply, expected, isLasting, count] of cases) {
    const app = await start(t, [reply]);
    const answer = await app.answerTo('שאלה כלשהי בשביל הבדיקה הזו');
    const [{ text }] = answer.segments;
    assert.match(text, expected);
    assert.equal(answer.failed, true);
    assert.equal(app.ai.requests.length, count, text);
    assert.equal((await state(app)).aiProblem, isLasting ? text : null);
    const tested = await app.post('/api/settings/test-ai');
    assert.deepEqual([tested.status, tested.body.message], [502, text]);
    assert.equal((await state(app)).aiProblem, text, 'אחרי בדיקה שנכשלה המסך לא אומר שהחיבור עובד');
  }
});

test('מפתח קצר מדי: ההסבר אומר שחסר חלק ממנו', async (t) => {
  const rejected = geminiError(400, 'INVALID_ARGUMENT', 'x', ['ErrorInfo', { reason: 'API_KEY_INVALID' }]);
  const app = await start(t, [rejected], { key: 'AIzaSyAbc' });
  assert.match((await app.post('/api/settings/test-ai')).body.message, /חסר חלק מהמפתח/);
});

test('תשובה שלא הסתיימה כמו שצריך לא מפעילה כלום', async (t) => {
  const open = { functionCall: { id: 'x', name: 'open_app', args: { name: 'Word' } }, thoughtSignature: 's' };
  const cut = (reason) => geminiMessage(reason, open);
  const blocked = { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } };
  const app = await start(t, [cut('MAX_TOKENS'), cut('SAFETY'), blocked, cut('MALFORMED_FUNCTION_CALL'), geminiSays('בסדר.'), cut('OTHER'), geminiMessage('STOP')]);
  assert.match((await app.answerTo('בקשה ראשונה שנקטעת באמצע')).segments[0].text, /נקטעה/);
  assert.match((await app.answerTo('בקשה שנייה שהמודל מסרב לה')).segments[0].text, /לא מטפל/);
  assert.match((await app.answerTo('בקשה שלישית שהשירות חוסם מראש')).segments[0].text, /לא מטפל/);
  assert.equal((await app.answerTo('בקשה רביעית שמצליחה בניסיון השני')).segments[0].text, 'בסדר.');
  assert.match((await app.answerTo('בקשה חמישית שנכשלת פעמיים ברצף')).segments[0].text, /עצר לפני שסיים/);
  assert.equal(app.calls.length, 0);
});

test('החלפה בין Gemini ל-Claude: כל מפתח פונה רק לשירות שלו, ובשיחה חדשה', async (t) => {
  let replaced;
  const app = await start(t, [geminiSays('שלום.'), async () => {
    replaced = await app.request('PATCH', '/api/settings', { ai: { apiKey: 'sk-ant-test' } });
    return geminiCalls(['get_markets', {}]);
  }, aiSays('שלום גם ממני.')]);
  await app.answerTo('נעים להכיר, מה שלומך היום?');
  assert.match((await app.answerTo('שאלה שבאמצע שלה המפתח מוחלף')).segments[0].text, /המפתח הוחלף/);
  assert.equal(replaced.body.aiService, 'Claude');
  assert.equal(app.ai.requests.length, 2);
  await app.answerTo('ואתה, מה שלומך היום?');
  const { url, headers, body } = app.ai.requests[2];
  assert.match(url, /^\/v1\/messages/);
  assert.equal(headers['x-goog-api-key'], undefined);
  assert.equal(body.messages.length, 1);
});

test('עצירה באמצע שאלה: הבקשה ל-Google נעצרת, והשאלה הבאה עובדת', async (t) => {
  let closed;
  const gone = new Promise((resolve) => {
    closed = resolve;
  });
  const app = await start(t, [(body, req) => {
    req.on('close', closed);
    return new Promise(() => {});
  }, geminiSays('כאן.')]);
  const { done } = await app.ask('שאלה שלוקחת הרבה מאוד זמן');
  while (!app.ai.requests.length) await new Promise((resolve) => setTimeout(resolve, 5));
  await app.say('עצור');
  assert.equal(await done(), null);
  await gone;
  assert.equal((await app.answerTo('אתה עדיין שם איתי?')).segments[0].text, 'כאן.');
  assert.equal(app.errors.length, 0);
});

test('אין חיבור לשירות: ניסיון נוסף אחד, והסבר', async (t) => {
  const app = await start(t, [(body, req) => {
    req.socket.destroy();
    return new Promise(() => {});
  }]);
  const answer = await app.answerTo('שאלה בזמן שאין אינטרנט במחשב');
  assert.match(answer.segments[0].text, /אין חיבור לשירות של Gemini/);
  assert.equal(app.ai.requests.length, 2);
});
