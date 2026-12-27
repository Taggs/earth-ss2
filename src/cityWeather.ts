// Zoomed-in city detail lifecycle (issue #20): loads the extra cities the first time they're
// needed, and keeps weather badges filled for the cities on screen. The rules are in
// cityDetailLogic.ts and cityWeatherQueue.ts, the drawing in cityLayer.ts.
import { invoke } from '@tauri-apps/api/core';
import type { CityEntry, Globe } from './globe';
import type { WeatherData } from './dataService';
import { fetchCityWeatherAt, getCachedWeatherBatch } from './dataService';
import { createCityWeatherQueue } from './cityWeatherQueue';
import { MAX_WEATHER_BADGES } from './cityDetailLogic';

/** Wait for the view to settle, but not forever: the globe may be turning the whole time. */
const SETTLE_MS = 500, MAX_WAIT_MS = 3000;

let globeRef: Globe | null = null;
let enabled = true;      // the saved setting
let active = false;      // enabled, weather on, and there is a key
let lastKey: string | null = null;
let applyToken = 0;
let settleTimer: number | null = null;
let waitingSince = 0;

const queue = createCityWeatherQueue<WeatherData>({
  getCached: getCachedWeatherBatch,
  fetch: fetchCityWeatherAt,
  onResult: (city, data) => globeRef?.setCityWeather(city, { icon: data.icon, tempF: data.temp }),
});

export function getCityWeatherEnabled(): boolean {
  return enabled;
}

function push(): void {
  if (settleTimer !== null) clearTimeout(settleTimer);
  settleTimer = null;
  if (active && globeRef) queue.setVisible(globeRef.getVisibleCities().slice(0, MAX_WEATHER_BADGES));
}

function onVisibleChanged(): void {
  if (!active) return;
  const now = Date.now();
  if (settleTimer === null) waitingSince = now;
  else clearTimeout(settleTimer);
  settleTimer = window.setTimeout(push, Math.max(0, Math.min(SETTLE_MS, waitingSince + MAX_WAIT_MS - now)));
}

async function loadExtraCities(): Promise<CityEntry[]> {
  if ('__TAURI_INTERNALS__' in window) return JSON.parse(await invoke<string>('load_extended_cities_json'));
  const res = await fetch('/data/static/cities-extended.json');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Call once, after the globe's own cities are loaded. */
export function initCityDetail(globe: Globe): void {
  globeRef = globe;
  let loading = false;
  globe.onCityDetailNeeded = () => {
    if (loading) return;
    loading = true;
    loadExtraCities()
      .then(cities => globe.setExtraCities(cities))
      .catch(e => { loading = false; console.warn('Failed to load the extra cities:', e); }); // retried on the next zoom in
  };
  globe.onVisibleCitiesChanged = onVisibleChanged;
}

/** Apply saved settings (startup and Settings → Save). Off or without a key: no badges, no requests. */
export async function applyCityWeatherSettings(settings: {
  weatherEnabled: boolean; cityWeatherEnabled: boolean; unit: string;
}): Promise<void> {
  enabled = settings.cityWeatherEnabled;
  const token = ++applyToken;
  let key = '';
  try {
    key = (await invoke<{ api_key?: string }>('get_weather_preferences')).api_key?.trim() ?? '';
  } catch { /* browser-only mode: no key */ }
  if (token !== applyToken) return;

  active = settings.weatherEnabled && enabled && key !== '';
  if (!active || (lastKey !== null && key !== lastKey)) queue.clear();
  lastKey = key;
  globeRef?.setCityWeatherOptions(active, settings.unit === 'C' ? 'C' : 'F');
  push();
}
