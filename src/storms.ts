// Tropical storm markers (issue #32): when to load them, and what is showing.
// The rules are in stormLogic.ts, the drawing in globe.ts, the source (GDACS) in storms.rs.
import { invoke } from '@tauri-apps/api/core';
import type { Globe } from './globe';
import type { Storm } from './stormLogic';
import { STORM_STALE_MS, STORM_TTL_MS, msUntilRefresh } from './stormLogic';

interface StormReport { fetched_at: number; storms: Storm[] }

let globeRef: Globe | null = null;
let enabled = true;  // the saved setting
let active = false;  // enabled, and weather is on
let timer: number | null = null;
let lastAttemptMs: number | null = null;
let token = 0;

export function getStormsEnabled(): boolean {
  return enabled;
}

const cached = (maxAgeMs: number) => invoke<StormReport | null>('get_storms_cache', { maxAgeSecs: maxAgeMs / 1000 });

async function load(): Promise<StormReport | null> {
  const fresh = await cached(STORM_TTL_MS);
  if (fresh) {
    lastAttemptMs = Math.max(lastAttemptMs ?? 0, fresh.fetched_at * 1000);
    return fresh;
  }
  if (msUntilRefresh(lastAttemptMs, Date.now()) === 0) {
    lastAttemptMs = Date.now();
    try {
      return await invoke<StormReport>('fetch_storms');
    } catch (e) {
      console.warn('Storm fetch failed, trying the stale cache:', e);
    }
  }
  return cached(STORM_STALE_MS);
}

async function refresh(): Promise<void> {
  const mine = ++token;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  let report: StormReport | null = null;
  try {
    report = await load();
  } catch (e) {
    console.warn('Could not load storms:', e);
  }
  if (mine !== token || !active) return;
  globeRef?.setStorms(report?.storms ?? []);
  // A second past the hour, so the cache has expired by then.
  timer = window.setTimeout(() => { void refresh(); }, (msUntilRefresh(lastAttemptMs, Date.now()) || STORM_TTL_MS) + 1000);
}

/** Apply saved settings (startup and Settings → Save). Off: no markers, no requests. */
export function applyStormSettings(globe: Globe | null, settings: { weatherEnabled: boolean; stormsEnabled: boolean }): void {
  globeRef = globe;
  enabled = settings.stormsEnabled;
  const wanted = settings.weatherEnabled && enabled && '__TAURI_INTERNALS__' in window;
  if (wanted === active) return;
  active = wanted;
  if (active) {
    void refresh();
    return;
  }
  token++; // drop a load in flight
  if (timer !== null) clearTimeout(timer);
  timer = null;
  globeRef?.setStorms([]);
}
