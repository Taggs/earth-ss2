// Rotation speed ↔ Settings controls (issues #23, #36). Pure, unit-tested in
// tests/rotation-speed.test.mjs.
//
// Speeds are stored in radians per second (time-based, so independent of refresh
// rate). The UI works in whole multiples of the real Earth rotation speed:
//   - a number box: any integer 0..MAX_MULTIPLE (0 = stopped, 1 = real Earth speed)
//   - a linear slider 0..SLIDER_MAX in steps of SLIDER_STEP (×0, ×100 … ×1000),
//     which shows the box value rounded to the nearest step (pegged at the end above it)
// Real speed is too slow to see, so new installs default to ×DEFAULT_MULTIPLE.

/** Sidereal day: one full turn relative to the stars (23 h 56 min 4.09 s). */
export const SIDEREAL_DAY_S = 86164.0905;
/** Real Earth rotation speed, ≈ 7.2921e-5 rad/s. */
export const REAL_EARTH_RAD_S = (2 * Math.PI) / SIDEREAL_DAY_S;

/** Old prefs stored radians per frame, tuned at 60fps. */
export const LEGACY_FPS = 60;

export const DEFAULT_MULTIPLE = 300;
export const MAX_MULTIPLE = 10000;
export const SLIDER_MAX = 1000;
export const SLIDER_STEP = 100;
/** Below this (and above 0) the movement is hard to see, so the UI warns. */
export const LOW_SPEED_WARNING_BELOW = 100;
export const LOW_SPEED_WARNING = 'Numbers below 100 may be hard to discern movement';

/** Default for new installs: ×300 real speed. */
export const DEFAULT_ROTATION_RAD_S = DEFAULT_MULTIPLE * REAL_EARTH_RAD_S;

export function legacyPerFrameToRadPerSec(perFrame: number): number {
  return perFrame * LEGACY_FPS;
}

function clampMultiple(m: number): number {
  return Math.min(MAX_MULTIPLE, Math.max(0, Math.round(m)));
}

/** Whole multiple of real speed → rad/s. Out-of-range values clamp; ×1 is exact. */
export function multipleToSpeed(multiple: number): number {
  if (!Number.isFinite(multiple)) return DEFAULT_ROTATION_RAD_S;
  return clampMultiple(multiple) * REAL_EARTH_RAD_S;
}

/** rad/s → nearest whole multiple of real speed (0..MAX_MULTIPLE). */
export function speedToMultiple(radPerSec: number): number {
  if (!Number.isFinite(radPerSec) || radPerSec <= 0) return 0;
  return clampMultiple(radPerSec / REAL_EARTH_RAD_S);
}

/** Text from the number box → a valid multiple, or null if it isn't an integer in range. */
export function parseMultiple(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n <= MAX_MULTIPLE ? n : null;
}

/** Where the slider sits for a multiple: nearest step, pegged at SLIDER_MAX above it. */
export function sliderPositionFor(multiple: number): number {
  const m = clampMultiple(multiple);
  return Math.min(SLIDER_MAX, Math.round(m / SLIDER_STEP) * SLIDER_STEP);
}

/** Show the "hard to discern" caption for slow but non-zero speeds. */
export function showLowSpeedWarning(multiple: number): boolean {
  return multiple > 0 && multiple < LOW_SPEED_WARNING_BELOW;
}

/** Slider tick values: 0, 100, …, 1000. */
export function sliderTicks(): number[] {
  const ticks: number[] = [];
  for (let v = 0; v <= SLIDER_MAX; v += SLIDER_STEP) ticks.push(v);
  return ticks;
}
