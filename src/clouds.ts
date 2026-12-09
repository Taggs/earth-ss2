// Cloud overlay lifecycle (issue #5): decides whether the layer should exist, loads it,
// refreshes it at most once per TTL, and applies the opacity setting.
// Pure rules live in cloudLogic.ts; the shader lives in globe.ts.
import { invoke } from '@tauri-apps/api/core';
import type { Globe } from './globe';
import { loadCloudTexture } from './dataService';
import { CLOUD_TTL_MS, DEFAULT_CLOUD_OPACITY, cloudsWanted, normalizeCloudOpacity, shouldRefreshClouds } from './cloudLogic';

export interface CloudSettings {
  weatherEnabled: boolean;
  cloudsEnabled: boolean;
  /** 0–100 */
  opacity: number;
}

let globeRef: Globe | null = null;
let cloudsEnabled = true;
let savedOpacity = DEFAULT_CLOUD_OPACITY;
let active = false;
let lastKey: string | null = null;
let refreshTimer: number | null = null;
let loadToken = 0;

/** Live (saved) cloud settings, for populating the Settings dialog. */
export function getCloudSettings(): { cloudsEnabled: boolean; opacity: number } {
  return { cloudsEnabled, opacity: savedOpacity };
}

async function getOwmKey(): Promise<string> {
  try {
    const prefs = await invoke<{ api_key?: string }>('get_weather_preferences');
    return prefs.api_key?.trim() ?? '';
  } catch {
    return ''; // browser-only mode / no prefs → no key → no clouds
  }
}

function clearRefreshTimer(): void {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

function stop(): void {
  active = false;
  loadToken++; // drop any load in flight
  clearRefreshTimer();
  globeRef?.setCloudImage(null);
}

async function refresh(force: boolean): Promise<void> {
  const token = ++loadToken;
  clearRefreshTimer();
  const result = await loadCloudTexture(force);
  if (token !== loadToken || !active) {
    result?.image.close();
    return;
  }
  // Keep showing the previous clouds if this load produced nothing.
  if (result) globeRef?.setCloudImage(result.image);

  // Next refresh: when the cache expires, but never sooner than one TTL after a
  // fetch attempt (a stale or missing result means we just tried), so a failing
  // network can't cost more than 16 tile requests per TTL window.
  const now = Date.now();
  const fetchedAt = result?.fetchedAtMs ?? null;
  const delay = fetchedAt !== null && !shouldRefreshClouds(fetchedAt, now)
    ? Math.max(60_000, fetchedAt + CLOUD_TTL_MS - now)
    : CLOUD_TTL_MS;
  refreshTimer = window.setTimeout(() => { void refresh(false); }, delay);
}

/**
 * Apply saved cloud settings (startup and Settings → Save). Creates, keeps or removes
 * the layer; fetches only when the layer is wanted. A changed OWM key forces a refetch.
 */
export async function applyCloudSettings(globe: Globe | null, settings: CloudSettings): Promise<void> {
  globeRef = globe;
  cloudsEnabled = settings.cloudsEnabled;
  savedOpacity = normalizeCloudOpacity(settings.opacity);
  globe?.setCloudOpacity(savedOpacity / 100);

  const key = await getOwmKey();
  const keyChanged = lastKey !== null && key !== lastKey;
  lastKey = key;

  if (!globe || !cloudsWanted({ weatherEnabled: settings.weatherEnabled, cloudsEnabled, hasKey: key !== '' })) {
    stop();
    return;
  }
  if (active && !keyChanged) return; // already running; opacity applied above
  active = true;
  await refresh(keyChanged);
}

/** Live preview while the opacity slider is dragged (not saved). */
export function previewCloudOpacity(pct: number): void {
  globeRef?.setCloudOpacity(normalizeCloudOpacity(pct) / 100);
}

/** Undo a preview (Settings → Cancel / close). */
export function revertCloudOpacity(): void {
  globeRef?.setCloudOpacity(savedOpacity / 100);
}
