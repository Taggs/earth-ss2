// Pure logic for the cloud overlay (issue #5). No DOM / Three.js / Tauri imports,
// so `node tests/clouds.test.mjs` can import it directly.

/** OWM tiles are refreshed at most once per this window while the app runs. */
export const CLOUD_TTL_MS = 3 * 60 * 60 * 1000;

/** Web Mercator's latitude limit: atan(sinh(π)) ≈ 85.0511°. Beyond it there is no data. */
export const MERCATOR_MAX_LAT = (Math.atan(Math.sinh(Math.PI)) * 180) / Math.PI;

export const DEFAULT_CLOUD_OPACITY = 60;

/**
 * Texture `v` (0 = top/north edge, 1 = bottom/south edge) of latitude `latDeg` in a
 * whole-world Web Mercator image. Clamped to [0, 1] beyond ±85.05°.
 * Must match the GLSL in globe.ts (`cloudFragmentShader`).
 */
export function mercatorV(latDeg: number): number {
  const lat = (Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, latDeg)) * Math.PI) / 180;
  const v = 0.5 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / (2 * Math.PI);
  return Math.max(0, Math.min(1, v));
}

/**
 * Whether cached clouds fetched at `fetchedAtMs` are due a refresh at `nowMs`.
 * No cache (null / NaN) → refresh. A timestamp in the future (clock moved back) is
 * treated as due, so a bad clock can't pin old clouds forever.
 */
export function shouldRefreshClouds(fetchedAtMs: number | null | undefined, nowMs: number, ttlMs: number = CLOUD_TTL_MS): boolean {
  if (fetchedAtMs == null || !Number.isFinite(fetchedAtMs)) return true;
  if (fetchedAtMs > nowMs) return true;
  return nowMs - fetchedAtMs >= ttlMs;
}

/** Clamp a stored/slider opacity percentage to 0–100, falling back to the default. */
export function normalizeCloudOpacity(pct: unknown): number {
  const n = typeof pct === 'number' ? pct : Number(pct);
  if (!Number.isFinite(n)) return DEFAULT_CLOUD_OPACITY;
  return Math.round(Math.max(0, Math.min(100, n)));
}

/** The layer exists only with weather on, clouds on, and an OWM key. */
export function cloudsWanted(o: { weatherEnabled: boolean; cloudsEnabled: boolean; hasKey: boolean }): boolean {
  return o.weatherEnabled && o.cloudsEnabled && o.hasKey;
}
