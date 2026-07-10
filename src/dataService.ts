// Data service for fetching country information from APIs
import { fetch } from '@tauri-apps/plugin-http';
import { invoke } from '@tauri-apps/api/core';
import {
  CountriesMetaFile,
  CountryMeta,
  flagUrlForIso2,
  parseWorldBankIndicator,
} from './countryLogic';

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
      `https://api.worldbank.org/v2/country/${iso3Code}/indicator/${indicator}?format=json&per_page=5&date=2019:2024`,
      {
        method: 'GET',
      }
    );

    if (!response.ok) {
      console.warn(`World Bank API failed for ${iso3Code}/${indicator}: ${response.status}`);
      return undefined;
    }

    return parseWorldBankIndicator(await response.json());
  } catch (error) {
    console.error(`Error fetching World Bank ${indicator} for ${iso3Code}:`, error);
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
 * Get complete country data by ISO2 code.
 * Composes bundled metadata (name, iso3, capital, languages, currencies, area)
 * with live World Bank GDP + population. Bundled metadata alone is enough to
 * populate a record; the live World Bank stats degrade to undefined when offline.
 */
export async function getCountryData(iso2Code: string): Promise<CountryData | null> {
  const iso2 = iso2Code.toUpperCase();

  // 1. In-memory cache
  if (countryDataCache.has(iso2)) {
    return countryDataCache.get(iso2)!;
  }

  // 2. File cache (via Tauri, < 30 days TTL)
  try {
    const cached = await invoke<CountryData | null>('get_country_cache', { iso2 });
    if (cached) {
      countryDataCache.set(iso2, cached);
      return cached;
    }
  } catch { /* non-Tauri env — silently skip */ }

  // 3. Bundled metadata (name/capital/languages/etc.) + live World Bank stats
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

    const flag = flagUrlForIso2(iso2);

    const countryData: CountryData = {
      name: meta.name,
      iso2,
      iso3: meta.iso3 || '',
      population,
      gdp,
      capital: meta.capital,
      languages: meta.languages,
      currencies: meta.currencies,
      flag,
      area: meta.area,
    };

    // Cache in memory
    countryDataCache.set(iso2, countryData);

    // Write-behind to file cache (fire and forget)
    invoke('set_country_cache', { iso2, data: countryData }).catch(() => {});

    // Fire-and-forget flag pre-load so it's ready by the time the callout renders
    preloadFlagImage(iso2, flag);

    return countryData;
  } catch (error) {
    console.error(`Error getting country data for ${iso2}:`, error);
    return null;
  }
}

/**
 * Format large numbers for display (e.g., 1000000 -> "1.0M")
 */
export function formatNumber(num: number | undefined): string {
  if (num === undefined) return 'N/A';

  if (num >= 1_000_000_000_000) {
    return `${(num / 1_000_000_000_000).toFixed(1)}T`;
  }
  if (num >= 1_000_000_000) {
    return `${(num / 1_000_000_000).toFixed(1)}B`;
  }
  if (num >= 1_000_000) {
    return `${(num / 1_000_000).toFixed(1)}M`;
  }
  if (num >= 1_000) {
    return `${(num / 1_000).toFixed(1)}K`;
  }
  return num.toString();
}

/**
 * Format currency amount
 */
export function formatCurrency(amount: number | undefined): string {
  if (amount === undefined) return 'N/A';

  return `$${formatNumber(amount)}`;
}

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
export async function fetchWeatherData(cityName: string, iso2: string): Promise<WeatherData | null> {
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
      const fresh = await invoke<WeatherData>('fetch_weather', { cityName, iso2 });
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

const forecastCache = new Map<string, ForecastEntry[]>();

export async function fetchForecastData(cityName: string, iso2: string): Promise<ForecastEntry[] | null> {
  const cacheKey = `${cityName},${iso2}`;
  if (forecastCache.has(cacheKey)) return forecastCache.get(cacheKey)!;
  try {
    const forecast = await invoke<ForecastEntry[]>('fetch_forecast', { cityName, iso2 });
    forecastCache.set(cacheKey, forecast);
    return forecast;
  } catch (error) {
    console.warn(`Forecast fetch failed for ${cityName},${iso2}:`, error);
    return null;
  }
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
