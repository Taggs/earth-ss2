// Settings → Ticker panel (issue #39). Edits a working copy of the ticker settings; main.ts
// loads it when Settings opens (loadTickerSettings), reads it on Save (readTickerSettings)
// and commits it after a successful save (commitTickerSettings). Cancel/close simply reload
// on next open, so nothing here touches the live ticker.
//
// All user/remote strings go through textContent / value — never innerHTML.
import { invoke } from '@tauri-apps/api/core';
import {
  DEFAULT_TICKER_DIRECTION,
  DEFAULT_TICKER_SPEED_PX_S,
  DEFAULT_TICKER_SYMBOLS,
  MAX_LABEL_LENGTH,
  SPEED_SLIDER_MAX,
  SPEED_SLIDER_MIN,
  addSymbol,
  clampManualSpeed,
  defaultLabelFor,
  matchedSpeedPxS,
  moveItem,
  normalizeLabel,
  normalizeSymbol,
  sanitizeTickerSymbols,
  type Quote,
  type SymbolSearchResult,
  type TickerDirection,
  type TickerSymbol,
} from './tickerLogic';

/** The ticker_* fields of GlobePreferences, as saved. */
export interface TickerPrefs {
  ticker_enabled: boolean;
  ticker_symbols: TickerSymbol[];
  ticker_direction: TickerDirection;
  ticker_match_rotation: boolean;
  ticker_speed_px_s: number;
}

const SEARCH_DEBOUNCE_MS = 300;
const MAX_RESULTS = 8;
const DESKTOP_ONLY = 'Lookup needs the desktop app';

const hasTauri = () => !!(window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;

function defaultPrefs(): TickerPrefs {
  return {
    ticker_enabled: true,
    ticker_symbols: DEFAULT_TICKER_SYMBOLS.map((s) => ({ ...s })),
    ticker_direction: DEFAULT_TICKER_DIRECTION,
    ticker_match_rotation: true,
    ticker_speed_px_s: DEFAULT_TICKER_SPEED_PX_S,
  };
}

/** Saved prefs (possibly partial / from an older file) → complete, sanitised values. */
export function tickerPrefsFrom(p: Partial<Record<keyof TickerPrefs, unknown>> | null | undefined): TickerPrefs {
  const d = defaultPrefs();
  if (!p) return d;
  return {
    ticker_enabled: typeof p.ticker_enabled === 'boolean' ? p.ticker_enabled : d.ticker_enabled,
    ticker_symbols: p.ticker_symbols === undefined ? d.ticker_symbols : sanitizeTickerSymbols(p.ticker_symbols),
    ticker_direction: p.ticker_direction === 'ltr' || p.ticker_direction === 'rtl' ? p.ticker_direction : d.ticker_direction,
    ticker_match_rotation: typeof p.ticker_match_rotation === 'boolean' ? p.ticker_match_rotation : d.ticker_match_rotation,
    ticker_speed_px_s: typeof p.ticker_speed_px_s === 'number' ? clampManualSpeed(p.ticker_speed_px_s) : d.ticker_speed_px_s,
  };
}

// Last committed values: used when the prefs read fails, so Save can't reset them.
let committed: TickerPrefs = defaultPrefs();
// Working copy of the list (the other fields live in their inputs).
let working: TickerSymbol[] = committed.ticker_symbols.map((s) => ({ ...s }));
let getRotationMultiple: () => number = () => 300;

let els: {
  enabled: HTMLInputElement;
  body: HTMLElement;
  list: HTMLElement;
  count: HTMLElement | null;
  search: HTMLInputElement;
  results: HTMLElement;
  error: HTMLElement;
  reset: HTMLButtonElement;
  ltr: HTMLInputElement;
  rtl: HTMLInputElement;
  match: HTMLInputElement;
  slider: HTMLInputElement;
  speedValue: HTMLElement;
} | null = null;

let searchTimer: number | undefined;
let searchSeq = 0;
let results: SymbolSearchResult[] = [];
let activeResult = -1;

function setError(text: string) {
  if (!els) return;
  els.error.textContent = text;
  els.error.hidden = !text;
}

// ── Symbol list ───────────────────────────────────────────────────────────────

function renderList(focus?: { index: number; button: 'up' | 'down' | 'remove' }) {
  if (!els) return;
  const { list } = els;
  const disabled = !els.enabled.checked;
  list.replaceChildren();
  working.forEach((item, i) => {
    const row = document.createElement('li');
    row.className = 'ticker-symbol-row';

    const label = document.createElement('input');
    label.type = 'text';
    label.className = 'ticker-label-input';
    label.maxLength = MAX_LABEL_LENGTH;
    label.value = item.label;
    label.spellcheck = false;
    label.disabled = disabled;
    label.setAttribute('aria-label', `Label for ${item.symbol}`);
    label.addEventListener('input', () => { working[i] = { ...working[i], label: label.value }; });
    label.addEventListener('change', () => {
      const v = normalizeLabel(label.value, item.symbol);
      working[i] = { ...working[i], label: v };
      label.value = v;
    });

    const sym = document.createElement('span');
    sym.className = 'ticker-symbol-code';
    sym.textContent = item.symbol;

    const mkBtn = (text: string, title: string, cls: string, off: boolean, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ticker-row-btn ${cls}`;
      b.textContent = text;
      b.title = title;
      b.setAttribute('aria-label', `${title} ${item.symbol}`);
      b.disabled = disabled || off;
      b.addEventListener('click', onClick);
      return b;
    };
    const up = mkBtn('↑', 'Move up', 'ticker-up', i === 0, () => {
      working = moveItem(working, i, -1);
      renderList({ index: i - 1, button: i - 1 === 0 ? 'down' : 'up' });
    });
    const down = mkBtn('↓', 'Move down', 'ticker-down', i === working.length - 1, () => {
      working = moveItem(working, i, 1);
      renderList({ index: i + 1, button: i + 1 === working.length - 1 ? 'up' : 'down' });
    });
    const remove = mkBtn('✕', 'Remove', 'ticker-remove', false, () => {
      working = working.filter((_, j) => j !== i);
      setError('');
      renderList(working.length ? { index: Math.min(i, working.length - 1), button: 'remove' } : undefined);
    });

    row.append(label, sym, up, down, remove);
    list.append(row);
  });

  if (!working.length) {
    const empty = document.createElement('li');
    empty.className = 'ticker-symbol-empty';
    empty.textContent = 'No symbols — the ticker will be empty. Add some below or reset to defaults.';
    list.append(empty);
  }
  if (els.count) els.count.textContent = `${working.length} symbol${working.length === 1 ? '' : 's'}`;

  // Keep keyboard focus on the moved/removed row's button so repeated moves work.
  if (focus) {
    const row = list.children[focus.index] as HTMLElement | undefined;
    row?.querySelector<HTMLButtonElement>(`.ticker-${focus.button}`)?.focus();
  }
}

function tryAdd(entry: TickerSymbol): boolean {
  const r = addSymbol(working, entry);
  if (r.error) { setError(r.error); return false; }
  working = r.list;
  setError('');
  renderList();
  if (els) els.list.scrollTop = els.list.scrollHeight;
  return true;
}

// ── Search ────────────────────────────────────────────────────────────────────

function hideResults() {
  if (!els) return;
  results = [];
  activeResult = -1;
  els.results.replaceChildren();
  els.results.hidden = true;
  els.search.setAttribute('aria-expanded', 'false');
  els.search.removeAttribute('aria-activedescendant');
}

function pickResult(r: SymbolSearchResult) {
  if (tryAdd({ symbol: r.symbol, label: defaultLabelFor(r) }) && els) {
    els.search.value = '';
    hideResults();
    els.search.focus();
  }
}

function highlightResult(i: number) {
  if (!els) return;
  activeResult = i;
  Array.from(els.results.children).forEach((li, j) => li.classList.toggle('active', j === i));
  if (i >= 0) els.search.setAttribute('aria-activedescendant', `ticker-result-${i}`);
  else els.search.removeAttribute('aria-activedescendant');
}

function renderResults(list: SymbolSearchResult[]) {
  if (!els) return;
  results = list.slice(0, MAX_RESULTS);
  activeResult = -1;
  els.results.replaceChildren();
  if (!results.length) {
    const li = document.createElement('li');
    li.className = 'ticker-result-empty';
    li.textContent = 'No matches — press Enter to check the symbol as typed';
    els.results.append(li);
  }
  const have = new Set(working.map((s) => s.symbol.toUpperCase()));
  results.forEach((r, i) => {
    const li = document.createElement('li');
    li.id = `ticker-result-${i}`;
    li.className = 'ticker-result';
    li.setAttribute('role', 'option');
    const added = have.has(r.symbol.toUpperCase());
    if (added) li.classList.add('added');
    const top = document.createElement('div');
    top.className = 'ticker-result-top';
    const s = document.createElement('span');
    s.className = 'ticker-result-symbol';
    s.textContent = r.symbol;
    const n = document.createElement('span');
    n.className = 'ticker-result-name';
    n.textContent = r.name;
    top.append(s, n);
    const meta = document.createElement('div');
    meta.className = 'ticker-result-meta';
    meta.textContent = [r.exchange, r.type].filter(Boolean).join(' · ') + (added ? ' · already added' : '');
    li.append(top, meta);
    // mousedown (not click) so the input's blur doesn't hide the list first
    li.addEventListener('mousedown', (e) => { e.preventDefault(); pickResult(r); });
    li.addEventListener('mousemove', () => { if (activeResult !== i) highlightResult(i); });
    els!.results.append(li);
  });
  els.results.hidden = false;
  els.search.setAttribute('aria-expanded', 'true');
  els.results.scrollIntoView({ block: 'nearest' });
}

async function runSearch(query: string) {
  const seq = ++searchSeq;
  if (!hasTauri()) { setError(DESKTOP_ONLY); return; }
  try {
    const found = await invoke<SymbolSearchResult[]>('search_symbols', { query });
    if (seq !== searchSeq || !els || els.search.value.trim() !== query) return; // stale
    renderResults(Array.isArray(found) ? found : []);
  } catch (error) {
    if (seq !== searchSeq) return;
    console.warn('search_symbols failed:', error);
    hideResults();
    setError('Search failed — check your connection');
  }
}

/** Enter: pick the highlighted / exactly-matching result, else validate the typed symbol live. */
async function submitTyped() {
  if (!els) return;
  if (activeResult >= 0 && results[activeResult]) { pickResult(results[activeResult]); return; }
  const raw = els.search.value;
  if (!raw.trim()) return;
  const symbol = normalizeSymbol(raw);
  const exact = symbol && results.find((r) => r.symbol.toUpperCase() === symbol);
  if (exact) { pickResult(exact); return; }

  // Local checks (invalid / duplicate / full) before any network call.
  const pre = addSymbol(working, { symbol: raw, label: '' });
  if (pre.error || !symbol) { setError(pre.error ?? 'Not a valid symbol'); return; }
  if (!hasTauri()) { setError(DESKTOP_ONLY); return; }

  window.clearTimeout(searchTimer);
  const seq = ++searchSeq; // also drops any in-flight search
  setError('');
  els.search.disabled = true;
  try {
    const quotes = await invoke<Quote[]>('fetch_quotes', { symbols: [symbol] });
    if (seq !== searchSeq) return;
    const q = Array.isArray(quotes) ? quotes.find((x) => x.symbol.toUpperCase() === symbol) : undefined;
    if (!q) { setError('Symbol not found'); return; }
    if (tryAdd({ symbol, label: defaultLabelFor({ symbol, name: q.name, type: '' }) })) {
      els.search.value = '';
      hideResults();
    }
  } catch (error) {
    if (seq !== searchSeq) return;
    console.warn('fetch_quotes failed:', error);
    setError('Symbol not found');
  } finally {
    if (els) {
      els.search.disabled = !els.enabled.checked;
      els.search.focus();
    }
  }
}

// ── Direction / speed / enabled ───────────────────────────────────────────────

function updateSpeedReadout() {
  if (!els) return;
  const matching = els.match.checked;
  els.slider.disabled = !els.enabled.checked || matching;
  if (matching) {
    const px = Math.round(matchedSpeedPxS(getRotationMultiple()));
    els.speedValue.textContent = `${px} px/s (matched)`;
  } else {
    els.speedValue.textContent = `${clampManualSpeed(Number(els.slider.value))} px/s`;
  }
}

function updateEnabledState() {
  if (!els) return;
  const on = els.enabled.checked;
  els.body.classList.toggle('disabled', !on);
  for (const el of [els.search, els.reset, els.ltr, els.rtl, els.match]) el.disabled = !on;
  if (!on) { hideResults(); setError(''); }
  renderList();
  updateSpeedReadout();
}

// ── Public API (main.ts) ──────────────────────────────────────────────────────

/** Wire the panel. `rotationMultiple` reads the Globe tab's (unsaved) rotation multiple box. */
export function initTickerSettings(opts: { rotationMultiple: () => number }) {
  getRotationMultiple = opts.rotationMultiple;
  const q = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
  const enabled = q<HTMLInputElement>('ticker-enabled-toggle');
  const body = q<HTMLElement>('ticker-settings-body');
  const list = q<HTMLElement>('ticker-symbol-list');
  const search = q<HTMLInputElement>('ticker-symbol-search');
  const resultsEl = q<HTMLElement>('ticker-search-results');
  const error = q<HTMLElement>('ticker-symbol-error');
  const reset = q<HTMLButtonElement>('ticker-reset-btn');
  const rtl = q<HTMLInputElement>('ticker-direction-rtl');
  const ltr = q<HTMLInputElement>('ticker-direction-ltr');
  const match = q<HTMLInputElement>('ticker-match-rotation');
  const slider = q<HTMLInputElement>('ticker-speed-slider');
  const speedValue = q<HTMLElement>('ticker-speed-value');
  if (!enabled || !body || !list || !search || !resultsEl || !error || !reset || !rtl || !ltr || !match || !slider || !speedValue) {
    console.error('Ticker settings elements not found');
    return;
  }
  els = { enabled, body, list, count: q('ticker-symbol-count'), search, results: resultsEl, error, reset, ltr, rtl, match, slider, speedValue };

  slider.min = String(SPEED_SLIDER_MIN);
  slider.max = String(SPEED_SLIDER_MAX);
  slider.step = '5';

  enabled.addEventListener('change', updateEnabledState);
  match.addEventListener('change', updateSpeedReadout);
  slider.addEventListener('input', updateSpeedReadout);
  // The matched speed follows the Globe tab's rotation controls live.
  for (const id of ['rotation-speed-multiple', 'rotation-speed']) {
    document.getElementById(id)?.addEventListener('input', () => queueMicrotask(updateSpeedReadout));
  }

  reset.addEventListener('click', () => {
    working = DEFAULT_TICKER_SYMBOLS.map((s) => ({ ...s }));
    setError('');
    renderList();
    list.scrollTop = 0;
  });

  search.addEventListener('input', () => {
    setError('');
    window.clearTimeout(searchTimer);
    const query = search.value.trim();
    if (!query) { searchSeq++; hideResults(); return; }
    searchTimer = window.setTimeout(() => void runSearch(query), SEARCH_DEBOUNCE_MS);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); void submitTyped(); return; }
    if (e.key === 'Escape' && !resultsEl.hidden) {
      // Close the dropdown only — don't let the global Esc handler act.
      e.preventDefault();
      e.stopPropagation();
      hideResults();
      return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && results.length) {
      e.preventDefault();
      const n = results.length;
      highlightResult(e.key === 'ArrowDown' ? (activeResult + 1) % n : (activeResult - 1 + n) % n);
    }
  });
  let blurTimer: number | undefined;
  search.addEventListener('blur', () => { blurTimer = window.setTimeout(hideResults, 150); });
  search.addEventListener('focus', () => window.clearTimeout(blurTimer));

  loadTickerSettings(null);
}

/** Populate the panel from saved prefs; null/undefined = the last committed values. */
export function loadTickerSettings(prefs: Partial<Record<keyof TickerPrefs, unknown>> | null | undefined) {
  if (!els) return;
  const p = prefs ? tickerPrefsFrom(prefs) : committed;
  window.clearTimeout(searchTimer);
  searchSeq++;
  working = p.ticker_symbols.map((s) => ({ ...s }));
  els.enabled.checked = p.ticker_enabled;
  els.rtl.checked = p.ticker_direction === 'rtl';
  els.ltr.checked = p.ticker_direction === 'ltr';
  els.match.checked = p.ticker_match_rotation;
  els.slider.value = String(clampManualSpeed(p.ticker_speed_px_s));
  els.search.value = '';
  els.search.disabled = false;
  hideResults();
  setError('');
  els.list.scrollTop = 0;
  updateEnabledState();
}

/** Current (unsaved) panel values, ready to merge into GlobePreferences. */
export function readTickerSettings(): TickerPrefs {
  if (!els) return { ...committed, ticker_symbols: committed.ticker_symbols.map((s) => ({ ...s })) };
  return {
    ticker_enabled: els.enabled.checked,
    ticker_symbols: working.map((s) => ({ symbol: s.symbol, label: normalizeLabel(s.label, s.symbol) })),
    ticker_direction: els.ltr.checked ? 'ltr' : 'rtl',
    ticker_match_rotation: els.match.checked,
    ticker_speed_px_s: clampManualSpeed(Number(els.slider.value)),
  };
}

/** Record values that were saved, so a later failed prefs read starts from them. */
export function commitTickerSettings(p: TickerPrefs) {
  committed = { ...p, ticker_symbols: p.ticker_symbols.map((s) => ({ ...s })) };
}
