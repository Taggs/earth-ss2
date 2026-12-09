// Regression unit tests for the country-data defects (issues #2 and #3).
// Pure-function tests — no browser, no Tauri. Run with: node tests/regression.test.mjs
//
// These would have caught the original bugs:
//   - The deprecated REST Countries endpoint returning an OBJECT body (200) that
//     slipped past the array guard.
//   - selectCountry() falling back to the ISO2 code as the display name.

import {
  parseWorldBankIndicator,
  resolveCountryName,
  flagUrlForIso2,
  computeGdpPerCapita,
  escapeHtml,
  isSafeExternalUrl,
  formatNumber,
  formatCurrency,
  composeCountryData,
  fillFromSnapshot,
  mergeStaleStats,
  snapshotGeneratedMs,
} from '../src/countryLogic.ts';

let passed = 0;
let failed = 0;

function assert(name, cond) {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; }
  else { console.log(`  ❌ FAIL  ${name}`); failed++; }
}
function eq(name, actual, expected) {
  assert(`${name} (got ${JSON.stringify(actual)})`, actual === expected);
}

console.log('\ncomposeCountryData / fillFromSnapshot — slow World Bank must not blank the callout');
{
  const meta = { iso2: 'BF', iso3: 'BFA', name: 'Burkina Faso', capital: 'Ouagadougou', languages: ['French'], area: 272967 };
  const snap = { population: 24_000_000, populationYear: 2025, gdp: 27_000_000_000, gdpYear: 2025 };

  const instant = composeCountryData('BF', meta, snap);
  eq('instant: capital from bundled meta', instant.capital, 'Ouagadougou');
  eq('instant: population from snapshot', instant.population, 24_000_000);
  eq('instant: gdp from snapshot', instant.gdp, 27_000_000_000);

  const timedOut = composeCountryData('BF', meta, snap, { population: undefined, gdp: undefined });
  eq('live timed out: snapshot population kept', timedOut.population, 24_000_000);

  const live = composeCountryData('BF', meta, snap, { population: 24_100_000, gdp: undefined });
  eq('live wins where present', live.population, 24_100_000);
  eq('snapshot fills the live gap', live.gdp, 27_000_000_000);

  const noSnap = composeCountryData('XK', { iso2: 'XK', iso3: 'XKX', name: 'Kosovo' }, undefined);
  eq('no snapshot entry -> undefined (renders N/A)', noSnap.population, undefined);

  const oldCacheEntry = { name: 'Burkina Faso', iso2: 'BF', iso3: 'BFA', capital: 'Ouagadougou' };
  eq('stale cache entry without stats is filled', fillFromSnapshot(oldCacheEntry, snap).population, 24_000_000);
  eq('cached live value is not overwritten', fillFromSnapshot({ ...oldCacheEntry, gdp: 1 }, snap).gdp, 1);
}

console.log('\nmergeStaleStats — offline: live > expired cache newer than snapshot > snapshot (issue #7)');
{
  const meta = { iso2: 'BF', iso3: 'BFA', name: 'Burkina Faso' };
  const snap = { population: 24_000_000, gdp: 27_000_000_000 };
  const GEN = '2026-11-03';
  const ts = (iso) => Date.parse(iso) / 1000;
  const newer = { data: { population: 25_000_000, gdp: 28_000_000_000 }, cached_at: ts('2026-12-01T00:00:00Z') };
  const older = { data: { population: 23_000_000, gdp: 26_000_000_000 }, cached_at: ts('2026-10-01T00:00:00Z') };
  const sameDay = { data: { population: 1, gdp: 1 }, cached_at: ts('2026-11-03T12:00:00Z') };
  const compose = (live, stale) => composeCountryData('BF', meta, snap, mergeStaleStats(live, stale, GEN));

  const offNewer = compose({}, newer);
  eq('offline, stale newer than snapshot: cached population', offNewer.population, 25_000_000);
  eq('offline, stale newer than snapshot: cached gdp', offNewer.gdp, 28_000_000_000);
  const offOlder = compose({}, older);
  eq('offline, stale older than snapshot: snapshot population', offOlder.population, 24_000_000);
  eq('offline, stale older than snapshot: snapshot gdp', offOlder.gdp, 27_000_000_000);
  eq('cached same day as date-only snapshot: snapshot wins', compose({}, sameDay).population, 24_000_000);
  eq('no stale entry: snapshot', compose({}, null).population, 24_000_000);
  eq('unknown snapshot date: stale ignored',
    composeCountryData('BF', meta, snap, mergeStaleStats({}, newer, undefined)).population, 24_000_000);

  const partial = compose({ population: 24_500_000 }, newer);
  eq('live figure wins over stale', partial.population, 24_500_000);
  eq('stale fills the live gap', partial.gdp, 28_000_000_000);
  const full = compose({ population: 1_000, gdp: 2_000 }, newer);
  eq('complete live result: stale never preferred (population)', full.population, 1_000);
  eq('complete live result: stale never preferred (gdp)', full.gdp, 2_000);

  const staleMissingGdp = compose({}, { data: { population: 25_000_000, gdp: null }, cached_at: newer.cached_at });
  eq('stale entry missing gdp: snapshot fills it', staleMissingGdp.gdp, 27_000_000_000);

  eq('date-only snapshot -> end of that UTC day',
    snapshotGeneratedMs('2026-11-03'), Date.parse('2026-11-04T00:00:00Z') - 1);
  assert('unparseable snapshot date -> NaN', Number.isNaN(snapshotGeneratedMs('nope')));
}

console.log('\nformatNumber / formatCurrency — callout display values');
{
  eq('small float rounded (GDP per capita)', formatCurrency(982.4931004284256), '$982');
  eq('thousands', formatNumber(273_000), '273.0K');
  eq('billions', formatCurrency(23.1e9), '$23.1B');
  eq('null area -> N/A (not "null")', formatNumber(null), 'N/A');
  eq('undefined -> N/A', formatCurrency(undefined), 'N/A');
  eq('NaN -> N/A', formatNumber(NaN), 'N/A');
}

console.log('\nescapeHtml / isSafeExternalUrl — untrusted news content (XSS guard)');
{
  eq('tag neutralised', escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  eq('attribute breakout neutralised', escapeHtml('x" onclick="y'), 'x&quot; onclick=&quot;y');
  eq('single quote escaped', escapeHtml("it's"), 'it&#39;s');
  eq('ampersand escaped first', escapeHtml('&lt;'), '&amp;lt;');
  eq('undefined -> empty', escapeHtml(undefined), '');
  assert('https allowed', isSafeExternalUrl('https://bbc.co.uk/news/1'));
  assert('http allowed', isSafeExternalUrl('http://example.com'));
  assert('javascript: rejected', !isSafeExternalUrl('javascript:alert(1)'));
  assert('file: rejected', !isSafeExternalUrl('file:///C:/Windows/System32/calc.exe'));
  assert('relative rejected', !isSafeExternalUrl('/news/1'));
  assert('empty rejected', !isSafeExternalUrl(''));
}

console.log('\nparseWorldBankIndicator — response-shape guard');
{
  // Valid World Bank shape: [metadata, [dataPoints]]
  const wb = [
    { page: 1 },
    [{ value: 3056250648138.29, date: '2023' }],
  ];
  eq('extracts most recent numeric value', parseWorldBankIndicator(wb), 3056250648138);

  // Skips leading null values, takes first non-null
  const wbGaps = [{}, [{ value: null, date: '2024' }, { value: 100.4, date: '2023' }]];
  eq('skips null datapoints', parseWorldBankIndicator(wbGaps), 100);

  // The exact deprecated-API body that broke REST Countries (object, not array)
  const deprecated = { success: false, data: null, errors: [{ message: 'deprecated' }] };
  eq('rejects deprecated object body (no throw, undefined)', parseWorldBankIndicator(deprecated), undefined);

  // Other malformed shapes
  eq('rejects null', parseWorldBankIndicator(null), undefined);
  eq('rejects empty array', parseWorldBankIndicator([]), undefined);
  eq('rejects metadata-only', parseWorldBankIndicator([{ page: 1 }]), undefined);
  eq('rejects empty datapoints', parseWorldBankIndicator([{}, []]), undefined);
}

console.log('\nresolveCountryName — header never shows an ISO2 code as the name');
{
  eq('prefers fetched name', resolveCountryName('France', 'France (geo)', 'FR'), 'France');
  eq('falls back to GeoJSON name, not the code', resolveCountryName(null, 'France', 'FR'), 'France');
  eq('empty fetched falls back to geo', resolveCountryName('', 'Japan', 'JP'), 'Japan');
  eq('whitespace fetched falls back to geo', resolveCountryName('  ', 'Japan', 'JP'), 'Japan');
  // Only uses the code as a genuine last resort
  eq('last resort is the code', resolveCountryName(null, null, 'ZZ'), 'ZZ');
  // The #2 regression guard: a resolvable name must never be downgraded to the code
  assert('never returns the code when a name is known',
    resolveCountryName(null, 'Brazil', 'BR') !== 'BR');
}

console.log('\nflagUrlForIso2 — derivable from the code alone');
{
  eq('lowercases the code', flagUrlForIso2('FR'), 'https://flagcdn.com/fr.svg');
  eq('already-lowercase code', flagUrlForIso2('us'), 'https://flagcdn.com/us.svg');
}

console.log('\ncomputeGdpPerCapita — guards missing/zero population');
{
  eq('computes ratio', computeGdpPerCapita(1000, 10), 100);
  eq('undefined gdp -> undefined', computeGdpPerCapita(undefined, 10), undefined);
  eq('zero population -> undefined', computeGdpPerCapita(1000, 0), undefined);
  eq('undefined population -> undefined', computeGdpPerCapita(1000, undefined), undefined);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
