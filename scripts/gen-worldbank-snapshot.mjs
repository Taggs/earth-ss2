// Vendor step: generate data/static/worldbank-snapshot.json — the most recent
// population and GDP for every country, bundled so the callout shows real figures
// instantly and offline. The app still refreshes them live (with a timeout) in the
// background; this snapshot is the baseline.
//
// Why bundled: the World Bank API is erratic on CDN cache misses — individual
// per-country requests measured anywhere from 0.3s to >20s — and the callout used
// to wait on them. Two bulk requests here take ~0.1s each.
//
// Usage:   node scripts/gen-worldbank-snapshot.mjs
// Source:  World Bank Open Data API, https://data.worldbank.org
// License: CC BY 4.0 — see NOTICE.

import { writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const staticDir = join(here, '..', 'data', 'static');
const outPath = join(staticDir, 'worldbank-snapshot.json');

const INDICATORS = { population: 'SP.POP.TOTL', gdp: 'NY.GDP.MKTP.CD' };

async function fetchAll(indicator, attempt = 0) {
  // mrnev=1: most recent non-empty value per country, one request for all countries.
  const url = `https://api.worldbank.org/v2/country/all/indicator/${indicator}?format=json&per_page=20000&mrnev=1`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!resp.ok) {
    if (attempt < 3) return fetchAll(indicator, attempt + 1);
    throw new Error(`World Bank ${indicator}: HTTP ${resp.status}`);
  }
  const json = await resp.json();
  if (!Array.isArray(json) || !Array.isArray(json[1])) {
    throw new Error(`World Bank ${indicator}: unexpected response shape`);
  }
  return json[1];
}

const meta = JSON.parse(await readFile(join(staticDir, 'countries-meta.json'), 'utf8')).countries;
const iso3ToIso2 = new Map(Object.values(meta).filter(m => m.iso3).map(m => [m.iso3, m.iso2]));

const countries = {};
for (const [field, indicator] of Object.entries(INDICATORS)) {
  for (const row of await fetchAll(indicator)) {
    const iso2 = iso3ToIso2.get(row.countryiso3code); // skips regional aggregates (WLD, EUU, …)
    if (!iso2 || typeof row.value !== 'number') continue;
    countries[iso2] ??= {};
    countries[iso2][field] = Math.round(row.value);
    countries[iso2][`${field}Year`] = Number(row.date);
  }
}

const sorted = Object.fromEntries(Object.entries(countries).sort(([a], [b]) => a.localeCompare(b)));
const out = {
  _meta: {
    source: 'World Bank Open Data API (https://data.worldbank.org)',
    license: 'CC BY 4.0',
    indicators: INDICATORS,
    generated: new Date().toISOString().slice(0, 10),
    generator: 'scripts/gen-worldbank-snapshot.mjs',
  },
  countries: sorted,
};
await writeFile(outPath, JSON.stringify(out, null, 1) + '\n');
console.log(`Wrote ${Object.keys(sorted).length} countries to ${outPath}`);
