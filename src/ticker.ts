// Stock & index ticker bar across the top of the screen (issue #39). DOM + timers only;
// all maths/formatting is in tickerLogic.ts (unit-tested in tests/ticker.test.mjs).
//
// Public API
// ----------
//   initTicker(opts?)            Create #stock-ticker (once) and hook resize/visibility.
//                                Optional: applyTickerSettings() calls it if needed.
//   applyTickerSettings(s)       Apply settings at startup and after Settings → Save:
//     s.enabled          boolean            false → hidden, animation paused, timer cleared,
//                                           nothing fetched, --ticker-h: 0px
//     s.symbols          TickerSymbol[]     already sanitised (sanitizeTickerSymbols)
//     s.direction        'rtl' | 'ltr'
//     s.matchRotation    boolean            true → speed follows the globe rotation multiple
//     s.speedPxS         number             manual speed (used when matchRotation is false)
//     s.rotationMultiple number             current globe speed as a multiple of real Earth
//   tickerSettingsFromPrefs(p, rotationMultiple)
//                                Build the settings object from GlobePreferences ticker_* fields
//                                (defaults when absent).
//
// Quotes: fresh cache (QUOTE_CACHE_MAX_AGE_SECS) → fetch_quotes → stale cache → '—'.
// Refreshed every QUOTE_REFRESH_MS while enabled. Outside Tauri (npm run vite) no invoke is
// attempted and every price renders as '—', so the bar is still visible and testable.
import { invoke } from '@tauri-apps/api/core';
import {
  buildTickerItems,
  clampManualSpeed,
  DEFAULT_TICKER_DIRECTION,
  DEFAULT_TICKER_SPEED_PX_S,
  QUOTE_CACHE_MAX_AGE_SECS,
  QUOTE_REFRESH_MS,
  sanitizeTickerSymbols,
  TICKER_HEIGHT_PX,
  tickerSpeedPxS,
  type Quote,
  type TickerDirection,
  type TickerItem,
  type TickerSymbol,
} from './tickerLogic';

export interface TickerSettings {
  enabled: boolean;
  symbols: TickerSymbol[];
  direction: TickerDirection;
  matchRotation: boolean;
  speedPxS: number;
  rotationMultiple: number;
}

/** The ticker_* fields of GlobePreferences (all optional: older files lack them). */
export interface TickerPrefs {
  ticker_enabled?: boolean;
  ticker_symbols?: unknown;
  ticker_direction?: string;
  ticker_match_rotation?: boolean;
  ticker_speed_px_s?: number;
}

export function tickerSettingsFromPrefs(p: TickerPrefs, rotationMultiple: number): TickerSettings {
  return {
    enabled: p.ticker_enabled ?? true,
    symbols: sanitizeTickerSymbols(p.ticker_symbols),
    direction: p.ticker_direction === 'ltr' ? 'ltr' : p.ticker_direction === 'rtl' ? 'rtl' : DEFAULT_TICKER_DIRECTION,
    matchRotation: p.ticker_match_rotation ?? true,
    speedPxS: clampManualSpeed(p.ticker_speed_px_s ?? DEFAULT_TICKER_SPEED_PX_S),
    rotationMultiple,
  };
}

const hasTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let root: HTMLElement | null = null;
let track: HTMLElement | null = null;
let settings: TickerSettings | null = null;
let quotes: Quote[] = [];
let items: TickerItem[] = [];
let symbolsKey = '';

let loopWidth = 0;
/**
 * The scroll is a Web Animations API transform animation, so Chromium/WebView2 runs it on the
 * compositor thread: it stays smooth when the main thread is busy rendering the globe, and it
 * moves in sub-pixel steps on any refresh rate. (A per-frame rAF loop stuttered whenever a
 * globe frame ran long.) Duration = loopWidth seconds at 1 px/s; playbackRate = px/s.
 */
let anim: Animation | null = null;
let animDir: TickerDirection | null = null;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let loadSeq = 0;

export function initTicker(opts: { parent?: HTMLElement } = {}): void {
  if (root) return;
  root = document.getElementById('stock-ticker');
  if (!root) {
    root = document.createElement('div');
    root.id = 'stock-ticker';
    (opts.parent ?? document.body).prepend(root);
  }
  root.classList.add('stock-ticker', 'hidden');
  root.setAttribute('role', 'marquee');
  root.setAttribute('aria-label', 'Market ticker');
  track = document.createElement('div');
  track.className = 'stock-ticker-track';
  root.replaceChildren(track);

  window.addEventListener('resize', () => { if (isEnabled()) layout(); });
  // Widths measured before the font loaded are wrong; re-measure once it has.
  document.fonts?.ready.then(() => { if (isEnabled()) layout(); }).catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else if (isEnabled()) startLoop();
  });
}

const isEnabled = () => !!settings?.enabled;

export function applyTickerSettings(next: TickerSettings): void {
  initTicker();
  const prevEnabled = isEnabled();
  settings = { ...next, symbols: next.symbols.map((s) => ({ ...s })) };
  const root_ = root!;

  if (!settings.enabled || settings.symbols.length === 0) {
    root_.classList.add('hidden');
    document.documentElement.style.setProperty('--ticker-h', '0px');
    stopLoop();
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = null;
    loadSeq++; // drop any in-flight load
    symbolsKey = '';
    return;
  }

  document.documentElement.style.setProperty('--ticker-h', `${TICKER_HEIGHT_PX}px`);
  root_.classList.remove('hidden');

  const key = settings.symbols.map((s) => s.symbol.toUpperCase()).join(',');
  const symbolsChanged = key !== symbolsKey;
  symbolsKey = key;

  // Labels/order may change without the symbol set changing: always re-render.
  render();
  if (!prevEnabled || symbolsChanged) {
    void loadQuotes();
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(() => void loadQuotes(false), QUOTE_REFRESH_MS);
  }
  if (!document.hidden) startLoop();
}

async function tryInvoke<T>(cmd: string, args: Record<string, unknown>): Promise<T | null> {
  if (!hasTauri()) return null;
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    console.warn(`[ticker] ${cmd} failed:`, err);
    return null;
  }
}

const usable = (q: Quote[] | null): q is Quote[] => Array.isArray(q) && q.length > 0;

/**
 * Fresh cache (startup / symbol change only, and only if it covers every symbol) → network →
 * stale cache for whatever the network didn't return. Keeps the current quotes if all fail.
 * Timer refreshes skip the fresh cache: its max age equals the refresh interval, so it would
 * often still look fresh and halve the refresh rate.
 */
async function loadQuotes(useFreshCache = true): Promise<void> {
  if (!settings?.enabled) return;
  const seq = ++loadSeq;
  const symbols = settings.symbols.map((s) => s.symbol);
  if (symbols.length === 0) return;

  let got: Quote[] | null = null;
  if (useFreshCache) {
    const cached = await tryInvoke<Quote[]>('get_quotes_cache', { symbols, maxAgeSecs: QUOTE_CACHE_MAX_AGE_SECS });
    if (usable(cached) && cached.length >= symbols.length) got = cached;
  }
  if (!got) {
    const live = await tryInvoke<Quote[]>('fetch_quotes', { symbols });
    const have = new Set((live ?? []).map((q) => q.symbol.toUpperCase()));
    if (!live || have.size < symbols.length) {
      const stale = await tryInvoke<Quote[]>('get_stale_quotes_cache', { symbols });
      const fill = (stale ?? []).filter((q) => !have.has(q.symbol.toUpperCase()));
      got = [...(live ?? []), ...fill];
    } else {
      got = live;
    }
  }
  if (seq !== loadSeq || !settings?.enabled) return; // superseded / disabled meanwhile
  if (usable(got)) {
    quotes = got;
    render();
  }
}

function itemNode(it: TickerItem): HTMLElement {
  const el = document.createElement('span');
  el.className = `ticker-item trend-${it.trend}`;
  const label = document.createElement('span');
  label.className = 'ticker-label';
  label.textContent = it.label;
  const price = document.createElement('span');
  price.className = 'ticker-price';
  price.textContent = it.price;
  el.append(label, price);
  if (it.arrow || it.change) {
    const change = document.createElement('span');
    change.className = 'ticker-change';
    change.textContent = [it.arrow, it.change].filter(Boolean).join(' ');
    el.append(change);
  }
  return el;
}

function copyNode(list: TickerItem[]): HTMLElement {
  const copy = document.createElement('span');
  copy.className = 'stock-ticker-copy';
  for (const it of list) {
    copy.append(itemNode(it));
    const sep = document.createElement('span');
    sep.className = 'ticker-sep';
    sep.textContent = '•';
    sep.setAttribute('aria-hidden', 'true');
    copy.append(sep);
  }
  return copy;
}

/** Rebuild the track from the current symbols + quotes, keeping the scroll position. */
function render(): void {
  if (!track || !settings) return;
  items = buildTickerItems(settings.symbols, quotes);
  track.replaceChildren(copyNode(items));
  layout();
}

/**
 * Measure one copy and append enough identical copies to cover the viewport plus one loop,
 * so translating by any offset in [0, loopWidth) never shows a gap.
 */
function layout(): void {
  if (!track || !root) return;
  const first = track.firstElementChild as HTMLElement | null;
  if (!first) return;
  while (track.children.length > 1) track.lastElementChild!.remove();
  const prevOffset = currentOffset();
  const prevWidth = loopWidth;
  loopWidth = first.getBoundingClientRect().width;
  if (!(loopWidth > 0)) { cancelAnim(); return; }
  const copies = Math.max(2, Math.ceil(root.clientWidth / loopWidth) + 1);
  for (let i = 1; i < copies; i++) {
    const clone = first.cloneNode(true) as HTMLElement;
    clone.setAttribute('aria-hidden', 'true');
    track.append(clone);
  }
  // Keep the on-screen position across re-renders (new quotes, label edits, resize).
  rebuildAnim(prevWidth > 0 ? prevOffset % loopWidth : 0);
}

const speedPxS = () =>
  settings ? tickerSpeedPxS(settings.matchRotation, settings.rotationMultiple, settings.speedPxS) : 0;

/** Current scroll offset in px, in [0, loopWidth): how far the content has moved left. */
function currentOffset(): number {
  if (!anim || !(loopWidth > 0)) return 0;
  const dur = loopWidth * 1000;
  const t = Number(anim.currentTime ?? 0);
  const p = (((t % dur) + dur) % dur) / dur;
  return (animDir === 'ltr' ? 1 - p : p) * loopWidth;
}

function cancelAnim(): void {
  anim?.cancel();
  anim = null;
  animDir = null;
}

/** (Re)create the scroll animation for the current loopWidth/direction, starting at `offset`. */
function rebuildAnim(offset: number): void {
  if (!track || !settings || !(loopWidth > 0)) return;
  const wasRunning = !anim || anim.playState === 'running';
  cancelAnim();
  const dur = loopWidth * 1000;
  const dir = settings.direction;
  anim = track.animate(
    [{ transform: 'translate3d(0, 0, 0)' }, { transform: `translate3d(${-loopWidth}px, 0, 0)` }],
    { duration: dur, iterations: Infinity, easing: 'linear', direction: dir === 'ltr' ? 'reverse' : 'normal' },
  );
  animDir = dir;
  anim.playbackRate = speedPxS();
  const p = Math.min(1, Math.max(0, offset / loopWidth));
  anim.currentTime = (dir === 'ltr' ? 1 - p : p) * dur;
  if (!wasRunning || document.hidden) anim.pause();
}

function startLoop(): void {
  if (!anim) { rebuildAnim(0); }
  if (!anim) return;
  if (animDir !== settings?.direction) rebuildAnim(currentOffset());
  anim!.playbackRate = speedPxS();
  anim!.play();
}

function stopLoop(): void {
  anim?.pause();
}
