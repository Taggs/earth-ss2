// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::AppHandle;
#[cfg(not(debug_assertions))]
use tauri::{path::BaseDirectory, Manager};
use serde::{Deserialize, Serialize};
use chrono::{DateTime, Utc, Duration};
use std::collections::HashMap;

mod screensaver;
use screensaver::ScreensaverMode;
#[cfg(windows)]
mod preview;
mod country_cache;
use country_cache::CountryCacheEntry;
mod clouds;
mod quotes;
mod storms;
mod self_update;
mod idle;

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
    /// Legacy: radians per animation frame (frame-rate dependent). Still written,
    /// as `rotation_speed_rad_s / 60`, so an older build reading the file keeps
    /// the same speed. The frontend uses `rotation_speed_rad_s`.
    #[serde(default = "default_legacy_rotation_speed")]
    rotation_speed: f64,
    /// Rotation speed in radians per second (issue #23). Absent in files saved by
    /// older builds; `migrated()` then derives it from `rotation_speed` × 60.
    /// The migration keys on this field's presence, so it can never run twice.
    #[serde(default)]
    rotation_speed_rad_s: Option<f64>,
    auto_select_interval: u32,
    // temperature_unit removed — weather feature is TODO: add as overlay
    #[serde(default)]
    temperature_unit: String,  // kept for backwards-compat with saved JSON; ignored by frontend
    // Day/night terminator lighting (issue #4). #[serde(default)] keeps existing
    // globe-preferences.json files (which lack this field) loading cleanly.
    #[serde(default = "default_day_night")]
    day_night_lighting: bool,
    // Branding overlay (Settings → Branding). Defaults apply to older files.
    #[serde(default = "default_logo_enabled")]
    logo_enabled: bool,
    /// Opened in the default browser when the logo is clicked; "" = not clickable.
    #[serde(default = "default_logo_link_url")]
    logo_link_url: String,
    // Callout content toggles (Settings → News / Weather). Off = tab hidden, nothing fetched.
    #[serde(default = "default_true")]
    news_enabled: bool,
    #[serde(default = "default_true")]
    weather_enabled: bool,
    // Cloud overlay (Settings → Weather, issue #5). Needs an OWM key and weather_enabled.
    #[serde(default = "default_true")]
    clouds_enabled: bool,
    /// Weather next to the cities on the zoomed-in globe (issue #20). Needs an OWM key and weather_enabled.
    #[serde(default = "default_true")]
    city_weather_enabled: bool,
    /// Tropical storm markers (issue #32). Need weather_enabled, but no key.
    #[serde(default = "default_true")]
    storms_enabled: bool,
    /// 0–100 (%), multiplies the tiles' baked-in alpha.
    #[serde(default = "default_cloud_opacity")]
    cloud_opacity: u32,
    // Self-update (issue #31, Settings → Globe). Checked at most once per calendar day.
    #[serde(default = "default_true")]
    auto_update_check: bool,
    /// Local date (YYYY-MM-DD) of the last completed update check; "" = never.
    #[serde(default)]
    last_update_check: String,
    // Stock & index ticker (issue #39). Defaults mirror src/tickerLogic.ts.
    #[serde(default = "default_true")]
    ticker_enabled: bool,
    #[serde(default = "default_ticker_symbols")]
    ticker_symbols: Vec<TickerSymbol>,
    /// "rtl" (content moves left) or "ltr"; anything else is reset to "rtl" by `migrated()`.
    #[serde(default = "default_ticker_direction")]
    ticker_direction: String,
    /// Scroll speed follows the globe rotation multiple instead of `ticker_speed_px_s`.
    #[serde(default = "default_true")]
    ticker_match_rotation: bool,
    /// Manual speed, px/s, clamped to 10–200 by `migrated()`.
    #[serde(default = "default_ticker_speed_px_s")]
    ticker_speed_px_s: u32,
    /// Start when idle (issues #51, #52): the delay. Whether it is on is the login item, see idle.rs.
    #[serde(default = "default_idle_start_minutes")]
    idle_start_minutes: u32,
}

/// One ticker entry: a Yahoo symbol and the label shown for it.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
struct TickerSymbol {
    symbol: String,
    label: String,
}

/// Same list, order and labels as DEFAULT_TICKER_SYMBOLS in src/tickerLogic.ts.
const DEFAULT_TICKER_SYMBOLS: [(&str, &str); 14] = [
    ("^GSPC", "S&P 500"),
    ("^IXIC", "NASDAQ"),
    ("^VIX", "VIX"),
    ("^FTSE", "FTSE 100"),
    ("^STOXX50E", "STOXX 50"),
    ("^N225", "NIKKEI 225"),
    ("000001.SS", "SSE"),
    ("GBP=X", "USD/GBP"),
    ("GOOGL", "GOOGL"),
    ("AAPL", "AAPL"),
    ("MSFT", "MSFT"),
    ("NVDA", "NVDA"),
    ("BTC-USD", "BTC"),
    ("SOL-USD", "SOL"),
];
const TICKER_SPEED_MIN: u32 = 10;
const TICKER_SPEED_MAX: u32 = 200;

fn default_ticker_symbols() -> Vec<TickerSymbol> {
    DEFAULT_TICKER_SYMBOLS
        .iter()
        .map(|(symbol, label)| TickerSymbol { symbol: symbol.to_string(), label: label.to_string() })
        .collect()
}
fn default_ticker_direction() -> String { "rtl".to_string() }
fn default_ticker_speed_px_s() -> u32 { 60 }
fn default_idle_start_minutes() -> u32 { idle::DEFAULT_MINUTES }

/// Normalise a ticker list for saving: symbols trimmed + upper-cased and validated (an
/// invalid one fails the save), duplicates dropped, at most 30, labels trimmed to 16
/// chars (empty → the symbol). Mirrors `addSymbol` / `normalizeLabel` in tickerLogic.ts.
fn normalize_ticker_symbols(list: &[TickerSymbol]) -> Result<Vec<TickerSymbol>, String> {
    let mut out: Vec<TickerSymbol> = Vec::new();
    for t in list {
        let symbol = t.symbol.trim().to_ascii_uppercase();
        if !quotes::is_valid_symbol(&symbol) {
            return Err(format!("Invalid ticker symbol: {:?}", t.symbol));
        }
        if out.len() >= quotes::MAX_TICKER_SYMBOLS {
            break;
        }
        if out.iter().any(|o| o.symbol == symbol) {
            continue;
        }
        let label: String = t.label.trim().chars().take(quotes::MAX_LABEL_CHARS).collect();
        let label = label.trim_end().to_string();
        let label = if label.is_empty() { symbol.clone() } else { label };
        out.push(TickerSymbol { symbol, label });
    }
    Ok(out)
}

fn default_true() -> bool { true }
fn default_cloud_opacity() -> u32 { 60 }

/// Old per-frame speeds were tuned on 60Hz displays; ×60 keeps their apparent speed.
const LEGACY_FRAMES_PER_SECOND: f64 = 60.0;
/// Real Earth rotation (one turn per sidereal day), rad/s. Matches src/rotationSpeed.ts.
const REAL_EARTH_RAD_S: f64 = 2.0 * std::f64::consts::PI / 86164.0905;
/// New installs spin at ×300 real speed (issue #36): real speed is too slow to see.
const DEFAULT_ROTATION_RAD_S: f64 = 300.0 * REAL_EARTH_RAD_S;
fn default_legacy_rotation_speed() -> f64 { DEFAULT_ROTATION_RAD_S / LEGACY_FRAMES_PER_SECOND }

impl GlobePreferences {
    /// Fill `rotation_speed_rad_s` from the legacy per-frame value when absent (or
    /// invalid), and keep the legacy field in step with it for older builds.
    fn migrated(mut self) -> Self {
        let rad_s = match self.rotation_speed_rad_s {
            Some(v) if v.is_finite() && v >= 0.0 => v,
            _ if self.rotation_speed.is_finite() && self.rotation_speed >= 0.0 => {
                self.rotation_speed * LEGACY_FRAMES_PER_SECOND
            }
            _ => default_legacy_rotation_speed() * LEGACY_FRAMES_PER_SECOND,
        };
        self.rotation_speed_rad_s = Some(rad_s);
        self.rotation_speed = rad_s / LEGACY_FRAMES_PER_SECOND;

        // Ticker (issue #39): a hand-edited / older file can't break the ticker.
        if self.ticker_direction != "rtl" && self.ticker_direction != "ltr" {
            self.ticker_direction = default_ticker_direction();
        }
        self.ticker_speed_px_s = self.ticker_speed_px_s.clamp(TICKER_SPEED_MIN, TICKER_SPEED_MAX);
        let valid: Vec<TickerSymbol> = self.ticker_symbols.iter()
            .filter(|t| quotes::is_valid_symbol(t.symbol.trim()))
            .cloned()
            .collect();
        self.ticker_symbols = normalize_ticker_symbols(&valid).unwrap_or_else(|_| default_ticker_symbols());
        self.idle_start_minutes = idle::clamp_minutes(self.idle_start_minutes);
        self
    }
}

fn default_day_night() -> bool { true }  // marquee feature on by default
fn default_logo_enabled() -> bool { true }
fn default_logo_link_url() -> String { DEFAULT_LOGO_LINK_URL.to_string() }

const DEFAULT_LOGO_LINK_URL: &str = "https://www.adaptive-online.com/";

/// The logo link is handed to the OS browser, so only plain web URLs are stored.
fn validate_logo_link(url: &str) -> Result<(), String> {
    if url.is_empty() {
        return Ok(());
    }
    if url.len() > 2048 {
        return Err("Logo link is too long".into());
    }
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("Logo link must be an http(s) URL".into());
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Logo link contains invalid characters".into());
    }
    Ok(())
}

impl Default for GlobePreferences {
    fn default() -> Self {
        Self {
            rotation_speed: default_legacy_rotation_speed(),
            rotation_speed_rad_s: Some(default_legacy_rotation_speed() * LEGACY_FRAMES_PER_SECOND),
            auto_select_interval: 20,
            temperature_unit: String::new(),
            day_night_lighting: default_day_night(),
            logo_enabled: default_logo_enabled(),
            logo_link_url: default_logo_link_url(),
            news_enabled: true,
            weather_enabled: true,
            clouds_enabled: true,
            city_weather_enabled: true,
            storms_enabled: true,
            cloud_opacity: default_cloud_opacity(),
            auto_update_check: true,
            last_update_check: String::new(),
            ticker_enabled: true,
            ticker_symbols: default_ticker_symbols(),
            ticker_direction: default_ticker_direction(),
            ticker_match_rotation: true,
            ticker_speed_px_s: default_ticker_speed_px_s(),
            idle_start_minutes: default_idle_start_minutes(),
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

    serde_json::from_str::<GlobePreferences>(&prefs_content)
        .map(GlobePreferences::migrated)
        .map_err(|e| format!("Failed to parse globe preferences: {}", e))
}

// Save globe preferences
#[tauri::command]
async fn save_globe_preferences(app: AppHandle, mut prefs: GlobePreferences) -> Result<(), String> {
    validate_logo_link(&prefs.logo_link_url)?;
    prefs.ticker_symbols = normalize_ticker_symbols(&prefs.ticker_symbols)?;
    // The Settings form doesn't carry `last_update_check`; keep the stored date so
    // saving settings doesn't trigger a second update check the same day.
    if prefs.last_update_check.is_empty() {
        if let Ok(stored) = get_globe_preferences(app.clone()) {
            prefs.last_update_check = stored.last_update_check;
        }
    }
    prefs.cloud_opacity = prefs.cloud_opacity.min(100);
    let prefs = prefs.migrated();
    let config_dir = get_config_dir(&app)?;
    write_json_atomic(&config_dir.join("globe-preferences.json"), &prefs)
}

/// Record that the daily update check ran (issue #31). `date` is the frontend's local
/// calendar date, YYYY-MM-DD.
#[tauri::command]
async fn record_update_check(app: AppHandle, date: String) -> Result<(), String> {
    if !is_iso_date(&date) {
        return Err(format!("Invalid update-check date: {}", date));
    }
    let mut prefs = get_globe_preferences(app.clone()).unwrap_or_default();
    prefs.last_update_check = date;
    let config_dir = get_config_dir(&app)?;
    write_json_atomic(&config_dir.join("globe-preferences.json"), &prefs)
}

fn is_iso_date(s: &str) -> bool {
    chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok() && s.len() == 10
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
mod ticker_prefs_tests {
    use super::*;

    fn ts(symbol: &str, label: &str) -> TickerSymbol {
        TickerSymbol { symbol: symbol.into(), label: label.into() }
    }

    #[test]
    fn older_globe_prefs_get_ticker_defaults() {
        let p: GlobePreferences =
            serde_json::from_str(r#"{"rotation_speed":0.001,"auto_select_interval":20}"#).unwrap();
        let p = p.migrated();
        assert!(p.ticker_enabled && p.ticker_match_rotation);
        assert_eq!(p.ticker_direction, "rtl");
        assert_eq!(p.ticker_speed_px_s, 60);
        assert_eq!(p.ticker_symbols.len(), 14);
        assert_eq!(p.ticker_symbols[0], ts("^GSPC", "S&P 500"));
        assert_eq!(p.ticker_symbols[7], ts("GBP=X", "USD/GBP"));
        assert_eq!(p.ticker_symbols[13], ts("SOL-USD", "SOL"));
        assert_eq!(GlobePreferences::default().ticker_symbols, p.ticker_symbols);
        assert!(p.ticker_symbols.iter().all(|t| quotes::is_valid_symbol(&t.symbol)));
    }

    #[test]
    fn bad_direction_and_speed_are_fixed_on_load() {
        let load = |extra: &str| -> GlobePreferences {
            serde_json::from_str::<GlobePreferences>(&format!(r#"{{"auto_select_interval":20,{}}}"#, extra))
                .unwrap()
                .migrated()
        };
        assert_eq!(load(r#""ticker_direction":"up""#).ticker_direction, "rtl");
        assert_eq!(load(r#""ticker_direction":"ltr""#).ticker_direction, "ltr");
        assert_eq!(load(r#""ticker_speed_px_s":0"#).ticker_speed_px_s, 10);
        assert_eq!(load(r#""ticker_speed_px_s":5000"#).ticker_speed_px_s, 200);
        assert_eq!(load(r#""ticker_speed_px_s":120"#).ticker_speed_px_s, 120);
        // A hand-edited list keeps its valid entries only.
        let p = load(r#""ticker_symbols":[{"symbol":"a/b","label":"x"},{"symbol":"msft","label":""}]"#);
        assert_eq!(p.ticker_symbols, vec![ts("MSFT", "MSFT")]);
        assert!(load(r#""ticker_symbols":[]"#).ticker_symbols.is_empty());
    }

    #[test]
    fn save_normalizes_ticker_symbols() {
        assert!(normalize_ticker_symbols(&[ts("AAPL", "A"), ts("x?y", "bad")]).is_err());
        let out = normalize_ticker_symbols(&[
            ts(" btc-usd ", "  Bitcoin price in dollars  "),
            ts("BTC-USD", "dupe"),
            ts("^gspc", "   "),
        ])
        .unwrap();
        assert_eq!(out, vec![ts("BTC-USD", "Bitcoin price in"), ts("^GSPC", "^GSPC")]);
        let many: Vec<_> = (0..40).map(|i| ts(&format!("S{}", i), "")).collect();
        assert_eq!(normalize_ticker_symbols(&many).unwrap().len(), 30);
        // Labels cap at 16 characters, not bytes.
        let out = normalize_ticker_symbols(&[ts("X", "日経平均株価指数日経平均株価指数日経")]).unwrap();
        assert_eq!(out[0].label.chars().count(), 16);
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

    #[test]
    fn logo_link_only_allows_web_urls() {
        assert!(validate_logo_link("").is_ok());
        assert!(validate_logo_link(DEFAULT_LOGO_LINK_URL).is_ok());
        assert!(validate_logo_link("http://example.com/a?b=c").is_ok());
        assert!(validate_logo_link("javascript:alert(1)").is_err());
        assert!(validate_logo_link("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_logo_link("https://example.com/\ncalc").is_err()); // control chars
        assert!(validate_logo_link("https://exa mple.com").is_err());
        assert!(validate_logo_link(&format!("https://e.com/{}", "a".repeat(2048))).is_err());
    }

    #[test]
    fn older_globe_prefs_get_logo_defaults() {
        let p: GlobePreferences =
            serde_json::from_str(r#"{"rotation_speed":0.001,"auto_select_interval":20}"#).unwrap();
        assert!(p.logo_enabled);
        assert_eq!(p.logo_link_url, DEFAULT_LOGO_LINK_URL);
        assert!(p.news_enabled && p.weather_enabled);
        assert!(p.clouds_enabled);
        assert!(p.city_weather_enabled);
        assert!(p.storms_enabled);
        assert_eq!(p.cloud_opacity, 60);
    }

    #[test]
    fn legacy_rotation_speed_migrates_to_rad_per_second_once() {
        // Old file: per-frame speed only → ×60 (same apparent speed at 60fps).
        let old: GlobePreferences =
            serde_json::from_str(r#"{"rotation_speed":0.002,"auto_select_interval":20}"#).unwrap();
        assert_eq!(old.rotation_speed_rad_s, None);
        let m = old.migrated();
        assert!((m.rotation_speed_rad_s.unwrap() - 0.12).abs() < 1e-12);

        // Save → load round trip: the new field is present, so no second ×60.
        let json = serde_json::to_string(&m).unwrap();
        let again: GlobePreferences = serde_json::from_str(&json).unwrap();
        let again = again.migrated().migrated();
        assert!((again.rotation_speed_rad_s.unwrap() - 0.12).abs() < 1e-12);
        assert!((again.rotation_speed - 0.002).abs() < 1e-12);

        // New file: rad/s wins, and the legacy field is rewritten to match.
        let new: GlobePreferences = serde_json::from_str(
            r#"{"rotation_speed":0.004,"rotation_speed_rad_s":7.2921159e-5,"auto_select_interval":20}"#,
        )
        .unwrap();
        let new = new.migrated();
        assert_eq!(new.rotation_speed_rad_s, Some(7.2921159e-5));
        assert!((new.rotation_speed - 7.2921159e-5 / 60.0).abs() < 1e-18);

        // Stopped stays stopped; an invalid rad/s falls back to the legacy value.
        let stopped: GlobePreferences =
            serde_json::from_str(r#"{"rotation_speed":0.0,"auto_select_interval":20}"#).unwrap();
        assert_eq!(stopped.migrated().rotation_speed_rad_s, Some(0.0));
        let bad: GlobePreferences = serde_json::from_str(
            r#"{"rotation_speed":0.001,"rotation_speed_rad_s":-1,"auto_select_interval":20}"#,
        )
        .unwrap();
        assert!((bad.migrated().rotation_speed_rad_s.unwrap() - 0.06).abs() < 1e-12);

        // Defaults (no prefs file) and a file without any rotation field.
        // Both are ×300 real speed (issue #36), not the old 0.06 rad/s (×823).
        assert!((GlobePreferences::default().rotation_speed_rad_s.unwrap() - DEFAULT_ROTATION_RAD_S).abs() < 1e-15);
        assert!((DEFAULT_ROTATION_RAD_S / REAL_EARTH_RAD_S - 300.0).abs() < 1e-9);
        let bare: GlobePreferences = serde_json::from_str(r#"{"auto_select_interval":20}"#).unwrap();
        assert!((bare.migrated().rotation_speed_rad_s.unwrap() - DEFAULT_ROTATION_RAD_S).abs() < 1e-15);
    }

    #[test]
    fn older_globe_prefs_get_update_defaults() {
        let p: GlobePreferences =
            serde_json::from_str(r#"{"rotation_speed":0.001,"auto_select_interval":20}"#).unwrap();
        assert!(p.auto_update_check);
        assert_eq!(p.last_update_check, "");
    }

    #[test]
    fn update_check_date_must_be_iso() {
        assert!(is_iso_date("2026-12-09"));
        assert!(!is_iso_date("2026-12-9"));
        assert!(!is_iso_date("2026-13-01"));
        assert!(!is_iso_date(""));
        assert!(!is_iso_date("2026-12-09T00:00:00Z"));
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

/// The extra cities shown when zoomed in (issue #20). Async: half a megabyte, read mid-zoom.
#[tauri::command]
async fn load_extended_cities_json(app: AppHandle) -> Result<String, String> {
    read_data_file(&app, "data/static/cities-extended.json")
}

#[tauri::command]
fn load_cities_json(app: AppHandle) -> Result<String, String> {
    read_data_file(&app, "data/static/cities.json")
}

#[tauri::command]
fn load_countries_meta(app: AppHandle) -> Result<String, String> {
    read_data_file(&app, "data/static/countries-meta.json")
}

#[tauri::command]
fn load_countries_geojson(app: AppHandle) -> Result<String, String> {
    read_data_file(&app, "data/static/countries.geojson")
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

/// Read a bundled data file, given relative to the project root (e.g. "data/static/cities.json"):
/// from the source tree in dev, from the bundle's resources in release.
fn read_data_file(_app: &AppHandle, rel_path: &str) -> Result<String, String> {
    #[cfg(debug_assertions)]
    let path = std::env::current_dir()
        .map_err(|e| format!("Failed to get current directory: {}", e))?
        .parent()
        .ok_or("Failed to get parent directory")?
        .join(rel_path);
    #[cfg(not(debug_assertions))]
    let path = _app.path()
        .resolve(rel_path, BaseDirectory::Resource)
        .map_err(|e| format!("Failed to resolve {} resource path: {}", rel_path, e))?;
    fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read {}: {} (path: {:?})", rel_path, e, path))
}

/// Create a new file only the current user can read (mode 0600 on Unix): preferences.json
/// holds API keys. On Windows, %APPDATA% is already private to the user.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(bytes)
}

#[cfg(all(test, unix))]
mod private_file_tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn json_files_are_private_even_when_replacing_a_readable_one() {
        let path = std::env::temp_dir().join(format!("earth-ss2-private-{}.json", std::process::id()));
        fs::write(&path, "{}").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        write_json_atomic(&path, &serde_json::json!({ "api_key": "x" })).unwrap();
        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        fs::remove_file(&path).unwrap();
        assert_eq!(mode, 0o600);
    }
}

/// Serialize `value` and atomically replace `path` with it (write a temp sibling, then rename).
/// Each write gets its own temp name, so overlapping writes can't clobber each other's temp file.
fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let json = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed to serialize {}: {}", name, e))?;
    let temp = path.with_file_name(format!(
        "{}.{}-{}.tmp", name, std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    write_private(&temp, json.as_bytes())
        .map_err(|e| format!("Failed to write temp file for {}: {}", name, e))?;
    fs::rename(&temp, path).map_err(|e| {
        let _ = fs::remove_file(&temp);
        format!("Failed to replace {}: {}", name, e)
    })
}

/// Serializes read-modify-write of the cache files. The auto-select timer fires
/// independently of user clicks, so two updates can overlap; without this, the later
/// write would drop the entry the earlier one added.
static CACHE_WRITE_LOCK: Mutex<()> = Mutex::new(());

fn lock_cache_writes() -> std::sync::MutexGuard<'static, ()> {
    CACHE_WRITE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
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
    write_json_atomic(&config_dir.join("preferences.json"), &prefs)
}

// Helper function to load RSS feeds list from JSON file
fn load_rss_feeds_list(app: &AppHandle) -> Result<RssFeedList, String> {
    serde_json::from_str(&read_data_file(app, "data/rss-feeds.json")?)
        .map_err(|e| format!("Failed to parse RSS feeds file: {}", e))
}

// Helper: load scrape targets from scrape-targets.json
fn load_scrape_targets(app: &AppHandle) -> Result<HashMap<String, Vec<ScrapeTarget>>, String> {
    serde_json::from_str(&read_data_file(app, "data/scrape-targets.json")?)
        .map_err(|e| format!("Failed to parse scrape-targets.json: {}", e))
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
/// HTTP client for RSS feeds. Several publishers reject requests that send no
/// User-Agent (reqwest sends none by default), so identify as a browser + the app.
fn rss_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(RSS_TIMEOUT_SECS))
        .user_agent(RSS_USER_AGENT)
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))
}

const RSS_TIMEOUT_SECS: u64 = 5;
const RSS_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 EarthScreensaver/1.0";

/// Convert UTF-16 feeds to UTF-8 before parsing. Some publishers (vietnamnews.vn)
/// serve genuine UTF-16LE with no byte-order mark, which the XML parser can't
/// decode. UTF-16 is detected from the BOM or from `<?` encoded as 16-bit units;
/// everything else (UTF-8, Latin-1, …) is passed through untouched.
fn normalize_xml_encoding(bytes: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    let (little_endian, skip) = match bytes {
        [0xFF, 0xFE, ..] => (true, 2),
        [0xFE, 0xFF, ..] => (false, 2),
        [0x3C, 0x00, 0x3F, 0x00, ..] => (true, 0),
        [0x00, 0x3C, 0x00, 0x3F, ..] => (false, 0),
        _ => return std::borrow::Cow::Borrowed(bytes),
    };
    let units: Vec<u16> = bytes[skip..]
        .chunks_exact(2)
        .map(|c| if little_endian { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
        .collect();
    let text = String::from_utf16_lossy(&units);
    // The declaration still says utf-16; make it match the bytes we now hand over.
    let text = match (text.starts_with("<?xml"), text.find("?>")) {
        (true, Some(end)) => format!("<?xml version=\"1.0\" encoding=\"utf-8\"{}", &text[end..]),
        _ => text,
    };
    std::borrow::Cow::Owned(text.into_bytes())
}

/// One feed's usable headlines, each with its parsed publish date (if any).
struct FeedResult {
    items: Vec<(Option<DateTime<chrono::FixedOffset>>, NewsHeadline)>,
}

/// Fetch and parse one RSS 2.0 feed exactly as the app uses it: HTTP status is
/// checked (so a 403/404 page is reported as such, not as a parse error), and
/// only items with both a title and a link count as headlines.
async fn fetch_feed(client: &reqwest::Client, url: &str) -> Result<FeedResult, String> {
    let response = client.get(url).send().await
        .map_err(|e| if e.is_timeout() { "timed out".to_string() } else { format!("request failed: {}", e.without_url()) })?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status));
    }
    let bytes = response.bytes().await
        .map_err(|e| format!("failed to read body: {}", e.without_url()))?;
    let channel = rss::Channel::read_from(&normalize_xml_encoding(&bytes)[..])
        .map_err(|e| format!("not RSS 2.0: {}", e))?;

    let source = channel.title().trim().to_string();
    let items = channel.items()
        .iter()
        .take(10)
        .filter_map(|item| {
            let title = item.title()?.trim();
            let link = item.link()?.trim();
            if title.is_empty() || link.is_empty() {
                return None;
            }
            let parsed = item.pub_date()
                .and_then(|d| DateTime::parse_from_rfc2822(d.trim()).ok())
                .or_else(|| item.dublin_core_ext()
                    .and_then(|dc| dc.dates().first().and_then(|d| DateTime::parse_from_rfc3339(d.trim()).ok())))
                // Some feeds mislabel their timezone (inquirer.net is ~7h ahead); a
                // future date would pin that feed to the top, so clamp it to now.
                .map(|d| if d.with_timezone(&Utc) > Utc::now() { Utc::now().fixed_offset() } else { d });
            Some((parsed, NewsHeadline {
                headline: title.to_string(),
                url: link.to_string(),
                source: source.clone(),
                author: item.author()
                    .map(|a| a.to_string())
                    .or_else(|| item.dublin_core_ext().and_then(|dc| dc.creators().first().cloned())),
                published: parsed
                    .map(|d| d.with_timezone(&Utc).to_rfc3339())
                    .unwrap_or_else(|| Utc::now().to_rfc3339()),
            }))
        })
        .collect::<Vec<_>>();

    if items.is_empty() {
        return Err("feed has no usable items".to_string());
    }
    Ok(FeedResult { items })
}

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

    let client = rss_client()?;

    // Fetch all feeds concurrently; a failing feed just contributes nothing.
    let results = futures::future::join_all(
        feed_urls.iter().map(|url| fetch_feed(&client, url)),
    ).await;

    let mut items: Vec<(Option<DateTime<chrono::FixedOffset>>, NewsHeadline)> = Vec::new();
    for (url, result) in feed_urls.iter().zip(results) {
        match result {
            Ok(feed) => items.extend(feed.items),
            Err(e) => eprintln!("RSS feed {} failed: {}", url, e),
        }
    }

    // Most recent first by *parsed* date (RFC 2822 strings don't sort as text:
    // "Wed, …" > "Mon, …"). Items without a parseable date go last.
    items.sort_by(|a, b| b.0.cmp(&a.0));
    let mut headlines: Vec<NewsHeadline> = items.into_iter().map(|(_, h)| h).collect();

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

/// Read cached news for a country (or "GLOBAL"). With `max_age`, an entry fetched
/// longer ago than that (or with no/unreadable fetch time) is a miss; without it, any age is returned.
fn read_news_cache(app: &AppHandle, country_code: &str, max_age: Option<Duration>) -> Result<Option<NewsResponse>, String> {
    let cache_file = get_cache_dir(app)?.join("news-cache.json");
    if !cache_file.exists() {
        return Ok(None);
    }
    let cache_content = fs::read_to_string(&cache_file)
        .map_err(|e| format!("Failed to read news cache: {}", e))?;
    // A corrupt cache is a miss, not an error — the caller just refetches.
    let mut cache: NewsCache = serde_json::from_str(&cache_content).unwrap_or_default();

    let cache_key = country_code.to_uppercase();
    let headlines = if cache_key == "GLOBAL" {
        std::mem::take(&mut cache.global)
    } else {
        cache.countries.remove(&cache_key).unwrap_or_default()
    };
    if headlines.is_empty() {
        return Ok(None);
    }

    // Freshness is based on when it was fetched, not article dates
    if let Some(max_age) = max_age {
        let fresh = cache.fetched_at.get(&cache_key)
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok())
            .map(|t| Utc::now() - DateTime::<Utc>::from(t) < max_age)
            .unwrap_or(false);
        if !fresh {
            return Ok(None);
        }
    }

    let feed_type = if cache_key == "GLOBAL" {
        "global".to_string()
    } else {
        cache.feed_types.remove(&cache_key).unwrap_or_else(|| "global".to_string())
    };
    Ok(Some(NewsResponse { headlines, feed_type }))
}

// Get news from cache (fresh: fetched < 6 hours ago)
#[tauri::command]
fn get_news_cache(app: AppHandle, country_code: String) -> Result<Option<NewsResponse>, String> {
    read_news_cache(&app, &country_code, Some(Duration::hours(6)))
}

// Get news from cache, ignoring TTL (used as offline fallback)
#[tauri::command]
fn get_stale_news_cache(app: AppHandle, country_code: String) -> Result<Option<NewsResponse>, String> {
    read_news_cache(&app, &country_code, None)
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
    let _guard = lock_cache_writes();

    // Load existing cache or create new one (a corrupt cache starts over)
    let mut cache: NewsCache = if cache_file.exists() {
        let cache_content = fs::read_to_string(&cache_file)
            .map_err(|e| format!("Failed to read news cache: {}", e))?;
        serde_json::from_str(&cache_content).unwrap_or_default()
    } else {
        NewsCache::default()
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

    write_json_atomic(&cache_file, &cache)
}

/// Return current time as Unix timestamp in seconds.
fn current_unix_ts() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Read a cached country entry. With `max_age` (seconds), an older entry is a miss;
/// without it, any age is returned (offline fallback).
fn read_country_cache(app: &AppHandle, iso2: &str, max_age: Option<u64>) -> Result<Option<CountryCacheEntry>, String> {
    let cache_file = get_cache_dir(app)?.join("country-cache-v2.json");
    if !cache_file.exists() {
        return Ok(None);
    }
    let cache_content = fs::read_to_string(&cache_file)
        .map_err(|e| format!("Failed to read country cache: {}", e))?;
    // A corrupt cache is a miss, not an error — the caller just refetches.
    let mut cache: HashMap<String, CountryCacheEntry> = serde_json::from_str(&cache_content)
        .unwrap_or_default();
    let Some(entry) = cache.remove(&iso2.to_uppercase()) else {
        return Ok(None);
    };
    if let Some(max_age) = max_age {
        if current_unix_ts().saturating_sub(entry.cached_at) >= max_age {
            return Ok(None);
        }
    }
    Ok(Some(entry))
}

// Get country data from file cache (returns None on miss or if entry is > 30 days old)
#[tauri::command]
async fn get_country_cache(app: AppHandle, iso2: String) -> Result<Option<serde_json::Value>, String> {
    Ok(read_country_cache(&app, &iso2, Some(country_cache::TTL_SECS))?.map(|e| e.data))
}

// Get country data from file cache ignoring TTL (offline fallback). Returns `{ data, cached_at }`
// so the frontend can tell whether the entry is newer than the bundled World Bank snapshot.
#[tauri::command]
async fn get_stale_country_cache(app: AppHandle, iso2: String) -> Result<Option<CountryCacheEntry>, String> {
    read_country_cache(&app, &iso2, None)
}

// Write country data to file cache, pruned to valid ISO2 keys and at most country_cache::CAP entries
#[tauri::command]
async fn set_country_cache(app: AppHandle, iso2: String, data: serde_json::Value) -> Result<(), String> {
    let cache_dir = get_cache_dir(&app)?;
    let cache_file = cache_dir.join("country-cache-v2.json");
    let valid_keys = read_data_file(&app, "data/static/countries-meta.json")
        .ok()
        .and_then(|raw| country_cache::country_codes_from_meta(&raw));
    let _guard = lock_cache_writes();

    let mut cache: HashMap<String, CountryCacheEntry> = if cache_file.exists() {
        let content = fs::read_to_string(&cache_file)
            .map_err(|e| format!("Failed to read country cache: {}", e))?;
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        HashMap::new()
    };

    cache.insert(iso2.to_uppercase(), CountryCacheEntry { data, cached_at: current_unix_ts() });
    // If the bundled metadata can't be read, skip key validation rather than wipe the cache.
    let valid_keys = valid_keys.unwrap_or_else(|| cache.keys().cloned().collect());
    country_cache::prune_country_cache(&mut cache, &valid_keys, country_cache::CAP);

    write_json_atomic(&cache_file, &cache)
}

// Weather cache is keyed by "{city},{ISO2}" so same-named cities in different
// countries (Victoria/SC vs Victoria/HK) cannot collide.
fn weather_cache_key(city_name: &str, iso2: &str) -> String {
    format!("{},{}", city_name, iso2)
}

/// Fresh-cache TTL for weather. Mirrored by WEATHER_TTL_MS in src/dataService.ts.
const WEATHER_TTL_HOURS: i64 = 12;
/// Upper bound on cached cities (the zoomed-in globe can ask for thousands, issue #20).
/// Room for every bundled city (~5,900): a smaller cap would evict fresh entries and refetch them.
const WEATHER_CACHE_CAP: usize = 6500;

/// Drop the oldest entries beyond `cap`; an unreadable timestamp counts as oldest. As with the
/// country cache, never by TTL: expired entries are what the stale (offline) fallback serves.
fn prune_weather_cache(cache: &mut WeatherCache, cap: usize) {
    if cache.cities.len() <= cap {
        return;
    }
    let mut by_age: Vec<(Option<DateTime<Utc>>, String)> = cache.cities.iter()
        .map(|(k, d)| (DateTime::parse_from_rfc3339(&d.last_updated).ok().map(Into::into), k.clone()))
        .collect();
    by_age.sort(); // None sorts first
    let excess = by_age.len() - cap;
    for (_, k) in by_age.into_iter().take(excess) {
        cache.cities.remove(&k);
    }
}

// Helper: write weather data to file cache
async fn write_weather_cache_file(app: &AppHandle, city_name: &str, iso2: &str, weather_data: &WeatherData) -> Result<(), String> {
    let cache_dir = get_cache_dir(app)?;
    let cache_file = cache_dir.join("weather-cache-v2.json");
    let _guard = lock_cache_writes();

    let mut cache: WeatherCache = if cache_file.exists() {
        let content = fs::read_to_string(&cache_file)
            .map_err(|e| format!("Failed to read weather cache: {}", e))?;
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        WeatherCache::default()
    };

    cache.cities.insert(weather_cache_key(city_name, iso2), weather_data.clone());
    prune_weather_cache(&mut cache, WEATHER_CACHE_CAP);

    write_json_atomic(&cache_file, &cache)
}

/// OWM query parameters that say where: `lat`/`lon` when both are given, else `q={city},{ISO2}`.
fn weather_location_query(
    city_name: &str, iso2: &str, lat: Option<f64>, lon: Option<f64>,
) -> Result<Vec<(&'static str, String)>, String> {
    let (Some(lat), Some(lon)) = (lat, lon) else {
        return Ok(vec![("q", format!("{},{}", city_name, iso2))]);
    };
    // NaN and infinities are in neither range.
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
        return Err(format!("Invalid coordinates: {}, {}", lat, lon));
    }
    Ok(vec![("lat", lat.to_string()), ("lon", lon.to_string())])
}

#[tauri::command]
async fn fetch_weather(
    app: AppHandle, city_name: String, iso2: String, lat: Option<f64>, lon: Option<f64>,
) -> Result<WeatherData, String> {
    let mut query = weather_location_query(&city_name, &iso2, lat, lon)?;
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
    query.push(("units", "imperial".to_string()));
    query.push(("appid", prefs.api_key.clone()));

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
        .map_err(|e| format!("Failed to parse weather response: {}", e.without_url()))?;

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

/// Take the entries for `keys` out of `cache`. With `max_age`, older entries (or ones with an
/// unreadable timestamp) are a miss; without it, any age is returned.
fn take_weather_entries(mut cache: WeatherCache, keys: &[String], max_age: Option<Duration>) -> HashMap<String, WeatherData> {
    let now = Utc::now();
    let fresh = |data: &WeatherData| match max_age {
        None => true,
        Some(max_age) => DateTime::parse_from_rfc3339(&data.last_updated)
            .map(|t| now - DateTime::<Utc>::from(t) < max_age)
            .unwrap_or(false),
    };
    keys.iter()
        .filter_map(|k| cache.cities.remove_entry(k))
        .filter(|(_, data)| fresh(data))
        .collect()
}

/// Read cached weather for several "{city},{ISO2}" keys with one file read.
fn read_weather_cache_batch(app: &AppHandle, keys: &[String], max_age: Option<Duration>) -> Result<HashMap<String, WeatherData>, String> {
    let cache_file = get_cache_dir(app)?.join("weather-cache-v2.json");
    if !cache_file.exists() {
        return Ok(HashMap::new());
    }
    let cache_content = fs::read_to_string(&cache_file)
        .map_err(|e| format!("Failed to read weather cache: {}", e))?;
    // A corrupt cache is a miss, not an error — the caller just refetches.
    let cache: WeatherCache = serde_json::from_str(&cache_content).unwrap_or_default();
    Ok(take_weather_entries(cache, keys, max_age))
}

fn read_weather_cache(app: &AppHandle, city_name: &str, iso2: &str, max_age: Option<Duration>) -> Result<Option<WeatherData>, String> {
    let key = weather_cache_key(city_name, iso2);
    Ok(read_weather_cache_batch(app, std::slice::from_ref(&key), max_age)?.remove(&key))
}

#[tauri::command]
fn get_weather_cache(app: AppHandle, city_name: String, iso2: String) -> Result<Option<WeatherData>, String> {
    read_weather_cache(&app, &city_name, &iso2, Some(Duration::hours(WEATHER_TTL_HOURS)))
}

/// Fresh (< 12h) cached weather for the given "{city},{ISO2}" keys. Misses are absent from the map.
#[tauri::command]
async fn get_weather_cache_batch(app: AppHandle, keys: Vec<String>) -> Result<HashMap<String, WeatherData>, String> {
    read_weather_cache_batch(&app, &keys, Some(Duration::hours(WEATHER_TTL_HOURS)))
}

#[tauri::command]
fn get_stale_weather_cache(app: AppHandle, city_name: String, iso2: String) -> Result<Option<WeatherData>, String> {
    read_weather_cache(&app, &city_name, &iso2, None)
}

#[tauri::command]
async fn update_weather_cache(app: AppHandle, city_name: String, iso2: String, weather_data: WeatherData) -> Result<(), String> {
    write_weather_cache_file(&app, &city_name, &iso2, &weather_data).await
}

#[cfg(test)]
mod weather_tests {
    use super::*;

    fn weather(last_updated: &str) -> WeatherData {
        WeatherData {
            temp: 50.0,
            temp_unit: "F".into(),
            conditions: "Clear".into(),
            icon: "01d".into(),
            last_updated: last_updated.into(),
        }
    }

    fn cache(entries: &[(&str, &str)]) -> WeatherCache {
        WeatherCache { cities: entries.iter().map(|(k, t)| (k.to_string(), weather(t))).collect() }
    }

    fn sorted_keys(cities: &HashMap<String, WeatherData>) -> Vec<&str> {
        let mut keys: Vec<&str> = cities.keys().map(String::as_str).collect();
        keys.sort();
        keys
    }

    #[test]
    fn prune_drops_oldest_beyond_cap() {
        let mut c = cache(&[
            ("New,FR", "2026-12-03T00:00:00+00:00"),
            ("Old,FR", "2026-12-01T00:00:00+00:00"),
            // 2026-12-02T01:00Z: later than "Mid" although it sorts first as text.
            ("Offset,FR", "2026-12-01T23:00:00-02:00"),
            ("Mid,FR", "2026-12-02T00:00:00+00:00"),
            ("Bad,FR", "not a date"),
        ]);
        prune_weather_cache(&mut c, 2);
        assert_eq!(sorted_keys(&c.cities), ["New,FR", "Offset,FR"]);
    }

    #[test]
    fn prune_keeps_expired_entries_within_cap() {
        let mut c = cache(&[("A,FR", "1970-01-01T00:00:00Z"), ("B,FR", "bad")]);
        prune_weather_cache(&mut c, 2);
        assert_eq!(c.cities.len(), 2);
    }

    #[test]
    fn batch_returns_only_requested_entries_and_applies_max_age() {
        let fresh = (Utc::now() - Duration::hours(11)).to_rfc3339();
        let expired = (Utc::now() - Duration::hours(13)).to_rfc3339();
        let entries = [("Fresh,FR", fresh.as_str()), ("Expired,FR", &expired), ("Bad,FR", "bad"), ("Other,FR", &fresh)];
        let keys = ["Fresh,FR", "Fresh,FR", "Expired,FR", "Bad,FR", "Missing,FR"].map(String::from);
        let got = take_weather_entries(cache(&entries), &keys, Some(Duration::hours(12)));
        assert_eq!(sorted_keys(&got), ["Fresh,FR"]);
        let any_age = take_weather_entries(cache(&entries), &keys, None);
        assert_eq!(sorted_keys(&any_age), ["Bad,FR", "Expired,FR", "Fresh,FR"]);
    }

    #[test]
    fn location_query_uses_coordinates_only_when_both_are_given() {
        let by_name = vec![("q", "San José,CR".to_string())];
        assert_eq!(weather_location_query("San José", "CR", None, None).unwrap(), by_name);
        assert_eq!(weather_location_query("San José", "CR", Some(9.9), None).unwrap(), by_name);
        assert_eq!(
            weather_location_query("San José", "CR", Some(9.93), Some(-84.08)).unwrap(),
            vec![("lat", "9.93".to_string()), ("lon", "-84.08".to_string())]
        );
    }

    #[test]
    fn location_query_rejects_out_of_range_coordinates() {
        let ok = |lat, lon| weather_location_query("X", "FR", Some(lat), Some(lon)).is_ok();
        assert!(ok(90.0, 180.0) && ok(-90.0, -180.0) && ok(0.0, 0.0));
        assert!(!ok(90.1, 0.0) && !ok(0.0, -180.1));
        assert!(!ok(f64::NAN, 0.0) && !ok(0.0, f64::INFINITY));
    }

    #[test]
    fn city_weather_preference_defaults_on_and_survives_a_round_trip() {
        assert!(GlobePreferences::default().city_weather_enabled);
        let off: GlobePreferences = serde_json::from_str(
            r#"{"rotation_speed":0.001,"auto_select_interval":20,"city_weather_enabled":false}"#,
        )
        .unwrap();
        let again: GlobePreferences =
            serde_json::from_str(&serde_json::to_string(&off.migrated()).unwrap()).unwrap();
        assert!(!again.city_weather_enabled);
    }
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
async fn fetch_forecast(
    app: AppHandle, city_name: String, iso2: String, lat: Option<f64>, lon: Option<f64>,
) -> Result<Vec<ForecastEntry>, String> {
    let mut query = weather_location_query(&city_name, &iso2, lat, lon)?;
    let prefs = get_weather_preferences(app)?;

    if prefs.api_key.trim().is_empty() {
        return Err("No OpenWeatherMap API key configured".to_string());
    }

    let api_url = if prefs.api_url.trim().is_empty() {
        DEFAULT_WEATHER_API_URL.to_string()
    } else {
        prefs.api_url.clone()
    };

    // Located like fetch_weather so the callout's forecast matches the
    // same city its current conditions resolved to.
    let url = format!("{}/forecast", api_url.trim_end_matches('/'));
    query.push(("units", "imperial".to_string()));
    query.push(("cnt", "40".to_string()));
    query.push(("appid", prefs.api_key.clone()));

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
        .map_err(|e| format!("Failed to parse forecast response: {}", e.without_url()))?;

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

/// Whether this process was started with a screensaver flag (/s, /c or /p; -s or -c off Windows).
struct LaunchedAsScreensaver(bool);

#[tauri::command]
fn get_screensaver_status(
    app: AppHandle,
    launched: tauri::State<'_, LaunchedAsScreensaver>,
) -> Result<screensaver::ScreensaverStatus, String> {
    let prompted = get_config_dir(&app)?.join(screensaver::PROMPTED_MARKER).exists();
    Ok(screensaver::status(prompted, launched.0))
}

/// Record that the first-run "make this your screensaver?" prompt was answered.
#[tauri::command]
fn mark_screensaver_prompted(app: AppHandle) -> Result<(), String> {
    let marker = get_config_dir(&app)?.join(screensaver::PROMPTED_MARKER);
    fs::write(&marker, Utc::now().to_rfc3339())
        .map_err(|e| format!("Failed to write {}: {}", marker.display(), e))
}

#[tauri::command]
fn set_as_screensaver() -> Result<(), String> {
    screensaver::install_as_current()
}

/// Tells the frontend how the app was launched. An initialization script runs before any page
/// script on every platform; `window.eval` at setup could land before the page existed.
fn launch_mode_plugin(mode: Option<ScreensaverMode>) -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let script = match mode {
        // Any key exits, like a Windows screensaver.
        Some(ScreensaverMode::Run) => "window.__SCREENSAVER_RUN__ = true;",
        // Settings open immediately.
        Some(ScreensaverMode::Configure) => "window.__SCREENSAVER_CONFIGURE__ = true;",
        _ => "",
    };
    tauri::plugin::Builder::new("launch-mode").js_init_script(script).build()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    // Login item for "Start when idle": no window, never gets as far as Tauri.
    #[cfg(unix)]
    if args.first().is_some_and(|a| a == idle::WATCH_FLAG) {
        std::process::exit(idle::watch());
    }

    let mode = screensaver::parse_mode(&args, cfg!(windows));

    // /p <hwnd> preview: paint a static globe thumbnail into the Screen Saver Settings
    // window and exit when Windows destroys it. Handled here, in whichever copy Windows
    // started (the image is embedded), so no install-dir relaunch and no WebView.
    if mode == Some(ScreensaverMode::Preview) {
        #[cfg(windows)]
        if let Some(parent) = preview::parse_preview_hwnd(&args) {
            preview::run_preview(parent);
        }
        std::process::exit(0);
    }

    // Started as the System32 `.scr` copy: run the installed exe instead (it has the
    // bundled data files next to it) and exit when it does.
    #[cfg(windows)]
    screensaver::relaunch_from_install_dir();

    // Tells the idle watcher that a globe is open, for as long as this process lives.
    #[cfg(unix)]
    let _open = idle::mark_open();

    tauri::Builder::default()
        .manage(LaunchedAsScreensaver(mode.is_some()))
        .manage(self_update::Installing::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if tauri::Manager::state::<self_update::Installing>(window).is_active() {
                    api.prevent_close();
                }
            }
        })
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(launch_mode_plugin(mode))
        .invoke_handler(tauri::generate_handler![
            load_countries_geojson,
            load_countries_meta,
            load_cities_json,
            load_extended_cities_json,
            fetch_rss_feeds,
            fetch_newsapi,
            get_news_cache,
            get_stale_news_cache,
            update_news_cache,
            get_weather_preferences,
            save_weather_preferences,
            get_globe_preferences,
            save_globe_preferences,
            record_update_check,
            self_update::can_self_update,
            self_update::restart_after_update,
            self_update::begin_update_install,
            self_update::end_update_install,
            idle::get_idle_start_status,
            idle::set_idle_start,
            get_country_cache,
            get_stale_country_cache,
            set_country_cache,
            fetch_scraped_headlines,
            fetch_weather,
            get_weather_cache,
            get_weather_cache_batch,
            get_stale_weather_cache,
            update_weather_cache,
            fetch_forecast,
            save_logo,
            load_logo,
            remove_logo,
            clouds::fetch_cloud_tiles,
            clouds::get_cloud_cache,
            clouds::get_cloud_meta,
            storms::fetch_storms,
            storms::get_storms_cache,
            quotes::fetch_quotes,
            quotes::get_quotes_cache,
            quotes::get_stale_quotes_cache,
            quotes::search_symbols,
            get_screensaver_status,
            mark_screensaver_prompted,
            set_as_screensaver
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Network health check for every feed in data/rss-feeds.json, using exactly the
/// app's fetch path (`fetch_feed`). Opt-in because it hits ~70 real servers:
///
///   cargo test feed_health -- --ignored --nocapture
///   FEEDS_FILE=path/to/candidates.json cargo test feed_health -- --ignored --nocapture
///
/// Fails if any feed errors, has no usable items, or is stale (newest item > 7 days).
#[cfg(test)]
mod feed_parsing_tests {
    use super::*;

    const FEED: &str = r#"<?xml version="1.0" encoding="utf-16"?><rss version="2.0"><channel><title>T</title><link>https://x</link><description>d</description><item><title>Hà Nội</title><link>https://x/a</link></item></channel></rss>"#;

    fn utf16(s: &str, le: bool, bom: bool) -> Vec<u8> {
        let mut out = Vec::new();
        if bom { out.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] }); }
        for u in s.encode_utf16() { out.extend_from_slice(&if le { u.to_le_bytes() } else { u.to_be_bytes() }); }
        out
    }

    #[test]
    fn utf16le_without_bom_parses() {
        // The vietnamnews.vn case: real UTF-16LE, no byte-order mark.
        let bytes = utf16(FEED, true, false);
        assert!(rss::Channel::read_from(&bytes[..]).is_err(), "precondition: parser can't read it raw");
        let ch = rss::Channel::read_from(&normalize_xml_encoding(&bytes)[..]).expect("parses after normalising");
        assert_eq!(ch.items()[0].title(), Some("Hà Nội"));
    }

    #[test]
    fn utf16_with_bom_and_big_endian_parse() {
        for (le, bom) in [(true, true), (false, true), (false, false)] {
            let bytes = utf16(FEED, le, bom);
            let ch = rss::Channel::read_from(&normalize_xml_encoding(&bytes)[..])
                .unwrap_or_else(|e| panic!("le={le} bom={bom}: {e}"));
            assert_eq!(ch.items()[0].title(), Some("Hà Nội"));
        }
    }

    #[test]
    fn utf8_is_passed_through_untouched() {
        let utf8 = br#"<?xml version="1.0" encoding="utf-8"?><rss/>"#;
        assert!(matches!(normalize_xml_encoding(utf8), std::borrow::Cow::Borrowed(_)));
    }

    #[test]
    fn rfc2822_dates_sort_chronologically_not_alphabetically() {
        // As strings, "Wed" > "Mon"; as dates, Monday 10th is later than Wednesday 5th.
        let mon = DateTime::parse_from_rfc2822("Mon, 10 Nov 2025 09:00:00 GMT").unwrap();
        let wed = DateTime::parse_from_rfc2822("Wed, 05 Nov 2025 09:00:00 GMT").unwrap();
        let mut v = vec![(Some(wed), "wed"), (None, "undated"), (Some(mon), "mon")];
        v.sort_by(|a, b| b.0.cmp(&a.0));
        assert_eq!(v.iter().map(|x| x.1).collect::<Vec<_>>(), ["mon", "wed", "undated"]);
    }
}

#[cfg(test)]
mod feed_health {
    use super::*;

    const STALE_AFTER_DAYS: i64 = 7;

    #[tokio::test]
    #[ignore]
    async fn feed_health() {
        let path = std::env::var("FEEDS_FILE").unwrap_or_else(|_| "../data/rss-feeds.json".to_string());
        let list: RssFeedList = serde_json::from_str(&fs::read_to_string(&path).expect("read feeds file"))
            .expect("parse feeds file");

        let mut feeds: Vec<(String, String)> = list.global.iter().map(|u| ("GLOBAL".to_string(), u.clone())).collect();
        let mut codes: Vec<_> = list.countries.keys().cloned().collect();
        codes.sort();
        for code in codes {
            for u in &list.countries[&code] {
                feeds.push((code.clone(), u.clone()));
            }
        }

        let client = rss_client().unwrap();
        let mut results = futures::future::join_all(feeds.iter().map(|(_, u)| fetch_feed(&client, u))).await;

        // Retry failures once after a pause: with ~70 servers, one-off timeouts and
        // dropped connections are routine. Only persistent failures are reported.
        let failed: Vec<usize> = results.iter().enumerate().filter(|(_, r)| r.is_err()).map(|(i, _)| i).collect();
        if !failed.is_empty() {
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            let retried = futures::future::join_all(failed.iter().map(|&i| fetch_feed(&client, &feeds[i].1))).await;
            for (&i, r) in failed.iter().zip(retried) {
                if r.is_ok() {
                    println!("(transient failure on first try, ok on retry: {})", feeds[i].1);
                }
                results[i] = r;
            }
        }

        let now = Utc::now();
        let mut bad = Vec::new();
        for ((code, url), result) in feeds.iter().zip(results) {
            let line = match result {
                Ok(feed) => {
                    let newest = feed.items.iter().filter_map(|(d, _)| *d).max();
                    match newest {
                        Some(d) if (now - d.with_timezone(&Utc)).num_days() > STALE_AFTER_DAYS => {
                            let msg = format!("STALE newest item {} days old", (now - d.with_timezone(&Utc)).num_days());
                            bad.push(format!("{code} {url}: {msg}"));
                            msg
                        }
                        Some(d) => format!("ok    {:>2} items, newest {}h ago", feed.items.len(), (now - d.with_timezone(&Utc)).num_hours()),
                        None => format!("ok    {:>2} items (no dates)", feed.items.len()),
                    }
                }
                Err(e) => {
                    bad.push(format!("{code} {url}: {e}"));
                    format!("FAIL  {e}")
                }
            };
            println!("{code:<6} {line:<45} {url}");
        }
        println!("\n{} feeds, {} failing", feeds.len(), bad.len());
        assert!(bad.is_empty(), "failing feeds:\n{}", bad.join("\n"));
    }
}
