// Data-integrity guards for the bundled static data.
//
// These exist because two real bugs hid here:
//   1. Natural Earth stores non-ISO codes for some features ("-99" for France /
//      Norway / Kosovo, "CN-TW" for Taiwan). Only "-99" was remapped, so Taipei
//      never resolved to Taiwan's country label and cappedCityScale silently did
//      nothing — Taipei's label rendered LARGER than "Taiwan".
//   2. cities.json listed Kinshasa twice, stacking a duplicate marker and label.
import fs from 'node:fs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { console.log(`  ✅ PASS  ${name}`); pass++; }
  else { console.log(`  ❌ FAIL  ${name} ${extra}`); fail++; }
};

const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const geo = read('data/static/countries.geojson');
const cities = read('data/static/cities.json');
const meta = read('data/static/countries-meta.json');

// Mirrors the ISO_A2 fallback in Globe.loadCountryBorders
const resolveIso = (props) => {
  const raw = String(props.ISO_A2);
  return /^[A-Z]{2}$/.test(raw) ? raw : (props.ISO_A2_EH ?? raw);
};

console.log('\nevery city resolves to a country label (else cappedCityScale is a silent no-op)');
{
  const isos = new Set(geo.features.map(f => resolveIso(f.properties)));
  const missing = [...new Set(cities.map(c => c.iso2))].filter(i => !isos.has(i));
  ok('no city has an unresolvable iso2', missing.length === 0, `(missing: ${missing.join(', ')})`);
  ok('Taiwan specifically resolves (regression: ISO_A2 is "CN-TW")', isos.has('TW'));
}

console.log('\ncities.json has no duplicate rows');
{
  const seen = new Map();
  const dupes = [];
  for (const c of cities) {
    const key = `${c.name},${c.iso2}`;
    if (seen.has(key)) dupes.push(key);
    seen.set(key, true);
  }
  ok('no duplicate name,iso2', dupes.length === 0, `(dupes: ${dupes.join(' | ')})`);
}

console.log('\ncities.json rows are well-formed');
{
  const bad = cities.filter(c =>
    !c.name || !/^[A-Z]{2}$/.test(c.iso2 ?? '') ||
    typeof c.lat !== 'number' || Math.abs(c.lat) > 90 ||
    typeof c.lon !== 'number' || Math.abs(c.lon) > 180 ||
    typeof c.pop !== 'number' || c.pop <= 0);
  ok('all rows have valid name/iso2/lat/lon/pop', bad.length === 0,
     `(bad: ${bad.map(c => c.name).join(', ')})`);
}

console.log('\ncountries-meta.json has no invalid sentinel areas');
{
  ok('file has the expected { _meta, countries } shape', !!meta.countries && !!meta._meta);
  const entries = Object.entries(meta.countries);
  const badArea = entries.filter(([, v]) =>
    v.area !== undefined && v.area !== null && v.area <= 0);
  ok('no area <= 0 (regression: Svalbard shipped area:-1)', badArea.length === 0,
     `(bad: ${badArea.map(([k, v]) => `${k}=${v.area}`).join(', ')})`);
  ok('every entry has a name and iso3', entries.every(([, v]) => v.name && v.iso3));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
