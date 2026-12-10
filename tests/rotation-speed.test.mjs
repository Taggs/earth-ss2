// Unit tests for rotation speed ↔ Settings controls (src/rotationSpeed.ts, issues #23 and #36).
// Run with: node tests/rotation-speed.test.mjs
import {
  REAL_EARTH_RAD_S,
  SIDEREAL_DAY_S,
  DEFAULT_ROTATION_RAD_S,
  DEFAULT_MULTIPLE,
  MAX_MULTIPLE,
  SLIDER_MAX,
  SLIDER_STEP,
  LOW_SPEED_WARNING,
  LEGACY_FPS,
  legacyPerFrameToRadPerSec,
  multipleToSpeed,
  speedToMultiple,
  parseMultiple,
  sliderPositionFor,
  showLowSpeedWarning,
  sliderTicks,
} from '../src/rotationSpeed.ts';
import fs from 'node:fs';

let passed = 0;
let failed = 0;
function assert(name, cond) {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; }
  else { console.log(`  ❌ FAIL  ${name}`); failed++; }
}
const eq = (name, actual, expected) =>
  assert(`${name} (got ${JSON.stringify(actual)})`, JSON.stringify(actual) === JSON.stringify(expected));
const near = (name, actual, expected, relTol = 1e-9) =>
  assert(`${name} (got ${actual})`, Math.abs(actual - expected) <= Math.abs(expected) * relTol);

console.log('\n Real Earth speed');
near('REAL_EARTH_RAD_S = 2π / sidereal day', REAL_EARTH_RAD_S, 7.2921159e-5, 1e-6);
near('one turn at ×1 takes a sidereal day (23 h 56 min)', (2 * Math.PI) / multipleToSpeed(1), SIDEREAL_DAY_S);
assert('×1 is exactly REAL_EARTH_RAD_S', multipleToSpeed(1) === REAL_EARTH_RAD_S);

console.log('\n Default (issue #36: ×300, because ×1 is too slow to see)');
eq('DEFAULT_MULTIPLE', DEFAULT_MULTIPLE, 300);
near('DEFAULT_ROTATION_RAD_S = 300 × real', DEFAULT_ROTATION_RAD_S, 300 * REAL_EARTH_RAD_S);
eq('default speed → 300 in the box', speedToMultiple(DEFAULT_ROTATION_RAD_S), 300);
eq('default speed → slider at 300', sliderPositionFor(300), 300);

console.log('\n Multiples ↔ rad/s');
eq('0 → stopped', multipleToSpeed(0), 0);
eq('speedToMultiple(0) = 0', speedToMultiple(0), 0);
eq('negative speed → 0', speedToMultiple(-1), 0);
eq('NaN speed → 0', speedToMultiple(NaN), 0);
let roundTrip = true;
for (let m = 0; m <= MAX_MULTIPLE; m += 7) if (speedToMultiple(multipleToSpeed(m)) !== m) roundTrip = false;
assert('every multiple 0..10000 round-trips through rad/s', roundTrip);
eq('above max clamps to 10000', speedToMultiple(multipleToSpeed(50000)), MAX_MULTIPLE);
eq('fractional speed rounds to nearest whole multiple', speedToMultiple(2.6 * REAL_EARTH_RAD_S), 3);
eq('the old ×823 default reads as 823', speedToMultiple(0.06), 823);

console.log('\n Number box parsing (integers 0..10000 only)');
eq('"300"', parseMultiple('300'), 300);
eq('" 42 " (whitespace ok)', parseMultiple(' 42 '), 42);
eq('"0"', parseMultiple('0'), 0);
eq('"10000"', parseMultiple('10000'), 10000);
eq('"10001" rejected', parseMultiple('10001'), null);
eq('"-5" rejected', parseMultiple('-5'), null);
eq('"2.5" rejected', parseMultiple('2.5'), null);
eq('"" rejected', parseMultiple(''), null);
eq('"abc" rejected', parseMultiple('abc'), null);
eq('"1e3" rejected', parseMultiple('1e3'), null);

console.log('\n Slider follows the box (0–1000, step 100)');
eq('SLIDER_MAX', SLIDER_MAX, 1000);
eq('SLIDER_STEP', SLIDER_STEP, 100);
eq('ticks 0,100…1000', sliderTicks(), [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
eq('1 → 0', sliderPositionFor(1), 0);
eq('49 → 0', sliderPositionFor(49), 0);
eq('50 → 100', sliderPositionFor(50), 100);
eq('823 → 800', sliderPositionFor(823), 800);
eq('1000 → 1000', sliderPositionFor(1000), 1000);
eq('5000 pegs at 1000', sliderPositionFor(5000), 1000);
let onStep = true;
for (let m = 0; m <= MAX_MULTIPLE; m += 13) { const p = sliderPositionFor(m); if (p % SLIDER_STEP || p < 0 || p > SLIDER_MAX) onStep = false; }
assert('slider position is always a step in 0..1000', onStep);

console.log('\n Low-speed warning (below 100, not when stopped)');
eq('caption text', LOW_SPEED_WARNING, 'Numbers below 100 may be hard to discern movement');
eq('0 (stopped) → no warning', showLowSpeedWarning(0), false);
eq('1 → warning', showLowSpeedWarning(1), true);
eq('99 → warning', showLowSpeedWarning(99), true);
eq('100 → no warning', showLowSpeedWarning(100), false);
eq('300 → no warning', showLowSpeedWarning(300), false);

console.log('\n Legacy per-frame prefs');
eq('LEGACY_FPS', LEGACY_FPS, 60);
near('0.001 rad/frame → 0.06 rad/s', legacyPerFrameToRadPerSec(0.001), 0.06);

console.log('\n Markup matches the module');
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert('label text from issue #36', html.includes('Rotation Speed (1=actual; too slow to see, so default = 300)'));
assert('slider 0..1000 step 100, default 300',
  html.includes(`id="rotation-speed" min="0" max="${SLIDER_MAX}" step="${SLIDER_STEP}" value="${DEFAULT_MULTIPLE}"`));
assert('number box 0..10000 step 1, default 300',
  html.includes(`id="rotation-speed-multiple" min="0" max="${MAX_MULTIPLE}" step="1" value="${DEFAULT_MULTIPLE}"`));
assert('every tick has a label in the tick row', sliderTicks().every(t => html.includes(`<span>${t}</span>`)));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
