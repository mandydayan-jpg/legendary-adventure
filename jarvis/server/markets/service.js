import { UserError, describeError } from '../errors.js';
import { USER_AGENT, readLimited } from '../http.js';
import { runLimited } from '../parallel.js';
import { OVERVIEW, findInstrument, kindOf } from './names.js';

const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 3_000_000;
const PARALLEL = 4;
const MAX_POINTS = 80;
const MAX_WATCHLIST = 30;

/** מאיזה שינוי יומי (באחוזים) התנועה נחשבת חריגה. */
export const UNUSUAL_MOVE = { index: 1.5, currency: 1, crypto: 5, commodity: 3, stock: 4 };

export function normalizeSymbol(value) {
  const symbol = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9^][A-Z0-9.^=-]{0,19}$/.test(symbol)) {
    throw new UserError('סימול לא תקין. דוגמאות: NVDA, AAPL, TEVA.TA');
  }
  return symbol;
}

/** היום לפי השעון של הבורסה: המסחר בניו יורק של יום רביעי נסגר כשבישראל כמעט יום חמישי. */
const exchangeDay = (time, utcOffset) => Math.floor((time / 1000 + utcOffset) / 86_400);

/** האם המחיר הוא מיום המסחר של היום, או מיום קודם. */
export const isFromToday = ({ marketTime, utcOffset }, now) => exchangeDay(marketTime, utcOffset) === exchangeDay(now, utcOffset);

const positive = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

function thin(points) {
  if (points.length <= MAX_POINTS) return points;
  const step = (points.length - 1) / (MAX_POINTS - 1);
  return Array.from({ length: MAX_POINTS }, (_, i) => points[Math.round(i * step)]);
}

function pointsOf(result) {
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  return (result.timestamp ?? []).map((time, i) => ({ time: time * 1000, price: positive(closes[i]) })).filter((point) => point.price !== null);
}

/** מפרש תשובה של Yahoo Finance. מחיר חסר או לא הגיוני הוא שגיאה, לא אפס. */
export function parseChart(json, symbol, { now = Date.now() } = {}) {
  const failure = json?.chart?.error;
  if (failure) throw new UserError(failure.code === 'Not Found' ? `הסימול ${symbol} לא נמצא` : `ספק הנתונים החזיר שגיאה: ${failure.code}`);
  const result = json?.chart?.result?.[0];
  const meta = result?.meta;
  const price = positive(meta?.regularMarketPrice);
  const seconds = positive(meta?.regularMarketTime);
  if (!price || !seconds) throw new Error('התקבלה תשובה בלי מחיר או בלי שעת עדכון');

  const previousClose = positive(meta.chartPreviousClose) ?? positive(meta.previousClose);
  const change = previousClose === null ? null : price - previousClose;
  const session = meta.currentTradingPeriod?.regular;
  const isOpen = positive(session?.start) && positive(session?.end) ? now >= session.start * 1000 && now < session.end * 1000 : null;
  // מטבעות וקריפטו נסחרים כל היממה, ואין להם שעת סגירה.
  const closes = isOpen && session.end - session.start < 20 * 3600;

  return {
    symbol,
    fullName: meta.longName || meta.shortName || '',
    price,
    previousClose,
    change,
    changePct: change === null ? null : (change / previousClose) * 100,
    currency: meta.currency || '',
    decimals: Number.isInteger(meta.priceHint) ? Math.min(Math.max(meta.priceHint, 0), 4) : 2,
    marketTime: seconds * 1000,
    utcOffset: meta.gmtoffset ?? 0,
    isOpen,
    points: thin(pointsOf(result)),
    dayEnd: closes ? session.end * 1000 : null,
    provider: 'Yahoo Finance',
  };
}

/** רק הנקודות מהיום שהמחיר שייך אליו, לפי השעון של הבורסה. */
function parseDay(json, marketTime) {
  const result = json?.chart?.result?.[0];
  if (!result) return [];
  const utcOffset = result.meta?.gmtoffset ?? 0;
  return thin(pointsOf(result).filter((point) => isFromToday({ marketTime, utcOffset }, point.time)));
}

async function ask(symbol, period, parse, fetchImpl) {
  let lastError;
  for (const host of HOSTS) {
    try {
      const response = await fetchImpl(`${host}/v8/finance/chart/${encodeURIComponent(symbol)}?${period}&includePrePost=false`, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status !== 404 && !response.ok) throw new Error(response.status === 429 ? 'ספק הנתונים מגביל כרגע את קצב הפניות' : `ספק הנתונים החזיר שגיאה ${response.status}`);
      const body = new TextDecoder().decode(await readLimited(response, MAX_BYTES));
      let json;
      try {
        json = JSON.parse(body);
      } catch {
        throw new Error('ספק הנתונים החזיר תשובה לא תקינה');
      }
      return parse(json);
    } catch (error) {
      if (error instanceof UserError) throw error; // סימול שלא קיים לא יימצא גם בשרת השני
      lastError = error;
    }
  }
  throw lastError;
}

export async function fetchQuote(symbol, { fetchImpl = fetch, now = Date.now() } = {}) {
  let ranges = [];
  const quote = await ask(symbol, 'range=1d&interval=5m', (json) => {
    ranges = json?.chart?.result?.[0]?.meta?.validRanges ?? [];
    return parseChart(json, symbol, { now });
  }, fetchImpl);
  // בפתיחת המסחר עוד אין נקודות להיום, והמחיר הוא עדיין של יום המסחר הקודם. הגרף הוא של אותו יום.
  if (!quote.points.length && ranges.includes('5d')) {
    quote.dayEnd = null;
    quote.points = await ask(symbol, 'range=5d&interval=15m', (json) => parseDay(json, quote.marketTime), fetchImpl).catch(() => []);
  }
  return quote;
}

export function isUnusual(quote, kind) {
  return quote?.changePct !== null && quote?.changePct !== undefined && Math.abs(quote.changePct) >= (UNUSUAL_MOVE[kind] ?? UNUSUAL_MOVE.stock);
}

export class MarketsService {
  #settings;
  #fetchImpl;
  #now;
  #onUpdate;
  #running = null;
  #quotes = new Map();
  #updatedAt = null;

  constructor({ settings, fetchImpl = fetch, now = Date.now, onUpdate = () => {} }) {
    this.#settings = settings;
    this.#fetchImpl = fetchImpl;
    this.#now = now;
    this.#onUpdate = onUpdate;
  }

  #instruments() {
    const watchlist = this.#settings.get().watchlist.map((entry) => ({ ...entry, kind: kindOf(entry.symbol) }));
    return { overview: OVERVIEW, watchlist };
  }

  getSnapshot() {
    const describe = ({ symbol, name, kind }) => {
      const entry = this.#quotes.get(symbol);
      const quote = entry?.quote ?? null;
      return { symbol, name, kind, quote, unusual: isUnusual(quote, kind), error: entry?.error ?? null };
    };
    const { overview, watchlist } = this.#instruments();
    return { updatedAt: this.#updatedAt, refreshing: this.#running !== null, overview: overview.map(describe), watchlist: watchlist.map(describe) };
  }

  refresh() {
    this.#running ??= this.#refresh().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #refresh() {
    const { overview, watchlist } = this.#instruments();
    const symbols = [...new Set([...overview, ...watchlist].map((entry) => entry.symbol))];
    await runLimited(symbols, PARALLEL, async (symbol) => {
      try {
        const quote = await fetchQuote(symbol, { fetchImpl: this.#fetchImpl, now: this.#now() });
        this.#quotes.set(symbol, { quote, error: null, fetchedAt: this.#now() });
        this.#updatedAt = this.#now();
      } catch (error) {
        // המחיר האחרון נשאר עם השעה המקורית שלו, ולידו מוצגת התקלה.
        this.#quotes.set(symbol, { quote: this.#quotes.get(symbol)?.quote ?? null, error: describeError(error) });
      }
    });
    const snapshot = this.getSnapshot();
    this.#onUpdate(snapshot);
    return snapshot;
  }

  /** מחיר של נכס אחד לפי בקשה. מחיר שנבדק בדקה האחרונה לא נשלף שוב. */
  async lookup(rawSymbol) {
    const symbol = normalizeSymbol(rawSymbol);
    const cached = this.#quotes.get(symbol);
    if (cached?.quote && !cached.error && this.#now() - cached.fetchedAt < 60_000) return cached.quote;
    let quote;
    try {
      quote = await fetchQuote(symbol, { fetchImpl: this.#fetchImpl, now: this.#now() });
    } catch (error) {
      throw error instanceof UserError ? error : new UserError(`אין כרגע נתון על ${symbol}: ${describeError(error)}`, { status: 502 });
    }
    this.#quotes.set(symbol, { quote, error: null, fetchedAt: this.#now() });
    return quote;
  }

  /** מניה נכנסת לרשימה לפי סימול או שם מוכר, ורק אחרי שהסימול נבדק מול ספק הנתונים. */
  async addToWatchlist(wanted, rawName = '') {
    const known = rawName ? null : findInstrument(wanted);
    const symbol = normalizeSymbol(known?.symbol ?? wanted);
    const name = String(known?.name ?? rawName ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (this.#settings.get().watchlist.some((entry) => entry.symbol === symbol)) throw new UserError(`${symbol} כבר ברשימה`);
    if (this.#settings.get().watchlist.length >= MAX_WATCHLIST) throw new UserError(`אפשר לעקוב אחרי עד ${MAX_WATCHLIST} מניות`);
    const quote = await this.lookup(symbol);
    // בודקים שוב אחרי ההמתנה לרשת, למקרה של לחיצה כפולה.
    const { watchlist } = this.#settings.get();
    if (!watchlist.some((entry) => entry.symbol === symbol)) {
      this.#settings.setWatchlist([...watchlist, { symbol, name: name || quote.fullName || symbol }]);
    }
    this.#onUpdate(this.getSnapshot());
    return { symbol, name: name || quote.fullName || symbol };
  }

  removeFromWatchlist(rawSymbol) {
    const symbol = normalizeSymbol(rawSymbol);
    const { watchlist } = this.#settings.get();
    const next = watchlist.filter((entry) => entry.symbol !== symbol);
    if (next.length === watchlist.length) throw new UserError(`${symbol} לא נמצא ברשימה`, { status: 404 });
    this.#settings.setWatchlist(next);
    this.#onUpdate(this.getSnapshot());
  }
}
