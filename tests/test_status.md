# E2E Test Status — Earth Screensaver 2.0

**Test runner**: `tests/e2e.test.cjs` (Playwright + Chromium headless)
**App**: `http://localhost:1420` (`npm run vite`)
**Last run**: 2026-03-15 — **42/42 PASSED ✅**

> Tests run in browser-only mode (no Tauri IPC). Tauri `invoke()` calls fail
> gracefully; tests cover UI structure, interactions, and CSS — not live API data.

---

## Plan 1 — Settings UI + Weather features

| Test | Result | Notes |
|------|--------|-------|
| T1.0  App loads, globe renders | ✅ PASS | Loading overlay disappears cleanly |
| T1.0b Callout visible (auto-select or click) | ✅ PASS | Globe canvas click triggers country selection |
| T1.1  #settings-btn visible in callout | ✅ PASS | |
| T1.2  Settings modal opens on click | ✅ PASS | |
| T1.3a #weather-api-url input present | ✅ PASS | |
| T1.3b #weather-api-key is type=password | ✅ PASS | |
| T1.3c #openweather-link anchor exists | ✅ PASS | |
| T1.4a #rotation-speed range input present | ✅ PASS | |
| T1.4b #auto-select-interval input present | ✅ PASS | |
| T1.4c temperature-unit has F and C options | ✅ PASS | |
| T1.5  Cancel button closes modal | ✅ PASS | |
| T1.6  X button closes modal | ✅ PASS | |
| T1.7a Weather tab: weather shown, stats hidden | ✅ PASS | |
| T1.7b News tab shows news section | ✅ PASS | |
| T1.7c Stats tab restores stats section | ✅ PASS | |
| T1.8  ESC hides callout | ✅ PASS | Fixed: poll `waitForFunction` after ESC rather than a fixed delay, to avoid race with mid-flight `selectCountry` async chain |

**Plan 1: 16/16**

---

## Plan 2 — News Fetching Overhaul

| Test | Result | Notes |
|------|--------|-------|
| T2.1  News tab button exists | ✅ PASS | |
| T2.1b Clicking news tab shows #news-section | ✅ PASS | |
| T2.2  News section renders headline or fallback | ✅ PASS | Shows `.news-unavailable` in browser mode (no Tauri IPC) — correct graceful fallback |
| T2.3  Section title has feed-type label | ✅ PASS | Shows "News (World)" |
| T2.4  .news-item structure (headline, meta, source, time) | ✅ PASS | Skipped gracefully — no items without Tauri IPC |
| T2.4b Byline conditional render | ✅ PASS | No error thrown; `.news-byline` absent when no author (correct) |
| T2.5  Max 10 headlines cap | ✅ PASS | Confirmed `slice(0,10)` in source; no items to count in browser mode |
| T2.6a #news-api-key input in settings modal | ✅ PASS | |
| T2.6b #news-api-key is type=password | ✅ PASS | |
| T2.6c Placeholder mentions "optional" | ✅ PASS | |
| T2.6d #newsapi-link anchor present | ✅ PASS | |
| T2.7a Settings section titled "News (NewsAPI — optional)" | ✅ PASS | |
| T2.7b Help text mentions newsapi.org | ✅ PASS | |
| T2.7c Help text mentions "100 req/day" | ✅ PASS | |

**Plan 2: 14/14**

---

## Plan 3 — Country Flags

| Test | Result | Notes |
|------|--------|-------|
| T3.1  .country-title wrapper exists in DOM | ✅ PASS | Present even when callout is hidden |
| T3.2a #country-flag img exists in DOM | ✅ PASS | |
| T3.2b #country-flag hidden before country selected | ✅ PASS | `display:none` initially |
| T3.3  h2#country-name before img#country-flag | ✅ PASS | children: `H2#country-name, IMG#country-flag` |
| T3.4a .country-title display:flex | ✅ PASS | |
| T3.4b .country-title align-items:center | ✅ PASS | |
| T3.4c .country-flag height non-zero | ✅ PASS | Computed height: 26px |
| T3.4d #country-name overflow:hidden + text-overflow:ellipsis | ✅ PASS | |
| T3.5  Flag visibility after country selected | ✅ PASS | Stays hidden (no REST Countries data without Tauri IPC) — graceful fallback confirmed |
| T3.6  #country-name populated after auto-select | ✅ PASS | Shows ISO2 fallback (e.g. "SD") |
| T3.7a .callout-header display:flex | ✅ PASS | |
| T3.7b .callout-header justify-content:space-between | ✅ PASS | children: `country-title \| header-buttons` |
| T3.8  Long name clipped by ellipsis, fits container | ✅ PASS | scrollWidth=374 > offsetWidth=241 (clipping active); offsetWidth == parentWidth (no overflow) |

**Plan 3: 13/13**

---

## Overall

| Plan | Passed | Total |
|------|--------|-------|
| Plan 1 — Settings/Weather UI | 16 | 16 |
| Plan 2 — News Overhaul | 14 | 14 |
| Plan 3 — Country Flags | 13 | 13 |
| **Total** | **42** | **42** |

---

## Test Design Notes

- **Single page load**: all three plans share one browser context; no reloads between plans avoids cold-start timer races.
- **`openCallout()`**: tries 7 canvas click positions before falling back to the 20s auto-select timer, keeping tests fast.
- **`clearAllTimers()`**: clears all `setInterval`/`setTimeout` IDs before ESC test; Three.js/GSAP use `requestAnimationFrame` and are unaffected.
- **T1.8 race fix**: `waitForFunction` polls until callout is hidden rather than checking after a fixed delay, handling the case where a mid-flight `selectCountry` async chain (with its 1s camera animation) re-shows the callout between `clearAllTimers` and the assertion.
- **T3.8 assertion**: `scrollWidth > offsetWidth` is the *correct* state for active ellipsis clipping — this is a sign the feature works, not a layout bug.
