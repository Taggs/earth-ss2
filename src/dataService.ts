// Data service for fetching country information from APIs
import { fetch } from '@tauri-apps/plugin-http';
import { invoke } from '@tauri-apps/api/core';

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
  region?: string;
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

/**
 * Fetch country data from REST Countries API
 */
export async function fetchRestCountriesData(iso2Code: string): Promise<Partial<CountryData>> {
  try {
    const response = await fetch(`https://restcountries.com/v3.1/alpha/${iso2Code}`, {
      method: 'GET',
    });
    if (!response.ok) {
      console.warn(`REST Countries API failed for ${iso2Code}: ${response.status}`);
      return {};
    }

    const data = await response.json() as any[];
    if (!data || data.length === 0) return {};

    const country = data[0];

    return {
      name: country.name?.common || '',
      iso3: country.cca3 || '',
      population: country.population,
      capital: country.capital?.[0] || '',
      languages: country.languages ? Object.values(country.languages) : [],
      currencies: country.currencies ? Object.keys(country.currencies) : [],
      flag: country.flags?.svg || country.flags?.png || '',
      region: country.region || '',
      area: country.area,
    };
  } catch (error) {
    console.error(`Error fetching REST Countries data for ${iso2Code}:`, error);
    return {};
  }
}

/**
 * Fetch GDP data from World Bank API
 * Note: World Bank API uses 3-letter ISO codes
 */
export async function fetchWorldBankGDP(iso3Code: string): Promise<number | undefined> {
  try {
    // Get most recent year's GDP data
    const response = await fetch(
      `https://api.worldbank.org/v2/country/${iso3Code}/indicator/NY.GDP.MKTP.CD?format=json&per_page=1&date=2020:2023`,
      {
        method: 'GET',
      }
    );

    if (!response.ok) {
      console.warn(`World Bank API failed for ${iso3Code}: ${response.status}`);
      return undefined;
    }

    const data = await response.json() as any;

    // World Bank returns [metadata, data]
    if (data && Array.isArray(data) && data.length > 1 && data[1]?.length > 0) {
      const gdpValue = data[1][0]?.value;
      return gdpValue ? Math.round(gdpValue) : undefined;
    }

    return undefined;
  } catch (error) {
    console.error(`Error fetching World Bank GDP for ${iso3Code}:`, error);
    return undefined;
  }
}

/**
 * Get complete country data by ISO2 code
 * Combines REST Countries and World Bank data
 */
export async function getCountryData(iso2Code: string): Promise<CountryData | null> {
  // 1. In-memory cache
  if (countryDataCache.has(iso2Code)) {
    return countryDataCache.get(iso2Code)!;
  }

  // 2. File cache (via Tauri, < 30 days TTL)
  try {
    const cached = await invoke<CountryData | null>('get_country_cache', { iso2: iso2Code });
    if (cached) {
      countryDataCache.set(iso2Code, cached);
      return cached;
    }
  } catch { /* non-Tauri env — silently skip */ }

  // 3. Network fetch (REST Countries + World Bank)
  try {
    // Fetch REST Countries data (includes population)
    const restData = await fetchRestCountriesData(iso2Code);

    if (!restData.name) {
      return null; // Country not found
    }

    // Fetch World Bank GDP if we have ISO3 code
    let gdp: number | undefined;
    if (restData.iso3) {
      gdp = await fetchWorldBankGDP(restData.iso3);
    }

    const countryData: CountryData = {
      name: restData.name,
      iso2: iso2Code.toUpperCase(),
      iso3: restData.iso3 || '',
      population: restData.population,
      gdp,
      capital: restData.capital,
      languages: restData.languages,
      currencies: restData.currencies,
      flag: restData.flag,
      region: restData.region,
      area: restData.area,
    };

    // Cache in memory
    countryDataCache.set(iso2Code, countryData);

    // Write-behind to file cache (fire and forget)
    invoke('set_country_cache', { iso2: iso2Code, data: countryData }).catch(() => {});

    // Fire-and-forget flag pre-load so it's ready by the time the callout renders
    if (countryData.flag) {
      preloadFlagImage(iso2Code, countryData.flag);
    }

    return countryData;
  } catch (error) {
    console.error(`Error getting country data for ${iso2Code}:`, error);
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
export function formatCurrency(amount: number | undefined, currency: string = 'USD'): string {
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
 * Tiered: in-memory cache → file cache (< 12h) → OWM API → stale cache
 */
export async function fetchWeatherData(cityName: string): Promise<WeatherData | null> {
  // 1. In-memory cache
  if (weatherDataCache.has(cityName)) {
    return weatherDataCache.get(cityName)!;
  }

  try {
    // 2. File cache (fresh < 12h)
    const cached = await invoke<WeatherData | null>('get_weather_cache', { cityName });
    if (cached) {
      weatherDataCache.set(cityName, cached);
      return cached;
    }

    // 3. Fresh fetch from OWM
    try {
      const fresh = await invoke<WeatherData>('fetch_weather', { cityName });
      weatherDataCache.set(cityName, fresh);
      await invoke('update_weather_cache', { cityName, weatherData: fresh });
      return fresh;
    } catch (fetchError) {
      console.warn(`OWM fetch failed for ${cityName}, trying stale cache:`, fetchError);
    }

    // 4. Stale cache (offline fallback)
    const stale = await invoke<WeatherData | null>('get_stale_weather_cache', { cityName });
    if (stale) {
      weatherDataCache.set(cityName, stale);
      return stale;
    }

    return null;
  } catch (error) {
    console.error(`Error fetching weather for ${cityName}:`, error);
    return null;
  }
}

const forecastCache = new Map<string, ForecastEntry[]>();

export async function fetchForecastData(cityName: string): Promise<ForecastEntry[] | null> {
  if (forecastCache.has(cityName)) return forecastCache.get(cityName)!;
  try {
    const forecast = await invoke<ForecastEntry[]>('fetch_forecast', { cityName });
    forecastCache.set(cityName, forecast);
    return forecast;
  } catch (error) {
    console.warn(`Forecast fetch failed for ${cityName}:`, error);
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
