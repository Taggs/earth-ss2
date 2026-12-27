// Tropical storm markers (issue #32): pure rules, no DOM, no THREE — unit-tested.

export interface Storm {
  id: number;
  name: string;      // "ZITA-26"
  alert: string;     // Green | Orange | Red
  lat: number;
  lon: number;
  severity: string;  // "Tropical Storm (maximum wind speed of 120 km/h)": the peak, not the current wind
  position_time: string; // UTC without a zone suffix
}

/** One request an hour at most; a failed one counts. */
export const STORM_TTL_MS = 3600_000;
/** Offline, the last known storms are shown for this long. */
export const STORM_STALE_MS = 6 * STORM_TTL_MS;

export function msUntilRefresh(lastAttemptMs: number | null, nowMs: number): number {
  if (lastAttemptMs === null || lastAttemptMs > nowMs) return 0; // never, or the clock was set back
  return Math.max(0, lastAttemptMs + STORM_TTL_MS - nowMs);
}

const ALERTS: Record<string, { colour: string; size: number }> = {
  Green: { colour: '#4CAF50', size: 0.022 },
  Orange: { colour: '#FF9800', size: 0.028 },
  Red: { colour: '#E53935', size: 0.034 },
};
const alertStyle = (alert: string) => ALERTS[alert] ?? ALERTS.Green;
export const stormColour = (alert: string): string => alertStyle(alert).colour;

/** World width of a marker, so that it keeps one size on screen (about 29–44 px at 1080p). */
export function stormGlyphSize(alert: string, cameraDistance: number): number {
  return alertStyle(alert).size * Math.max(0.05, cameraDistance - 1);
}

/** "ZITA-26" → "Zita"; numbered systems ("03-20262027-27") have no name yet. */
export function stormName(raw: string): string {
  const base = raw.replace(/-\d{2}$/, '');
  if (!/^\p{L}/u.test(base)) return 'Unnamed storm';
  return base.toLowerCase().replace(/(^|[\s-])\p{L}/gu, c => c.toUpperCase());
}

export function parseWindKmh(severity: string): number | null {
  const m = /([\d.]+)\s*km\/h/i.exec(severity);
  const kmh = m ? Number(m[1]) : NaN;
  return Number.isFinite(kmh) && kmh > 0 ? Math.round(kmh) : null;
}

/** "25 Dec, 06:00 UTC", or null if GDACS sent something unreadable. */
export function positionTime(raw: string): string | null {
  const t = new Date(/Z$|[+-]\d\d:\d\d$/.test(raw) ? raw : `${raw}Z`);
  if (Number.isNaN(t.getTime())) return null;
  const day = t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${day}, ${t.toISOString().slice(11, 16)} UTC`;
}

/** Built from the id rather than taken from the feed, so the link can only go to GDACS. */
export const stormUrl = (id: number): string => `https://www.gdacs.org/report.aspx?eventtype=TC&eventid=${Math.trunc(id)}`;
