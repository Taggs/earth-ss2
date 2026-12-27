// Active tropical cyclones from GDACS (issue #32), keyless and global. Fetched with reqwest,
// so no HTTP capability scope is involved. Cache: data/cache/storms-cache.json.
// The refresh rules are in src/stormLogic.ts.

use super::{current_unix_ts, get_cache_dir, lock_cache_writes, write_json_atomic, RSS_USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use tauri::AppHandle;

/// Without `alertlevel`, GDACS leaves out Green storms, which are most of them.
const STORMS_URL: &str =
    "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC&alertlevel=green;orange;red";
const STORMS_CACHE: &str = "storms-cache.json";

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Storm {
    pub id: u64,
    /// As GDACS gives it, e.g. "ZITA-26".
    pub name: String,
    /// "Green", "Orange" or "Red".
    pub alert: String,
    pub lat: f64,
    pub lon: f64,
    /// The highest wind of the storm's whole life, not the current one, e.g.
    /// "Tropical Storm (maximum wind speed of 120 km/h)".
    pub severity: String,
    /// When it was at `lat`/`lon`: UTC, without a zone suffix.
    pub position_time: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct StormReport {
    /// Unix seconds.
    pub fetched_at: u64,
    pub storms: Vec<Storm>,
}

/// Current storms in a GDACS event list. None if it isn't one (an error page must not look like "no storms").
fn parse_storms(body: &Value) -> Option<Vec<Storm>> {
    let features = body.get("features")?.as_array()?;
    Some(features.iter().filter_map(parse_storm).collect())
}

fn parse_storm(feature: &Value) -> Option<Storm> {
    let p = feature.get("properties")?;
    let text = |key: &str| p.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
    // GDACS sends the flag as a string; accept a real boolean too.
    let current = p.get("iscurrent").is_some_and(|v| v.as_bool() == Some(true) || v.as_str() == Some("true"));
    if !current || text("eventtype") != "TC" {
        return None;
    }
    let point = feature.pointer("/geometry/coordinates")?.as_array()?;
    let (lon, lat) = (point.first()?.as_f64()?, point.get(1)?.as_f64()?);
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
        return None;
    }
    Some(Storm {
        id: p.get("eventid")?.as_u64()?,
        name: text("eventname"),
        alert: text("alertlevel"),
        lat,
        lon,
        severity: p.pointer("/severitydata/severitytext").and_then(Value::as_str).unwrap_or_default().to_string(),
        position_time: text("todate"),
    })
}

async fn download() -> Result<Vec<Storm>, String> {
    let resp = reqwest::Client::builder()
        .user_agent(RSS_USER_AGENT)
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?
        .get(STORMS_URL)
        .send()
        .await
        .map_err(|e| format!("Storm request failed: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("GDACS returned HTTP {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| format!("GDACS: bad JSON: {}", e))?;
    parse_storms(&body).ok_or_else(|| "GDACS: not an event list".to_string())
}

#[tauri::command]
pub async fn fetch_storms(app: AppHandle) -> Result<StormReport, String> {
    let report = StormReport { storms: download().await?, fetched_at: current_unix_ts() };
    let path = get_cache_dir(&app)?.join(STORMS_CACHE);
    let _guard = lock_cache_writes();
    write_json_atomic(&path, &report)?;
    Ok(report)
}

/// The last report if it is no older than `max_age_secs`. A corrupt file is a miss.
#[tauri::command]
pub fn get_storms_cache(app: AppHandle, max_age_secs: u64) -> Result<Option<StormReport>, String> {
    let path = get_cache_dir(&app)?.join(STORMS_CACHE);
    let report = fs::read_to_string(path).ok().and_then(|s| serde_json::from_str::<StormReport>(&s).ok());
    Ok(report.filter(|r| current_unix_ts().saturating_sub(r.fetched_at) <= max_age_secs))
}

#[cfg(test)]
mod storm_tests {
    use super::*;

    #[test]
    fn keeps_only_current_storms_with_lat_and_lon_the_right_way_round() {
        let body = serde_json::from_str(include_str!("../../tests/fixtures/gdacs-tc.json")).unwrap();
        let storms = parse_storms(&body).unwrap();
        assert_eq!(storms, [Storm {
            id: 1001357,
            name: "ZITA-26".into(),
            alert: "Green".into(),
            lat: -15.3,
            lon: -148.9,
            severity: "Tropical Storm (maximum wind speed of 120 km/h)".into(),
            position_time: "2026-12-25T06:00:00".into(),
        }]);
    }

    #[test]
    fn an_empty_list_is_no_storms_but_anything_else_is_an_error() {
        assert_eq!(parse_storms(&serde_json::json!({"features": []})), Some(vec![]));
        assert_eq!(parse_storms(&serde_json::json!({"message": "Eventtype is required."})), None);
    }

    /// `cargo test live_storms -- --ignored --nocapture`
    #[test]
    #[ignore = "hits live GDACS"]
    fn live_storms() {
        for s in tauri::async_runtime::block_on(download()).unwrap() {
            println!("{:?}", s);
        }
    }
}
