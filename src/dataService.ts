// Data service for fetching country information from APIs
import { fetch } from '@tauri-apps/api/http';
import { invoke } from '@tauri-apps/api/tauri';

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

export interface WeatherData {
  temp: number;
  temp_unit: string;
  conditions: string;
  icon: string;
  last_updated: string;
}

export interface NewsHeadline {
  headline: string;
  url: string;
  source: string;
  published: string;
}

export interface NewsResponse {
  headlines: NewsHeadline[];
  feedType: 'country' | 'global';
}

// Cache for country data to avoid repeated API calls
const countryDataCache = new Map<string, CountryData>();
const weatherDataCache = new Map<string, WeatherData>();
const newsDataCache = new Map<string, NewsResponse>();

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

    const data = response.data as any[];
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

    const data = response.data as any;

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
  // Check cache first
  if (countryDataCache.has(iso2Code)) {
    return countryDataCache.get(iso2Code)!;
  }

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

    // Cache the result
    countryDataCache.set(iso2Code, countryData);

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
 * Fetch weather data for a city (capital city for a country)
 */
export async function fetchWeatherData(cityName: string): Promise<WeatherData | null> {
  // Check in-memory cache first
  if (weatherDataCache.has(cityName)) {
    return weatherDataCache.get(cityName)!;
  }

  try {
    // Try to get from file cache first
    const cachedWeather = await invoke<WeatherData | null>('get_weather_cache', {
      cityName: cityName
    });

    if (cachedWeather) {
      // Cache in memory too
      weatherDataCache.set(cityName, cachedWeather);
      return cachedWeather;
    }

    // Fetch fresh weather data from API
    try {
      const weatherData = await invoke<WeatherData>('fetch_weather', {
        cityName: cityName
      });

      // Update both caches
      weatherDataCache.set(cityName, weatherData);
      await invoke('update_weather_cache', {
        cityName: cityName,
        weatherData: weatherData
      });

      return weatherData;
    } catch (fetchError) {
      console.warn(`Weather API unavailable for ${cityName}, trying stale cache:`, fetchError);
      // Offline fallback: use stale cache regardless of age
      const staleData = await invoke<WeatherData | null>('get_stale_weather_cache', { cityName });
      if (staleData) {
        weatherDataCache.set(cityName, staleData);
        return staleData;
      }
      return null;
    }
  } catch (error) {
    console.error(`Error fetching weather for ${cityName}:`, error);
    return null;
  }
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

// Rust backend response type (snake_case)
interface RustNewsResponse {
  headlines: NewsHeadline[];
  feed_type: string;
}

/**
 * Fetch news data for a country (or global news)
 */
export async function fetchNewsData(countryCode: string): Promise<NewsResponse | null> {
  // Check in-memory cache first
  if (newsDataCache.has(countryCode)) {
    return newsDataCache.get(countryCode)!;
  }

  try {
    // Try to get from file cache first (still returns just headlines)
    const cachedNews = await invoke<RustNewsResponse | null>('get_news_cache', {
      countryCode: countryCode
    });

    if (cachedNews) {
      const response: NewsResponse = {
        headlines: cachedNews.headlines,
        feedType: cachedNews.feed_type === 'country' ? 'country' : 'global'
      };
      newsDataCache.set(countryCode, response);
      return response;
    }

    // Fetch fresh news data from RSS feeds
    try {
      const rustResponse = await invoke<RustNewsResponse>('fetch_rss_feeds', {
        countryCode: countryCode
      });

      const newsResponse: NewsResponse = {
        headlines: rustResponse.headlines,
        feedType: rustResponse.feed_type === 'country' ? 'country' : 'global'
      };

      // Update both caches
      newsDataCache.set(countryCode, newsResponse);
      await invoke('update_news_cache', {
        countryCode: countryCode,
        headlines: rustResponse.headlines,
        feedType: rustResponse.feed_type
      });

      return newsResponse;
    } catch (fetchError) {
      console.warn(`News fetch unavailable for ${countryCode}, trying stale cache:`, fetchError);
      // Offline fallback: use stale cache regardless of age
      const staleData = await invoke<RustNewsResponse | null>('get_stale_news_cache', { countryCode });
      if (staleData) {
        const response: NewsResponse = {
          headlines: staleData.headlines,
          feedType: staleData.feed_type === 'country' ? 'country' : 'global'
        };
        newsDataCache.set(countryCode, response);
        return response;
      }
      return null;
    }
  } catch (error) {
    console.error(`Error fetching news for ${countryCode}:`, error);
    return null;
  }
}
