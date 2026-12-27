// Vendor step: generate data/static/cities-extended.json from GeoNames cities15000.
//
// Usage:
//   node scripts/gen-cities-extended.mjs                      # download upstream
//   node scripts/gen-cities-extended.mjs ./cities15000.txt    # transform a local copy (.txt or .zip)
//
// The extended set is shown IN ADDITION to data/static/cities.json, so any place already
// in that file is left out here. Between them the two files hold every city with a
// population >= 100,000 and every capital, minus the exclusions below.
//
// Source:  https://download.geonames.org/export/dump/cities15000.zip
// License: CC BY 4.0 — see NOTICE.

import { writeFile, readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC_URL = 'https://download.geonames.org/export/dump/cities15000.zip';
const ENTRY = 'cities15000.txt';
const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024; // the real file is ~9 MB
const MIN_POPULATION = 100_000;

// Feature codes that name a populated place in its own right. Left out: PPLX (section of a
// city), PPLL (locality), PPLS (group of places), PPLF/PPLR (farm / religious community),
// PPLH/PPLCH (historical), PPLQ (abandoned), PPLW (destroyed), STLMT.
const CITY_CODES = new Set(['PPL', 'PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLA5', 'PPLC', 'PPLG']);

// Places GeoNames does not mark as the capital, but which are in practice.
const CAPITAL_IDS = new Map([['7266440', 'Brades: seat of government of Montserrat since Plymouth was abandoned']]);

// GeoNames IDs dropped by hand.
const EXCLUDE_IDS = new Map([
  ['1273294', 'Delhi: cities.json "New Delhi" (pop 30M) already stands for the whole city'],
  ['3578069', 'Plymouth, Montserrat: capital in name only, abandoned to the volcano in 1997'],
]);

// Paris arrondissements are listed twice, once as PPLX and once as PPL ("Paris 15 Vaugirard").
const isDistrictName = (name) => /^Paris \d+ /.test(name);

// How far a cities.json entry may be from the GeoNames point of the same city. Its
// coordinates are rounded to 0.1 degree, and some are further off (Chongqing: 38 km).
const SAME_NAME_KM = 45;
const ALT_NAME_KM = 25;

const here = dirname(fileURLToPath(import.meta.url));
const staticDir = join(here, '..', 'data', 'static');
const outPath = join(staticDir, 'cities-extended.json');

/** Extract one deflated or stored entry from a zip held in memory. */
function unzipEntry(zip, wanted) {
  const eocd = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (eocd < 0) throw new Error('Not a zip file');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt zip directory');
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const skip = nameLen + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    if (zip.toString('utf8', p + 46, p + 46 + nameLen) === wanted) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(start, start + size);
      if (method === 0) return body;
      if (method === 8) return inflateRawSync(body, { maxOutputLength: MAX_UNZIPPED_BYTES });
      throw new Error(`Unsupported zip method ${method}`);
    }
    p += 46 + skip;
  }
  throw new Error(`${wanted} not found in the zip`);
}

async function loadSource(localArg) {
  let bytes;
  if (localArg) {
    bytes = await readFile(localArg);
  } else {
    const resp = await fetch(SRC_URL);
    if (!resp.ok) throw new Error(`Failed to fetch upstream: ${resp.status}`);
    bytes = Buffer.from(await resp.arrayBuffer()); // in memory only, nothing left on disk
  }
  const isZip = bytes.subarray(0, 2).toString('latin1') === 'PK';
  return (isZip ? unzipEntry(bytes, ENTRY) : bytes).toString('utf8');
}

// Columns: https://download.geonames.org/export/dump/readme.txt
function parse(text) {
  return text.split(/\r?\n/).filter(Boolean).map((line, i) => {
    const f = line.split('\t');
    const row = {
      id: f[0], name: f[1]?.trim(), ascii: f[2], alt: (f[3] ?? '').split(','),
      lat: Number(f[4]), lon: Number(f[5]), code: f[7], iso2: f[8], pop: Number(f[14]),
    };
    if (f.length !== 19 || !row.name || /\p{Cc}/u.test(row.name) || !/^[A-Z]{2}$/.test(row.iso2) ||
        !(Math.abs(row.lat) <= 90) || !(Math.abs(row.lon) <= 180) || !(row.pop >= 0)) {
      throw new Error(`Unexpected GeoNames row at line ${i + 1}`);
    }
    return row;
  });
}

const fold = (s) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((a.lat - b.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((a.lon - b.lon) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * GeoNames rows that are the given cities.json city. The main name wins; alternate names
 * (Kyiv/Kiev, Bangalore/Bengaluru) are tried only when no main name matches, because
 * neighbours can list the big city as an alternate: Suleja has "Abuja".
 */
function findSamePlace(city, rows) {
  const name = fold(city.name);
  const within = (km) => rows.filter((r) => r.iso2 === city.iso2 && distanceKm(r, city) <= km);
  const direct = within(SAME_NAME_KM).filter((r) => fold(r.name) === name || fold(r.ascii) === name);
  if (direct.length) return direct;
  return within(ALT_NAME_KM)
    .filter((r) => r.alt.some((a) => fold(a) === name))
    .sort((a, b) => b.pop - a.pop)
    .slice(0, 1);
}

const isCapital = (r) => r.code === 'PPLC' || CAPITAL_IDS.has(r.id);
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // not locale-dependent
const round3 = (n) => Math.round(n * 1000) / 1000;

function transform(rows, baseCities, countries) {
  const alreadyShown = new Set();
  for (const city of baseCities) {
    const same = findSamePlace(city, rows);
    // Fail rather than ship the same city twice under two spellings.
    if (!same.length) throw new Error(`No GeoNames match for ${city.name}, ${city.iso2} in cities.json`);
    for (const r of same) {
      alreadyShown.add(r.id);
      if (fold(r.name) !== fold(city.name)) console.log(`  same place: ${city.name} = ${r.name} (${city.iso2})`);
    }
  }

  const dropped = { alreadyShown: [], byHand: [], unknownIso2: [], sameName: [] };
  // Compared without case, accents or spaces: GeoNames has some cities twice ("Kashan" and
  // "Kāshān"), and a lookup by name could not tell such pairs apart anyway.
  const pairKey = (c) => `${fold(c.name)},${c.iso2}`;
  const taken = new Set(baseCities.map(pairKey));
  const out = [];
  const wanted = rows
    .filter((r) => CITY_CODES.has(r.code) && (r.pop >= MIN_POPULATION || isCapital(r)))
    .sort((a, b) => b.pop - a.pop || compareText(a.name, b.name) || compareText(a.iso2, b.iso2) || a.id - b.id);

  for (const r of wanted) {
    const key = `${r.name},${r.iso2}`;
    if (alreadyShown.has(r.id)) dropped.alreadyShown.push(key);
    else if (EXCLUDE_IDS.has(r.id) || isDistrictName(r.name)) dropped.byHand.push(key);
    else if (!countries[r.iso2]) dropped.unknownIso2.push(key);
    // name,iso2 is a weather cache key. Rows are most populous first, so the biggest wins.
    else if (taken.has(pairKey(r))) dropped.sameName.push(`${key} (${r.pop})`);
    else {
      taken.add(pairKey(r));
      out.push({
        name: r.name, lat: round3(r.lat), lon: round3(r.lon),
        capital: isCapital(r), iso2: r.iso2, pop: r.pop,
      });
    }
  }
  return { out, dropped };
}

async function main() {
  const rows = parse(await loadSource(process.argv[2]));
  const readStatic = async (f) => JSON.parse(await readFile(join(staticDir, f), 'utf8'));
  const { countries } = await readStatic('countries-meta.json');
  const { out, dropped } = transform(rows, await readStatic('cities.json'), countries);

  await writeFile(outPath, `[\n${out.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`, 'utf8');
  for (const [why, list] of Object.entries(dropped)) {
    console.log(`Dropped, ${why}: ${list.length}${why === 'alreadyShown' ? '' : ` ${list.join('; ')}`}`);
  }
  console.log(`Wrote ${out.length} cities (${out.filter((c) => c.capital).length} capitals) to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
