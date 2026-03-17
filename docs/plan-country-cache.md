# Plan: Persistent Country Data File Cache

## Status: COMPLETED

## TODOs

- [ ] **Stale offline fallback** — the plan describes a step 4 (stale file cache when network fails), but the current implementation returns `null` on cache miss without a stale fallback; add a `get_stale_country_cache` Tauri command and call it in `getCountryData` when the network fetch fails
- [ ] **Parallel REST Countries + World Bank** — `fetchRestCountriesData` and `fetchWorldBankGDP` are still called sequentially; wrap with `Promise.all` (separate from the parallel-fetches plan which covers weather+news)
- [ ] **Cache invalidation UI** — no user-facing way to force-refresh country data; consider a "Clear cache" button in the Settings modal
- [ ] **Cache size management** — no eviction policy; after visiting many countries the file grows indefinitely; consider capping at 250 entries or evicting LRU entries older than TTL

---

## Problem

REST Countries data (population, capital, languages, currencies, flag URL, region, area) and World Bank GDP data are fetched fresh on every app restart. The in-memory Map cache is lost when the app closes. These are effectively static datasets that change at most annually — re-fetching them every session wastes bandwidth and adds latency on every first select per session.

**Desired behaviour**: First select of a country reads from file cache if the entry is < 30 days old. Network fetch only happens on cache miss or expiry.

---

## Architecture

```
getCountryData(iso2)
  │
  ├─ 1. In-memory cache hit → return immediately (no change)
  │
  ├─ 2. File cache hit (< 30d) → load into memory cache + return
  │
  ├─ 3. REST Countries API + World Bank API (parallel)
  │       → write to file cache + memory cache + return
  │
  └─ 4. Stale file cache (any age) → offline fallback
         On miss → return minimal stub { iso2 } (show "Data unavailable")
```

---

## Changes Required

### 1. `src-tauri/src/main.rs`

#### a. `CountryCacheEntry` struct
```rust
#[derive(Debug, Serialize, Deserialize, Clone)]
struct CountryCacheEntry {
    data: serde_json::Value,   // store as raw JSON — avoids tight coupling to CountryData shape
    cached_at: u64,            // Unix timestamp seconds
}
```

#### b. `get_country_cache(iso2)` command
```rust
#[tauri::command]
async fn get_country_cache(iso2: String) -> Result<Option<serde_json::Value>, String> {
    let path = get_cache_path("country-cache.json")?;
    let cache: HashMap<String, CountryCacheEntry> = read_json_file(&path).unwrap_or_default();
    if let Some(entry) = cache.get(&iso2) {
        let age_secs = current_unix_ts() - entry.cached_at;
        if age_secs < 30 * 24 * 3600 {
            return Ok(Some(entry.data.clone()));
        }
    }
    Ok(None)   // miss or expired
}
```

#### c. `set_country_cache(iso2, data)` command
```rust
#[tauri::command]
async fn set_country_cache(iso2: String, data: serde_json::Value) -> Result<(), String> {
    let path = get_cache_path("country-cache.json")?;
    let mut cache: HashMap<String, CountryCacheEntry> = read_json_file(&path).unwrap_or_default();
    cache.insert(iso2, CountryCacheEntry { data, cached_at: current_unix_ts() });
    write_json_file(&path, &cache)
}
```

Register both in `invoke_handler![]`.

**Helper note**: `get_cache_path(filename)` and `read_json_file` / `write_json_file` / `current_unix_ts()` are patterns already established by the weather/news cache commands — extract or copy as needed.

#### d. Cache file location
`data/cache/country-cache.json` in dev; `%APPDATA%/earth-screensaver/cache/country-cache.json` in prod — consistent with weather/news cache location logic.

---

### 2. `src/dataService.ts`

#### a. Update `getCountryData`

```typescript
export async function getCountryData(iso2: string): Promise<CountryData | null> {
  // 1. In-memory cache
  if (countryCache.has(iso2)) return countryCache.get(iso2)!;

  // 2. File cache (via Tauri)
  try {
    const cached = await invoke<CountryData | null>('get_country_cache', { iso2 });
    if (cached) {
      countryCache.set(iso2, cached);
      return cached;
    }
  } catch { /* non-Tauri env — silently skip */ }

  // 3. Network fetch (REST Countries + World Bank in parallel — existing logic)
  const data = await fetchRestCountriesData(iso2);   // already fetches GDP inside
  if (data) {
    countryCache.set(iso2, data);
    // write-behind: don't await, fire and forget
    invoke('set_country_cache', { iso2, data }).catch(() => {});
  }
  return data ?? null;
}
```

No changes to `fetchRestCountriesData` or `fetchWorldBankGDP` — they remain as-is and are only called on cache miss.

---

## Cache File Format

`data/cache/country-cache.json`:
```json
{
  "US": { "data": { "name": "United States", "capital": "Washington, D.C.", ... }, "cached_at": 1741000000 },
  "GB": { "data": { ... }, "cached_at": 1741000000 }
}
```

---

## TTL Choice: 30 Days

Country metadata (borders, capital, language, population) changes very rarely. 30 days balances staleness risk against the benefit of not refetching. The user can force a refresh by deleting `country-cache.json`.

---

## Files Changed

| File | Change |
|------|--------|
| `src-tauri/src/main.rs` | `CountryCacheEntry` struct, `get_country_cache`, `set_country_cache` commands |
| `src/dataService.ts` | Add file cache tier to `getCountryData` |

---

## Verification

1. `npm run dev` → select a country → check `data/cache/country-cache.json` is created with the entry
2. Restart dev server → select same country → DevTools Network: REST Countries and World Bank requests should **not** fire
3. Delete `country-cache.json` → restart → select country → requests fire again and cache is re-populated
4. Manually set `cached_at` to a timestamp 31 days in the past → restart → requests fire (expired entry)
