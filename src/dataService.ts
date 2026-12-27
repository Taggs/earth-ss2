// Data service for fetching country information from APIs
import { fetch } from '@tauri-apps/plugin-http';
import { invoke } from '@tauri-apps/api/core';
import {
  CountriesMetaFile,
  CountryMeta,
  LiveStats,
  StaleCountryCacheEntry,
  WorldBankSnapshotEntry,
  composeCountryData,
  fillFromSnapshot,
  mergeStaleStats,
  parseWorldBankIndicator,
} from './countryLogic';
import { CLOUD_TTL_MS, shouldRefreshClouds } from './cloudLogic';
import { WeatherCity, cityWeatherKey } from './cityWeatherQueue';
// Bundled population/GDP baseline (scripts/gen-worldbank-snapshot.mjs). Vite inlines
// it into the JS bundle, so it is available instantly, offline, with no IPC.
import worldBankSnapshotFile from '../data/static/worldbank-snapshot.json';

const worldBankSnapshot = (worldBankSnapshotFile as { countries: Record<string, WorldBankSnapshotEntry> }).countries;
/** When the snapshot was generated ("YYYY-MM-DD"); an expired cache entry newer than this beats it. */
const worldBankSnapshotGenerated = (worldBankSnapshotFile as { _meta?: { generated?: string } })._meta?.generated;

/**
 * Give up on a live World Bank request after this long. The API is erratic on CDN
 * cache misses (measured 0.3s to >20s per request); the bundled snapshot covers
 * the gap, so there is no reason to wait longer.
 */
const WORLD_BANK_TIMEOUT_MS = 6000;

export { flagUrlForIso2 } from './countryLogic';

export interface CountryData {
  name: string;
  iso2: string;
  iso3: string;
  population?: number;
  gdp?: number;
  capital?: string;
  languages?: string[];
  currencies?: string[];
  flag?: string;
  area?: number;
}

export interface NewsHeadline {
  headline: string;
  url: string;
  source: string;
  author: string | null;
  published: string;
}

export interface NewsResponse {
  headlines: NewsHeadline[];
  feedType: 'country' | 'global';
}

export interface WeatherData {
  temp: number;
  temp_unit: string;
  conditions: string;
  icon: string;
  last_updated: string;
}

export interface ForecastEntry {
  date: string;
  temp_high: number;
  temp_low: number;
  conditions: string;
  icon: string;
}

// Cache for country data to avoid repeated API calls
const countryDataCache = new Map<string, CountryData>();
const newsDataCache = new Map<string, NewsResponse>();
const weatherDataCache = new Map<string, WeatherData>();

// Flag image blob URL cache (iso2 → object URL)
const flagBlobCache = new Map<string, string>();
const flagFetchSet = new Set<string>(); // prevent duplicate in-flight fetches

/**
 * Pre-load a flag image into a blob URL so it's ready before the callout renders.
 * Called non-blocking from getCountryData — fires and forgets.
 */
export async function preloadFlagImage(iso2: string, flagUrl: string): Promise<void> {
  if (!flagUrl || flagBlobCache.has(iso2) || flagFetchSet.has(iso2)) return;
  flagFetchSet.add(iso2);
  try {
    const resp = await window.fetch(flagUrl);
    const blob = await resp.blob();
    flagBlobCache.set(iso2, URL.createObjectURL(blob));
  } catch {
    // Silent — callout falls back to the original URL via <img src>
  } finally {
    flagFetchSet.delete(iso2);
  }
}

/**
 * Return a cached blob URL for the flag if pre-loading finished,
 * otherwise return the original remote URL as fallback.
 */
export function getCachedFlagUrl(iso2: string, fallback: string): string {
  return flagBlobCache.get(iso2) ?? fallback;
}

// Bundled country metadata (ISO2 → CountryMeta), loaded once from the Rust backend.
let countryMetaMap: Map<string, CountryMeta> | null = null;
let countryMetaPromise: Promise<Map<string, CountryMeta>> | null = null;

/**
 * Load bundled country metadata (name, iso3, capital, languages, currencies, area)
 * from data/static/countries-meta.json via the Rust backend. Cached after first load.
 */
export async function loadCountryMeta(): Promise<Map<string, CountryMeta>> {
  if (countryMetaMap) return countryMetaMap;
  if (countryMetaPromise) return countryMetaPromise;

  countryMetaPromise = (async () => {
    const raw = await invoke<string>('load_countries_meta');
    const parsed = JSON.parse(raw) as CountriesMetaFile;
    const map = new Map<string, CountryMeta>();
    for (const [iso2, meta] of Object.entries(parsed.countries)) {
      map.set(iso2.toUpperCase(), meta);
    }
    countryMetaMap = map;
    return map;
  })();

  try {
    return await countryMetaPromise;
  } catch (error) {
    countryMetaPromise = null; // allow retry on next call
    throw error;
  }
}

/**
 * Fetch a single most-recent World Bank indicator value by ISO3 code.
 * World Bank uses 3-letter ISO codes and returns [metadata, dataPoints].
 */
async function fetchWorldBankIndicator(iso3Code: string, indicator: string): Promise<number | undefined> {
  try {
    const response = await fetch(
      // mrnev=1: most recent non-empty value (matches the bundled snapshot's year).
      `https://api.worldbank.org/v2/country/${iso3Code}/indicator/${indicator}?format=json&mrnev=1`,
      {
        method: 'GET',
        connectTimeout: WORLD_BANK_TIMEOUT_MS,
        signal: AbortSignal.timeout(WORLD_BANK_TIMEOUT_MS),
      }
    );

    if (!response.ok) {
      console.warn(`World Bank API failed for ${iso3Code}/${indicator}: ${response.status}`);
      return undefined;
    }

    return parseWorldBankIndicator(await response.json());
  } catch (error) {
    // Timeouts are expected (the API is erratic); the bundled snapshot covers them.
    console.warn(`World Bank ${indicator} for ${iso3Code} unavailable (snapshot used):`, error);
    return undefined;
  }
}

/**
 * Fetch GDP (current US$) from the World Bank API.
 */
export async function fetchWorldBankGDP(iso3Code: string): Promise<number | undefined> {
  return fetchWorldBankIndicator(iso3Code, 'NY.GDP.MKTP.CD');
}

/**
 * Fetch total population from the World Bank API.
 */
export async function fetchWorldBankPopulation(iso3Code: string): Promise<number | undefined> {
  return fetchWorldBankIndicator(iso3Code, 'SP.POP.TOTL');
}

/**
 * Country data available instantly, without any network request: the in-memory
 * cache if this country was already fetched, otherwise bundled metadata plus the
 * bundled World Bank snapshot. Use this to render the callout immediately, then
 * call getCountryData() for live figures.
 */
export async function getCountryBasics(iso2Code: string): Promise<CountryData | null> {
  const iso2 = iso2Code.toUpperCase();
  const cached = countryDataCache.get(iso2);
  if (cached) return cached;
  try {
    const meta = (await loadCountryMeta()).get(iso2);
    if (!meta || !meta.name) return null;
    return composeCountryData(iso2, meta, worldBankSnapshot[iso2]);
  } catch {
    return null; // non-Tauri env: bundled metadata is loaded over IPC
  }
}

/**
 * Get complete country data by ISO2 code.
 * Composes bundled metadata (name, iso3, capital, languages, currencies, area)
 * with live World Bank GDP + population, falling back to the bundled snapshot for
 * any figure the live request could not supply (offline, slow, or no data).
 */
export async function getCountryData(iso2Code: string): Promise<CountryData | null> {
  const iso2 = iso2Code.toUpperCase();
  const snapshot = worldBankSnapshot[iso2];

  // 1. In-memory cache
  if (countryDataCache.has(iso2)) {
    return countryDataCache.get(iso2)!;
  }

  // 2. File cache (via Tauri, < 30 days TTL). Older app versions cached failed
  //    lookups with no population/GDP, so fill those gaps from the snapshot.
  try {
    const cached = await invoke<CountryData | null>('get_country_cache', { iso2 });
    if (cached) {
      const filled = fillFromSnapshot(cached, snapshot);
      countryDataCache.set(iso2, filled);
      return filled;
    }
  } catch { /* non-Tauri env — silently skip */ }

  // 3. Bundled metadata + live World Bank stats (snapshot fills any gap)
  try {
    const meta = (await loadCountryMeta()).get(iso2);
    if (!meta || !meta.name) {
      return null; // Not in the bundled dataset
    }

    let gdp: number | undefined;
    let population: number | undefined;
    if (meta.iso3) {
      [gdp, population] = await Promise.all([
        fetchWorldBankGDP(meta.iso3),
        fetchWorldBankPopulation(meta.iso3),
      ]);
    }

    const liveComplete = gdp !== undefined && population !== undefined;
    let stats: LiveStats = { gdp, population };
    if (!liveComplete) {
      // Offline / timed out: an expired cache entry may hold newer figures than the
      // bundled snapshot. Live > stale-but-newer-than-snapshot > snapshot.
      try {
        const stale = await invoke<StaleCountryCacheEntry | null>('get_stale_country_cache', { iso2 });
        stats = mergeStaleStats(stats, stale, worldBankSnapshotGenerated);
      } catch { /* non-Tauri env — snapshot only */ }
    }

    const countryData: CountryData = composeCountryData(iso2, meta, snapshot, stats);

    // Only cache a complete live result. Caching a timed-out or failed lookup would
    // pin this country to snapshot (or N/A) figures for the 30-day TTL; leaving it
    // uncached means the next selection simply retries. Stale figures are never
    // written back either — that would reset their age.
    if (liveComplete) {
      countryDataCache.set(iso2, countryData);
      invoke('set_country_cache', { iso2, data: countryData }).catch(() => {});
    }

    // Fire-and-forget flag pre-load so it's ready by the time the callout renders
    preloadFlagImage(iso2, countryData.flag!);

    return countryData;
  } catch (error) {
    console.error(`Error getting country data for ${iso2}:`, error);
    return null;
  }
}

// Pure formatters live in countryLogic.ts (unit-testable without Tauri).
export { formatNumber, formatCurrency } from './countryLogic';


/**
 * Format timestamp to relative time (e.g., "2 hours ago")
 */
export function formatTimestamp(isoString: string): string {
  try {
    const date = new Date(isoString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins} min${diffMins === 1 ? '' : 's'} ago`;
    if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? '' : 's'} ago`;
    if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? '' : 's'} ago`;

    return date.toLocaleDateString();
  } catch {
    return 'Unknown';
  }
}

/**
 * Fetch weather data for a city.
 * Tiered: in-memory cache → file cache (< 12h) → OWM API → stale cache.
 * The lookup is qualified by ISO2 country code: the OWM query is `{city},{iso2}`
 * and every cache is keyed by `{city},{iso2}` so same-named cities in different
 * countries don't collide.
 */
export async function fetchWeatherData(cityName: string, iso2: string, at?: { lat: number; lon: number }): Promise<WeatherData | null> {
  const cacheKey = `${cityName},${iso2}`;

  // 1. In-memory cache
  if (weatherDataCache.has(cacheKey)) {
    return weatherDataCache.get(cacheKey)!;
  }

  try {
    // 2. File cache (fresh < 12h)
    const cached = await invoke<WeatherData | null>('get_weather_cache', { cityName, iso2 });
    if (cached) {
      weatherDataCache.set(cacheKey, cached);
      return cached;
    }

    // 3. Fresh fetch from OWM
    try {
      const fresh = await invoke<WeatherData>('fetch_weather', { cityName, iso2, lat: at?.lat, lon: at?.lon });
      weatherDataCache.set(cacheKey, fresh);
      await invoke('update_weather_cache', { cityName, iso2, weatherData: fresh });
      return fresh;
    } catch (fetchError) {
      console.warn(`OWM fetch failed for ${cityName},${iso2}, trying stale cache:`, fetchError);
    }

    // 4. Stale cache (offline fallback)
    const stale = await invoke<WeatherData | null>('get_stale_weather_cache', { cityName, iso2 });
    if (stale) {
      weatherDataCache.set(cacheKey, stale);
      return stale;
    }

    return null;
  } catch (error) {
    console.error(`Error fetching weather for ${cityName},${iso2}:`, error);
    return null;
  }
}

/** Same limit as `get_weather_cache` in Rust. */
const WEATHER_TTL_MS = 12 * 3600 * 1000;

/** `weatherDataCache` never expires within a session, so check the age of what it holds. */
function freshWeatherInMemory(key: string): WeatherData | undefined {
  const data = weatherDataCache.get(key);
  return data && Date.now() - Date.parse(data.last_updated) < WEATHER_TTL_MS ? data : undefined;
}

/**
 * Cached weather (< 12h old) for many cities, keyed by `cityWeatherKey`; misses are absent.
 * Reads the cache file at most once and never uses the network.
 */
export async function getCachedWeatherBatch(cities: WeatherCity[]): Promise<Map<string, WeatherData>> {
  const found = new Map<string, WeatherData>();
  const keys: string[] = [];
  for (const city of cities) {
    const key = cityWeatherKey(city);
    const data = freshWeatherInMemory(key);
    if (data) found.set(key, data);
    else keys.push(key);
  }
  if (keys.length === 0) return found;

  try {
    const cached = await invoke<Record<string, WeatherData>>('get_weather_cache_batch', { keys });
    for (const [key, data] of Object.entries(cached)) {
      weatherDataCache.set(key, data);
      found.set(key, data);
    }
  } catch (error) {
    console.warn('Could not read the weather cache:', error);
  }
  return found;
}

/**
 * Weather for a city on the globe, looked up by coordinates (GeoNames names often don't
 * resolve in OWM). A fresh cache entry is returned without a request. Returns null on failure
 * rather than stale data, so that the caller's back-off sees the failure.
 */
export async function fetchCityWeatherAt(city: WeatherCity): Promise<WeatherData | null> {
  const key = cityWeatherKey(city);
  const cached = (await getCachedWeatherBatch([city])).get(key);
  if (cached) return cached;

  const { name: cityName, iso2, lat, lon } = city;
  let fresh: WeatherData;
  try {
    fresh = await invoke<WeatherData>('fetch_weather', { cityName, iso2, lat, lon });
  } catch (error) {
    console.warn(`OWM fetch failed for ${key}:`, error);
    return null;
  }
  weatherDataCache.set(key, fresh);
  try {
    await invoke('update_weather_cache', { cityName, iso2, weatherData: fresh });
  } catch (error) {
    console.warn(`Could not cache the weather for ${key}:`, error);
  }
  return fresh;
}

const forecastCache = new Map<string, ForecastEntry[]>();

export async function fetchForecastData(cityName: string, iso2: string, at?: { lat: number; lon: number }): Promise<ForecastEntry[] | null> {
  const cacheKey = `${cityName},${iso2}`;
  if (forecastCache.has(cacheKey)) return forecastCache.get(cacheKey)!;
  try {
    const forecast = await invoke<ForecastEntry[]>('fetch_forecast', { cityName, iso2, lat: at?.lat, lon: at?.lon });
    forecastCache.set(cacheKey, forecast);
    return forecast;
  } catch (error) {
    console.warn(`Forecast fetch failed for ${cityName},${iso2}:`, error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cloud overlay (issue #5). The backend fetches + stitches the OWM clouds_new tiles
// with the stored key (the key never reaches the webview) and caches one PNG.
// ---------------------------------------------------------------------------

export interface CloudImage {
  image: ImageBitmap;
  /** When the clouds were fetched (ms since epoch), or null if unknown. */
  fetchedAtMs: number | null;
}

async function decodeCloudPng(bytes: ArrayBuffer | null | undefined): Promise<ImageBitmap | null> {
  if (!bytes || bytes.byteLength === 0) return null;
  // No premultiply / colour conversion: the shader reads the tiles' own alpha.
  return createImageBitmap(new Blob([bytes], { type: 'image/png' }), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
}

async function getCloudFetchedAtMs(): Promise<number | null> {
  try {
    const meta = await invoke<{ fetched_at: number } | null>('get_cloud_meta');
    return meta ? meta.fetched_at * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Load the cloud layer image. Tiered: fresh file cache (< 3h) → fetch 16 OWM tiles →
 * stale file cache (any age, offline fallback) → null (no layer at all).
 * Pass `forceFetch` to skip the fresh-cache check (e.g. right after the key changed).
 */
export async function loadCloudTexture(forceFetch = false): Promise<CloudImage | null> {
  const fetchedAtMs = await getCloudFetchedAtMs();

  // 1. Fresh cache
  if (!forceFetch && !shouldRefreshClouds(fetchedAtMs, Date.now(), CLOUD_TTL_MS)) {
    try {
      const bytes = await invoke<ArrayBuffer>('get_cloud_cache', { maxAgeSecs: Math.floor(CLOUD_TTL_MS / 1000) });
      const image = await decodeCloudPng(bytes);
      if (image) return { image, fetchedAtMs };
    } catch (error) {
      console.warn('Cloud cache read failed:', error);
    }
  }

  // 2. Fetch (16 tile requests)
  try {
    const bytes = await invoke<ArrayBuffer>('fetch_cloud_tiles');
    const image = await decodeCloudPng(bytes);
    if (image) {
      if (import.meta.env.DEV) console.log(`[clouds] fetched fresh tiles (${Math.round(bytes.byteLength / 1024)} KB)`);
      return { image, fetchedAtMs: Date.now() };
    }
  } catch (error) {
    console.warn('Cloud tile fetch failed, trying stale cache:', error);
  }

  // 3. Stale cache
  try {
    const bytes = await invoke<ArrayBuffer>('get_cloud_cache', { maxAgeSecs: null });
    const image = await decodeCloudPng(bytes);
    if (image) return { image, fetchedAtMs };
  } catch (error) {
    console.warn('Stale cloud cache read failed:', error);
  }
  return null;
}

// Rust backend response type (snake_case)
interface RustNewsResponse {
  headlines: NewsHeadline[];
  feed_type: string;
}

// Weather preferences interface (for checking NewsAPI key)
interface WeatherPreferences {
  api_url: string;
  api_key: string;
  news_api_key: string;
}

function toNewsResponse(rust: RustNewsResponse): NewsResponse {
  return {
    headlines: rust.headlines,
    feedType: rust.feed_type === 'country' ? 'country' : 'global',
  };
}

async function hasNewsApiKey(): Promise<boolean> {
  try {
    const prefs = await invoke<WeatherPreferences>('get_weather_preferences');
    return !!prefs.news_api_key?.trim();
  } catch {
    return false;
  }
}

/**
 * Fetch news data for a country (or global news).
 * Tiered: in-memory cache → file cache → NewsAPI (if key) → RSS → stale cache
 */
export async function fetchNewsData(countryCode: string): Promise<NewsResponse | null> {
  // 1. In-memory cache
  if (newsDataCache.has(countryCode)) {
    return newsDataCache.get(countryCode)!;
  }

  try {
    // 2. File cache (fresh < 6h)
    const cachedNews = await invoke<RustNewsResponse | null>('get_news_cache', { countryCode });
    if (cachedNews) {
      const response = toNewsResponse(cachedNews);
      newsDataCache.set(countryCode, response);
      return response;
    }

    // 3. NewsAPI (optional BYOK — skip if no key)
    if (await hasNewsApiKey()) {
      try {
        const apiResponse = await invoke<RustNewsResponse>('fetch_newsapi', { countryCode });
        const response = toNewsResponse(apiResponse);
        newsDataCache.set(countryCode, response);
        await invoke('update_news_cache', {
          countryCode,
          headlines: apiResponse.headlines,
          feedType: apiResponse.feed_type,
        });
        return response;
      } catch (apiError) {
        console.warn(`NewsAPI unavailable for ${countryCode}, falling back to RSS:`, apiError);
      }
    }

    // 4. RSS feeds (always available, no key required)
    try {
      const rustResponse = await invoke<RustNewsResponse>('fetch_rss_feeds', { countryCode });
      const response = toNewsResponse(rustResponse);
      newsDataCache.set(countryCode, response);
      await invoke('update_news_cache', {
        countryCode,
        headlines: rustResponse.headlines,
        feedType: rustResponse.feed_type,
      });
      return response;
    } catch (rssError) {
      console.warn(`RSS feeds unavailable for ${countryCode}, trying stale cache:`, rssError);
    }

    // 4b. HTML scraping (for sites whose RSS path is dead but homepage is scrapable)
    try {
      const scraped = await invoke<RustNewsResponse>('fetch_scraped_headlines', { countryCode });
      const response = toNewsResponse(scraped);
      newsDataCache.set(countryCode, response);
      await invoke('update_news_cache', {
        countryCode,
        headlines: scraped.headlines,
        feedType: scraped.feed_type,
      });
      return response;
    } catch (scrapeError) {
      console.warn(`HTML scraping unavailable for ${countryCode}, trying stale cache:`, scrapeError);
    }

    // 5. Stale cache (offline fallback, TTL-agnostic)
    const staleData = await invoke<RustNewsResponse | null>('get_stale_news_cache', { countryCode });
    if (staleData) {
      const response = toNewsResponse(staleData);
      newsDataCache.set(countryCode, response);
      return response;
    }

    return null;
  } catch (error) {
    console.error(`Error fetching news for ${countryCode}:`, error);
    return null;
  }
}
