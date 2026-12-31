import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { MarketsService, fetchQuote, isUnusual, normalizeSymbol, parseChart } from '../server/markets/service.js';
import { Settings } from '../server/settings.js';
import { NOW, chart, fakeFetch, tempDir } from './helpers.js';

const seconds = NOW / 1000;
const url = (symbol, host = 'query1') => `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m&includePrePost=false`;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const notFound = () => json({ chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } }, 404);

test('שינוי יומי מחושב מול סגירת אתמול, ונקודות חסרות לא הופכות לאפס', () => {
  const quote = parseChart(chart('NVDA'), 'NVDA', { now: NOW });
  assert.equal(quote.price, 105);
  assert.equal(quote.change, 5);
  assert.equal(quote.changePct, 5);
  assert.equal(quote.isOpen, true);
  assert.equal(quote.marketTime, NOW - 60_000);
  assert.deepEqual(quote.points.map((point) => point.price), [100, 104]);
});

test('בלי סגירה קודמת אין אחוז שינוי, ובלי מחיר יש שגיאה', () => {
  const quote = parseChart(chart('X', { chartPreviousClose: undefined }), 'X', { now: NOW });
  assert.equal(quote.changePct, null);
  assert.equal(isUnusual(quote, 'stock'), false);
  assert.throws(() => parseChart(chart('X', { regularMarketPrice: 0 }), 'X'), /בלי מחיר/);
  assert.throws(() => parseChart(chart('X', { regularMarketTime: undefined }), 'X'), /בלי מחיר/);
  assert.throws(() => parseChart({}, 'X'), /בלי מחיר/);
});

test('בורסה סגורה ומסחר בלי שעות ידועות', () => {
  const closed = parseChart(chart('X', { currentTradingPeriod: { regular: { start: seconds - 9000, end: seconds - 3600 } } }), 'X', { now: NOW });
  assert.equal(closed.isOpen, false);
  assert.equal(parseChart(chart('X', { currentTradingPeriod: {} }), 'X', { now: NOW }).isOpen, null);
});

test('תקלה בשרת אחד עוברת לשרת השני, וסימול שלא קיים לא', async () => {
  const fetchImpl = fakeFetch({ [url('NVDA')]: () => json({}, 429), [url('NVDA', 'query2')]: () => json(chart('NVDA')), [url('NOPE')]: notFound });
  assert.equal((await fetchQuote('NVDA', { fetchImpl, now: NOW })).price, 105);
  await assert.rejects(fetchQuote('NOPE', { fetchImpl, now: NOW }), /NOPE לא נמצא/);
  assert.equal(fetchImpl.calls.length, 3);
});

test('כשהספק נופל נשמר המחיר האחרון עם השעה שלו ומוצגת התקלה', async (t) => {
  const settings = new Settings(path.join(tempDir(t), 's.json'));
  let up = true;
  const markets = new MarketsService({ settings, now: () => NOW, fetchImpl: async (address) => (up ? json(chart(decodeURIComponent(address.split('/chart/')[1].split('?')[0]))) : json({}, 500)) });
  await markets.refresh();
  up = false;
  const { overview } = await markets.refresh();
  assert.equal(overview[0].quote.marketTime, NOW - 60_000);
  assert.match(overview[0].error, /500/);
});

test('נתון שמעולם לא התקבל מוצג כחסר', async (t) => {
  const settings = new Settings(path.join(tempDir(t), 's.json'));
  const markets = new MarketsService({ settings, now: () => NOW, fetchImpl: async () => json({}, 500) });
  const { overview, updatedAt } = await markets.refresh();
  assert.ok(overview.every((entry) => entry.quote === null && entry.error));
  assert.equal(updatedAt, null);
});

test('רשימת מניות: רק סימול שנבדק נכנס, בלי כפילויות, והיא נשמרת', async (t) => {
  const file = path.join(tempDir(t), 's.json');
  const settings = new Settings(file);
  const fetchImpl = fakeFetch({ [url('NVDA')]: () => json(chart('NVDA')), [url('NOPE')]: notFound });
  const markets = new MarketsService({ settings, fetchImpl, now: () => NOW });
  assert.deepEqual(await markets.addToWatchlist(' nvda ', 'אנבידיה'), { symbol: 'NVDA', name: 'אנבידיה' });
  await assert.rejects(markets.addToWatchlist('NVDA'), /כבר ברשימה/);
  await assert.rejects(markets.addToWatchlist('NOPE'), /לא נמצא/);
  await assert.rejects(markets.addToWatchlist('../x'), /סימול לא תקין/);
  assert.deepEqual(new Settings(file).get().watchlist, [{ symbol: 'NVDA', name: 'אנבידיה' }]);
  assert.equal(markets.getSnapshot().watchlist[0].unusual, true);
  markets.removeFromWatchlist('nvda');
  assert.deepEqual(new Settings(file).get().watchlist, []);
  assert.throws(() => markets.removeFromWatchlist('NVDA'), /לא נמצא/);
});

test('מדד, מטבע וקריפטו ברשימה נשארים מה שהם, ולא מוצגים כמניה', () => {
  const watchlist = ['NVDA', '^DJI', 'GBPILS=X', 'ETH-USD', 'SI=F', 'LUMI.TA', 'TA35.TA'].map((symbol) => ({ symbol, name: symbol }));
  const markets = new MarketsService({ settings: { get: () => ({ watchlist }) }, fetchImpl: fakeFetch({}), now: () => NOW });
  assert.deepEqual(markets.getSnapshot().watchlist.map((entry) => entry.kind), ['stock', 'index', 'currency', 'crypto', 'commodity', 'stock', 'index']);
});

test('בדיקת סימולים', () => {
  assert.equal(normalizeSymbol('^gspc'), '^GSPC');
  assert.equal(normalizeSymbol('eurils=x'), 'EURILS=X');
  for (const bad of ['', 'א', 'A B', '-A', 'A'.repeat(25), 'A/B', null]) assert.throws(() => normalizeSymbol(bad), /סימול לא תקין/);
});
