# Plan: Parallel Data Fetches in selectCountry

## Status: COMPLETED

## TODOs

- [ ] **Parallel REST Countries + World Bank** — `getCountryData` still fetches REST Countries then World Bank sequentially; parallelise with `Promise.all([fetchRestCountriesData(iso2), ...])` (tracked separately in plan-country-cache.md)
- [ ] **Streaming partial updates** — currently the callout shows `null` for weather+news until both resolve; could update the callout a third time as each resolves individually (using `.then()` callbacks instead of `Promise.all`) for a faster perceived response
- [ ] **Add E2E test** verifying weather and news requests start concurrently (check `performance.getEntriesByType('resource')` timing in the test suite)

---

## Problem

`selectCountry(iso2)` in `src/main.ts` currently awaits each data fetch sequentially:

```
getCountryData(iso2)        ← REST Countries + World Bank (2 serial HTTP calls)
  ↓
fetchWeatherData(capital)   ← OpenWeatherMap (1 HTTP call)
  ↓
fetchNewsData(iso2)         ← NewsAPI or RSS (1 HTTP call)
```

On first select of a country (no in-memory cache), the user waits for 4 serial round-trips before the callout updates. Weather and news are completely independent of each other once `getCountryData` returns, so they can run in parallel.

## Proposed Change

### `src/main.ts` — `selectCountry` function

Replace the sequential awaits with `Promise.all` after `getCountryData`:

**Before (approximate current shape):**
```typescript
async function selectCountry(iso2: string) {
  // ...
  const data = await getCountryData(iso2);
  updateCallout(data, null, null);        // show partial callout immediately

  const weather = await fetchWeatherData(data.capital);
  const news = await fetchNewsData(iso2);
  updateCallout(data, weather, news);
}
```

**After:**
```typescript
async function selectCountry(iso2: string) {
  // ...
  const data = await getCountryData(iso2);
  updateCallout(data, null, null);        // show partial callout immediately

  const [weather, news] = await Promise.all([
    fetchWeatherData(data.capital),
    fetchNewsData(iso2),
  ]);
  updateCallout(data, weather, news);
}
```

That's the complete change — one line diff.

## Expected Impact

- **Latency**: weather + news fetch time drops from `W + N` ms to `max(W, N)` ms
- **Typical saving**: ~300-600ms on a fast connection (RSS fetch ≈ 500ms, OpenWeatherMap ≈ 300ms)
- **Cache hit**: no change — both caches are checked synchronously before any network call, so the parallel path is only taken when at least one cache is cold

## No Risk Areas

- `fetchWeatherData` and `fetchNewsData` have no shared mutable state
- Both already handle their own errors internally and return `null` on failure
- `updateCallout` handles any combination of null/non-null weather and news

## Files Changed

| File | Change |
|------|--------|
| `src/main.ts` | Replace sequential awaits with `Promise.all` |

## Verification

1. `npm run dev` → select a country with no cached data
2. Callout should show stats immediately, then weather + news arrive together ~300ms faster than before
3. Open DevTools Network tab — confirm weather and news requests start at the same time
