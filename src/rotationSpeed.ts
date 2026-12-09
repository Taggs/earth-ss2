// Rotation speed ↔ Settings slider mapping (issue #23). Pure, unit-tested in
// tests/rotation-speed.test.mjs.
//
// Speeds are radians per second (time-based, so independent of refresh rate).
// The slider is logarithmic in multiples of the real Earth rotation speed:
//   position 0                → stopped
//   position p (1..MAX)       → REAL × 10^((p − REAL_POS) / STEPS_PER_DECADE)
// so REAL_POS is exactly ×1, and the range runs from ~×0.1 to ×10 000.

/** Sidereal day: one full turn relative to the stars (23 h 56 min 4.09 s). */
export const SIDEREAL_DAY_S = 86164.0905;
/** Real Earth rotation speed, ≈ 7.2921e-5 rad/s. */
export const REAL_EARTH_RAD_S = (2 * Math.PI) / SIDEREAL_DAY_S;

/** Old prefs stored radians per frame, tuned at 60fps. */
export const LEGACY_FPS = 60;
/** Default for new installs: the old default (0.001 rad/frame) at 60fps. */
export const DEFAULT_ROTATION_RAD_S = 0.001 * LEGACY_FPS;

export const STEPS_PER_DECADE = 100;
/** Slider position of real Earth speed (×1). */
export const REAL_POS = 100;
/** Slider max: four decades above real speed (×10 000 ≈ 0.73 rad/s). */
export const SLIDER_MAX = REAL_POS + 4 * STEPS_PER_DECADE;
/** Drags within this many steps of REAL_POS snap to it (±~10%). */
export const SNAP_STEPS = 4;

export function legacyPerFrameToRadPerSec(perFrame: number): number {
  return perFrame * LEGACY_FPS;
}

/** Slider position → speed in rad/s. Integer positions; out-of-range values clamp. */
export function positionToSpeed(pos: number): number {
  const p = Math.min(SLIDER_MAX, Math.max(0, Math.round(pos)));
  if (p === 0) return 0;
  if (p === REAL_POS) return REAL_EARTH_RAD_S; // exact, no float round-off
  return REAL_EARTH_RAD_S * Math.pow(10, (p - REAL_POS) / STEPS_PER_DECADE);
}

/** Speed in rad/s → nearest slider position. Any positive speed maps to ≥ 1. */
export function speedToPosition(radPerSec: number): number {
  if (!Number.isFinite(radPerSec) || radPerSec <= 0) return 0;
  const p = Math.round(REAL_POS + STEPS_PER_DECADE * Math.log10(radPerSec / REAL_EARTH_RAD_S));
  return Math.min(SLIDER_MAX, Math.max(1, p));
}

/** Snap a dragged position onto the real-speed tick when it's close. */
export function snapPosition(pos: number): number {
  return Math.abs(pos - REAL_POS) <= SNAP_STEPS ? REAL_POS : pos;
}

/** Speed as a multiple of real Earth speed: "Stopped", "×1", "×0.5", "×823", "×10000". */
export function formatSpeedMultiple(radPerSec: number): string {
  if (!Number.isFinite(radPerSec) || radPerSec <= 0) return 'Stopped';
  const m = radPerSec / REAL_EARTH_RAD_S;
  if (m < 10) return `×${parseFloat(m.toPrecision(2))}`;
  return `×${Math.round(m)}`;
}

/** Fraction (0..1) along the slider track where the real-speed tick sits. */
export const REAL_TICK_FRACTION = REAL_POS / SLIDER_MAX;
