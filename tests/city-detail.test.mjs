// Zoomed-in city detail (issue #20): threshold, label sizes, priority, badges.
import {
  CITY_DETAIL_ZOOM, badgeTemperature, byCityPriority, cityDetailActive, detailLabelScale,
  detailMarkerScale, fits, weatherGlyph,
} from '../src/cityDetailLogic.ts';
import { CITY_TEXT_RATIO, COUNTRY_FONT_PX, apparentTextSize, cappedCityScale, cityFontPx } from '../src/labelScale.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { console.log(`  ✅ PASS  ${name}`); pass++; }
  else { console.log(`  ❌ FAIL  ${name} ${extra}`); fail++; }
};

ok('default zoom has no detail', !cityDetailActive(3, false) && !cityDetailActive(3, true));
ok('on at the threshold', cityDetailActive(CITY_DETAIL_ZOOM, false));
ok('no flicker just outside it', cityDetailActive(2.08, true) && !cityDetailActive(2.08, false));

const zoomFactor = d => Math.min(2.2, Math.max(0.4, 1.25 * (d / 3))); // Globe.zoomScaleFactor
const ZOOMS = [1.1, 1.2, 1.35, 1.5, 1.8, 2.05];
let ordered = true;
for (const country of [0.25, 0.5, 1, 1.56]) for (const capital of [true, false]) for (const raw of [0.45, 0.68]) for (const d of ZOOMS) {
  const s = detailLabelScale(raw, cappedCityScale(Infinity, capital, country), zoomFactor(d), d);
  if (apparentTextSize(cityFontPx(capital), s) > CITY_TEXT_RATIO * apparentTextSize(COUNTRY_FONT_PX, country * zoomFactor(d)) + 1e-9) ordered = false;
}
ok('a city label stays smaller than its country label at every zoom', ordered);
// Text height on a 1080px-high screen, 45° camera, facing the city.
const px = d => 15 * detailLabelScale(0.45, Infinity, zoomFactor(d), d) * (0.0625 / 64) / (2 * Math.tan(Math.PI / 8) * (d - 1.015)) * 1080;
ok('labels stay readable, never huge', ZOOMS.every(d => px(d) > 10 && px(d) < 30), ZOOMS.map(d => px(d).toFixed(1)).join(' '));
ok('dots shrink up close', detailMarkerScale(2.05) === 1 && detailMarkerScale(1.2) < 0.3 && detailMarkerScale(1.02) > 0);

const order = [{ n: 'a', capital: false, pop: 9 }, { n: 'b', capital: true, pop: 1 }, { n: 'c', capital: false, pop: 10 }].sort(byCityPriority);
ok('capitals first, then population', order.map(c => c.n).join('') === 'bca');
const box = (x, y) => ({ x, y, hw: 0.1, hh: 0.05 });
ok('overlapping label refused', !fits(box(0.1, 0), [box(0, 0)]) && fits(box(0.3, 0), [box(0, 0)]) && fits(box(0.1, 0.2), [box(0, 0)]));

ok('icon codes', ['01d', '01n', '02d', '03d', '04n', '09d', '10n', '11d', '13d', '50n'].map(weatherGlyph).join() ===
  'sun,moon,partly,cloud,cloud,rain,rain,storm,snow,mist');
ok('unknown icon → no badge', weatherGlyph('99d') === null && weatherGlyph('') === null);
ok('°F and °C, rounded, no -0', badgeTemperature(68, 'C') === '20°' && badgeTemperature(68.4, 'F') === '68°' && badgeTemperature(31.5, 'C') === '0°');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
