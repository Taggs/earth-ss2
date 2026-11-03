// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
#[cfg(not(debug_assertions))]
use tauri::path::BaseDirectory;
use serde::{Deserialize, Serialize};
use chrono::{DateTime, Utc, Duration};
use std::collections::HashMap;

const DEFAULT_WEATHER_API_URL: &str = "https://api.openweathermap.org/data/2.5";

// Weather preferences structure
#[derive(Debug, Serialize, Deserialize, Clone)]
struct WeatherPreferences {
    api_url: String,
    api_key: String,
    #[serde(default)]
    news_api_key: String,
}

impl Default for WeatherPreferences {
    fn default() -> Self {
        Self {
            api_url: DEFAULT_WEATHER_API_URL.to_string(),
            api_key: String::new(),
            news_api_key: String::new(),
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct WeatherData {
    temp: f64,
    temp_unit: String,
    conditions: String,
    icon: String,
    last_updated: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct WeatherCache {
    cities: HashMap<String, WeatherData>,
}

#[derive(Debug, Deserialize)]
struct OpenWeatherResponse {
    main: OpenWeatherMain,
    weather: Vec<OpenWeatherCondition>,
}

#[derive(Debug, Deserialize)]
struct OpenWeatherMain {
    temp: f64,
}

#[derive(Debug, Deserialize)]
struct OpenWeatherCondition {
    main: String,
    icon: String,
}

// Globe behavior preferences structure
#[derive(Debug, Serialize, Deserialize, Clone)]
struct GlobePreferences {
    rotation_speed: f64,
    auto_select_interval: u32,
    // temperature_unit removed — weather feature is TODO: add as overlay
    #[serde(default)]
    temperature_unit: String,  // kept for backwards-compat with saved JSON; ignored by frontend
    // Day/night terminator lighting (issue #4). #[serde(default)] keeps existing
    // globe-preferences.json files (which lack this field) loading cleanly.
    #[serde(default = "default_day_night")]
    day_night_lighting: bool,
}

fn default_day_night() -> bool { true }  // marquee feature on by default

impl Default for GlobePreferences {
    fn default() -> Self {
        Self {
            rotation_speed: 0.001,
            auto_select_interval: 20,
            temperature_unit: String::new(),
            day_night_lighting: default_day_night(),
        }
    }
}

// Get globe preferences
#[tauri::command]
fn get_globe_preferences(app: AppHandle) -> Result<GlobePreferences, String> {
    let config_dir = get_config_dir(&app)?;
    let prefs_file = config_dir.join("globe-preferences.json");

    if !prefs_file.exists() {
        return Ok(GlobePreferences::default());
    }

    let prefs_content = fs::read_to_string(&prefs_file)
        .map_err(|e| format!("Failed to read globe preferences: {}", e))?;

    serde_json::from_str(&prefs_content)
        .map_err(|e| format!("Failed to parse globe preferences: {}", e))
}

// Save globe preferences
#[tauri::command]
async fn save_globe_preferences(app: AppHandle, prefs: GlobePreferences) -> Result<(), String> {
    let config_dir = get_config_dir(&app)?;
    let prefs_file = config_dir.join("globe-preferences.json");

    let temp_file = config_dir.join("globe-preferences.json.tmp");
    let prefs_json = serde_json::to_string_pretty(&prefs)
        .map_err(|e| format!("Failed to serialize globe preferences: {}", e))?;

    fs::write(&temp_file, prefs_json)
        .map_err(|e| format!("Failed to write temp globe preferences file: {}", e))?;

    fs::rename(&temp_file, &prefs_file)
        .map_err(|e| format!("Failed to rename globe preferences file: {}", e))?;

    Ok(())
}

// ---------------------------------------------------------------------------
// Custom logo (Settings → Branding). The frontend re-encodes every upload to a
// PNG of at most 512px, so the backend only ever stores/serves `logo.png`.
// ---------------------------------------------------------------------------

const LOGO_FILE: &str = "logo.png";
const LOGO_MAX_BYTES: usize = 5 * 1024 * 1024;
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// Accept only a non-empty PNG under the size cap.
fn validate_logo_bytes(bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() {
        return Err("Logo is empty".to_string());
    }
    if bytes.len() > LOGO_MAX_BYTES {
        return Err(format!("Logo is too large ({} bytes, max {})", bytes.len(), LOGO_MAX_BYTES));
    }
    if !bytes.starts_with(&PNG_SIGNATURE) {
        return Err("Logo must be a PNG".to_string());
    }
    Ok(())
}

/// Save the logo. Called with the raw PNG bytes as the request body
/// (`invoke('save_logo', uint8Array)`), avoiding a JSON number-array encoding.
#[tauri::command]
fn save_logo(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("save_logo expects raw PNG bytes".to_string());
    };
    validate_logo_bytes(bytes)?;

    let config_dir = get_config_dir(&app)?;
    let temp_file = config_dir.join("logo.png.tmp");
    fs::write(&temp_file, bytes)
        .map_err(|e| format!("Failed to write temp logo file: {}", e))?;
    fs::rename(&temp_file, config_dir.join(LOGO_FILE))
        .map_err(|e| format!("Failed to save logo: {}", e))?;
    Ok(())
}

/// Return the saved logo as raw bytes (an `ArrayBuffer` in JS); empty if none.
#[tauri::command]
fn load_logo(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let path = get_config_dir(&app)?.join(LOGO_FILE);
    match fs::read(&path) {
        Ok(bytes) if validate_logo_bytes(&bytes).is_ok() => Ok(tauri::ipc::Response::new(bytes)),
        Ok(_) => Ok(tauri::ipc::Response::new(Vec::new())), // corrupt → treat as no logo
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(tauri::ipc::Response::new(Vec::new())),
        Err(e) => Err(format!("Failed to read logo: {}", e)),
    }
}

/// Delete the saved logo (no error if there isn't one).
#[tauri::command]
fn remove_logo(app: AppHandle) -> Result<(), String> {
    let path = get_config_dir(&app)?.join(LOGO_FILE);
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Failed to remove logo: {}", e)),
    }
}

#[cfg(test)]
mod logo_tests {
    use super::*;

    fn png(len: usize) -> Vec<u8> {
        let mut v = PNG_SIGNATURE.to_vec();
        v.resize(len.max(PNG_SIGNATURE.len()), 0);
        v
    }

    #[test]
    fn accepts_png() {
        assert!(validate_logo_bytes(&png(1024)).is_ok());
    }

    #[test]
    fn rejects_empty_non_png_and_oversized() {
        assert!(validate_logo_bytes(&[]).is_err());
        assert!(validate_logo_bytes(b"<svg onload=alert(1)>").is_err());
        assert!(validate_logo_bytes(&[0xFF, 0xD8, 0xFF, 0xE0]).is_err()); // JPEG
        assert!(validate_logo_bytes(&png(LOGO_MAX_BYTES + 1)).is_err());
        assert!(validate_logo_bytes(&png(LOGO_MAX_BYTES)).is_ok());
    }
}

// News headline structure
#[derive(Debug, Serialize, Deserialize, Clone)]
struct NewsHeadline {
    headline: String,
    url: String,
    source: String,
    #[serde(default)]
    author: Option<String>,
    published: String,
}

// News response structure (includes feed type info)
#[derive(Debug, Serialize, Deserialize, Clone)]
struct NewsResponse {
    headlines: Vec<NewsHeadline>,
    feed_type: String,  // "country" or "global"
}

// News cache structure
#[derive(Debug, Default, Serialize, Deserialize)]
struct NewsCache {
    global: Vec<NewsHeadline>,
    countries: HashMap<String, Vec<NewsHeadline>>,
    #[serde(default)]
    feed_types: HashMap<String, String>,  // country_code -> "country" or "global"
    #[serde(default)]
    fetched_at: HashMap<String, String>,  // country_code -> RFC3339 timestamp of when fetched
}

// Country data cache entry structure
#[derive(Debug, Serialize, Deserialize, Clone)]
struct CountryCacheEntry {
    data: serde_json::Value,  // store as raw JSON — avoids tight coupling to CountryData shape
    cached_at: u64,           // Unix timestamp seconds
}

// RSS feed list structure (matches rss-feeds.json)
#[derive(Debug, Deserialize)]
struct RssFeedList {
    global: Vec<String>,
    countries: HashMap<String, Vec<String>>,
}

// Scrape target entry (matches scrape-targets.json)
#[derive(Debug, Deserialize, Clone)]
struct ScrapeTarget {
    url: String,
    source: String,
}

#[tauri::command]
fn load_cities_json(_app: AppHandle) -> Result<String, String> {
    #[cfg(debug_assertions)]
    {
        let project_dir = std::env::current_dir()
            .map_err(|e| format!("Failed to get current directory: {}", e))?;
        let project_root = project_dir.parent()
            .ok_or("Failed to get parent directory")?;
        let path = project_root.join("data/static/cities.json");
        return fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read cities.json in dev mode: {} (path: {:?})", e, path));
    }

    #[cfg(not(debug_assertions))]
    {
        let resource_path = _app.path()
            .resolve("data/static/cities.json", BaseDirectory::Resource)
            .map_err(|e| format!("Failed to resolve cities.json resource path: {}", e))?;
        fs::read_to_string(resource_path)
            .map_err(|e| format!("Failed to read cities.json: {}", e))
    }
}

#[tauri::command]
fn load_countries_meta(_app: AppHandle) -> Result<String, String> {
    #[cfg(debug_assertions)]
    {
        let project_dir = std::env::current_dir()
            .map_err(|e| format!("Failed to get current directory: {}", e))?;
        let project_root = project_dir.parent()
            .ok_or("Failed to get parent directory")?;
        let path = project_root.join("data/static/countries-meta.json");
        return fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read countries-meta.json in dev mode: {} (path: {:?})", e, path));
    }

    #[cfg(not(debug_assertions))]
    {
        let resource_path = _app.path()
            .resolve("data/static/countries-meta.json", BaseDirectory::Resource)
            .map_err(|e| format!("Failed to resolve countries-meta.json resource path: {}", e))?;
        fs::read_to_string(resource_path)
            .map_err(|e| format!("Failed to read countries-meta.json: {}", e))
    }
}

#[tauri::command]
fn load_countries_geojson(_app: AppHandle) -> Result<String, String> {
    // In dev mode, read from project directory
    #[cfg(debug_assertions)]
    {
        let project_dir = std::env::current_dir()
            .map_err(|e| format!("Failed to get current directory: {}", e))?;
        // Go up one level from src-tauri to project root
        let project_root = project_dir.parent()
            .ok_or("Failed to get parent directory")?;
        let geojson_path = project_root.join("data/static/countries.geojson");
        println!("Dev mode: Looking for GeoJSON at: {:?}", geojson_path);
        println!("File exists: {}", geojson_path.exists());
        return fs::read_to_string(&geojson_path)
            .map_err(|e| format!("Failed to read GeoJSON file in dev mode: {} (path: {:?})", e, geojson_path));
    }

    // In production, use bundled resources
    #[cfg(not(debug_assertions))]
    {
        let resource_path = _app.path()
            .resolve("data/static/countries.geojson", BaseDirectory::Resource)
            .map_err(|e| format!("Failed to resolve resource path: {}", e))?;

        fs::read_to_string(resource_path)
            .map_err(|e| format!("Failed to read GeoJSON file: {}", e))
    }
}

// Helper function to get cache directory path
fn get_cache_dir(_app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        let project_dir = std::env::current_dir()
            .map_err(|e| format!("Failed to get current directory: {}", e))?;
        let project_root = project_dir.parent()
            .ok_or("Failed to get parent directory")?;
        let cache_dir = project_root.join("data/cache");

        // Create directory if it doesn't exist
        if !cache_dir.exists() {
            fs::create_dir_all(&cache_dir)
                .map_err(|e| format!("Failed to create cache directory: {}", e))?;
        }

        Ok(cache_dir)
    }

    #[cfg(not(debug_assertions))]
    {
        let app_data_dir = _app.path()
            .app_data_dir()
            .map_err(|e| format!("Failed to get app data directory: {}", e))?;
        let cache_dir = app_data_dir.join("cache");

        if !cache_dir.exists() {
            fs::create_dir_all(&cache_dir)
                .map_err(|e| format!("Failed to create cache directory: {}", e))?;
        }

        Ok(cache_dir)
    }
}

// Helper function to get config directory path
fn get_config_dir(_app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        let project_dir = std::env::current_dir()
            .map_err(|e| format!("Failed to get current directory: {}", e))?;
        let project_root = project_dir.parent()
            .ok_or("Failed to get parent directory")?;
        let config_dir = project_root.join("data/config");

        if !config_dir.exists() {
            fs::create_dir_all(&config_dir)
                .map_err(|e| format!("Failed to create config directory: {}", e))?;
        }

        Ok(config_dir)
    }

    #[cfg(not(debug_assertions))]
    {
        let app_data_dir = _app.path()
            .app_data_dir()
            .map_err(|e| format!("Failed to get app data directory: {}", e))?;
        let config_dir = app_data_dir.join("config");

        if !config_dir.exists() {
            fs::create_dir_all(&config_dir)
                .map_err(|e| format!("Failed to create config directory: {}", e))?;
        }

        Ok(config_dir)
    }
}

// Get weather preferences
#[tauri::command]
fn get_weather_preferences(app: AppHandle) -> Result<WeatherPreferences, String> {
    let config_dir = get_config_dir(&app)?;
    let prefs_file = config_dir.join("preferences.json");

    if !prefs_file.exists() {
        return Ok(WeatherPreferences::default());
    }

    let prefs_content = fs::read_to_string(&prefs_file)
        .map_err(|e| format!("Failed to read preferences: {}", e))?;

    serde_json::from_str(&prefs_content)
        .map_err(|e| format!("Failed to parse preferences: {}", e))
}

// Save weather preferences
#[tauri::command]
async fn save_weather_preferences(app: AppHandle, prefs: WeatherPreferences) -> Result<(), String> {
    let config_dir = get_config_dir(&app)?;
    let prefs_file = config_dir.join("preferences.json");

    // Write atomically using temp file
    let temp_file = config_dir.join("preferences.json.tmp");
    let prefs_json = serde_json::to_string_pretty(&prefs)
        .map_err(|e| format!("Failed to serialize preferences: {}", e))?;

    fs::write(&temp_file, prefs_json)
        .map_err(|e| format!("Failed to write temp preferences file: {}", e))?;

    fs::rename(&temp_file, &prefs_file)
        .map_err(|e| format!("Failed to rename preferences file: {}", e))?;

    Ok(())
}

// Helper function to load RSS feeds list from JSON file
fn load_rss_feeds_list(_app: &AppHandle) -> Result<RssFeedList, String> {
    #[cfg(debug_assertions)]
    {
        let project_dir = std::env::current_dir()
            .map_err(|e| format!("Failed to get current directory: {}", e))?;
        let project_root = project_dir.parent()
            .ok_or("Failed to get parent directory")?;
        let feeds_path = project_root.join("data/rss-feeds.json");

        let feeds_content = fs::read_to_string(&feeds_path)
            .map_err(|e| format!("Failed to read RSS feeds file: {}", e))?;

        serde_json::from_str(&feeds_content)
            .map_err(|e| format!("Failed to parse RSS feeds file: {}", e))
    }

    #[cfg(not(debug_assertions))]
    {
        let resource_path = _app.path()
            .resolve("data/rss-feeds.json", BaseDirectory::Resource)
            .map_err(|e| format!("Failed to resolve RSS feeds resource path: {}", e))?;

        let feeds_content = fs::read_to_string(resource_path)
            .map_err(|e| format!("Failed to read RSS feeds file: {}", e))?;

        serde_json::from_str(&feeds_content)
            .map_err(|e| format!("Failed to parse RSS feeds file: {}", e))
    }
}

// Helper: load scrape targets from scrape-targets.json
fn load_scrape_targets(_app: &AppHandle) -> Result<HashMap<String, Vec<ScrapeTarget>>, String> {
    #[cfg(debug_assertions)]
    {
        let project_dir = std::env::current_dir()
            .map_err(|e| format!("Failed to get current directory: {}", e))?;
        let project_root = project_dir.parent()
            .ok_or("Failed to get parent directory")?;
        let path = project_root.join("data/scrape-targets.json");

        let content = fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read scrape-targets.json: {}", e))?;

        serde_json::from_str(&content)
            .map_err(|e| format!("Failed to parse scrape-targets.json: {}", e))
    }

    #[cfg(not(debug_assertions))]
    {
        let resource_path = _app.path()
            .resolve("data/scrape-targets.json", BaseDirectory::Resource)
            .map_err(|e| format!("Failed to resolve scrape-targets.json resource path: {}", e))?;

        let content = fs::read_to_string(resource_path)
            .map_err(|e| format!("Failed to read scrape-targets.json: {}", e))?;

        serde_json::from_str(&content)
            .map_err(|e| format!("Failed to parse scrape-targets.json: {}", e))
    }
}

/// Extract up to `limit` news headlines from raw HTML.
///
/// Two-stage approach:
/// 1. JSON-LD `<script type="application/ld+json">` blocks — looks for
///    `@type == "NewsArticle" | "Article"` items and reads `headline`,
///    `url`, `author.name`, `datePublished`.
/// 2. CSS selectors via the `scraper` crate — common article-listing
///    patterns when no JSON-LD data was found.
fn scrape_html_headlines(html: &str, source: &str, base_url: &str, limit: usize) -> Vec<NewsHeadline> {
    let mut headlines: Vec<NewsHeadline> = Vec::new();

    // --- Stage 1: JSON-LD structured data ---
    // Scan for all <script type="application/ld+json"> blocks
    let lower_html = html.to_lowercase();
    let mut search_start = 0;
    while let Some(tag_start) = lower_html[search_start..].find("<script") {
        let abs_tag_start = search_start + tag_start;
        let tag_head_end = match lower_html[abs_tag_start..].find('>') {
            Some(i) => abs_tag_start + i + 1,
            None => break,
        };
        let tag_head = &lower_html[abs_tag_start..tag_head_end];

        if tag_head.contains("application/ld+json") {
            let close_tag = "</script>";
            if let Some(close_pos) = lower_html[tag_head_end..].find(close_tag) {
                let json_text = &html[tag_head_end..tag_head_end + close_pos];
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(json_text) {
                    // Handle both single object and @graph array
                    let items: Vec<&serde_json::Value> = if let Some(graph) = value.get("@graph") {
                        graph.as_array().map(|a| a.iter().collect()).unwrap_or_default()
                    } else {
                        vec![&value]
                    };

                    for item in items {
                        let type_val = item.get("@type").and_then(|t| t.as_str()).unwrap_or("");
                        if type_val == "NewsArticle" || type_val == "Article" {
                            if let Some(headline_val) = item.get("headline").and_then(|h| h.as_str()) {
                                let url = item.get("url")
                                    .and_then(|u| u.as_str())
                                    .unwrap_or("")
                                    .to_string();
                                let author = item.get("author")
                                    .and_then(|a| {
                                        // author can be object {"name": "..."} or string
                                        a.get("name").and_then(|n| n.as_str())
                                            .or_else(|| a.as_str())
                                    })
                                    .map(|s| s.to_string());
                                let published = item.get("datePublished")
                                    .and_then(|d| d.as_str())
                                    .unwrap_or("")
                                    .to_string();

                                headlines.push(NewsHeadline {
                                    headline: headline_val.to_string(),
                                    url: resolve_url(&url, base_url),
                                    source: source.to_string(),
                                    author,
                                    published,
                                });

                                if headlines.len() >= limit {
                                    return headlines;
                                }
                            }
                        }
                    }
                }
                search_start = tag_head_end + close_pos + close_tag.len();
            } else {
                break;
            }
        } else {
            search_start = tag_head_end;
        }
    }

    if !headlines.is_empty() {
        return headlines;
    }

    // --- Stage 2: CSS selector extraction ---
    use scraper::{Html, Selector};

    let document = Html::parse_document(html);

    // Selectors tried in priority order for headline + link
    let link_selectors = [
        "article h2 a",
        "article h3 a",
        ".article-title a",
        ".entry-title a",
        ".story-title a",
        "h2.title a",
        "h3.title a",
    ];

    // Try each selector until we collect enough
    'outer: for sel_str in &link_selectors {
        let selector = match Selector::parse(sel_str) {
            Ok(s) => s,
            Err(_) => continue,
        };

        for element in document.select(&selector) {
            let text = element.text().collect::<String>().trim().to_string();
            if text.is_empty() {
                continue;
            }
            let href = element.value().attr("href").unwrap_or("").to_string();

            // Try to find a nearby <time> for publish date
            let published = Utc::now().to_rfc3339();

            headlines.push(NewsHeadline {
                headline: text,
                url: resolve_url(&href, base_url),
                source: source.to_string(),
                author: None,
                published,
            });

            if headlines.len() >= limit {
                break 'outer;
            }
        }

        if !headlines.is_empty() {
            break;
        }
    }

    headlines
}

/// Resolve a potentially relative URL against a base URL.
fn resolve_url(url: &str, base_url: &str) -> String {
    if url.starts_with("http://") || url.starts_with("https://") {
        return url.to_string();
    }
    if url.is_empty() {
        return base_url.to_string();
    }
    // Strip trailing slash from base, then prepend
    let base = base_url.trim_end_matches('/');
    if url.starts_with('/') {
        // Extract scheme + host from base
        if let Some(host_end) = base.find("://").and_then(|i| {
            let after = &base[i + 3..];
            after.find('/').map(|j| i + 3 + j).or(Some(base.len()))
        }) {
            return format!("{}{}", &base[..host_end], url);
        }
    }
    format!("{}/{}", base, url.trim_start_matches('/'))
}

// Fetch scraped headlines for countries whose RSS feeds are dead
#[tauri::command]
async fn fetch_scraped_headlines(app: AppHandle, country_code: String) -> Result<NewsResponse, String> {
    let targets_map = load_scrape_targets(&app)?;

    let targets = targets_map.get(&country_code.to_uppercase())
        .cloned()
        .ok_or_else(|| format!("No scrape targets configured for {}", country_code))?;

    if targets.is_empty() {
        return Err(format!("No scrape targets configured for {}", country_code));
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    // Fetch all targets in parallel
    let fetch_tasks: Vec<_> = targets.iter().map(|target| {
        let client = client.clone();
        let target = target.clone();
        async move {
            match client.get(&target.url).send().await {
                Ok(response) => {
                    match response.text().await {
                        Ok(html) => {
                            let items = scrape_html_headlines(&html, &target.source, &target.url, 10);
                            Ok(items)
                        }
                        Err(e) => {
                            eprintln!("Failed to read scrape response from {}: {}", target.url, e);
                            Err(e.to_string())
                        }
                    }
                }
                Err(e) => {
                    eprintln!("Failed to fetch scrape target {}: {}", target.url, e);
                    Err(e.to_string())
                }
            }
        }
    }).collect();

    let results = futures::future::join_all(fetch_tasks).await;

    let mut all_headlines: Vec<NewsHeadline> = Vec::new();
    for result in results {
        if let Ok(items) = result {
            all_headlines.extend(items);
        }
    }

    if all_headlines.is_empty() {
        return Err(format!("HTML scraping returned no articles for {}", country_code));
    }

    all_headlines.truncate(10);

    Ok(NewsResponse {
        headlines: all_headlines,
        feed_type: "country".to_string(),
    })
}

// Fetch RSS feeds for a country or global
#[tauri::command]
async fn fetch_rss_feeds(app: AppHandle, country_code: String) -> Result<NewsResponse, String> {
    let feeds_list = load_rss_feeds_list(&app)?;

    // Get feed URLs for the requested country or global, and track which type
    let (feed_urls, feed_type) = if country_code.to_uppercase() == "GLOBAL" {
        (feeds_list.global.clone(), "global".to_string())
    } else {
        match feeds_list.countries.get(&country_code.to_uppercase()) {
            Some(urls) => (urls.clone(), "country".to_string()),
            None => (feeds_list.global.clone(), "global".to_string())  // Fallback to global
        }
    };

    // Fetch all feeds in parallel with timeout
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let mut headlines = Vec::new();

    // Fetch feeds concurrently
    let fetch_tasks: Vec<_> = feed_urls.iter().map(|url| {
        let client = client.clone();
        let url = url.clone();
        async move {
            match client.get(&url).send().await {
                Ok(response) => {
                    match response.bytes().await {
                        Ok(bytes) => {
                            match rss::Channel::read_from(&bytes[..]) {
                                Ok(channel) => {
                                    let source = channel.title().to_string();
                                    let items: Vec<NewsHeadline> = channel.items()
                                        .iter()
                                        .take(10)
                                        .filter_map(|item| {
                                            Some(NewsHeadline {
                                                headline: item.title()?.to_string(),
                                                url: item.link()?.to_string(),
                                                source: source.clone(),
                                                author: item.author()
                                                    .map(|a| a.to_string())
                                                    .or_else(|| {
                                                        item.dublin_core_ext()
                                                            .and_then(|dc| dc.creators().first().cloned())
                                                    }),
                                                published: item.pub_date()
                                                    .map(|d| d.to_string())
                                                    .unwrap_or_else(|| Utc::now().to_rfc3339()),
                                            })
                                        })
                                        .collect();
                                    Ok(items)
                                }
                                Err(e) => {
                                    eprintln!("Failed to parse RSS feed {}: {}", url, e);
                                    Err(e.to_string())
                                }
                            }
                        }
                        Err(e) => {
                            eprintln!("Failed to read response bytes from {}: {}", url, e);
                            Err(e.to_string())
                        }
                    }
                }
                Err(e) => {
                    eprintln!("Failed to fetch RSS feed {}: {}", url, e);
                    Err(e.to_string())
                }
            }
        }
    }).collect();

    // Execute all tasks in parallel
    let results = futures::future::join_all(fetch_tasks).await;

    // Collect all successful headlines
    for result in results {
        if let Ok(items) = result {
            headlines.extend(items);
        }
    }

    // Sort by published date (most recent first)
    headlines.sort_by(|a, b| b.published.cmp(&a.published));

    // Return top 10 most recent
    headlines.truncate(10);

    if headlines.is_empty() {
        return Err("No RSS feeds could be fetched".to_string());
    }

    Ok(NewsResponse {
        headlines,
        feed_type,
    })
}

// NewsAPI.org response structures
#[derive(Debug, Deserialize)]
struct NewsApiResponse {
    articles: Vec<NewsApiArticle>,
}

#[derive(Debug, Deserialize)]
struct NewsApiArticle {
    title: Option<String>,
    author: Option<String>,
    url: Option<String>,
    #[serde(rename = "publishedAt")]
    published_at: Option<String>,
    source: NewsApiSource,
}

#[derive(Debug, Deserialize)]
struct NewsApiSource {
    name: Option<String>,
}

// Fetch news from NewsAPI.org (optional BYOK)
#[tauri::command]
async fn fetch_newsapi(app: AppHandle, country_code: String) -> Result<NewsResponse, String> {
    let prefs = get_weather_preferences(app)?;

    if prefs.news_api_key.trim().is_empty() {
        return Err("No NewsAPI key configured".to_string());
    }

    // NewsAPI uses lowercase 2-letter country codes
    let iso2 = country_code.to_lowercase();
    let url = "https://newsapi.org/v2/top-headlines";
    let query = [
        ("country", iso2),
        ("pageSize", "10".to_string()),
        ("apiKey", prefs.news_api_key.clone()),
    ];

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let response = client.get(url)
        .query(&query)
        .send()
        .await
        .map_err(|e| format!("NewsAPI request failed: {}", e.without_url()))?;

    if !response.status().is_success() {
        return Err(format!("NewsAPI returned error: {}", response.status()));
    }

    let api_response: NewsApiResponse = response.json()
        .await
        .map_err(|e| format!("Failed to parse NewsAPI response: {}", e))?;

    let headlines: Vec<NewsHeadline> = api_response.articles
        .into_iter()
        .filter_map(|article| {
            Some(NewsHeadline {
                headline: article.title?,
                url: article.url.unwrap_or_default(),
                source: article.source.name.unwrap_or_else(|| "NewsAPI".to_string()),
                author: article.author,
                published: article.published_at.unwrap_or_else(|| Utc::now().to_rfc3339()),
            })
        })
        .collect();

    if headlines.is_empty() {
        return Err("NewsAPI returned no articles for this country".to_string());
    }

    // NewsAPI supports specific countries; treat as country feed
    Ok(NewsResponse {
        headlines,
        feed_type: "country".to_string(),
    })
}

// Get news from cache
#[tauri::command]
fn get_news_cache(app: AppHandle, country_code: String) -> Result<Option<NewsResponse>, String> {
    let cache_dir = get_cache_dir(&app)?;
    let cache_file = cache_dir.join("news-cache.json");

    if !cache_file.exists() {
        return Ok(None);
    }

    let cache_content = fs::read_to_string(&cache_file)
        .map_err(|e| format!("Failed to read news cache: {}", e))?;

    // A corrupt cache is a miss, not an error — the caller just refetches.
    let cache: NewsCache = serde_json::from_str(&cache_content).unwrap_or_default();

    let headlines = if country_code.to_uppercase() == "GLOBAL" {
        cache.global
    } else {
        cache.countries.get(&country_code.to_uppercase())
            .cloned()
            .unwrap_or_default()
    };

    if headlines.is_empty() {
        return Ok(None);
    }

    // Check if cache is fresh (< 6 hours) based on when it was fetched, not article dates
    let cache_key = country_code.to_uppercase();
    if let Some(fetched_at_str) = cache.fetched_at.get(&cache_key) {
        let fetched_at: DateTime<Utc> = DateTime::parse_from_rfc3339(fetched_at_str)
            .map_err(|e| format!("Failed to parse fetched_at timestamp: {}", e))?
            .into();

        let age = Utc::now() - fetched_at;
        if age < Duration::hours(6) {
            let feed_type = if cache_key == "GLOBAL" {
                "global".to_string()
            } else {
                cache.feed_types.get(&cache_key)
                    .cloned()
                    .unwrap_or_else(|| "global".to_string())
            };
            return Ok(Some(NewsResponse { headlines, feed_type }));
        }
    }

    Ok(None)
}

// Get news from cache, ignoring TTL (used as offline fallback)
#[tauri::command]
fn get_stale_news_cache(app: AppHandle, country_code: String) -> Result<Option<NewsResponse>, String> {
    let cache_dir = get_cache_dir(&app)?;
    let cache_file = cache_dir.join("news-cache.json");

    if !cache_file.exists() {
        return Ok(None);
    }

    let cache_content = fs::read_to_string(&cache_file)
        .map_err(|e| format!("Failed to read news cache: {}", e))?;

    // A corrupt cache is a miss, not an error — the caller just refetches.
    let cache: NewsCache = serde_json::from_str(&cache_content).unwrap_or_default();

    let cache_key = country_code.to_uppercase();
    let headlines = if cache_key == "GLOBAL" {
        cache.global.clone()
    } else {
        cache.countries.get(&cache_key).cloned().unwrap_or_default()
    };

    if headlines.is_empty() {
        return Ok(None);
    }

    let feed_type = if cache_key == "GLOBAL" {
        "global".to_string()
    } else {
        cache.feed_types.get(&cache_key)
            .cloned()
            .unwrap_or_else(|| "global".to_string())
    };

    Ok(Some(NewsResponse { headlines, feed_type }))
}

// Update news cache
#[tauri::command]
async fn update_news_cache(
    app: AppHandle,
    country_code: String,
    headlines: Vec<NewsHeadline>,
    feed_type: String
) -> Result<(), String> {
    let cache_dir = get_cache_dir(&app)?;
    let cache_file = cache_dir.join("news-cache.json");

    // Load existing cache or create new one
    let mut cache = if cache_file.exists() {
        let cache_content = fs::read_to_string(&cache_file)
            .map_err(|e| format!("Failed to read news cache: {}", e))?;
        serde_json::from_str::<NewsCache>(&cache_content)
            .unwrap_or_else(|_| NewsCache {
                global: Vec::new(),
                countries: HashMap::new(),
                feed_types: HashMap::new(),
                fetched_at: HashMap::new(),
            })
    } else {
        NewsCache {
            global: Vec::new(),
            countries: HashMap::new(),
            feed_types: HashMap::new(),
            fetched_at: HashMap::new(),
        }
    };

    // Update cache with new headlines and record fetch timestamp
    let cache_key = country_code.to_uppercase();
    cache.fetched_at.insert(cache_key.clone(), Utc::now().to_rfc3339());
    if cache_key == "GLOBAL" {
        cache.global = headlines;
    } else {
        cache.feed_types.insert(cache_key.clone(), feed_type);
        cache.countries.insert(cache_key, headlines);
    }

    // Write atomically using temp file
    let temp_file = cache_dir.join("news-cache.json.tmp");
    let cache_json = serde_json::to_string_pretty(&cache)
        .map_err(|e| format!("Failed to serialize news cache: {}", e))?;

    fs::write(&temp_file, cache_json)
        .map_err(|e| format!("Failed to write temp cache file: {}", e))?;

    fs::rename(&temp_file, &cache_file)
        .map_err(|e| format!("Failed to rename cache file: {}", e))?;

    Ok(())
}

/// Return current time as Unix timestamp in seconds.
fn current_unix_ts() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

// Get country data from file cache (returns None on miss or if entry is > 30 days old)
#[tauri::command]
async fn get_country_cache(app: AppHandle, iso2: String) -> Result<Option<serde_json::Value>, String> {
    let cache_dir = get_cache_dir(&app)?;
    let cache_file = cache_dir.join("country-cache-v2.json");

    if !cache_file.exists() {
        return Ok(None);
    }

    let cache_content = fs::read_to_string(&cache_file)
        .map_err(|e| format!("Failed to read country cache: {}", e))?;

    let cache: HashMap<String, CountryCacheEntry> = serde_json::from_str(&cache_content)
        .unwrap_or_default();

    if let Some(entry) = cache.get(&iso2.to_uppercase()) {
        let age_secs = current_unix_ts().saturating_sub(entry.cached_at);
        if age_secs < 30 * 24 * 3600 {
            return Ok(Some(entry.data.clone()));
        }
    }

    Ok(None)  // miss or expired
}

// Write country data to file cache
#[tauri::command]
async fn set_country_cache(app: AppHandle, iso2: String, data: serde_json::Value) -> Result<(), String> {
    let cache_dir = get_cache_dir(&app)?;
    let cache_file = cache_dir.join("country-cache-v2.json");

    let mut cache: HashMap<String, CountryCacheEntry> = if cache_file.exists() {
        let content = fs::read_to_string(&cache_file)
            .map_err(|e| format!("Failed to read country cache: {}", e))?;
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        HashMap::new()
    };

    cache.insert(iso2.to_uppercase(), CountryCacheEntry { data, cached_at: current_unix_ts() });

    let temp_file = cache_dir.join("country-cache-v2.json.tmp");
    let cache_json = serde_json::to_string_pretty(&cache)
        .map_err(|e| format!("Failed to serialize country cache: {}", e))?;

    fs::write(&temp_file, cache_json)
        .map_err(|e| format!("Failed to write temp country cache file: {}", e))?;

    fs::rename(&temp_file, &cache_file)
        .map_err(|e| format!("Failed to rename country cache file: {}", e))?;

    Ok(())
}

// Weather cache is keyed by "{city},{ISO2}" so same-named cities in different
// countries (Victoria/SC vs Victoria/HK) cannot collide.
fn weather_cache_key(city_name: &str, iso2: &str) -> String {
    format!("{},{}", city_name, iso2)
}

// Helper: write weather data to file cache
async fn write_weather_cache_file(app: &AppHandle, city_name: &str, iso2: &str, weather_data: &WeatherData) -> Result<(), String> {
    let cache_dir = get_cache_dir(app)?;
    let cache_file = cache_dir.join("weather-cache-v2.json");

    let mut cache = if cache_file.exists() {
        let content = fs::read_to_string(&cache_file)
            .map_err(|e| format!("Failed to read weather cache: {}", e))?;
        serde_json::from_str::<WeatherCache>(&content)
            .unwrap_or_else(|_| WeatherCache { cities: HashMap::new() })
    } else {
        WeatherCache { cities: HashMap::new() }
    };

    cache.cities.insert(weather_cache_key(city_name, iso2), weather_data.clone());

    let temp_file = cache_dir.join("weather-cache-v2.json.tmp");
    let cache_json = serde_json::to_string_pretty(&cache)
        .map_err(|e| format!("Failed to serialize weather cache: {}", e))?;

    fs::write(&temp_file, cache_json)
        .map_err(|e| format!("Failed to write temp weather cache file: {}", e))?;

    fs::rename(&temp_file, &cache_file)
        .map_err(|e| format!("Failed to rename weather cache file: {}", e))?;

    Ok(())
}

#[tauri::command]
async fn fetch_weather(app: AppHandle, city_name: String, iso2: String) -> Result<WeatherData, String> {
    let prefs = get_weather_preferences(app.clone())?;

    if prefs.api_key.trim().is_empty() {
        return Err("No OpenWeatherMap API key configured".to_string());
    }

    let api_url = if prefs.api_url.trim().is_empty() {
        DEFAULT_WEATHER_API_URL.to_string()
    } else {
        prefs.api_url.clone()
    };

    // Qualify the lookup by country (?q={city},{ISO2}) so ambiguous names resolve
    // to the right country (e.g. San José → CR not US, Victoria → SC not HK).
    // Build the query with reqwest so city names are percent-encoded (a name with
    // '&' or '#' must not be able to inject parameters).
    let url = format!("{}/weather", api_url.trim_end_matches('/'));
    let query = [
        ("q", format!("{},{}", city_name, iso2)),
        ("units", "imperial".to_string()),
        ("appid", prefs.api_key.clone()),
    ];

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    // without_url(): reqwest errors otherwise embed the full URL, API key included.
    let response = client.get(&url)
        .query(&query)
        .send()
        .await
        .map_err(|e| format!("Weather API request failed: {}", e.without_url()))?;

    if !response.status().is_success() {
        return Err(format!("Weather API returned error: {}", response.status()));
    }

    let owm: OpenWeatherResponse = response.json()
        .await
        .map_err(|e| format!("Failed to parse weather response: {}", e))?;

    let condition = owm.weather.first()
        .ok_or("No weather conditions in response")?;

    let weather_data = WeatherData {
        temp: owm.main.temp,
        temp_unit: "F".to_string(),
        conditions: condition.main.clone(),
        icon: condition.icon.clone(),
        last_updated: Utc::now().to_rfc3339(),
    };

    Ok(weather_data)
}

#[tauri::command]
fn get_weather_cache(app: AppHandle, city_name: String, iso2: String) -> Result<Option<WeatherData>, String> {
    let cache_dir = get_cache_dir(&app)?;
    let cache_file = cache_dir.join("weather-cache-v2.json");

    if !cache_file.exists() {
        return Ok(None);
    }

    let cache_content = fs::read_to_string(&cache_file)
        .map_err(|e| format!("Failed to read weather cache: {}", e))?;

    // A corrupt cache is a miss, not an error — the caller just refetches.
    let cache: WeatherCache = serde_json::from_str(&cache_content).unwrap_or_default();

    if let Some(data) = cache.cities.get(&weather_cache_key(&city_name, &iso2)) {
        let Ok(parsed) = DateTime::parse_from_rfc3339(&data.last_updated) else {
            return Ok(None);   // unreadable timestamp -> treat as a miss
        };
        let last_updated: DateTime<Utc> = parsed.into();

        let age = Utc::now() - last_updated;
        if age < Duration::hours(12) {
            return Ok(Some(data.clone()));
        }
    }

    Ok(None)
}

#[tauri::command]
fn get_stale_weather_cache(app: AppHandle, city_name: String, iso2: String) -> Result<Option<WeatherData>, String> {
    let cache_dir = get_cache_dir(&app)?;
    let cache_file = cache_dir.join("weather-cache-v2.json");

    if !cache_file.exists() {
        return Ok(None);
    }

    let cache_content = fs::read_to_string(&cache_file)
        .map_err(|e| format!("Failed to read weather cache: {}", e))?;

    // A corrupt cache is a miss, not an error — the caller just refetches.
    let cache: WeatherCache = serde_json::from_str(&cache_content).unwrap_or_default();

    Ok(cache.cities.get(&weather_cache_key(&city_name, &iso2)).cloned())
}

#[tauri::command]
async fn update_weather_cache(app: AppHandle, city_name: String, iso2: String, weather_data: WeatherData) -> Result<(), String> {
    write_weather_cache_file(&app, &city_name, &iso2, &weather_data).await
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct ForecastEntry {
    date: String,
    temp_high: f64,
    temp_low: f64,
    conditions: String,
    icon: String,
}

#[derive(Debug, Deserialize)]
struct OWMForecastResponse {
    list: Vec<OWMForecastItem>,
}

#[derive(Debug, Deserialize)]
struct OWMForecastItem {
    main: OWMForecastMain,
    weather: Vec<OpenWeatherCondition>,
    dt_txt: String,
}

#[derive(Debug, Deserialize)]
struct OWMForecastMain {
    temp_min: f64,
    temp_max: f64,
}

#[tauri::command]
async fn fetch_forecast(app: AppHandle, city_name: String, iso2: String) -> Result<Vec<ForecastEntry>, String> {
    let prefs = get_weather_preferences(app)?;

    if prefs.api_key.trim().is_empty() {
        return Err("No OpenWeatherMap API key configured".to_string());
    }

    let api_url = if prefs.api_url.trim().is_empty() {
        DEFAULT_WEATHER_API_URL.to_string()
    } else {
        prefs.api_url.clone()
    };

    // Country-qualified like fetch_weather so the callout's forecast matches the
    // same city its current conditions resolved to.
    let url = format!("{}/forecast", api_url.trim_end_matches('/'));
    let query = [
        ("q", format!("{},{}", city_name, iso2)),
        ("units", "imperial".to_string()),
        ("cnt", "40".to_string()),
        ("appid", prefs.api_key.clone()),
    ];

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let response = client.get(&url).query(&query).send().await
        .map_err(|e| format!("Forecast API request failed: {}", e.without_url()))?;

    if !response.status().is_success() {
        return Err(format!("Forecast API returned error: {}", response.status()));
    }

    let owm: OWMForecastResponse = response.json().await
        .map_err(|e| format!("Failed to parse forecast response: {}", e))?;

    // Group by date: track min/max temps and pick icon from the midday slot
    let mut day_map: std::collections::BTreeMap<String, (f64, f64, String, String)> =
        std::collections::BTreeMap::new();

    for item in &owm.list {
        let date_part = &item.dt_txt[..10]; // "2024-01-15"
        let time_part = &item.dt_txt[11..16]; // "12:00"

        let entry = day_map.entry(date_part.to_string()).or_insert((
            item.main.temp_min,
            item.main.temp_max,
            item.weather.first().map(|w| w.main.clone()).unwrap_or_default(),
            item.weather.first().map(|w| w.icon.clone()).unwrap_or_default(),
        ));

        if item.main.temp_min < entry.0 { entry.0 = item.main.temp_min; }
        if item.main.temp_max > entry.1 { entry.1 = item.main.temp_max; }

        // Prefer midday icon/conditions for each day
        if time_part == "12:00" {
            if let Some(w) = item.weather.first() {
                entry.2 = w.main.clone();
                entry.3 = w.icon.clone();
            }
        }
    }

    let today = Utc::now().format("%Y-%m-%d").to_string();

    let entries: Vec<ForecastEntry> = day_map.iter()
        .filter(|(date, _)| date.as_str() != today.as_str())
        .take(5)
        .map(|(date, (temp_min, temp_max, conditions, icon))| {
            let day_name = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
                .map(|d| d.format("%a").to_string())
                .unwrap_or_else(|_| date.clone());
            ForecastEntry {
                date: day_name,
                temp_high: *temp_max,
                temp_low: *temp_min,
                conditions: conditions.clone(),
                icon: icon.clone(),
            }
        })
        .collect();

    if entries.is_empty() {
        return Err("No forecast data available".to_string());
    }

    Ok(entries)
}

/// Windows screensaver mode, detected from command-line args.
#[derive(Debug, PartialEq)]
enum ScreensaverMode {
    /// /s — run the screensaver (default behavior)
    Run,
    /// /c [hwnd] — show configuration dialog
    Configure,
    /// /p <hwnd> — preview in the given parent window (stub: exit immediately)
    Preview,
}

/// Parse Windows screensaver command-line arguments.
/// Windows passes args like: `app.scr /s`, `app.scr /c`, `app.scr /p 12345`
fn parse_screensaver_args() -> ScreensaverMode {
    let args: Vec<String> = std::env::args().collect();
    for arg in &args[1..] {
        let lower = arg.to_lowercase();
        if lower.starts_with("/s") || lower.starts_with("-s") {
            return ScreensaverMode::Run;
        }
        if lower.starts_with("/c") || lower.starts_with("-c") {
            return ScreensaverMode::Configure;
        }
        if lower.starts_with("/p") || lower.starts_with("-p") {
            return ScreensaverMode::Preview;
        }
    }
    // No screensaver arg — run normally (e.g. during development)
    ScreensaverMode::Run
}

fn main() {
    let mode = parse_screensaver_args();

    // /p preview: Windows embeds the screensaver into a tiny preview pane.
    // Full Tauri window rendering into an arbitrary HWND is non-trivial;
    // exit gracefully so Windows shows a blank preview instead of crashing.
    if mode == ScreensaverMode::Preview {
        return;
    }

    // /c configure: launch the app in a special configuration-only window.
    // The frontend detects the `?configure=1` query param and shows the
    // settings modal immediately, then exits when the user closes it.
    let configure_flag = mode == ScreensaverMode::Configure;

    // True only when /s was explicitly passed (real screensaver invocation, not dev mode).
    // In this mode the frontend will exit on any keypress, matching Windows screensaver behavior.
    let screensaver_run_flag = std::env::args().any(|a| {
        let l = a.to_lowercase();
        l.starts_with("/s") || l.starts_with("-s")
    });

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_http::init())
        .setup(move |app| {
            if let Some(window) = app.get_webview_window("main") {
                if configure_flag {
                    let _ = window.eval("window.__SCREENSAVER_CONFIGURE__ = true; window.dispatchEvent(new Event('screensaver-configure'));");
                }
                if screensaver_run_flag {
                    let _ = window.eval("window.__SCREENSAVER_RUN__ = true;");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_countries_geojson,
            load_countries_meta,
            load_cities_json,
            fetch_rss_feeds,
            fetch_newsapi,
            get_news_cache,
            get_stale_news_cache,
            update_news_cache,
            get_weather_preferences,
            save_weather_preferences,
            get_globe_preferences,
            save_globe_preferences,
            get_country_cache,
            set_country_cache,
            fetch_scraped_headlines,
            fetch_weather,
            get_weather_cache,
            get_stale_weather_cache,
            update_weather_cache,
            fetch_forecast,
            save_logo,
            load_logo,
            remove_logo
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
