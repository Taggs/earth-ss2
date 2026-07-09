// End-to-end composition test: bundled metadata + live World Bank API.
// Proves the real getCountryData() path (minus Tauri IPC) populates stats for the
// known-good countries. Requires network access to api.worldbank.org.
//
// Run with: node tests/country-composition.test.mjs

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseWorldBankIndicator, computeGdpPerCapita } from '../src/countryLogic.ts';

const here = dirname(fileURLToPath(import.meta.url));
const metaPath = join(here, '..', 'data', 'static', 'countries-meta.json');

const COUNTRIES = ['US', 'GB', 'JP', 'BR', 'IN', 'CN', 'DE', 'FR', 'AU', 'CA'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchIndicator(iso3, indicator, attempt = 0) {
  const url = `https://api.worldbank.org/v2/country/${iso3}/indicator/${indicator}?format=json&per_page=5&date=2019:2024`;
  const resp = await fetch(url);
  if (!resp.ok) {
    if (attempt < 3) { await sleep(500 * (attempt + 1)); return fetchIndicator(iso3, indicator, attempt + 1); }
    throw new Error(`World Bank ${indicator} ${iso3}: HTTP ${resp.status}`);
  }
  return parseWorldBankIndicator(await resp.json());
}

let failed = 0;
function check(name, cond, detail) {
  if (cond) { console.log(`  ✅ ${name}`); }
  else { console.log(`  ❌ ${name} — ${detail}`); failed++; }
}

const file = JSON.parse(await readFile(metaPath, 'utf8'));
const metaMap = file.countries;

console.log(`\nComposing bundled metadata + live World Bank for ${COUNTRIES.length} countries:\n`);

for (const iso2 of COUNTRIES) {
  const meta = metaMap[iso2];
  if (!meta) { check(iso2, false, 'missing from bundled metadata'); continue; }

  const [gdp, population] = await Promise.all([
    fetchIndicator(meta.iso3, 'NY.GDP.MKTP.CD'),
    fetchIndicator(meta.iso3, 'SP.POP.TOTL'),
  ]);
  const perCapita = computeGdpPerCapita(gdp, population);

  const ok =
    !!meta.name &&
    !!meta.capital &&
    Array.isArray(meta.languages) && meta.languages.length > 0 &&
    typeof meta.area === 'number' && meta.area > 0 &&
    typeof population === 'number' && population > 0 &&
    typeof gdp === 'number' && gdp > 0 &&
    typeof perCapita === 'number' && perCapita > 0;

  check(
    `${iso2} ${meta.name}`,
    ok,
    JSON.stringify({ capital: meta.capital, langs: meta.languages, area: meta.area, population, gdp, perCapita }),
  );
  if (ok) {
    console.log(`       capital=${meta.capital} pop=${population.toLocaleString()} gdp=$${(gdp / 1e12).toFixed(2)}T perCapita=$${Math.round(perCapita).toLocaleString()} area=${meta.area.toLocaleString()}km²`);
  }
}

console.log(`\n${COUNTRIES.length - failed}/${COUNTRIES.length} countries fully populated`);
process.exit(failed === 0 ? 0 : 1);
