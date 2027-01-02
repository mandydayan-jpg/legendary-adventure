import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPaths } from '../server/actions/paths.js';
import { createPlatform } from '../server/actions/platform.js';
import { createActions } from '../server/actions/registry.js';
import { startServer } from '../server/app.js';
import { ApprovalEngine } from '../server/approvals.js';
import { createBrain } from '../server/brain/brain.js';
import { Contacts } from '../server/contacts.js';
import { Settings } from '../server/settings.js';

export const NOW = Date.parse('2026-12-31T10:00:00Z');

export function tempDir(t, prefix = 'jarvis-test-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** fetch מדומה: ממפה כתובת לתשובה. כתובת שלא הוגדרה מחזירה 404. */
export function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const route = routes[url];
    if (route instanceof Error) throw route;
    if (typeof route === 'function') return route(url, options);
    if (route === undefined) return new Response('not found', { status: 404 });
    return route instanceof Response ? route.clone() : new Response(route, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
  };
  impl.calls = calls;
  return impl;
}

export const rss = (items, title = 'בדיקה') =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${title}</title>${items.join('')}</channel></rss>`;

export const rssItem = ({ title, link, date = new Date(NOW - 3_600_000).toUTCString(), extra = '' }) =>
  `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${date}</pubDate>${extra}</item>`;

/** פריט במבנה של Google News: כותרת עם שם האתר ורשימת אתרים נוספים בתיאור. */
export function googleItem({ title, outlet, outletUrl, link, date = new Date(NOW - 3_600_000).toUTCString(), related = [] }) {
  const list = [{ title, outlet, link }, ...related]
    .map((entry) => `<li><a href="${entry.link}" target="_blank">${entry.title}</a>&nbsp;&nbsp;<font color="#6f6f6f">${entry.outlet}</font></li>`)
    .join('');
  const escaped = `<ol>${list}</ol>`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<item><title>${title} - ${outlet}</title><link>${link}</link><guid isPermaLink="false">x</guid><pubDate>${date}</pubDate><description>${escaped}</description><source url="${outletUrl}">${outlet}</source></item>`;
}

export const searchUrl = (terms, days = 2) => `https://news.google.com/rss/search?${new URLSearchParams({ q: `${terms} when:${days}d` })}&hl=he&gl=IL&ceid=IL:he`;

/** תשובה במבנה של Yahoo Finance. */
export const chart = (symbol, meta = {}, closes = [100, null, 104]) => ({
  chart: {
    error: null,
    result: [
      {
        meta: {
          symbol,
          currency: 'USD',
          regularMarketPrice: 105,
          chartPreviousClose: 100,
          regularMarketTime: (NOW / 1000) - 60,
          priceHint: 2,
          longName: `${symbol} Inc.`,
          currentTradingPeriod: { regular: { start: (NOW / 1000) - 3600, end: (NOW / 1000) + 3600 } },
          ...meta,
        },
        timestamp: closes.map((_, i) => (NOW / 1000) - 600 + i * 300),
        indicators: { quote: [{ close: closes }] },
      },
    ],
  },
});

/** מחשב מדומה: התיקיות וסל המיחזור אמיתיים (הקבצים בתיקייה זמנית), אבל שום חלון לא נפתח. */
export function fakeComputer(t, overrides = {}) {
  const home = realpathSync.native(tempDir(t));
  const folders = Object.fromEntries(['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos'].map((name) => [name.toLowerCase(), path.join(home, name)]));
  for (const folder of Object.values(folders)) mkdirSync(folder);
  const dataDir = path.join(home, '.jarvis');
  mkdirSync(dataDir);
  const calls = [];
  const record = (name, answer) => async (...args) => {
    calls.push([name, ...args]);
    return answer;
  };
  const platform = {
    name: process.platform,
    shellName: 'shell',
    knownFolders: async () => folders,
    trash: createPlatform().trash,
    openUrl: record('openUrl'),
    openPath: record('openPath'),
    openApp: record('openApp', 'App'),
    closeApp: record('closeApp', 'closed'),
    volume: record('volume'),
    screenshot: record('screenshot'),
    lock: record('lock', 'ננעל'),
    power: record('power', 'נכבה'),
    cancelPower: record('cancelPower'),
    shell: record('shell', { code: 0, timedOut: false, stdout: 'ok\n', stderr: '', truncated: false }),
    ...overrides,
  };
  const paths = createPaths({ platform, dataDir, home });
  const settings = new Settings(path.join(dataDir, 'settings.json'));
  const contacts = new Contacts(path.join(dataDir, 'contacts.json'));
  const actions = createActions({ platform, paths, settings, contacts });
  let time = NOW;
  const engine = new ApprovalEngine({ actions, now: () => time });
  engine.close();
  return {
    home, folders, dataDir, calls, platform, paths, settings, contacts, actions, engine,
    propose: (action, params, extra = {}) => engine.propose({ action, params, origin: 'user', ...extra }),
    /** נותן את כל האישורים שהפעולה דורשת, כמו שהמסך עושה. */
    async approveAll(item) {
      if (item.level === 0) return item;
      const first = await engine.approveFirst(item.id, { digest: item.digest });
      if (item.level === 1) return first.approval;
      time += 2_000;
      return (await engine.approveSecond(item.id, { digest: item.digest, token: first.secondToken })).approval;
    },
  };
}

/** שרת אמיתי על פורט פנוי, עם מחשב מדומה, ולקוח שמתנהג כמו המסך. */
export async function startTestServer(t, { fetchImpl = fakeFetch({}), sources = [], platform: overrides, ...options } = {}) {
  const computer = fakeComputer(t, overrides);
  const errors = [];
  const server = await startServer({
    port: 0, dataDir: computer.dataDir, home: computer.home, platform: computer.platform, fetchImpl, sources, autoRefresh: false,
    logger: { error: (error) => errors.push(error), log() {} }, ...options,
  });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.port}`;
  const page = await fetch(base);
  const cookie = page.headers.get('set-cookie').split(';')[0];
  const request = async (method, url, body, headers = {}) => {
    const response = await fetch(base + url, {
      method,
      headers: { cookie, origin: base, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
  };
  return {
    ...computer, server, base, cookie, errors, request,
    get: (url, headers) => request('GET', url, undefined, headers),
    post: (url, body = {}, headers) => request('POST', url, body, headers),
    say: async (text) => (await request('POST', '/api/command', { text })).body,
  };
}

/** תשובה במבנה של Claude API. */
export const aiMessage = (stopReason, ...content) => ({
  id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content, stop_reason: stopReason, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
});
export const aiSays = (text) => aiMessage('end_turn', { type: 'text', text });
let calls = 0;
export const aiCalls = (...tools) => aiMessage('tool_use', { type: 'thinking', thinking: '', signature: 'sig-1' }, ...tools.map(([name, input]) => ({ type: 'tool_use', id: `toolu_${(calls += 1)}`, name, input })));

/** תשובה במבנה של Gemini API. */
export const geminiMessage = (finishReason, ...parts) => ({ candidates: [{ index: 0, finishReason, content: { role: 'model', parts } }], usageMetadata: { promptTokenCount: 10, totalTokenCount: 20 }, modelVersion: 'gemini-test' });
export const geminiSays = (text) => geminiMessage('STOP', { text });
/** כמו בשירות עצמו, רק הקריאה הראשונה בתשובה חתומה. */
export const geminiCalls = (...tools) => geminiMessage('STOP', ...tools.map(([name, args], i) => ({ functionCall: { id: `call-${(calls += 1)}`, name, args }, ...(i === 0 && { thoughtSignature: `signature-${calls}` }) })));
/** תקלה במבנה של Google. */
export const geminiError = (code, status, message = 'English detail', ...details) => ({ status: code, error: { code, status, message, details: details.map(([type, detail]) => ({ '@type': `type.googleapis.com/google.rpc.${type}`, ...detail })) } });

/** שרת מדומה של שירות AI על המחשב המקומי. כל בקשה מקבלת את התשובה הבאה ברשימה. */
export async function fakeAi(t, replies) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString() || 'null');
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const next = replies.length > 1 ? replies.shift() : replies[0];
      const reply = typeof next === 'function' ? await next(body, req) : next;
      const { status = 200, headers = {}, ...content } = reply;
      res.writeHead(status, { 'content-type': 'application/json', 'retry-after-ms': '1', ...headers });
      res.end(JSON.stringify(content));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  return { requests, replies, createBrain: (deps) => createBrain({ ...deps, baseURL, signIn: false }) };
}

/** מתחבר לערוץ העדכונים כמו המסך, ואוסף את מה שמגיע. */
export async function openScreen(t, app) {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${app.base}/api/events`, { headers: { cookie: app.cookie }, signal: controller.signal });
  const updates = [];
  const waiting = new Set();
  const reading = (async () => {
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      for (const part of parts) {
        const type = part.match(/^event: (.+)$/m)?.[1];
        if (type) updates.push({ type, data: JSON.parse(part.match(/^data: (.+)$/m)[1]) });
      }
      for (const check of waiting) check();
    }
  })();
  reading.catch(() => {});
  return {
    updates,
    of: (type) => updates.filter((update) => update.type === type).map((update) => update.data),
    /** מחכה לעדכון מסוג מסוים שמתאים לתנאי. */
    until(type, matches = () => true) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(check);
          reject(new Error(`לא הגיע עדכון ${type}. התקבלו: ${JSON.stringify(updates.slice(-4)).slice(0, 800)}`));
        }, 8_000);
        const check = () => {
          const found = updates.find((update) => update.type === type && matches(update.data));
          if (!found) return;
          clearTimeout(timer);
          waiting.delete(check);
          resolve(found.data);
        };
        waiting.add(check);
        check();
      });
    },
  };
}

/** שרת עם AI מדומה ומסך פתוח. @param key המפתח קובע לאיזה AI פונים. null: בלי מפתח. */
export async function startWithAi(t, replies, { key, ...options }) {
  const ai = await fakeAi(t, replies);
  const app = await startTestServer(t, { createBrain: ai.createBrain, ...options });
  if (key !== null) await app.request('PATCH', '/api/settings', { ai: { apiKey: key } });
  const screen = await openScreen(t, app);
  let count = 0;
  /** שולח בקשה ומחכה לתשובה הסופית של ה-AI. */
  const ask = async (text) => {
    count += 1;
    const run = `run-number-${count}`;
    const { body } = await app.post('/api/command', { text, run });
    return { reply: body, run, done: () => screen.until('ai', (update) => update.id === run && update.status === 'done').then((update) => update.answer) };
  };
  const answerTo = async (text) => (await ask(text)).done();
  return { ...app, ai, screen, ask, answerTo };
}
