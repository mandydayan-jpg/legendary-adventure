import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { testMail, mailReady } from './actions/messages.js';
import { createPaths } from './actions/paths.js';
import { createPlatform } from './actions/platform.js';
import { createActions } from './actions/registry.js';
import { systemStatus } from './actions/lookup.js';
import { ActivityLog } from './activity-log.js';
import { ApprovalEngine } from './approvals.js';
import { Assistant, describeProposal } from './assistant/assistant.js';
import { Contacts } from './contacts.js';
import { UserError, describeError } from './errors.js';
import { EventHub } from './events.js';
import { MarketsService } from './markets/service.js';
import { NewsService } from './news/service.js';
import { CATEGORIES, SOURCES } from './news/sources.js';
import { createSecurity } from './security.js';
import { Settings } from './settings.js';
import { ensurePrivateDirectory } from './store.js';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const HAND_ENGINE_DIR = path.dirname(fileURLToPath(import.meta.resolve('@mediapipe/tasks-vision')));
const NEWS_EVERY_MS = 10 * 60_000;
const MARKETS_EVERY_MS = 2 * 60_000;

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    // 127.0.0.1 בלבד: מחשבים אחרים ברשת לא יכולים להתחבר.
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

export async function startServer({ port, dataDir, platform = createPlatform(), fetchImpl = fetch, sources = SOURCES, autoRefresh = true, home, logger = console, createBrain = null, program = null }) {
  ensurePrivateDirectory(dataDir);
  const server = createServer();
  const actualPort = await listen(server, port);

  const events = new EventHub();
  const settings = new Settings(path.join(dataDir, 'settings.json'));
  const contacts = new Contacts(path.join(dataDir, 'contacts.json'));
  const log = new ActivityLog(path.join(dataDir, 'activity.jsonl'), { onEntry: (entry) => events.publish('log', entry) });
  const paths = createPaths({ platform, dataDir, home });
  const actions = createActions({ platform, paths, settings, contacts });
  const engine = new ApprovalEngine({ actions, log, onChange: (item) => events.publish('approval', item) });
  const news = new NewsService({ settings, fetchImpl, sources, onUpdate: () => showNews() });
  const markets = new MarketsService({ settings, fetchImpl, onUpdate: (snapshot) => events.publish('markets', snapshot) });
  const brain = createBrain?.({ settings, contacts, news, markets, engine, platform, paths, events, logger, onProblem: () => events.publish('settings', publicSettings()) }) ?? null;
  const newsSnapshot = () => brain?.addSummaries(news.getSnapshot()) ?? news.getSnapshot();
  /** החדשות מוצגות מיד, והתקצירים מצטרפים כשהם מוכנים. */
  const showNews = () => {
    events.publish('news', newsSnapshot());
    brain?.summarize();
  };
  const assistant = new Assistant({ settings, contacts, news, markets, engine, platform, paths, brain });

  const publicSettings = () => {
    const current = settings.get();
    return { ...settings.getPublic(), mailReady: mailReady(current), aiReady: brain?.isReady() ?? false, aiService: brain?.service() ?? null, aiProblem: brain?.problem() ?? null };
  };

  const app = express();
  app.disable('x-powered-by');
  const security = createSecurity({ port: actualPort });
  app.use(security.baseline);

  app.get('/', security.issueCookie, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.sendFile('index.html', { root: PUBLIC_DIR, cacheControl: false });
  });
  // program: אפשר לבקש ממנו להיפתח או להיסגר, דרך /api/window.
  app.get('/api/ping', (req, res) => res.json({ app: 'jarvis', program: program !== null }));
  const files = { index: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') };
  app.use(express.static(PUBLIC_DIR, files));
  app.use('/vendor/hands', express.static(HAND_ENGINE_DIR, files));

  const api = express.Router();
  api.use(security.requireSession);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(express.json({ limit: '200kb' }));
  // בקשות בלי גוף (למשל רענון) מקבלות אובייקט ריק.
  api.use((req, res, next) => {
    req.body ??= {};
    if (typeof req.body !== 'object' || Array.isArray(req.body)) throw new UserError('בקשה לא תקינה');
    next();
  });

  api.get('/state', (req, res) => {
    res.json({
      settings: publicSettings(),
      categories: CATEGORIES,
      news: newsSnapshot(),
      markets: markets.getSnapshot(),
      ai: brain?.latest() ?? null,
      approvals: engine.list(),
      log: log.recent(60),
      contacts: contacts.list(),
      platform: { name: platform.name, shell: platform.shellName },
      window: program?.info() ?? null,
    });
  });
  api.get('/events', (req, res) => {
    events.subscribe(res, { screen: String(req.query.screen ?? ''), own: program?.owns(req.query.program) ?? false });
    brain?.summarize();
  });
  api.post('/goodbye', (req, res) => {
    events.goodbye(String(req.query.screen ?? ''));
    res.json({ ok: true });
  });
  if (program) api.post('/window', async (req, res) => res.json(await program.act(req.body)));

  api.post('/command', async (req, res) => {
    const { text, run } = req.body;
    res.json(await assistant.handle(text, { run: typeof run === 'string' && /^[\w-]{8,64}$/.test(run) ? run : undefined }));
  });
  api.post('/briefing', (req, res) => res.json(assistant.briefing()));
  /** המסך חזר להמתנה. ה-AI מפסיק לעבוד, ופעולות שמחכות לאישור נשארות ברשימה. */
  api.post('/stop', (req, res) => {
    brain?.stop();
    res.json({ ok: true });
  });

  api.post('/news/refresh', async (req, res) => res.json(await news.refresh()));
  api.get('/news/sources', (req, res) => res.json(news.getSources()));
  api.post('/markets/refresh', async (req, res) => res.json(await markets.refresh()));
  api.post('/watchlist', async (req, res) => res.json(await markets.addToWatchlist(req.body.symbol, req.body.name)));
  api.delete('/watchlist/:symbol', (req, res) => {
    markets.removeFromWatchlist(req.params.symbol);
    res.json({ ok: true });
  });

  const contactsChanged = () => events.publish('contacts', contacts.list());
  api.post('/contacts', (req, res) => {
    const { name, aliases, phone, email } = req.body;
    const saved = contacts.save({ name, aliases, phone, email });
    contactsChanged();
    res.json(saved);
  });
  api.put('/contacts/:id', (req, res) => {
    const { name, aliases, phone, email } = req.body;
    const saved = contacts.save({ id: req.params.id, name, aliases, phone, email });
    contactsChanged();
    res.json(saved);
  });
  api.delete('/contacts/:id', (req, res) => {
    contacts.remove(req.params.id);
    contactsChanged();
    res.json({ ok: true });
  });

  api.patch('/settings', (req, res) => {
    const before = settings.get();
    const next = settings.update(req.body);
    events.publish('settings', publicSettings());
    if (autoRefresh && JSON.stringify(before.news) !== JSON.stringify(next.news)) refreshInBackground(news);
    if (JSON.stringify(before.ai) !== JSON.stringify(next.ai)) showNews();
    res.json(publicSettings());
  });
  api.post('/settings/test-email', async (req, res) => {
    await testMail(settings.get());
    res.json({ ok: true });
  });

  /** פעולה שנבחרה ישירות במסך, למשל כפתור או טופס הודעה. */
  api.post('/actions', async (req, res) => {
    const item = await engine.propose({ action: req.body.action, params: req.body.params, origin: 'user' });
    res.json(describeProposal(item));
  });
  api.post('/approvals/:id/first', async (req, res) => res.json(await engine.approveFirst(req.params.id, { digest: req.body.digest })));
  api.post('/approvals/:id/second', async (req, res) => res.json(await engine.approveSecond(req.params.id, { digest: req.body.digest, token: req.body.token })));
  api.post('/approvals/:id/edit', async (req, res) => res.json({ approval: await engine.edit(req.params.id, req.body.changes) }));
  api.post('/approvals/:id/restart', (req, res) => res.json({ approval: engine.restart(req.params.id) }));
  api.post('/approvals/:id/cancel', (req, res) => res.json({ approval: engine.cancel(req.params.id) }));
  /** פותח ב-WhatsApp את ההודעה שכבר קיבלה שני אישורים. הכתובת נלקחת מהפעולה עצמה, ולא מהמסך. */
  api.post('/approvals/:id/open', async (req, res) => {
    const item = engine.list().find(({ id, state }) => id === req.params.id && state === 'handed_off');
    if (!item) throw new UserError('אין הודעה מאושרת לפתוח', { status: 409 });
    await platform.openUrl(item.result.openUrl);
    res.json({ ok: true });
  });

  api.get('/system', async (req, res) => res.json(await systemStatus({ paths })));
  if (brain) api.post('/settings/test-ai', async (req, res) => {
    await brain.test();
    res.json(publicSettings());
  });

  app.use('/api', api);
  app.use((req, res) => res.status(404).json({ error: 'not_found', message: 'לא נמצא' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof UserError) return res.status(error.status).json({ error: error.code, message: error.message });
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'too_large', message: 'הבקשה גדולה מדי' });
    if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json', message: 'הבקשה לא תקינה' });
    logger.error(error);
    return res.status(500).json({ error: 'internal', message: `משהו השתבש: ${describeError(error)}` });
  });
  server.on('request', app);

  const refreshInBackground = (service) => service.refresh().catch((error) => logger.error(error));
  const lastRun = { news: 0, markets: 0 };
  function refreshIfDue() {
    // בלי מסך פתוח אין סיבה לפנות לאתרים.
    if (events.clientCount === 0) return;
    const now = Date.now();
    if (now - lastRun.news >= NEWS_EVERY_MS) {
      lastRun.news = now;
      refreshInBackground(news);
    }
    if (now - lastRun.markets >= MARKETS_EVERY_MS) {
      lastRun.markets = now;
      refreshInBackground(markets);
    }
  }
  let timer = null;
  if (autoRefresh) {
    timer = setInterval(refreshIfDue, 5_000);
    lastRun.news = Date.now();
    lastRun.markets = Date.now();
    refreshInBackground(news);
    refreshInBackground(markets);
  }

  const url = `http://127.0.0.1:${actualPort}`;
  program?.attach({ url, hub: events, settings });
  return {
    port: actualPort,
    url,
    news,
    markets,
    engine,
    settings,
    contacts,
    async close() {
      clearInterval(timer);
      brain?.close();
      engine.close();
      events.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
