// Vendor step: generate data/static/countries-meta.json from the upstream
// mledoze/countries dataset (the source REST Countries itself is built from).
//
// Usage:
//   node scripts/gen-countries-meta.mjs            # fetch upstream over the network
//   node scripts/gen-countries-meta.mjs ./countries.json   # transform a local copy
//
// Output is keyed by uppercase ISO2. Population is NOT present upstream, so it is
// intentionally omitted here and resolved at runtime from the World Bank API.
//
// Source:  https://github.com/mledoze/countries (countries.json)
// License: Open Database License (ODbL) v1.0 — see NOTICE.

import { writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC_URL = 'https://raw.githubusercontent.com/mledoze/countries/master/countries.json';
const SCHEMA_VERSION = 2;

const here = dirname(fileURLToPath(import.meta.url));
const outPath = join(here, '..', 'data', 'static', 'countries-meta.json');

async function loadSource(localArg) {
  if (localArg) {
    return JSON.parse(await readFile(localArg, 'utf8'));
  }
  const resp = await fetch(SRC_URL);
  if (!resp.ok) throw new Error(`Failed to fetch upstream: ${resp.status}`);
  return resp.json();
}

function transform(raw) {
  const countries = {};
  for (const c of raw) {
    const iso2 = c.cca2 ? c.cca2.toUpperCase() : '';
    if (!iso2) continue;
    countries[iso2] = {
      iso2,
      iso3: c.cca3 || '',
      name: c.name?.common || '',
      capital: Array.isArray(c.capital) ? (c.capital[0] || '') : '',
      languages: c.languages ? Object.values(c.languages) : [],
      currencies: c.currencies ? Object.keys(c.currencies) : [],
      // Upstream uses -1 as a "no data" sentinel (e.g. Svalbard). Treat any
      // non-positive area as missing rather than shipping a negative km².
      area: typeof c.area === 'number' && c.area > 0 ? c.area : null,
    };
  }
  return countries;
}

async function main() {
  const raw = await loadSource(process.argv[2]);
  const countries = transform(raw);
  const output = {
    _meta: {
      source: 'https://github.com/mledoze/countries',
      license: 'ODbL-1.0',
      attribution: 'Country metadata © mledoze/countries contributors, licensed under the Open Database License (ODbL) v1.0.',
      generated: new Date().toISOString(),
      schemaVersion: SCHEMA_VERSION,
      count: Object.keys(countries).length,
      note: 'Population is not part of the upstream dataset; it is fetched at runtime from the World Bank API (SP.POP.TOTL).',
    },
    countries,
  };
  await writeFile(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${output._meta.count} countries to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
