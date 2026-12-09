// Unit tests for the rotation speed ↔ slider mapping (src/rotationSpeed.ts, issue #23).
// Run with: node tests/rotation-speed.test.mjs
import {
  REAL_EARTH_RAD_S,
  SIDEREAL_DAY_S,
  DEFAULT_ROTATION_RAD_S,
  LEGACY_FPS,
  REAL_POS,
  SLIDER_MAX,
  SNAP_STEPS,
  REAL_TICK_FRACTION,
  legacyPerFrameToRadPerSec,
  positionToSpeed,
  speedToPosition,
  snapPosition,
  formatSpeedMultiple,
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

console.log('\nreal Earth speed');
{
  near('≈ 7.2921e-5 rad/s', REAL_EARTH_RAD_S, 7.2921e-5, 1e-4);
  near('one turn per sidereal day (23 h 56 min 4 s)', (2 * Math.PI) / REAL_EARTH_RAD_S, 23 * 3600 + 56 * 60 + 4.0905);
  eq('sidereal day constant', SIDEREAL_DAY_S, 86164.0905);
}

console.log('\nslider ↔ speed — real-speed point and zero are exact');
{
  assert('real-speed position is an integer inside the slider', Number.isInteger(REAL_POS) && REAL_POS > 0 && REAL_POS < SLIDER_MAX);
  assert(`positionToSpeed(REAL_POS) === REAL_EARTH_RAD_S exactly`, positionToSpeed(REAL_POS) === REAL_EARTH_RAD_S);
  eq('speedToPosition(REAL_EARTH_RAD_S) → REAL_POS', speedToPosition(REAL_EARTH_RAD_S), REAL_POS);
  eq('speedToPosition(7.2921e-5) → REAL_POS', speedToPosition(7.2921e-5), REAL_POS);
  eq('position 0 → stopped', positionToSpeed(0), 0);
  eq('speed 0 → position 0', speedToPosition(0), 0);
  eq('negative / NaN speed → position 0', [speedToPosition(-1), speedToPosition(NaN)], [0, 0]);
  eq('tick fraction matches position', REAL_TICK_FRACTION, REAL_POS / SLIDER_MAX);
  // style.css hard-codes the tick's position; keep the two in step.
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert(`style.css tick sits at ${REAL_TICK_FRACTION * 100}%`, css.includes(`left: calc(${REAL_TICK_FRACTION * 100}% +`));
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert('index.html slider max matches SLIDER_MAX', html.includes(`id="rotation-speed" min="0" max="${SLIDER_MAX}" step="1"`));
  assert('index.html datalist tick at REAL_POS', html.includes(`<option value="${REAL_POS}" label="Real Earth speed">`));
}

console.log('\nslider ↔ speed — monotonic and round-trips');
{
  let mono = true;
  let roundTrip = true;
  for (let p = 0; p < SLIDER_MAX; p++) {
    if (!(positionToSpeed(p + 1) > positionToSpeed(p))) mono = false;
  }
  for (let p = 0; p <= SLIDER_MAX; p++) {
    if (speedToPosition(positionToSpeed(p)) !== p) roundTrip = false;
  }
  assert('positionToSpeed strictly increasing over every step', mono);
  assert('speedToPosition(positionToSpeed(p)) === p for every position', roundTrip);

  let speedMono = true;
  let prev = -1;
  for (let e = -8; e <= 1; e += 0.01) {
    const p = speedToPosition(10 ** e);
    if (p < prev) speedMono = false;
    prev = p;
  }
  assert('speedToPosition non-decreasing across 1e-8..10 rad/s', speedMono);

  // Speed → position → speed lands within half a step (10^(0.5/100) ≈ 1.16%)
  let worst = 0;
  for (const m of [0.2, 1, 3.7, 50, 823, 999, 5000]) {
    const s = REAL_EARTH_RAD_S * m;
    worst = Math.max(worst, Math.abs(positionToSpeed(speedToPosition(s)) / s - 1));
  }
  assert(`speed round-trip within one half step (worst ${(worst * 100).toFixed(2)}%)`, worst <= 10 ** (0.5 / 100) - 1 + 1e-12);

  eq('tiny positive speed still rotates (position ≥ 1)', speedToPosition(1e-12), 1);
  eq('huge speed clamps to SLIDER_MAX', speedToPosition(1e6), SLIDER_MAX);
  eq('out-of-range positions clamp', [positionToSpeed(-5), positionToSpeed(SLIDER_MAX + 50) === positionToSpeed(SLIDER_MAX)], [0, true]);
  near('one decade per 100 steps', positionToSpeed(REAL_POS + 100) / REAL_EARTH_RAD_S, 10);
}

console.log('\nlegacy migration — same apparent speed at 60fps');
{
  eq('LEGACY_FPS', LEGACY_FPS, 60);
  near('old default 0.001 rad/frame → 0.06 rad/s', legacyPerFrameToRadPerSec(0.001), 0.06);
  near('DEFAULT_ROTATION_RAD_S is the old default', DEFAULT_ROTATION_RAD_S, 0.06);
  near('old max 0.005 rad/frame → 0.3 rad/s', legacyPerFrameToRadPerSec(0.005), 0.3);
  assert('old max still fits on the slider', speedToPosition(0.3) < SLIDER_MAX);
  assert('old min step (0.0001 rad/frame) fits on the slider', speedToPosition(legacyPerFrameToRadPerSec(0.0001)) > REAL_POS);
}

console.log('\nsnapping near the real-speed tick');
{
  eq('exact tick stays', snapPosition(REAL_POS), REAL_POS);
  eq(`±${SNAP_STEPS} snaps to the tick`, [snapPosition(REAL_POS - SNAP_STEPS), snapPosition(REAL_POS + SNAP_STEPS)], [REAL_POS, REAL_POS]);
  eq('just outside the snap zone is left alone', [snapPosition(REAL_POS - SNAP_STEPS - 1), snapPosition(REAL_POS + SNAP_STEPS + 1)], [REAL_POS - SNAP_STEPS - 1, REAL_POS + SNAP_STEPS + 1]);
  eq('0 (stopped) never snaps', snapPosition(0), 0);
}

console.log('\nformatting as a multiple of real speed');
{
  eq('real speed → ×1', formatSpeedMultiple(REAL_EARTH_RAD_S), '×1');
  eq('×1000', formatSpeedMultiple(positionToSpeed(REAL_POS + 300)), '×1000');
  eq('×10000 at the top', formatSpeedMultiple(positionToSpeed(SLIDER_MAX)), '×10000');
  eq('default 0.06 rad/s → ×823', formatSpeedMultiple(0.06), '×823');
  eq('half speed → ×0.5', formatSpeedMultiple(REAL_EARTH_RAD_S / 2), '×0.5');
  eq('2.5× → ×2.5', formatSpeedMultiple(REAL_EARTH_RAD_S * 2.5), '×2.5');
  eq('0 → Stopped', formatSpeedMultiple(0), 'Stopped');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
