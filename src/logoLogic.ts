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

/** Gap between the logo and the screen edges, in px. Must match `.brand-logo.corner-*` in style.css. */
export const LOGO_INSET_PX = 28;

/**
 * On-screen size of the logo box, in px, for a viewport of `width`×`height`.
 * Mirrors `.brand-logo { width: clamp(64px, 10vmin, 160px) }` in style.css (tested).
 */
export function logoBoxPx(width: number, height: number): number {
  return Math.min(160, Math.max(64, Math.min(width, height) * 0.1));
}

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

/** Where clicking the logo goes unless the user sets another URL in Settings. */
export const DEFAULT_LOGO_LINK = 'https://www.adaptive-online.com/';

/**
 * Normalise a user-entered logo link. Returns '' for "no link" (blank input),
 * an absolute http(s) URL, or null when the input can't be used as a web link.
 * A bare host such as `www.example.com` gets `https://` prepended.
 */
export function normalizeLogoLink(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return '';
  // `host:8080/…` looks like a scheme but is a bare host with a port.
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^/:]+:\d+(\/|$)/.test(raw);
  const withScheme = hasScheme ? raw : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Callout outline colour when no logo colour can be found; the default Adaptive logo's green (issue #40). */
export const DEFAULT_ACCENT_COLOR = '#42A346';

/**
 * Dominant colour of a logo, as `#RRGGBB`, from RGBA pixel data (canvas `getImageData().data`).
 * Transparent pixels and near-greys (white, black, greys: low saturation) are skipped, since they are
 * background or lettering, not the logo's highlight colour. Pixels are grouped into coarse colour
 * buckets; the most populated bucket wins and its average is returned. Null when the logo has no
 * coloured pixels (callers then use DEFAULT_ACCENT_COLOR).
 */
export function dominantColor(rgba: ArrayLike<number>): string | null {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
    if (a < 128) continue;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max < 40 || max - min < 40) continue; // near-black or grey/white
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const s = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    s.n++; s.r += r; s.g += g; s.b += b;
    buckets.set(key, s);
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const s of buckets.values()) if (!best || s.n > best.n) best = s;
  if (!best) return null;
  const hex = (v: number) => Math.round(v / best!.n).toString(16).padStart(2, '0');
  return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`.toUpperCase();
}
