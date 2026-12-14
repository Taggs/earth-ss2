// Unit tests for the stock ticker's pure logic (src/tickerLogic.ts, issue #39).
// Run with: node tests/ticker.test.mjs
import {
  DEFAULT_TICKER_SYMBOLS,
  DEFAULT_TICKER_DIRECTION,
  MAX_TICKER_SYMBOLS,
  MAX_LABEL_LENGTH,
  TICKER_HEIGHT_PX,
  isValidSymbol,
  normalizeSymbol,
  normalizeLabel,
  matchedSpeedPxS,
  clampManualSpeed,
  tickerSpeedPxS,
  quoteChange,
  priceDecimals,
  formatPrice,
  formatChange,
  trendArrow,
  buildTickerItems,
  advanceOffset,
  moveItem,
  addSymbol,
  sanitizeTickerSymbols,
  SPEED_SLIDER_MIN,
  SPEED_SLIDER_MAX,
  DEFAULT_TICKER_SPEED_PX_S,
  MATCH_MIN_PX_S,
  MATCH_MAX_PX_S,
} from '../src/tickerLogic.ts';
import fs from 'node:fs';

let passed = 0;
let failed = 0;
function assert(name, cond) {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; }
  else { console.log(`  ❌ FAIL  ${name}`); failed++; }
}
const eq = (name, actual, expected) =>
  assert(`${name} (got ${JSON.stringify(actual)})`, JSON.stringify(actual) === JSON.stringify(expected));
const near = (name, actual, expected, tol = 1e-9) =>
  assert(`${name} (got ${actual})`, Math.abs(actual - expected) <= tol);
const MINUS = '\u2212';

console.log('\n Defaults');
eq('14 default symbols', DEFAULT_TICKER_SYMBOLS.length, 14);
eq('default order', DEFAULT_TICKER_SYMBOLS.map((s) => s.symbol),
  ['^GSPC', '^IXIC', '^VIX', '^FTSE', '^STOXX50E', '^N225', '000001.SS', 'GBP=X', 'GOOGL', 'AAPL', 'MSFT', 'NVDA', 'BTC-USD', 'SOL-USD']);
assert('every default symbol is valid', DEFAULT_TICKER_SYMBOLS.every((s) => isValidSymbol(s.symbol)));
assert('every default label fits', DEFAULT_TICKER_SYMBOLS.every((s) => s.label.length > 0 && s.label.length <= MAX_LABEL_LENGTH));
eq('default direction rtl', DEFAULT_TICKER_DIRECTION, 'rtl');

console.log('\n normalizeSymbol / normalizeLabel');
eq('trims + upper-cases', normalizeSymbol('  aapl '), 'AAPL');
eq('keeps ^ = . -', normalizeSymbol('^gspc'), '^GSPC');
eq('rejects spaces inside', normalizeSymbol('AA PL'), null);
eq('rejects URL chars', normalizeSymbol('AAPL&x=1'), null);
eq('rejects slash', normalizeSymbol('../etc'), null);
eq('rejects empty', normalizeSymbol('   '), null);
eq('rejects >20 chars', normalizeSymbol('A'.repeat(21)), null);
eq('label trimmed', normalizeLabel('  Apple ', 'AAPL'), 'Apple');
eq('blank label → symbol', normalizeLabel('  ', 'AAPL'), 'AAPL');
eq('label capped', normalizeLabel('X'.repeat(40), 'AAPL').length, MAX_LABEL_LENGTH);

console.log('\n Speed');
eq('×300 → 60 px/s', matchedSpeedPxS(300), 60);
eq('×0 → floor 20', matchedSpeedPxS(0), MATCH_MIN_PX_S);
eq('huge → cap 240', matchedSpeedPxS(10000), MATCH_MAX_PX_S);
eq('NaN → 20', matchedSpeedPxS(NaN), 20);
eq('Infinity → 20 (not finite)', matchedSpeedPxS(Infinity), 20);
eq('manual clamps low', clampManualSpeed(1), SPEED_SLIDER_MIN);
eq('manual clamps high', clampManualSpeed(9999), SPEED_SLIDER_MAX);
eq('manual rounds', clampManualSpeed(42.6), 43);
eq('manual NaN → default', clampManualSpeed(NaN), DEFAULT_TICKER_SPEED_PX_S);
eq('tickerSpeedPxS match', tickerSpeedPxS(true, 300, 150), 60);
eq('tickerSpeedPxS manual', tickerSpeedPxS(false, 300, 150), 150);

console.log('\n quoteChange');
{
  const up = quoteChange({ price: 110, prev_close: 100 });
  eq('up trend', up.trend, 'up');
  near('up change', up.change, 10);
  near('up percent', up.percent, 10);
  eq('down trend', quoteChange({ price: 90, prev_close: 100 }).trend, 'down');
  eq('equal → flat', quoteChange({ price: 100, prev_close: 100 }).trend, 'flat');
  eq('sub-0.005% → flat', quoteChange({ price: 100.001, prev_close: 100 }).trend, 'flat');
  eq('null prev_close → none', quoteChange({ price: 100, prev_close: null }), { change: null, percent: null, trend: 'none' });
  eq('zero prev_close → none', quoteChange({ price: 100, prev_close: 0 }).trend, 'none');
  eq('NaN price → none', quoteChange({ price: NaN, prev_close: 100 }).trend, 'none');
}

console.log('\n formatPrice');
eq('FX 4dp', formatPrice(0.7891234, 'GBP=X'), '0.7891');
eq('FX ≥1 still 4dp', priceDecimals(1.25, 'EURUSD=X'), 4);
eq('BTC 2dp + grouping', formatPrice(97123.456, 'BTC-USD'), '97,123.46');
eq('<1 → 4dp', formatPrice(0.12345, 'XYZ'), '0.1235');
eq('<10 → 3dp', formatPrice(5.5, 'XYZ'), '5.500');
eq('index 2dp', formatPrice(5432.1, '^GSPC'), '5,432.10');
eq('NaN → dash', formatPrice(NaN, 'AAPL'), '—');

console.log('\n formatChange / trendArrow');
eq('positive', formatChange(quoteChange({ price: 110, prev_close: 100 }), 'AAPL', 110), '+10.00 (+10.00%)');
eq('negative uses U+2212', formatChange(quoteChange({ price: 90, prev_close: 100 }), 'AAPL', 90), `${MINUS}10.00 (${MINUS}10.00%)`);
assert('no ASCII hyphen-minus in negative', !formatChange(quoteChange({ price: 90, prev_close: 100 }), 'AAPL', 90).includes('-'));
eq('zero has no sign', formatChange(quoteChange({ price: 100, prev_close: 100 }), 'AAPL', 100), '0.00 (0.00%)');
eq('change that rounds to 0.00% has no percent sign (STOXX 6,075.15 vs 6,075.43)',
  formatChange(quoteChange({ price: 6075.15, prev_close: 6075.43 }), '^STOXX50E', 6075.15), `${MINUS}0.28 (0.00%)`);
eq('change and percent both rounding to zero → unsigned',
  formatChange(quoteChange({ price: 100.001, prev_close: 100 }), 'X', 100.001), '0.00 (0.00%)');
eq('no prev close → empty', formatChange(quoteChange({ price: 100, prev_close: null }), 'AAPL', 100), '');
eq('arrows', ['up', 'down', 'flat', 'none'].map(trendArrow), ['▲', '▼', '■', '']);

console.log('\n buildTickerItems');
{
  const syms = [{ symbol: 'AAPL', label: 'AAPL' }, { symbol: '^GSPC', label: 'S&P 500' }];
  const quotes = [{ symbol: 'aapl', name: 'Apple', price: 200, prev_close: 190, currency: 'USD', market_time: null }];
  const items = buildTickerItems(syms, quotes);
  eq('one item per symbol, in order', items.map((i) => i.label), ['AAPL', 'S&P 500']);
  eq('quote matched case-insensitively', items[0].price, '200.00');
  eq('matched trend', items[0].trend, 'up');
  eq('matched arrow', items[0].arrow, '▲');
  eq('missing quote → dash, no change', items[1], { symbol: '^GSPC', label: 'S&P 500', price: '—', change: '', arrow: '', trend: 'none' });
  eq('no quotes at all → all dashes', buildTickerItems(syms, []).map((i) => i.price), ['—', '—']);
}

console.log('\n advanceOffset');
eq('rtl grows', advanceOffset(10, 60, 0.5, 1000, 'rtl'), 40);
eq('rtl wraps', advanceOffset(990, 60, 0.5, 1000, 'rtl'), 20);
eq('ltr shrinks', advanceOffset(40, 60, 0.5, 1000, 'ltr'), 10);
eq('ltr wraps below 0', advanceOffset(10, 60, 0.5, 1000, 'ltr'), 980);
eq('loopWidth 0 → 0', advanceOffset(10, 60, 0.5, 0, 'rtl'), 0);
eq('loopWidth NaN → 0', advanceOffset(10, 60, 0.5, NaN, 'rtl'), 0);
eq('negative dt ignored', advanceOffset(10, 60, -1, 1000, 'rtl'), 10);
{
  const o = advanceOffset(0, 240, 100, 333, 'ltr');
  assert(`big step stays in [0, loopWidth) (got ${o})`, o >= 0 && o < 333);
}

console.log('\n moveItem');
eq('down', moveItem(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c']);
eq('up', moveItem(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
eq('first up → unchanged', moveItem(['a', 'b'], 0, -1), ['a', 'b']);
eq('last down → unchanged', moveItem(['a', 'b'], 1, 1), ['a', 'b']);
eq('bad index → unchanged', moveItem(['a', 'b'], 5, 1), ['a', 'b']);
{
  const src = ['a', 'b'];
  moveItem(src, 0, 1);
  eq('does not mutate input', src, ['a', 'b']);
}

console.log('\n addSymbol');
{
  const base = [{ symbol: 'AAPL', label: 'AAPL' }];
  const ok = addSymbol(base, { symbol: ' msft ', label: '' });
  eq('adds normalised, blank label → symbol', ok, { list: [...base, { symbol: 'MSFT', label: 'MSFT' }] });
  eq('duplicate (case-insensitive)', addSymbol(base, { symbol: 'aapl', label: 'x' }).error, 'Already in the list');
  eq('invalid', addSymbol(base, { symbol: 'A B', label: '' }).error, 'Not a valid symbol');
  const full = Array.from({ length: MAX_TICKER_SYMBOLS }, (_, i) => ({ symbol: `S${i}`, label: `S${i}` }));
  const r = addSymbol(full, { symbol: 'NEW', label: '' });
  assert('full list → error', !!r.error && r.list.length === MAX_TICKER_SYMBOLS);
  eq('input not mutated', base.length, 1);
}

console.log('\n sanitizeTickerSymbols');
eq('missing → defaults', sanitizeTickerSymbols(undefined), DEFAULT_TICKER_SYMBOLS.map((s) => ({ ...s })));
eq('not an array → defaults', sanitizeTickerSymbols('AAPL').length, 14);
eq('empty array stays empty (user removed all)', sanitizeTickerSymbols([]), []);
eq('junk dropped, dupes dropped, normalised', sanitizeTickerSymbols([
  null, 42, 'AAPL', { symbol: 'aapl', label: 'Apple' }, { symbol: 'AAPL', label: 'dup' },
  { symbol: 'bad sym', label: 'x' }, { symbol: 'MSFT' }, { label: 'no symbol' }, { symbol: 'NVDA', label: 7 },
]), [
  { symbol: 'AAPL', label: 'Apple' }, { symbol: 'MSFT', label: 'MSFT' }, { symbol: 'NVDA', label: 'NVDA' },
]);
eq('capped at MAX_TICKER_SYMBOLS',
  sanitizeTickerSymbols(Array.from({ length: 50 }, (_, i) => ({ symbol: `S${i}`, label: '' }))).length, MAX_TICKER_SYMBOLS);

console.log('\n style.css mirrors the constants');
{
  const css = fs.readFileSync('src/style.css', 'utf8');
  const rootRule = css.match(/:root\s*\{[^}]*\}/)?.[0] ?? '';
  assert('--ticker-h defaults to 0px (ticker off = old layout)', /--ticker-h:\s*0px/.test(rootRule));
  const bar = css.match(/\.stock-ticker\s*\{[^}]*\}/)?.[0] ?? '';
  const h = Number(bar.match(/[^-]height:\s*(\d+)px/)?.[1]);
  eq('.stock-ticker height = TICKER_HEIGHT_PX', h, TICKER_HEIGHT_PX);
  assert('.stock-ticker ignores pointer events', /pointer-events:\s*none/.test(bar));
  const callout = css.match(/\.callout\s*\{[^}]*\}/)?.[0] ?? '';
  assert('callout sits below the ticker', /top:\s*calc\(var\(--ticker-h\)\s*\+\s*20px\)/.test(callout));
  const tl = css.match(/\.brand-logo\.corner-top-left\s*\{[^}]*\}/)?.[0] ?? '';
  assert('top-left logo sits below the ticker', /top:\s*calc\(var\(--ticker-h\)\s*\+\s*28px\)/.test(tl));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
