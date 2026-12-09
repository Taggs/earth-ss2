// Unit tests for the cloud overlay's pure logic (src/cloudLogic.ts, issue #5).
// Run with: node tests/clouds.test.mjs
import {
  mercatorV,
  shouldRefreshClouds,
  normalizeCloudOpacity,
  cloudsWanted,
  CLOUD_TTL_MS,
  MERCATOR_MAX_LAT,
  DEFAULT_CLOUD_OPACITY,
} from '../src/cloudLogic.ts';
import fs from 'node:fs';

let passed = 0;
let failed = 0;
function assert(name, cond) {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; }
  else { console.log(`  ❌ FAIL  ${name}`); failed++; }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

console.log('\nmercatorV');
assert('equator → 0.5', near(mercatorV(0), 0.5));
assert('MERCATOR_MAX_LAT ≈ 85.0511°', near(MERCATOR_MAX_LAT, 85.0511, 1e-4));
assert('+85.0511° → 0 (top/north edge)', near(mercatorV(85.0511), 0, 1e-4));
assert('-85.0511° → 1 (bottom/south edge)', near(mercatorV(-85.0511), 1, 1e-4));
assert('beyond +85.05° clamps to 0', near(mercatorV(89.9), 0, 1e-9) && near(mercatorV(90), 0, 1e-9));
assert('beyond -85.05° clamps to 1', near(mercatorV(-89.9), 1, 1e-9) && near(mercatorV(-90), 1, 1e-9));
assert('symmetric about the equator', near(mercatorV(40) + mercatorV(-40), 1));
let mono = true;
for (let lat = -85; lat < 85; lat += 0.5) if (!(mercatorV(lat + 0.5) < mercatorV(lat))) mono = false;
assert('strictly decreasing with latitude (north is up)', mono);
// Tile-row boundaries at z=2 (4 rows): row 1/2 boundary is the equator, 0/1 is ~66.51°N.
assert('z=2 row boundary 0.25 ≈ 66.513°N', near(mercatorV(66.51326), 0.25, 1e-5));
// Reprojection is not linear: 60°N is at v≈0.2904, not the equirectangular 1/6.
assert('60°N → v ≈ 0.2904 (not equirectangular 0.1667)', near(mercatorV(60), 0.5 - Math.log(Math.tan(Math.PI * 75 / 180)) / (2 * Math.PI)) && near(mercatorV(60), 0.29040, 1e-4));

console.log('\nshouldRefreshClouds');
const now = Date.UTC(2026, 11, 9, 12);
assert('TTL is 3 hours', CLOUD_TTL_MS === 3 * 3600 * 1000);
assert('no cache → refresh', shouldRefreshClouds(null, now) && shouldRefreshClouds(undefined, now));
assert('NaN → refresh', shouldRefreshClouds(NaN, now));
assert('just fetched → keep', !shouldRefreshClouds(now, now));
assert('1 ms before TTL → keep', !shouldRefreshClouds(now - CLOUD_TTL_MS + 1, now));
assert('exactly TTL old → refresh', shouldRefreshClouds(now - CLOUD_TTL_MS, now));
assert('day old → refresh', shouldRefreshClouds(now - 24 * 3600 * 1000, now));
assert('future timestamp (clock skew) → refresh', shouldRefreshClouds(now + 60_000, now));
assert('custom TTL honoured', !shouldRefreshClouds(now - 30 * 60_000, now, 3600_000) &&
  shouldRefreshClouds(now - 61 * 60_000, now, 3600_000));

console.log('\nnormalizeCloudOpacity / cloudsWanted');
assert('default is 60', DEFAULT_CLOUD_OPACITY === 60 && normalizeCloudOpacity(undefined) === 60);
assert('clamps to 0–100', normalizeCloudOpacity(-5) === 0 && normalizeCloudOpacity(250) === 100);
assert('accepts slider strings', normalizeCloudOpacity('35') === 35);
assert('0 stays 0 (invisible)', normalizeCloudOpacity(0) === 0);
assert('needs weather + clouds + key', cloudsWanted({ weatherEnabled: true, cloudsEnabled: true, hasKey: true }));
assert('no key → no clouds', !cloudsWanted({ weatherEnabled: true, cloudsEnabled: true, hasKey: false }));
assert('weather off → no clouds', !cloudsWanted({ weatherEnabled: false, cloudsEnabled: true, hasKey: true }));
assert('clouds off → no clouds', !cloudsWanted({ weatherEnabled: true, cloudsEnabled: false, hasKey: true }));

console.log('\nshader stays in sync with mercatorV');
const globeSrc = fs.readFileSync(new URL('../src/globe.ts', import.meta.url), 'utf8');
assert('globe.ts shader uses the same Mercator formula', /0\.5\s*-\s*log\(tan\(PI\s*\/\s*4\.0\s*\+\s*lat\s*\/\s*2\.0\)\)\s*\/\s*\(2\.0\s*\*\s*PI\)/.test(globeSrc));
assert('globe.ts shader cuts alpha beyond the Mercator limit', /85\.05/.test(globeSrc));

console.log(`\n${passed} passed / ${failed} failed`);
process.exit(failed ? 1 : 0);
