// Stock & index ticker (issue #39): pure logic, unit-tested in tests/ticker.test.mjs.
// DOM lives in src/ticker.ts; quotes are fetched by the Rust backend (src-tauri/src/quotes.rs)
// from Yahoo Finance's keyless chart/search endpoints.

/** One configured ticker entry. `symbol` is a Yahoo symbol; `label` is what the ticker shows. */
export interface TickerSymbol {
  symbol: string;
  label: string;
}

/** A quote as returned by the `fetch_quotes` / `get_quotes_cache` / `get_stale_quotes_cache` commands. */
export interface Quote {
  symbol: string;
  name: string;
  price: number;
  prev_close: number | null;
  currency: string;
  market_time: number | null; // unix seconds
}

/** A `search_symbols` result. */
export interface SymbolSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  type: string; // EQUITY, INDEX, CURRENCY, CRYPTOCURRENCY, ETF, …
}

export type TickerDirection = 'rtl' | 'ltr';

export const DEFAULT_TICKER_SYMBOLS: readonly TickerSymbol[] = [
  { symbol: '^GSPC', label: 'S&P 500' },
  { symbol: '^IXIC', label: 'NASDAQ' },
  { symbol: '^VIX', label: 'VIX' },
  { symbol: '^FTSE', label: 'FTSE 100' },
  { symbol: '^STOXX50E', label: 'STOXX 50' },
  { symbol: '^N225', label: 'NIKKEI 225' },
  { symbol: '000001.SS', label: 'SSE' },
  { symbol: 'GBP=X', label: 'USD/GBP' },
  { symbol: 'GOOGL', label: 'GOOGL' },
  { symbol: 'AAPL', label: 'AAPL' },
  { symbol: 'MSFT', label: 'MSFT' },
  { symbol: 'NVDA', label: 'NVDA' },
  { symbol: 'BTC-USD', label: 'BTC' },
  { symbol: 'SOL-USD', label: 'SOL' },
];

export const DEFAULT_TICKER_DIRECTION: TickerDirection = 'rtl';
export const MAX_TICKER_SYMBOLS = 30;
export const MAX_LABEL_LENGTH = 16;
/** Ticker bar height in px; mirrored by `--ticker-h` in style.css. */
export const TICKER_HEIGHT_PX = 40;
/** Quotes refresh interval while the ticker is enabled. */
export const QUOTE_REFRESH_MS = 5 * 60 * 1000;
/** Cached quotes younger than this are used without a network fetch. */
export const QUOTE_CACHE_MAX_AGE_SECS = 5 * 60;

// Speed. "Match globe rotation" (default) scales with the rotation multiple: ×300 → 60 px/s.
export const MATCH_PX_PER_MULTIPLE = 0.2;
export const MATCH_MIN_PX_S = 20;
export const MATCH_MAX_PX_S = 240;
// Manual speed slider.
export const SPEED_SLIDER_MIN = 10;
export const SPEED_SLIDER_MAX = 200;
export const DEFAULT_TICKER_SPEED_PX_S = 60;

/** Same pattern the backend enforces: Yahoo symbols only, nothing URL-meaningful. */
export const SYMBOL_PATTERN = /^[A-Za-z0-9.^=\-]{1,20}$/;

export function isValidSymbol(s: string): boolean {
  return SYMBOL_PATTERN.test(s);
}

/** Trim and upper-case a typed symbol; returns null if it is not a valid Yahoo symbol. */
export function normalizeSymbol(s: string): string | null {
  const t = s.trim().toUpperCase();
  return isValidSymbol(t) ? t : null;
}

/** Trimmed label, capped at MAX_LABEL_LENGTH; falls back to the symbol when empty. */
export function normalizeLabel(label: string, symbol: string): string {
  const t = label.trim().slice(0, MAX_LABEL_LENGTH);
  return t || symbol;
}

/** Ticker px/s when matching the globe: proportional to the rotation multiple, clamped. */
export function matchedSpeedPxS(rotationMultiple: number): number {
  const m = Number.isFinite(rotationMultiple) ? rotationMultiple : 0;
  return Math.min(MATCH_MAX_PX_S, Math.max(MATCH_MIN_PX_S, m * MATCH_PX_PER_MULTIPLE));
}

/** Clamp a manual slider speed. */
export function clampManualSpeed(pxS: number): number {
  if (!Number.isFinite(pxS)) return DEFAULT_TICKER_SPEED_PX_S;
  return Math.min(SPEED_SLIDER_MAX, Math.max(SPEED_SLIDER_MIN, Math.round(pxS)));
}

/** Effective ticker speed in px/s. */
export function tickerSpeedPxS(matchRotation: boolean, rotationMultiple: number, manualPxS: number): number {
  return matchRotation ? matchedSpeedPxS(rotationMultiple) : clampManualSpeed(manualPxS);
}

export type Trend = 'up' | 'down' | 'flat' | 'none';

export interface QuoteChange {
  change: number | null;
  percent: number | null;
  trend: Trend;
}

export function quoteChange(q: Pick<Quote, 'price' | 'prev_close'>): QuoteChange {
  if (!Number.isFinite(q.price) || q.prev_close == null || !Number.isFinite(q.prev_close) || q.prev_close === 0) {
    return { change: null, percent: null, trend: 'none' };
  }
  const change = q.price - q.prev_close;
  const percent = (change / q.prev_close) * 100;
  // Treat sub-display-precision moves as flat so "+0.00%" is never green.
  const trend: Trend = Math.abs(percent) < 0.005 ? 'flat' : change > 0 ? 'up' : 'down';
  return { change, percent, trend };
}

/** Decimal places for a price: FX-sized values need 4, small ones 3, everything else 2. */
export function priceDecimals(price: number, symbol = ''): number {
  if (symbol.endsWith('=X')) return 4;
  const a = Math.abs(price);
  if (a < 1) return 4;
  if (a < 10) return 3;
  return 2;
}

export function formatPrice(price: number, symbol = ''): string {
  if (!Number.isFinite(price)) return '—';
  const d = priceDecimals(price, symbol);
  return price.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function trendArrow(trend: Trend): string {
  return trend === 'up' ? '▲' : trend === 'down' ? '▼' : trend === 'flat' ? '■' : '';
}

/** "+12.34 (+0.56%)" / "−1.20 (−0.10%)"; '' when there is no previous close. */
export function formatChange(c: QuoteChange, symbol = '', price = 0): string {
  if (c.change == null || c.percent == null) return '';
  const d = priceDecimals(price, symbol);
  // Sign from the value as displayed: a move that rounds to zero shows no sign ("0.00%", not "−0.00%").
  const signed = (v: number, text: string) => (/[1-9]/.test(text) ? (v > 0 ? '+' : '−') : '') + text;
  const abs = Math.abs(c.change).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  return `${signed(c.change, abs)} (${signed(c.percent, Math.abs(c.percent).toFixed(2))}%)`;
}

/** One rendered ticker item. Quote missing → price '—', no change. */
export interface TickerItem {
  symbol: string;
  label: string;
  price: string;
  change: string;
  arrow: string;
  trend: Trend;
}

export function buildTickerItems(symbols: readonly TickerSymbol[], quotes: readonly Quote[]): TickerItem[] {
  const bySymbol = new Map(quotes.map((q) => [q.symbol.toUpperCase(), q]));
  return symbols.map(({ symbol, label }) => {
    const q = bySymbol.get(symbol.toUpperCase());
    if (!q) return { symbol, label, price: '—', change: '', arrow: '', trend: 'none' as Trend };
    const c = quoteChange(q);
    return {
      symbol,
      label,
      price: formatPrice(q.price, symbol),
      change: formatChange(c, symbol, q.price),
      arrow: trendArrow(c.trend),
      trend: c.trend,
    };
  });
}

/**
 * Advance the scroll offset. Offset is in [0, loopWidth): the content is rendered twice and
 * translated by -offset, so the loop is seamless. rtl = content moves left (offset grows).
 */
export function advanceOffset(offset: number, pxS: number, dtS: number, loopWidth: number, dir: TickerDirection): number {
  if (!(loopWidth > 0)) return 0;
  const step = pxS * Math.max(0, dtS) * (dir === 'rtl' ? 1 : -1);
  const next = (offset + step) % loopWidth;
  return next < 0 ? next + loopWidth : next;
}

/** Move an item up (-1) or down (+1); out-of-range moves return an unchanged copy. */
export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const out = list.slice();
  const to = index + delta;
  if (index < 0 || index >= out.length || to < 0 || to >= out.length) return out;
  [out[index], out[to]] = [out[to], out[index]];
  return out;
}

/** Add a symbol unless it is invalid, a duplicate, or the list is full. Returns the new list or an error. */
export function addSymbol(
  list: readonly TickerSymbol[],
  entry: TickerSymbol,
): { list: TickerSymbol[]; error?: string } {
  const symbol = normalizeSymbol(entry.symbol);
  if (!symbol) return { list: list.slice(), error: 'Not a valid symbol' };
  if (list.some((s) => s.symbol.toUpperCase() === symbol)) return { list: list.slice(), error: 'Already in the list' };
  if (list.length >= MAX_TICKER_SYMBOLS) return { list: list.slice(), error: `At most ${MAX_TICKER_SYMBOLS} symbols` };
  return { list: [...list, { symbol, label: normalizeLabel(entry.label, symbol) }] };
}

/** Sanitise a stored list: drop invalid / duplicate entries, cap length. Missing / non-array → defaults; an empty array stays empty (the ticker then hides). */
export function sanitizeTickerSymbols(raw: unknown): TickerSymbol[] {
  if (!Array.isArray(raw)) return DEFAULT_TICKER_SYMBOLS.map((s) => ({ ...s }));
  let out: TickerSymbol[] = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const sym = typeof (e as TickerSymbol).symbol === 'string' ? (e as TickerSymbol).symbol : '';
    const lab = typeof (e as TickerSymbol).label === 'string' ? (e as TickerSymbol).label : '';
    out = addSymbol(out, { symbol: sym, label: lab }).list;
  }
  return out;
}

/**
 * Default label for a symbol picked from search (Settings → Ticker): an index's name when it
 * fits (^GDAXI → "DAX PERFORMANCE-INDEX" doesn't, so the symbol), a crypto pair's base
 * (BTC-USD → "BTC"), otherwise the symbol itself. Always ≤ MAX_LABEL_LENGTH.
 */
export function defaultLabelFor(r: Pick<SymbolSearchResult, 'symbol' | 'name' | 'type'>): string {
  const symbol = r.symbol.trim().toUpperCase();
  const name = (r.name || '').trim();
  const type = (r.type || '').toUpperCase();
  if (type === 'INDEX' && name && name.length <= MAX_LABEL_LENGTH) return name;
  if (type === 'CRYPTOCURRENCY' && /^[A-Z0-9]+-USD$/.test(symbol)) return symbol.slice(0, -4);
  return symbol.slice(0, MAX_LABEL_LENGTH);
}
