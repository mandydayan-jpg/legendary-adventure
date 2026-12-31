import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { MarketsService, fetchQuote, isFromToday, isUnusual, normalizeSymbol, parseChart } from '../server/markets/service.js';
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
  assert.equal(quote.dayEnd, NOW + 3_600_000, 'הגרף נמתח עד סוף יום המסחר');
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
  assert.deepEqual([closed.isOpen, closed.dayEnd], [false, null]);
  assert.equal(parseChart(chart('X', { currentTradingPeriod: {} }), 'X', { now: NOW }).isOpen, null);
  const allDay = parseChart(chart('BTC-USD', { currentTradingPeriod: { regular: { start: seconds - 9 * 3600, end: seconds + 15 * 3600 } } }), 'BTC-USD', { now: NOW });
  assert.deepEqual([allDay.isOpen, allDay.dayEnd], [true, null]);
});

test('יום המסחר נקבע לפי השעון של הבורסה, ולא לפי השעון במחשב', () => {
  const at = (time) => Date.parse(time);
  const newYork = parseChart(chart('^IXIC', { regularMarketTime: at('2026-12-31T00:15:00Z') / 1000, gmtoffset: -18_000 }), '^IXIC', { now: NOW });
  assert.equal(isFromToday(newYork, at('2026-12-31T04:00:00Z')), true, 'בניו יורק זה עדיין אותו ערב');
  assert.equal(isFromToday(newYork, at('2026-12-31T06:00:00Z')), false);
  const telAviv = parseChart(chart('^TA125.TA', { regularMarketTime: at('2026-12-30T22:30:00Z') / 1000, gmtoffset: 7_200 }), '^TA125.TA', { now: NOW });
  assert.equal(isFromToday(telAviv, NOW), true);
});

test('תקלה בשרת אחד עוברת לשרת השני, וסימול שלא קיים לא', async () => {
  const fetchImpl = fakeFetch({ [url('NVDA')]: () => json({}, 429), [url('NVDA', 'query2')]: () => json(chart('NVDA')), [url('NOPE')]: notFound });
  assert.equal((await fetchQuote('NVDA', { fetchImpl, now: NOW })).price, 105);
  await assert.rejects(fetchQuote('NOPE', { fetchImpl, now: NOW }), /NOPE לא נמצא/);
  assert.equal(fetchImpl.calls.length, 3);
});

test('בפתיחת המסחר מוצג הגרף של היום שהמחיר שייך אליו, ורק כשהספק נותן גרף כזה', async () => {
  const priceAt = NOW - 18 * 3_600_000;
  const week = (symbol) => url(symbol).replace('range=1d&interval=5m', 'range=5d&interval=15m');
  const morning = (symbol, validRanges) => json(chart(symbol, { regularMarketTime: priceAt / 1000, validRanges }, []));
  const days = chart('X.TA', { gmtoffset: 7200 }, [1, 2, 3, 4]);
  days.chart.result[0].timestamp = [priceAt - 25 * 3_600_000, priceAt - 7_200_000, priceAt - 3_600_000, priceAt].map((time) => time / 1000);
  const fetchImpl = fakeFetch({ [url('X.TA')]: () => morning('X.TA', ['1d', '5d']), [week('X.TA')]: () => json(days), [url('GC=F')]: () => morning('GC=F', ['1mo']), [url('Y.TA')]: () => morning('Y.TA', ['1d', '5d']) });
  const quote = await fetchQuote('X.TA', { fetchImpl, now: NOW });
  assert.deepEqual([quote.points.map((point) => point.price), quote.dayEnd], [[2, 3, 4], null]);
  fetchImpl.calls.length = 0;
  assert.deepEqual((await fetchQuote('GC=F', { fetchImpl, now: NOW })).points, []);
  assert.equal(fetchImpl.calls.length, 1);
  const failed = await fetchQuote('Y.TA', { fetchImpl, now: NOW });
  assert.deepEqual([failed.price, failed.points], [105, []]);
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
  assert.deepEqual(await markets.addToWatchlist(' nvda '), { symbol: 'NVDA', name: 'אנבידיה' });
  for (const same of ['NVDA', 'אנבידיה']) await assert.rejects(markets.addToWatchlist(same), /כבר ברשימה/);
  await assert.rejects(markets.addToWatchlist('חברת בלבולים'), /סימול לא תקין/);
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
