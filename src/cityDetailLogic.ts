// Zoomed-in city detail (issue #20): pure rules, no DOM, no THREE — unit-tested.

/** Camera distance at which the extra cities appear: halfway from the default (3) to fully in (1.1). */
export const CITY_DETAIL_ZOOM = 2.05;
/** They go away slightly further out, so a view parked on the threshold doesn't flicker. */
export const CITY_DETAIL_EXIT = 2.1;
/** Most extra city labels on screen at once: one pooled mesh each. */
export const MAX_DETAIL_LABELS = 70;
/** Most weather badges on screen at once. */
export const MAX_WEATHER_BADGES = 60;

export function cityDetailActive(distance: number, wasActive: boolean): boolean {
  return distance <= (wasActive ? CITY_DETAIL_EXIT : CITY_DETAIL_ZOOM);
}

/**
 * World scale of a city label while zoomed in. The normal zoom factor lets text shrink to ~5px
 * just past the threshold and balloon to ~40px fully in, so the size on screen is kept between two
 * bounds (a surface label's size goes as 1/(distance - 1)).
 * `cap` keeps it smaller than its own country's label at every zoom.
 */
export function detailLabelScale(raw: number, cap: number, zoomFactor: number, distance: number): number {
  return Math.min(raw * Math.min(Math.max(zoomFactor, 1.62 * (distance - 1)), 2.6 * (distance - 1)), cap * zoomFactor);
}

/** City dots shrink as the camera closes in, or they'd cover the map (and names) up close. */
export function detailMarkerScale(distance: number): number {
  return Math.min(1, Math.max(0.1, (distance - 1) / 0.8));
}

export const cityKey = (c: { name: string; iso2: string }): string => `${c.name},${c.iso2}`;

/** Capitals first, then the most populous. Distance from the centre breaks ties per frame. */
export function byCityPriority(
  a: { capital: boolean; pop: number },
  b: { capital: boolean; pop: number }
): number {
  return Number(b.capital) - Number(a.capital) || b.pop - a.pop;
}

export interface Box { x: number; y: number; hw: number; hh: number }

export function boxesOverlap(a: Box, b: Box): boolean {
  return Math.abs(a.x - b.x) < a.hw + b.hw && Math.abs(a.y - b.y) < a.hh + b.hh;
}

/** Room for a label: it hits nothing placed so far. */
export function fits(box: Box, placed: readonly Box[]): boolean {
  for (const p of placed) if (boxesOverlap(box, p)) return false;
  return true;
}

export type WeatherGlyph = 'sun' | 'moon' | 'partly' | 'cloud' | 'rain' | 'storm' | 'snow' | 'mist';

/** OpenWeatherMap icon code ("10d") → the glyph drawn for it. Unknown codes → null (no badge). */
export function weatherGlyph(icon: string): WeatherGlyph | null {
  switch (icon.slice(0, 2)) {
    case '01': return icon.endsWith('n') ? 'moon' : 'sun';
    case '02': return 'partly';
    case '03': case '04': return 'cloud';
    case '09': case '10': return 'rain';
    case '11': return 'storm';
    case '13': return 'snow';
    case '50': return 'mist';
    default: return null;
  }
}

/** Temperatures are stored in °F. */
export function badgeTemperature(tempF: number, unit: 'F' | 'C'): string {
  const t = Math.round(unit === 'C' ? (tempF - 32) * 5 / 9 : tempF);
  return `${t === 0 ? 0 : t}°`; // never "-0°"
}
