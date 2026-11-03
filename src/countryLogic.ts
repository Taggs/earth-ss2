// Pure, dependency-free helpers for composing country data.
// Kept free of Tauri/DOM imports so they can be unit-tested under plain node.

export interface CountryMeta {
  iso2: string;
  iso3: string;
  name: string;
  capital?: string;
  languages?: string[];
  currencies?: string[];
  area?: number;
}

export interface CountriesMetaFile {
  _meta?: Record<string, unknown>;
  countries: Record<string, CountryMeta>;
}

/**
 * Escape a value for interpolation into HTML text or a quoted attribute.
 * News headlines/bylines/URLs come from third-party RSS feeds, scraped pages and
 * NewsAPI; rendering them raw via innerHTML would let a feed run script in the
 * webview, which has Tauri IPC access.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** True only for absolute http(s) URLs — the only links we hand to the OS opener. */
export function isSafeExternalUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Build a flagcdn.com SVG URL from an ISO2 code alone.
 * Independent of any network fetch — derivable from the code.
 */
export function flagUrlForIso2(iso2: string): string {
  return `https://flagcdn.com/${iso2.toLowerCase()}.svg`;
}

/**
 * Extract the most recent non-null value from a World Bank indicator response.
 * World Bank returns `[metadata, [dataPoints]]`. Returns undefined for any other
 * shape — including the deprecated-API object body `{ success: false, ... }` that
 * broke REST Countries — instead of throwing.
 */
export function parseWorldBankIndicator(json: unknown): number | undefined {
  if (!Array.isArray(json) || json.length < 2) return undefined;
  const points = json[1];
  if (!Array.isArray(points)) return undefined;
  for (const point of points) {
    const value = point?.value;
    if (typeof value === 'number' && !Number.isNaN(value)) {
      return Math.round(value);
    }
  }
  return undefined;
}

/**
 * Resolve the country name to display in the callout header. Prefers a real
 * fetched/bundled name, then the GeoJSON name already resolved on the globe,
 * and only ever falls back to the ISO2 code as a last resort when nothing
 * human-readable is available. Never downgrades a known name to the code.
 */
export function resolveCountryName(
  fetchedName: string | null | undefined,
  geoName: string | null | undefined,
  iso2: string,
): string {
  const fetched = fetchedName?.trim();
  if (fetched) return fetched;
  const geo = geoName?.trim();
  if (geo) return geo;
  return iso2;
}

/**
 * Compute GDP per capita, guarding against missing/zero population.
 */
export function computeGdpPerCapita(
  gdp: number | undefined,
  population: number | undefined,
): number | undefined {
  if (gdp === undefined || !population) return undefined;
  return gdp / population;
}

/**
 * Format large numbers for display (e.g., 1000000 -> "1.0M")
 */
export function formatNumber(num: number | null | undefined): string {
  // null: bundled area data is null where upstream has none.
  if (num == null || !Number.isFinite(num)) return 'N/A';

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
  // Small values (e.g. GDP per capita of a low-income country) are raw floats.
  return Math.round(num).toString();
}

/**
 * Format currency amount
 */
export function formatCurrency(amount: number | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return 'N/A';

  return `$${formatNumber(amount)}`;
}
