// Pure helpers for the custom logo feature (no DOM, no Tauri) — unit-tested in
// tests/logo.test.mjs.

/**
 * Corners the logo may occupy. Top-right is deliberately excluded: the country
 * callout (and its ⚙ settings button) lives there.
 */
export const LOGO_CORNERS = ['top-left', 'bottom-left', 'bottom-right'] as const;
export type LogoCorner = (typeof LOGO_CORNERS)[number];

/** Fade duration for the logo, in ms. Must match `.brand-logo` in style.css. */
export const LOGO_FADE_MS = 500;

/** Longest side of the stored logo, in px. Larger uploads are scaled down. */
export const LOGO_MAX_PX = 512;

/** Reject uploads larger than this before decoding (the stored PNG is far smaller). */
export const LOGO_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Random corner for the logo's first appearance. */
export function pickInitialCorner(rand: () => number = Math.random): LogoCorner {
  return LOGO_CORNERS[Math.min(LOGO_CORNERS.length - 1, Math.floor(rand() * LOGO_CORNERS.length))];
}

/** Random corner other than `current` — the logo always moves on a new selection. */
export function pickNextCorner(current: LogoCorner, rand: () => number = Math.random): LogoCorner {
  const others = LOGO_CORNERS.filter(c => c !== current);
  return others[Math.min(others.length - 1, Math.floor(rand() * others.length))];
}

/** Scale (w, h) to fit within max×max, preserving aspect ratio; never upscales. */
export function fitWithin(width: number, height: number, max: number = LOGO_MAX_PX): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: max, height: max }; // e.g. SVG without intrinsic size
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** True when the image is square within `tolerance` (default 5%). */
export function isRoughlySquare(width: number, height: number, tolerance = 0.05): boolean {
  if (!(width > 0) || !(height > 0)) return true; // unknown size — don't nag
  return Math.abs(width - height) / Math.max(width, height) <= tolerance;
}
