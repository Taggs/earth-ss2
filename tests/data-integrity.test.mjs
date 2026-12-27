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
const extended = read('data/static/cities-extended.json');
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

console.log('\ncities-extended.json (GeoNames, shown in addition to cities.json) is well-formed');
{
  const KEYS = 'name,lat,lon,capital,iso2,pop';
  const names = (rows) => rows.slice(0, 10).map(c => `${c.name}/${c.iso2}`).join(', ');
  const bad = extended.filter(c =>
    Object.keys(c).join() !== KEYS ||
    typeof c.name !== 'string' || !c.name.trim() || typeof c.capital !== 'boolean' ||
    !Number.isFinite(c.lat) || Math.abs(c.lat) > 90 ||
    !Number.isFinite(c.lon) || Math.abs(c.lon) > 180 ||
    !Number.isInteger(c.pop) || c.pop <= 0);
  ok('every row has the cities.json schema, types and coordinate ranges', bad.length === 0, `(bad: ${names(bad)})`);
  ok('holds between 2,000 and 6,000 cities', extended.length >= 2000 && extended.length <= 6000, `(got ${extended.length})`);
  const small = extended.filter(c => !c.capital && c.pop < 100_000);
  ok('every city is a capital or has 100k+ people', small.length === 0, `(small: ${names(small)})`);
  const unknown = extended.filter(c => !Object.hasOwn(meta.countries, c.iso2));
  ok('every iso2 is in countries-meta.json', unknown.length === 0, `(unknown: ${names(unknown)})`);

  // name,iso2 is a weather cache key, so it must be unique across both files.
  const seen = new Set();
  const dupes = [...cities, ...extended].filter(c => {
    const key = `${c.name},${c.iso2}`;
    return seen.has(key) || !seen.add(key);
  });
  ok('no duplicate name,iso2 within or across the two city files', dupes.length === 0, `(dupes: ${names(dupes)})`);
}

console.log('\nevery extended city is inside or near its country (catches swapped lat/lon)');
{
  // The 50m coastline is simplified, so ports fall just outside it. The worst case is
  // 7 km (Taipa, Macau); 10 km leaves a little room for a GeoNames refresh.
  const TOLERANCE_KM = 10;
  // Territories with no feature of their own, and the country whose feature includes them.
  const DRAWN_UNDER = { BQ: 'NL', CC: 'AU', CX: 'AU', GF: 'FR', GP: 'FR', MQ: 'FR', RE: 'FR', SJ: 'NO', YT: 'FR' };
  // Not in the 50m data at all.
  const NOT_DRAWN = ['GI'];
  // Cities whose GeoNames country differs from the Natural Earth feature they lie in.
  const DRAWN_ELSEWHERE = {
    'Hargeysa,SO': 'Somaliland', 'Berbera,SO': 'Somaliland', 'Borama,SO': 'Somaliland', 'Ruqi,SO': 'Somaliland',
    'Sevastopol,UA': 'Russia', 'Simferopol,UA': 'Russia', 'Kerch,UA': 'Russia', 'Yevpatoriya,UA': 'Russia',
    'Laayoune,EH': 'Morocco', 'Dakhla,EH': 'Morocco',
  };
  // The country has a polygon, but this small island is left out of it.
  const ISLAND_NOT_DRAWN = ['Adamstown,PN', 'Cockburn Town,TC'];

  const polygons = new Map(); // iso2 or feature NAME → [[ring, ...], ...]
  for (const f of geo.features) {
    const { type, coordinates } = f.geometry;
    for (const key of [resolveIso(f.properties), f.properties.NAME]) {
      polygons.set(key, [...(polygons.get(key) ?? []), ...(type === 'Polygon' ? [coordinates] : coordinates)]);
    }
  }

  const inRing = (lon, lat, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  // Flat-earth distance to a border segment: exact enough over a few tens of km.
  const kmToRing = (lon, lat, ring) => {
    const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57;
    let best = Infinity;
    for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - lon) * kx, ay = (ring[i - 1][1] - lat) * ky;
      const dx = (ring[i][0] - lon) * kx - ax, dy = (ring[i][1] - lat) * ky - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return best;
  };
  const kmOutside = (c, key) => {
    const polys = polygons.get(key);
    const inside = ([outer, ...holes]) => inRing(c.lon, c.lat, outer) && !holes.some(h => inRing(c.lon, c.lat, h));
    return polys.some(inside) ? 0 : Math.min(...polys.flat().map(r => kmToRing(c.lon, c.lat, r)));
  };

  const without = [...new Set(extended.map(c => c.iso2))].filter(i => !polygons.has(i)).sort();
  const listed = [...Object.keys(DRAWN_UNDER), ...NOT_DRAWN].sort();
  ok('only the listed territories lack a polygon', without.join() === listed.join(), `(got: ${without.join(', ')})`);

  const id = (c) => `${c.name},${c.iso2}`;
  const far = extended
    .filter(c => !NOT_DRAWN.includes(c.iso2) && !ISLAND_NOT_DRAWN.includes(id(c)))
    .map(c => ({ c, km: kmOutside(c, DRAWN_ELSEWHERE[id(c)] ?? DRAWN_UNDER[c.iso2] ?? c.iso2) }))
    .filter(({ km }) => !(km <= TOLERANCE_KM));
  ok(`every city is within ${TOLERANCE_KM} km of its country's polygon`, far.length === 0,
     `(${far.length} far: ${far.slice(0, 10).map(({ c, km }) => `${id(c)} ${Math.round(km)} km`).join('; ')})`);

  const byId = new Map(extended.map(c => [id(c), c]));
  const stale = [...Object.keys(DRAWN_ELSEWHERE), ...ISLAND_NOT_DRAWN]
    .filter(k => !byId.has(k) || kmOutside(byId.get(k), byId.get(k).iso2) <= TOLERANCE_KM);
  ok('every listed exception is still needed', stale.length === 0, `(stale: ${stale.join('; ')})`);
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

console.log('\nworldbank-snapshot.json is a usable population/GDP baseline');
{
  const snap = read('data/static/worldbank-snapshot.json');
  const entries = Object.entries(snap.countries ?? {});
  ok('has { _meta, countries } with a CC BY 4.0 licence note', !!snap._meta && /CC BY 4\.0/.test(snap._meta.license));
  ok('covers at least 200 countries', entries.length >= 200, `(got ${entries.length})`);
  const unknown = entries.filter(([iso2]) => !meta.countries[iso2]).map(([k]) => k);
  ok('every key is an ISO2 present in countries-meta.json', unknown.length === 0, `(unknown: ${unknown.join(', ')})`);
  const badNums = entries.filter(([, v]) =>
    (v.population !== undefined && !(Number.isInteger(v.population) && v.population > 0)) ||
    (v.gdp !== undefined && !(Number.isInteger(v.gdp) && v.gdp > 0)));
  ok('population/GDP are positive integers', badNums.length === 0, `(bad: ${badNums.map(([k]) => k).join(', ')})`);
  ok('major countries present (US, CN, IN, BR, DE)', ['US', 'CN', 'IN', 'BR', 'DE'].every(k => snap.countries[k]?.population && snap.countries[k]?.gdp));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
