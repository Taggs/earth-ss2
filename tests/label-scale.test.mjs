// Country labels must render larger than city labels at EVERY zoom level.
//
// Both label types are world-space planes of identical size, textured with text at
// different pixel sizes, so apparent size = fontPx * meshScale. Both are scaled by
// the same zoom factor, so if the ordering holds at one zoom it holds at all of
// them — the tests below assert both the invariant and that shared-factor property.
//
// Without the cap, city-states invert: Singapore's country label sits at the
// minimum geoScale while its capital renders more than twice as large.
import {
  cappedCityScale, apparentTextSize, cityFontPx, COUNTRY_FONT_PX, CITY_TEXT_RATIO,
} from '../src/labelScale.ts';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { console.log(`  ✅ PASS  ${name}`); pass++; }
  else { console.log(`  ❌ FAIL  ${name} ${extra}`); fail++; }
};

// Mirrors Globe.computeGeographicLabelScale / computeCityLabelScale
const geoScale = (norm) => (0.25 + 0.75 * norm) * (1 + 0.25 * norm);
const rawCityScale = (pop, isCapital) => {
  const n = Math.min(1, Math.log(Math.max(pop, 50000)) / Math.log(20_000_000));
  return (isCapital ? 0.35 + 0.55 * n : 0.22 + 0.38 * n) * 0.75;
};
// Mirrors Globe.zoomScaleFactor
const zoomFactor = (d) => Math.min(2.2, Math.max(0.4, 1.25 * (d / 3)));

const COUNTRY_EXTENTS = [0, 0.05, 0.25, 0.5, 0.8, 1];         // micro-state -> continental
const CITY_POPS = [50_000, 900_000, 5_000_000, 21_000_000, 40_000_000];
const ZOOMS = [1.1, 1.5, 2.2, 3, 4, 5];

console.log('\ncountry label is larger than every city label inside it, at every zoom');
for (const ext of COUNTRY_EXTENTS) {
  const cScale = geoScale(ext);
  const countrySize = apparentTextSize(COUNTRY_FONT_PX, cScale);
  for (const pop of CITY_POPS) {
    for (const isCapital of [true, false]) {
      for (const d of ZOOMS) {
        const f = zoomFactor(d);
        const city = cappedCityScale(rawCityScale(pop, isCapital), isCapital, cScale);
        const citySize = apparentTextSize(cityFontPx(isCapital), city);
        if (!(citySize * f < countrySize * f)) {
          ok(`extent=${ext} pop=${pop} capital=${isCapital} d=${d}`, false,
             `(city ${(citySize * f).toFixed(2)} >= country ${(countrySize * f).toFixed(2)})`);
        }
      }
    }
  }
}
ok('all extent x pop x capital x zoom combinations hold', fail === 0);

console.log('\nthe cap is what makes it hold (city-state regression)');
{
  const singapore = geoScale(0);                       // micro-state
  const raw = rawCityScale(6_000_000, true);           // its capital
  const uncapped = apparentTextSize(cityFontPx(true), raw);
  const capped = apparentTextSize(cityFontPx(true), cappedCityScale(raw, true, singapore));
  const country = apparentTextSize(COUNTRY_FONT_PX, singapore);
  ok('uncapped city label WOULD exceed its country (proves the test bites)',
     uncapped > country, `(city ${uncapped.toFixed(2)} vs country ${country.toFixed(2)})`);
  ok('capped city label does not', capped < country,
     `(city ${capped.toFixed(2)} vs country ${country.toFixed(2)})`);
  ok('capped exactly at the ratio', Math.abs(capped - CITY_TEXT_RATIO * country) < 1e-9);
}

console.log('\nthe cap only binds when it must — large countries keep natural city sizes');
{
  const big = geoScale(1);
  const raw = rawCityScale(900_000, false);
  ok('non-capital in a continental country is unchanged',
     cappedCityScale(raw, false, big) === raw);
}

console.log('\nzoom factor grows with distance (labels do not shrink when zoomed out)');
{
  const f = ZOOMS.map(zoomFactor);
  ok('monotonically increasing', f.every((v, i) => i === 0 || v >= f[i - 1]), `(${f.map(v => v.toFixed(2))})`);
  ok('zoomed out is larger than default', zoomFactor(5) > zoomFactor(3));
  ok('zoomed in is smaller than default', zoomFactor(1.1) < zoomFactor(3));
}

console.log('\nunknown country (no label) leaves the city scale untouched');
ok('undefined countryScale is a no-op', cappedCityScale(0.42, true, undefined) === 0.42);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
