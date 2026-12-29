// Tropical storm markers (issue #32).
import fs from 'node:fs';
import {
  STORM_TTL_MS, msUntilRefresh, parseWindKmh, positionTime, stormGlyphSize, stormName, stormUrl,
} from '../src/stormLogic.ts';

let passed = 0, failed = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; } else { console.log(`  ❌ FAIL  ${name} ${extra}`); failed++; }
};
const real = JSON.parse(fs.readFileSync(new URL('./fixtures/gdacs-tc.json', import.meta.url))).features.map(f => f.properties);
ok('wind from real GDACS text', real.map(p => parseWindKmh(p.severitydata.severitytext)).join() === '120,157,243');
ok('no wind → null', parseWindKmh('') === null && parseWindKmh('Tropical Storm') === null && parseWindKmh('0 km/h') === null);
ok('names tidied', stormName('ZITA-26') === 'Zita' && stormName('IN-FA-26') === 'In-Fa');
ok('numbered system has no name', stormName('03-20262027-27') === 'Unnamed storm' && stormName('') === 'Unnamed storm');
ok('position time is read as UTC', positionTime('2026-12-25T06:00:00') === '25 Dec, 06:00 UTC', positionTime('2026-12-25T06:00:00'));
ok('unreadable time → null', positionTime('') === null && positionTime('soon') === null);
ok('link can only go to GDACS', new URL(stormUrl(1001357)).host === 'www.gdacs.org');

ok('first load straight away', msUntilRefresh(null, 5) === 0);
ok('at most one request an hour', msUntilRefresh(1000, 1000) === STORM_TTL_MS && msUntilRefresh(1000, 1000 + STORM_TTL_MS) === 0);
ok('clock set back does not block for long', msUntilRefresh(9e12, 1000) === 0);

const px = (alert, d, h = 1080) => stormGlyphSize(alert, d) / (2 * Math.tan(Math.PI / 8) * (d - 1.017)) * h;
for (const d of [1.2, 2, 3, 5]) {
  const [g, o, r] = ['Green', 'Orange', 'Red'].map(a => px(a, d));
  ok(`distance ${d}: bigger with alert level, always 25–50 px`, g < o && o < r && g > 25 && r < 50, `${g} ${o} ${r}`);
}
// A mid-size country's label plane is 0.25 × 0.7 wide, times the zoom factor (Globe.zoomScaleFactor).
ok('never wider than a country label', [1.1, 2, 3, 5].every(d => stormGlyphSize('Red', d) < 0.25 * 0.7 * Math.min(2.2, Math.max(0.4, 1.25 * d / 3))));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
