//! Country data cache (`cache/country-cache-v2.json`): entry type and pure pruning policy.
//! The Tauri commands that read/write the file live in `main.rs`.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Fresh-cache TTL for country data (population/GDP change at most annually).
pub const TTL_SECS: u64 = 30 * 24 * 3600;
/// Upper bound on entries. Keys are ISO2 codes (~250), so this is only a backstop.
pub const CAP: usize = 300;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct CountryCacheEntry {
    pub data: serde_json::Value, // raw JSON — avoids tight coupling to the frontend CountryData shape
    pub cached_at: u64,          // Unix timestamp seconds
}

/// Keep the cache bounded: drop keys that are not a known ISO2 code, then, if more than
/// `cap` remain, drop the oldest by `cached_at`. Deliberately **no TTL eviction** — expired
/// entries are exactly what the stale (offline) fallback serves.
pub fn prune_country_cache(
    cache: &mut HashMap<String, CountryCacheEntry>,
    valid_keys: &HashSet<String>,
    cap: usize,
) {
    cache.retain(|k, _| valid_keys.contains(k));
    if cache.len() > cap {
        let mut by_age: Vec<(u64, String)> =
            cache.iter().map(|(k, e)| (e.cached_at, k.clone())).collect();
        by_age.sort();
        let excess = cache.len() - cap;
        for (_, k) in by_age.into_iter().take(excess) {
            cache.remove(&k);
        }
    }
}

/// ISO2 codes (upper-case) from the contents of `data/static/countries-meta.json`.
/// None if it does not parse or has no `countries` object.
pub fn country_codes_from_meta(meta_json: &str) -> Option<HashSet<String>> {
    let parsed: serde_json::Value = serde_json::from_str(meta_json).ok()?;
    let countries = parsed.get("countries")?.as_object()?;
    Some(countries.keys().map(|k| k.to_uppercase()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(cached_at: u64) -> CountryCacheEntry {
        CountryCacheEntry { data: serde_json::json!({}), cached_at }
    }

    fn keys(cache: &HashMap<String, CountryCacheEntry>) -> Vec<String> {
        let mut k: Vec<_> = cache.keys().cloned().collect();
        k.sort();
        k
    }

    fn set(codes: &[&str]) -> HashSet<String> {
        codes.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn prune_removes_invalid_keys() {
        let mut cache = HashMap::from([
            ("US".to_string(), entry(1)),
            ("GB".to_string(), entry(2)),
            ("XX".to_string(), entry(3)),
            ("us".to_string(), entry(4)),
            ("Paris,FR".to_string(), entry(5)),
        ]);
        prune_country_cache(&mut cache, &set(&["US", "GB"]), CAP);
        assert_eq!(keys(&cache), vec!["GB", "US"]);
    }

    #[test]
    fn prune_enforces_cap_oldest_first() {
        let mut cache = HashMap::from([
            ("AA".to_string(), entry(40)),
            ("BB".to_string(), entry(10)),
            ("CC".to_string(), entry(30)),
            ("DD".to_string(), entry(20)),
        ]);
        prune_country_cache(&mut cache, &set(&["AA", "BB", "CC", "DD"]), 2);
        assert_eq!(keys(&cache), vec!["AA", "CC"]);
    }

    #[test]
    fn prune_keeps_valid_entries_regardless_of_age() {
        // cached_at 0 (1970) is far past the TTL but is kept: the stale fallback needs it.
        let mut cache = HashMap::from([("FR".to_string(), entry(0)), ("DE".to_string(), entry(1))]);
        prune_country_cache(&mut cache, &set(&["FR", "DE"]), CAP);
        assert_eq!(keys(&cache), vec!["DE", "FR"]);
    }

    #[test]
    fn country_codes_parse_from_meta() {
        let codes = country_codes_from_meta(r#"{"_meta":{},"countries":{"US":{},"gb":{}}}"#).unwrap();
        assert_eq!(codes, set(&["US", "GB"]));
        assert!(country_codes_from_meta("not json").is_none());
        assert!(country_codes_from_meta(r#"{"_meta":{}}"#).is_none());
    }

    #[test]
    fn bundled_meta_yields_about_250_codes() {
        let raw = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../data/static/countries-meta.json"),
        )
        .expect("bundled countries-meta.json");
        let codes = country_codes_from_meta(&raw).expect("parses");
        assert!(codes.len() >= 240 && codes.len() <= CAP, "got {}", codes.len());
        assert!(codes.contains("US") && codes.contains("GB"));
    }
}
