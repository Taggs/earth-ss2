# Plan: Per-City Weather Icons + Weather Settings Tab

## Status: NOT STARTED

## Scope Boundary (read first)

This plan covers **only** two of the three deliverables in GitHub issue #5:

- **(a)** Per-city weather icons beside visible city labels on the globe.
- **(b)** A new **Weather** section ("tab") in the settings modal — including the
  city-icon toggle **and inert structural placeholders** for the cloud-overlay
  controls (opacity slider, storm toggle) that will be wired up later.

**Explicitly out of scope**: the cloud sphere / raster overlay rendering,
storm-indicator icons over regions, cloud-tile TTL, and any live behaviour behind
the placeholder cloud controls. The placeholder controls are added as disabled
markup only so the later cloud work is a drop-in; this plan does not render clouds.

The cloud data source **has now been investigated** — NASA GIBS is viable, with
caveats that change the layer choice. See [Appendix A](#appendix-a--cloud-overlay-data-source-nasa-gibs-feasibility)
at the end of this document. Appendix A is research findings, not an implementation
plan; the cloud overlay still needs its own plan before it is built.

Acceptance criteria addressed here: all six **City weather icons** criteria, the
**Settings** criteria for the city-icon toggle + no-key messaging + persistence,
the **General** performance + CLAUDE.md correction criteria. The **Cloud
overlay** criteria and the cloud/storm halves of the Settings criteria are
deferred.

---

## Problem

`cities.json` already drives 240 city labels on the globe (`globe.loadCities()`,
`globe.ts:973`). The weather backend already exists end-to-end and is wrongly
documented as deleted. We want a small current-conditions icon beside each city
label that is **actually on the near face and on screen**, fetched cheaply and
cached hard, absent (not spinner) when unknown, thinned out when zoomed out, and
completely silent when no OpenWeatherMap key is configured.

### Groundwork that already exists (reuse, do not rebuild)

- `data/static/cities.json` — 240 entries. Fields: `name, lat, lon, capital,
  iso2, pop`. **No rank field.** 192 are capitals, 48 non-capital. Population
  ranges 1,000 -> 32,000,000. Counts by population: `>=1M` = 146, `>=2M` = 99,
  `>=5M` = 51. Population gating below uses `pop` because there is no rank.
- `globe.ts:973 loadCities()` — builds, per city, a gold **marker** mesh and a
  canvas-texture **label** mesh, both added to `this.citiesGroup` and both
  oriented flush to the surface (not billboards). `citiesGroup` rotates in
  lockstep with the globe in `animate()` (`globe.ts:580`). Labels use
  `depthTest: true`, so far-side labels are already occluded by the globe mesh
  automatically.
- `globe.ts:893 getCountryScreenPosition()` — the exact near-face + projection
  pattern we need: `latLonToVector3` -> apply `this.globe.rotation` matrix ->
  reject if `worldPos.normalize().dot(cameraDir) < 0.05` -> project to NDC.
  `getCityAtPoint()` (`globe.ts:753`) uses the same `dot > 0` near-face test.
- `dataService.ts:275 fetchWeatherData(cityName)` — tiered:
  in-memory -> file cache (`get_weather_cache`, 12h) -> `fetch_weather` (OWM) ->
  `update_weather_cache` -> `get_stale_weather_cache`. Returns `null` cleanly on
  no-key / no-data. **This is the whole fetch/cache path; the icon feature just
  calls this function.**
- `src-tauri/src/main.rs` weather commands **all still exist** and are all
  registered in `invoke_handler!` (`main.rs:1333-1337`): `fetch_weather`
  (`1035`), `get_weather_cache` (`1086`), `get_stale_weather_cache` (`1115`),
  `update_weather_cache` (`1133`), `fetch_forecast` (`1165`).
  `WeatherData` (`main.rs:34`) = `{ temp, temp_unit, conditions, icon,
  last_updated }`, where `conditions` is the OWM `weather[0].main` group string
  and `icon` is the OWM icon code (e.g. `"01d"`) — see `fetch_weather`
  `main.rs:1071-1080`.

### Terminology correction (important)

The issue and its acceptance criteria call for a "Weather **tab** in the settings
modal". **The settings modal is not tabbed.** It is a vertical stack of
`.settings-section` blocks (`index.html:52,64,79`). The `switchTab` /
`setTabMode` functions (`main.ts:742` / `main.ts:396`) drive the **callout
panel** tabs (Stats / Weather / News), which are unrelated to the settings modal.
To honour the intent while following the existing convention, this plan adds a
new **`.settings-section`** titled "Weather Overlay" to the modal — not a tab
control with tab wiring. This satisfies "a Weather tab exists in the settings
modal" as the user experiences it.

---

## Architecture

```
Render loop (globe.ts animate, 60fps)
  |- icon meshes live in citiesGroup, rotate with globe, depthTest hides far side
     visibility of each icon = (globalToggle) && (zoom<threshold || pop>=gate) && (hasWeather)
        |- toggling .visible is O(cities), cheap; runs only when inputs change, not per-frame

Weather refresh (throttled timer in main.ts, ~every 750ms, NOT per-frame)
  |- globe.getVisibleCities(popGate) -> list of near-face, on-screen, gated cities
     |- enqueue unknown ones into a rate-limited queue (<=1 req / 1.2s)
        |- fetchWeatherData(name)  [in-mem -> 12h file cache -> OWM -> stale]
           |- WeatherData -> map conditions -> bundled icon -> set icon texture, show
           |- null (no key / unknown) -> leave icon hidden, never retry-spam
```

Key properties:
- **Fetch gating is explicit** (`getVisibleCities`) so request volume is bounded
  by what is visible, not by all 240 cities.
- **Render gating is implicit + cheap**: depth test hides far-side icons;
  `.visible` flags handle zoom/pop/has-data. No per-frame math.
- **Unknown = no icon.** No spinner, no placeholder, no error glyph.

---

## Icon set & condition mapping

Bundle a **small offline-first icon set** (5 icons) under
`public/weather-icons/`, loaded like the existing `world-texture.jpg`
(`globe.ts:163` uses `TextureLoader().load('/world-texture.jpg')`). Do **not**
use the remote `https://openweathermap.org/img/wn/...@2x.png` URLs that the
callout uses (`main.ts:423`) for the on-globe icons — the globe must render
offline.

Map OWM `WeatherData.conditions` (the OWM "main" group; already stored in the
cache) to one of five bundled icons:

| OWM `conditions` (main group) | Icon file |
|-------------------------------|-----------|
| `Clear` | `clear.png` |
| `Clouds` | `cloud.png` |
| `Rain`, `Drizzle` | `rain.png` |
| `Snow` | `snow.png` |
| `Thunderstorm` | `storm.png` |
| Atmosphere group (`Mist`/`Fog`/`Haze`/`Smoke`/`Dust`/`Sand`/`Ash`/`Squall`/`Tornado`) | `cloud.png` (fallback; see Open Questions) |

Prefer mapping on `conditions` (stable enum-like group) rather than the `icon`
code. Implement the mapping as one pure function so it is unit-testable without
the DOM. Storm styling here is only the per-city icon for a thunderstorm city —
this is **not** the region-level storm-indicator feature, which stays out of
scope.

---

## Ordered Implementation Steps

Each step is independently reviewable and lists the files it touches and a
done-condition tied to an acceptance criterion.

### Step 1 — Correct the stale CLAUDE.md TODO

**Files:** `CLAUDE.md` (~line 235, TODO item 3).

Rewrite TODO #3 so it no longer claims the weather commands were deleted. State
that `fetch_weather`, `get_weather_cache`, `get_stale_weather_cache`,
`update_weather_cache`, and `fetch_forecast` all exist and are registered
(`main.rs:1333-1337`), that `dataService.ts:275 fetchWeatherData()` calls them,
and that the remaining work is the on-globe weather **overlay** (this plan +
the deferred cloud work). Reference this plan doc.

**Done when:** `CLAUDE.md` no longer says the weather commands were deleted;
matches the "stale claim corrected" General acceptance criterion.

### Step 2 — Expose zoom + visible-city query on `Globe`

**Files:** `globe.ts`.

`cameraDistance` is `private` (`globe.ts:73`). Add read-only surface:

1. `public getCameraDistance(): number { return this.cameraDistance; }`
2. `public getVisibleCities(minPop = 0): CityEntry[]` — iterate the city list
   (store the array passed to `loadCities` in a private field, e.g.
   `this.cities`, since it is currently not retained). For each city:
   - skip if `city.pop < minPop`;
   - `basePos = latLonToVector3(lat, lon, globeRadius)`;
   - `worldPos = basePos.applyMatrix4(makeRotationFromEuler(this.globe.rotation))`
     (same as `getCountryScreenPosition`, `globe.ts:901-902`);
   - **near-face test:** `worldPos.normalize().dot(cameraDir) > 0.15`
     (slightly stronger than the `0.05` used for projection so we don't fetch
     cities right on the limb);
   - **on-screen test:** `worldPos.project(camera)`; keep if `|ndc.x| <= 1 &&
     |ndc.y| <= 1` (frustum/zoom check — when zoomed in, off-screen cities are
     excluded, further shrinking request volume).
   Return the surviving `CityEntry[]`.

Reuse the math from `getCountryScreenPosition` verbatim; do not invent a new
projection path.

**Done when:** a temporary console probe shows `getVisibleCities()` returns tens
(not 240) of cities at default zoom, and returns only the focused region's
cities after an auto-select zoom. Supports the "cities not visible are not
fetched" criterion.

### Step 3 — Create + manage per-city icon meshes in `Globe`

**Files:** `globe.ts`.

1. In `loadCities()` (`globe.ts:973`), after building each city's label, create
   an **icon plane** (`PlaneGeometry`, small, e.g. scaled like the label but
   ~0.5x) positioned just to the right of / above the label using the same
   flush-surface orientation block already used for markers/labels
   (`globe.ts:998-1004`). Give it a `MeshBasicMaterial { transparent:true,
   depthTest:true, depthWrite:false }`, start `material.map = null` and
   `mesh.visible = false`. Add to `citiesGroup` so it rotates and is depth-culled
   for free. Stash it in `this.cityIcons: Map<string, THREE.Mesh>` keyed by city
   name, and keep `this.cities: CityEntry[]`.
2. Preload the 5 bundled textures once (module-level or constructor) via
   `TextureLoader`, into a `Map<condition, THREE.Texture>`.
3. Add `public setCityWeatherIcon(name: string, condition: IconKey | null)`:
   - `null` -> `icon.visible = false`, `material.map = null`.
   - a key -> set `material.map = textures.get(key)`, `material.needsUpdate`,
     then let Step 4's visibility rule decide `.visible`.
4. Add `public applyIconVisibility(enabled: boolean, zoomThreshold: number,
   popGate: number)`:
   - If `!enabled` -> hide all icons, return.
   - For each city with known weather: `visible = (getCameraDistance() <
     zoomThreshold) || (city.pop >= popGate)`. Far-side is already handled by
     `depthTest`, so no dot test is needed for *rendering*.
   Call this whenever the toggle, zoom, or a weather result changes — never every
   frame. (Zoom changes only on `onWheel`/animate-to-country; hook a call at the
   end of `onWheel` (`globe.ts:635`) and after camera animations.)

**Legibility thresholds (initial, tune during verification):**
`zoomThreshold = 2.2` (cameraDistance below this = "zoomed in", show all visible
cities' icons); `popGate = 5_000_000` (when zoomed out, only the 51 largest
cities show icons). These keep a zoomed-out globe from becoming confetti.

**Done when:** icons appear beside labels for cities with data; at default zoom
(distance 3) only `pop>=5M` cities show icons; zooming in reveals the rest;
supports the "hidden or thinned at zoom levels where they would overlap" and
"reflects actual conditions" criteria.

### Step 4 — Rate-limited weather refresh driver in `main.ts`

**Files:** `main.ts` (new module-level driver, wired after `globe.loadCities`,
`main.ts:86`).

1. Add a `pref`-gated boolean `cityWeatherIconsEnabled` (from `GlobePreferences`,
   Step 6). If disabled, the driver never runs and all icons stay hidden.
2. Add a **rate-limited queue**: `pendingNames: string[]`, a `Set` of
   in-flight/known names, and a timer that dequeues **one** name every
   `~1200 ms` and calls `fetchWeatherData(name)` (`dataService.ts:275`). On
   resolve: `mapConditionToIcon(weather.conditions)` -> `globe.setCityWeatherIcon`
   + `globe.applyIconVisibility(...)`. On `null`: mark the name "known-unknown"
   so it is **not** re-enqueued (no spinner, no retry storm) until cache would
   naturally expire.
3. Add a **refresh tick** (`setInterval`, ~750 ms, or piggy-back an existing
   idle timer): compute
   `const popGate = globe.getCameraDistance() < ZOOM_THRESHOLD ? 0 : POP_GATE;`
   then `globe.getVisibleCities(popGate)` and enqueue any names not already known
   or queued. Because the in-memory + 12h file cache short-circuits
   `fetchWeatherData`, revisiting a city issues **no** network call.
4. Pause the driver when `document.hidden` (mirror the render pause at
   `globe.ts:140`), and while the settings modal is open, to respect idle-CPU.

**Rate-limit / free-tier math (worst case):**
- The globe auto-rotates at `rotationSpeed` 0.001 rad/frame ~= 0.06 rad/s -> one
  full revolution ~= 105 s. Over one revolution every longitude crosses the near
  face, so a **cold** session can eventually want all 240 cities.
- Unthrottled that would be ~240 fetches in ~105 s ~= **137/min — over the 60/min
  cap.** The 1-req/1.2 s queue caps this at **50/min**, safely under 60/min. The
  240 cold fetches drain in ~4.8 min, after which the 12h file cache serves
  everything -> sustained rate ~= **0**.
- With the default-zoom pop gate (`>=5M` = 51 cities) the cold burst is 51, not
  240 (~1 min to drain).
- Auto-select fires every 20 s (`main.ts:14`, `startAutoSelect` `main.ts:769`)
  and selects a **country** (zoom), bringing at most that region's handful of
  cities into view; the cache means each is fetched at most once per 12h.
- Monthly ceiling: even refetching all 240 twice per day = 480/day ~=
  **14,400/month**, versus the 1,000,000/month free-tier cap. Comfortable.

**Done when:** a counted session (Step 8/verification) shows visible-only
fetches, <=50/min peak, zero refetches on revisit; supports the request-volume,
cache-reuse, and free-tier acceptance criteria.

### Step 5 — Bundle the icon assets

**Files:** `public/weather-icons/{clear,cloud,rain,snow,storm}.png` (new assets).

Add 5 small (e.g. 64x64), transparent-background PNG (or SVG rasterised) icons.
They must be visually legible at ~20-30px on the globe and readable over both
ocean (dark) and land (green). Bundle them (they ship in `public/`, so they are
served offline and packaged by Tauri like `world-texture.jpg`). Licensing must
be permissive (see Open Questions).

**Done when:** the 5 files load via `TextureLoader` with no network; supports the
offline-first requirement.

### Step 6 — Persist preferences (`GlobePreferences`) — Rust + TS

**Files:** `src-tauri/src/main.rs` (`GlobePreferences` struct `67-73`, `Default`
`75-83`), `main.ts` (`GlobePreferences` interface `206-210`, load `250-256`,
save `290-294`).

1. **Rust:** add fields with `#[serde(default)]` (backward-compat with existing
   `globe-preferences.json`):
   - `show_city_weather_icons: bool` (this feature),
   - **placeholders (persisted but unused here):** `show_cloud_overlay: bool`,
     `cloud_opacity: f64`, `show_storm_indicators: bool`.
   Update `Default` (city icons default `false` — off until a key exists;
   cloud fields `false`/`0.5`/`false`). No new command needed;
   `get_globe_preferences`/`save_globe_preferences` (`main.rs:87`/`104`) already
   round-trip the whole struct.
2. **TS:** extend the `GlobePreferences` interface (`main.ts:206`), read the new
   fields in `loadPreferences()` (`main.ts:250`) to set control state, and write
   them in the Save handler (`main.ts:290`). On Save, apply live:
   `cityWeatherIconsEnabled = prefs.show_city_weather_icons;
   globe.applyIconVisibility(...)` and start/stop the Step-4 driver — no restart
   (mirrors how rotation speed / interval already apply live at
   `main.ts:298-303`).

**Done when:** toggling city icons in settings applies immediately and the value
survives an app restart via `globe-preferences.json`; supports the "apply
immediately and persist across restarts" Settings criterion.

### Step 7 — Weather Overlay settings section (markup + no-key messaging)

**Files:** `index.html` (settings modal `45-97`), `main.ts`
(`setupSettingsModal` `213`).

1. Add a new `<div class="settings-section">` titled "Weather Overlay" after the
   existing Weather (OpenWeatherMap key) section (`index.html:64-78`). Controls:
   - **City weather icons** — `<input type="checkbox" id="city-weather-icons">`
     (active, wired to `show_city_weather_icons`).
   - **Placeholders, out of scope, rendered `disabled`** with a "Coming soon"
     note so they are visibly inert, not dead toggles:
     - `#cloud-overlay-toggle` (checkbox, disabled),
     - `#cloud-opacity` (`range`, disabled),
     - `#storm-indicators-toggle` (checkbox, disabled).
2. **No-key behaviour:** in `loadPreferences()` (`main.ts:241`) we already fetch
   `get_weather_preferences`; if `api_key` is empty, **disable the city-icon
   checkbox** and show help text: *"Weather icons need an OpenWeatherMap API key
   (set above)."* This reuses the same key the callout weather already depends on
   and matches the existing "explain, don't present dead toggles" tone of the
   News section (`index.html:59-62`).

**Done when:** with no key, the section explains a key is required and the toggle
is inert; with a key, the toggle works; the cloud placeholders are present but
clearly disabled. Supports the Settings "Weather tab exists" + "no-key explains"
criteria (cloud/storm placeholders satisfy structure without behaviour).

### Step 8 — Offline / stale behaviour (no new code; verify path)

**Files:** none (behaviour already provided by `fetchWeatherData`
`dataService.ts:299-304` -> `get_stale_weather_cache` `main.rs:1115`).

With no network: `fetch_weather` fails, `fetchWeatherData` falls back to
`get_stale_weather_cache` and returns the last-known `WeatherData` (any age), so
previously-seen cities keep their icons; never-seen cities simply show a label
with no icon. Confirm no error glyph appears.

**Done when:** offline, cached cities show icons, uncached show bare labels, no
error state; supports the offline + "no error state" criteria.

---

## Verification & Testing

Follow the repo's existing style: plain `node tests/*.cjs` Playwright scripts
(`tests/e2e.test.cjs`) run against `npm run vite`. **No new framework.** Note the
existing tests run in **browser-only mode where Tauri `invoke()` fails
gracefully** (`tests/e2e.test.cjs` header) — so live-weather assertions must be
structural or use an injected stub, not real OWM calls.

1. **Pure mapping unit test** (`node`, no DOM): `mapConditionToIcon('Clear')` ->
   `clear`, `'Thunderstorm'` -> `storm`, `'Drizzle'` -> `rain`, unknown ->
   fallback.
2. **Visible-only fetch (request count):** in the Vite harness, stub
   `fetchWeatherData` (or `window.__TAURI__` invoke) with a counter, drive one
   full auto-rotation, assert the number of distinct city names requested is
   `<= visible-set size` at that zoom and **never 240 at default zoom**.
3. **Cache prevents refetch:** request the same visible set twice (revisit);
   assert the second pass issues **0** new stubbed calls (in-memory/file cache).
4. **Free-tier bound:** with the 1.2 s queue, assert peak requests in any rolling
   60 s window `<= 50` over a scripted 6-minute cold session.
5. **No-key path:** with empty `api_key`, assert `fetchWeatherData` returns
   `null`, **no icons become visible**, no spinner/placeholder element exists,
   and the settings section shows the "needs a key" help text and disabled
   toggle.
6. **Thinning at zoom:** at `cameraDistance = 3`, assert visible icon count ==
   count of `pop>=5M` cities in view; after zoom-in (`cameraDistance < 2.2`),
   assert additional icons appear.
7. **Persistence:** save with city icons on, reload prefs, assert the checkbox is
   checked and icons re-enable (Tauri-mode manual check, since prefs need IPC).
8. **Performance (manual, CLAUDE.md line 252 targets):** with icons on and the
   driver running, confirm **60fps** rotation (the driver is a 750 ms timer +
   O(cities) visibility toggles, not per-frame work), **<400MB** memory (5 shared
   textures + <=240 tiny planes), **<5% CPU idle** (driver paused when
   hidden/idle, queue idle once cached). No regression vs. baseline.

---

## Files Changed

| File | Change |
|------|--------|
| `CLAUDE.md` | Correct TODO #3: weather commands exist, not deleted; link this plan |
| `src/globe.ts` | `getCameraDistance`, `getVisibleCities`, per-city icon meshes, `setCityWeatherIcon`, `applyIconVisibility`, retain `this.cities`; hook `onWheel` |
| `src/main.ts` | Rate-limited weather-refresh driver; extend `GlobePreferences` iface + load/save; settings-section wiring + no-key gating |
| `index.html` | New "Weather Overlay" `.settings-section`: city-icon toggle + disabled cloud/storm placeholders |
| `src-tauri/src/main.rs` | Add `show_city_weather_icons` + placeholder cloud fields to `GlobePreferences` (+ `Default`), all `#[serde(default)]` |
| `public/weather-icons/*.png` | 5 bundled offline icons (clear/cloud/rain/snow/storm) |
| `tests/*.cjs` | Mapping unit test + request-count / cache / no-key / thinning checks |

No changes to `dataService.ts` or any Rust weather command — the fetch/cache path
is reused as-is.

---

## Open Questions & Risks (cannot resolve from code alone)

1. **`cities.json` coverage/quality vs. OWM name lookup.** `fetch_weather`
   queries OWM by `?q={city_name}` (`main.rs:1049`). Ambiguous/duplicate city
   names (non-English capital spellings, "St. John's" punctuation) may resolve to
   the wrong city or 404. The dataset has no OWM city-id and no country qualifier
   passed to the query. **Risk:** wrong/no icon for some cities. Possible
   mitigation (needs decision): append `,{iso2}` to the OWM query — but that
   changes the Rust command and the cache key, so it is flagged rather than
   assumed.
2. **Atmosphere-group mapping.** OWM's "Atmosphere" group (Mist/Fog/Haze/etc.)
   has no obvious member in a 5-icon set. Plan currently folds it into `cloud`.
   Confirm this is acceptable or add a 6th "haze" icon.
3. **Icon asset sourcing/licensing.** No weather icons exist in the repo today.
   Need a permissively-licensed set (or self-drawn) at Step 5. Undecided.
4. **Label/icon collision at density.** Even with pop-gating, at high zoom over a
   dense region (Europe) icons may overlap adjacent labels. This plan relies on
   pop-gating + zoom threshold, not true 2D collision resolution. If overlap is
   unacceptable, a screen-space declutter pass is a follow-up — flagged, not
   built here.
5. **Threshold tuning.** `zoomThreshold = 2.2` and `popGate = 5M` are initial
   guesses; they need visual tuning during Step 3/verification.
6. **Auto-rotation vs. fetch churn.** Continuous rotation means the visible set
   drifts constantly; the plan relies on the 12h cache making steady-state churn
   free, but the **first** revolution's cold-fetch burst (Step 4 math) is the
   worst case to watch in verification #4.

---

## Appendix A — Cloud overlay data source: NASA GIBS feasibility

**Status: researched, feasible with caveats. Not yet planned or implemented.**

Investigating `https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/`, as suggested.
Everything below was verified by probing the live service on 2026-07-09, not
inferred from documentation.

### Verdict

**Feasible, and the mechanism is even simpler than WMTS tiles** — but the obvious
layer choice (cloud fraction) is wrong, and the "clouds" you get are a *daily
imagery composite*, not live cloud cover. Both points change the design.

### What was verified

| Question | Finding |
|---|---|
| Auth / API key | **None.** WMTS tiles and WMS `GetMap` both return `200` with no Earthdata token. |
| CORS | `Access-Control-Allow-Origin: *` — usable from the webview. |
| Projection | `epsg4326` is **equirectangular**, which maps directly onto a Three.js sphere UV. Correct as described. |
| Single-image fetch | **WMS beats WMTS here.** `GetMap` with `BBOX=-90,-180,90,180` returns one whole-globe equirectangular image at an arbitrary size — no tile stitching needed. |
| Cost @ 2048×1024 | JPEG **563 KB / 1.6 s**; PNG 4.2 MB / 2.6 s. Use JPEG unless alpha is needed from the server. |
| Cost @ 4096×2048 | 2.4 MB / 5.6 s (PNG). Probably too slow for a startup path; fetch async and swap the texture in. |
| Latency | Today's date already returns data (partial coverage); previous days are complete. |

### The layer choice is the whole problem

The intuitive layer, `MODIS_Terra_Cloud_Fraction_Day`, is **unusable as a
drop-in overlay**. Sampled at 512×256:

- It is **~95% opaque** — a filled raster covering the entire globe, not a
  cloud-shaped image over transparent clear sky.
- Its palette is **100% non-grayscale** (dominant colours `(255,0,5)` red and
  `(102,0,119)` purple). It is a false-colour scientific colormap.

Compositing it over the globe paints a garish red/purple sphere. You cannot
recover a cloud veil by keying alpha off luminance, because luminance encodes
palette position, not cloud density. The same is true of the brightness-temperature
layers (`MODIS_Terra_Brightness_Temp_Band31_Day/_Night`) — also 100% non-grayscale.

Recovering cloud density from these would mean inverting the published GIBS
colormap (colour → data value) in a shader lookup. Possible, but a lot of
machinery for a screensaver.

### Recommended approach

Use a **corrected-reflectance true-colour** layer and key the alpha in the shader.
All three are key-free and confirmed working:

- `VIIRS_NOAA20_CorrectedReflectance_TrueColor` (563 KB @ 2048×1024 JPEG)
- `VIIRS_SNPP_CorrectedReflectance_TrueColor`
- `MODIS_Terra_CorrectedReflectance_TrueColor`

These are ordinary RGB satellite imagery in which clouds are **bright and
desaturated**, while ocean is dark and land is coloured. Deriving
`alpha = f(luminance, saturation)` isolates the clouds. Measured on a real frame:
**37.5%** of pixels are bright-and-desaturated (cloud-like), which is consistent
with real global cloud cover.

This is the standard technique for cloud globes, and it fits the existing
architecture: one `GetMap` request → one equirectangular texture → a slightly
larger transparent sphere above the globe, with the user's opacity slider driving
a uniform.

### Caveats that must be designed around

1. **Snow and ice are false-positive clouds.** They are bright and desaturated
   too, so Antarctica, Greenland and sea ice will read as permanent cloud. This is
   the single biggest visual risk. Mitigations: a latitude-weighted alpha falloff,
   or an ice-mask texture, or simply accepting it.

2. **It is not live cloud cover.** These are daily composites of the sunlit
   satellite swath, not a nowcast. The overlay answers "where were the clouds
   today," not "where is it raining right now." Refresh every few hours at most —
   a short cloud TTL buys nothing. This directly contradicts the issue's
   implication that a short TTL is needed; the *cloud* half of issue #5 is
   ambient decoration, while the *city-icon* half (this plan) is the live data.

3. **~27% of the frame is near-black** (polar night and the unlit portion of the
   composite). Under luminance keying these go transparent, i.e. "no clouds"
   — a false absence rather than a visible seam. It interacts benignly with
   issue #4 (day/night terminator), since the night hemisphere is dark anyway.

4. **Storm indicators are not available from GIBS imagery.** GIBS gives a cloud
   raster, not storm *entities* with positions and severity. Storm markers need a
   separate source (NOAA NHC feeds, or OpenWeatherMap's condition codes, which are
   already fetched per-city in this plan). Do not assume the GIBS work delivers
   the storm-indicator acceptance criterion in issue #5.

5. **New network host.** `https://gibs.earthdata.nasa.gov/**` must be added to the
   HTTP scope in `src-tauri/capabilities/default.json`. NASA GIBS imagery is
   free and openly licensed; attribution is requested — add it to `NOTICE`.

6. **Offline-first.** A first run with no network must not show a broken or
   untextured sphere. Either bundle a static fallback cloud texture or omit the
   layer entirely when no image has ever been fetched.

### Suggested next step

Spike the alpha-keying shader against a single downloaded
`VIIRS_NOAA20_CorrectedReflectance_TrueColor` frame before committing to the
approach. The snow/ice false positive (caveat 1) is the thing that will decide
whether this looks good or cheap, and it is cheap to evaluate with one static
image and no networking code.
