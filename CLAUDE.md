# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Earth Screensaver 2.0 is an interactive desktop screensaver featuring a 3D spinning globe that displays contextual information about countries (statistics, weather, news) in callout boxes. Built with Tauri (Rust backend) + Three.js (WebGL frontend) for optimal performance and cross-platform support.

**Architecture**: Desktop hybrid application with offline-first data model and background sync. All essential data bundled with installer, with optional online refreshes for weather/news.

## Development Commands

### Running the Application
```bash
npm run dev           # Start Tauri in development mode with hot reload
npm run vite          # Start Vite dev server only (for frontend testing)
npm run build         # Build production bundle
npm run tauri         # Run Tauri CLI directly
```

### Building for Production
```bash
npm run build         # Creates optimized production build in dist/
                      # Tauri automatically packages as platform-specific installer
```

**Note**: The project uses Vite on port 1420 (fixed, will fail if port unavailable). Tauri's `beforeDevCommand` automatically starts Vite.
`vite.config.ts` sets `server.watch.ignored: ['**/src-tauri/target/**']` — a `cargo build` while Vite ran crashed it with EBUSY.

## Tech Stack

- **Frontend**: TypeScript + Three.js (3D globe) + Vite (build tool) + GSAP (animations)
- **Backend**: Rust (Tauri v2) - handles file I/O, OS integration, API calls
- **3D Rendering**: Three.js with custom geometry for country borders/fills, raycasting for click detection
- **APIs**: World Bank API (GDP + population), RSS feeds / NewsAPI (news), OpenWeatherMap (weather + cloud tiles),
  Yahoo Finance (stock ticker, keyless, via Rust).
  Country metadata is **bundled**, not fetched — see Data Sources.

## High-Level Architecture

### Data Flow Architecture

```
Frontend (Three.js)          Tauri IPC           Rust Backend
------------------          -----------          -------------
globe.ts                      invoke()           main.rs
  │                             │                   │
  ├─ Renders 3D globe          │                   ├─ load_countries_geojson()
  ├─ Handles click detection   │                   │   └─ Reads data/static/countries.geojson
  └─ Animates camera           │                   │
                                │                   │
dataService.ts                  │                   │
  │                             │                   │
  ├─ loadCountryMeta() ────────┼──IPC───> data/static/countries-meta.json (bundled)
  ├─ fetchWorldBankGDP()       ─┼──HTTP──> World Bank API
  ├─ fetchWorldBankPopulation()─┼──HTTP──> World Bank API
  └─ In-memory + file caching   │                   │
                                │                   │
main.ts                         │                   │
  │                             │                   │
  ├─ Coordinates app lifecycle │                   │
  ├─ Auto-selection timer      │                   │
  └─ Event handlers            │                   │
```

### Key Architectural Patterns

1. **Tauri IPC (Inter-Process Communication)**:
   - Frontend calls Rust backend via `invoke('command_name', args)`
   - Backend exposes commands with `#[tauri::command]` macro
   - Used for GeoJSON loading, weather/news fetching, all file-based caching, and preferences

2. **Three.js Scene Graph**:
   ```
   Scene
     ├─ Globe (SphereGeometry with Earth texture)
     │    └─ cloudMesh (child → rotates with the globe; r = 1.012; only exists while a cloud image is loaded)
     │    └─ stormsGroup (child; one flat marker per active tropical cyclone, r = 1.017)
     ├─ bordersGroup (Line geometries for country borders)
     ├─ countriesGroup (Invisible Mesh geometries for raycasting)
     ├─ citiesGroup (base city dots + labels; CityLayer's pooled labels + weather badges when zoomed in)
     └─ Lights (Ambient + Directional)
   ```

3. **Coordinate System**:
   - GeoJSON uses [longitude, latitude]
   - Three.js uses 3D Cartesian (x, y, z)
   - Conversion via `latLonToVector3()` in globe.ts:103-112

4. **Country Selection Flow**:
   ```
   User Click → Raycaster (globe.ts:387-417)
                    ↓
              Find intersected mesh with ISO2 code
                    ↓
              selectCountry(iso2) in main.ts
                    ↓
              getCountryBasics(iso2)  → render instantly (bundled meta + WB snapshot, no network)
                    ↓
              camera + highlight start  ║  getCountryData (live WB, 6s timeout)  ║  fetchNewsData
                    ↓                       each re-renders the callout as it lands
                    ↓                       (guarded by selectionSeq — stale results dropped)
              ┌─────────────┬───────────────┐
              ↓             ↓               ↓
         updateCallout  Highlight     Animate camera
          (main.ts)      country         to country
                        (globe.ts)      (globe.ts)
   ```

5. **Auto-Selection Timer**:
   - Configurable interval (default 20s, saved to `data/config/globe-preferences.json`)
   - Randomly selects from available countries
   - Resets on user interaction to avoid interruption

## File Structure (Key Files Only)

```
earth-ss2/
├── src/
│   ├── main.ts              # Application entry point, orchestrates everything
│   ├── globe.ts             # Three.js globe rendering and interaction logic
│   ├── dataService.ts       # Bundled country metadata + World Bank, weather, news
│   ├── logo.ts / logoLogic.ts  # Custom logo overlay (DOM) / pure corner + sizing logic
│   ├── countryLogic.ts      # Pure helpers: formatting, escaping, data composition (unit-tested)
│   ├── clouds.ts / cloudLogic.ts  # Cloud overlay lifecycle / pure Mercator + TTL rules (tested)
│   ├── types.ts             # TypeScript interfaces
│   └── style.css            # UI styling
├── src-tauri/
│   ├── src/main.rs          # Rust backend, Tauri commands
│   ├── src/clouds.rs        # OWM clouds_new tile fetch + stitch + cache (issue #5)
│   ├── tauri.conf.json      # Tauri configuration (permissions, window settings)
│   └── Cargo.toml           # Rust dependencies
├── data/
│   ├── static/
│   │   └── countries.geojson   # Country borders (Natural Earth 50m data)
│   └── rss-feeds.json       # Curated RSS feeds by country
├── docs/                    # PRD and Technical Requirements (for reference)
├── package.json
├── vite.config.ts
└── index.html
```

## Critical Implementation Details

### Globe Rendering (globe.ts)

**Country Border Rendering**:
- Loads GeoJSON with country polygons (Polygon or MultiPolygon geometry types)
- Creates THREE.Line geometries for visible borders (cyan, elevated slightly above globe)
- Creates invisible THREE.Mesh geometries for raycasting (click detection)
- **Subdivision algorithm** (globe.ts:115-158): Adds intermediate vertices to long polygon edges to prevent gaps when projected onto sphere

**Click Detection**:
- Uses Three.js Raycaster to cast ray from mouse position into 3D scene
- Intersects with invisible country meshes in `countriesGroup`
- Each mesh stores ISO2 code in `userData.iso2` for identification
- Returns ISO2 code of clicked country or null

**Dragging** (`src/dragLogic.ts`, issue #66): 0.005 rad/px at the default zoom, slowing as you zoom in; from distance 1.6 inwards
the ground follows the pointer exactly.

**Camera Animation**:
- Uses GSAP (GreenSock) for smooth camera movement
- Calculates target position as normalized country position * distance
- Sets `isAnimating` flag to pause globe rotation during animation
- Camera always looks at origin (0,0,0) where globe is centered
- The camera flies *around* a fixed globe, so on close `resetCamera()` first calls `rebaseCameraAzimuth()`:
  the camera's azimuth is folded into the globe's `rotation.y` (camera back to the +z axis, globe turned by
  the same angle — nothing moves on screen). Without it, zooming out to (0,0,3) swung the globe back to the
  pre-selection longitude. It also kills an in-flight fly-to tween (`onInterrupt` resolves its promise).
- `window.__globe` is exposed **in dev only** (`import.meta.env.DEV`) for E2E (T1.8i); it is not in release builds

### Data Loading (dataService.ts)

**Bundled country metadata** (`data/static/countries-meta.json`):
- 250 countries keyed by ISO2: iso3, name, capital, languages, currencies, area.
- Generated once by `scripts/gen-countries-meta.mjs` from mledoze/countries (ODbL, see `NOTICE`).
- Loaded via the `load_countries_meta` Tauri command. No network, no API key.
- **Why bundled:** REST Countries v3.1 was retired — it now 301-redirects to a `legacy.json`
  that returns HTTP 200 with a deprecation object, so `response.ok` passed and the parse
  silently yielded nothing. v5 requires an API key (500 req/month). See issues #2/#3.
- `area` may be `null` where upstream has no data; never a negative sentinel.

**World Bank API**:
- GDP (NY.GDP.MKTP.CD) and population (SP.POP.TOTL), by ISO3 code (e.g., "USA" not "US")
- Returns array format: `[metadata, [data_points]]`; queried with `mrnev=1` (most recent non-empty value)
- **Erratic on CDN cache misses**: per-country requests measured 0.3s to >20s. So:
  - `data/static/worldbank-snapshot.json` (bundled, ~24KB, imported straight into the JS bundle)
    is the baseline. Regenerate with `node scripts/gen-worldbank-snapshot.mjs` (2 bulk requests).
  - Live requests time out after 6s (`WORLD_BANK_TIMEOUT_MS`); live wins, snapshot fills gaps
    (`composeCountryData` in `countryLogic.ts`).
  - Only a *complete* live result is cached; a failed lookup is never pinned for the 30-day TTL.

**Caching Strategy**:

- **In-memory** `Map` cache for composed country data and flag blob URLs — fast within a session, lost on restart.
- **File-based** persistent cache via Rust backend (all under `data/cache/`, which is git-ignored and recreated on demand):
  - `country-cache-v2.json` — 30-day TTL, keyed by ISO2. Pruned on every write by
    `country_cache::prune_country_cache` (`src-tauri/src/country_cache.rs`): keys not in
    `countries-meta.json` are dropped, then the oldest by `cached_at` beyond 300 entries.
    **Never evicted by TTL** — expired entries are what the stale fallback serves.
  - `weather-cache-v2.json` — 12-hour TTL, keyed by `{city},{ISO2}`
  - `news-cache.json` — 6-hour TTL, keyed by ISO2 country code
  - `clouds-z2.png` + `clouds-meta.json` (`fetched_at`) — 3-hour TTL, one stitched 1024×1024 cloud image
  - `storms-cache.json` — GDACS storms, 1-hour TTL, served up to 6 hours old when offline
  - `quotes-cache.json` — ticker quotes, symbol → `{ quote, fetched_at }`, 5-min freshness; stale entries are the offline fallback
- Weather is keyed by `{city},{ISO2}` and queried as `?q={city},{iso2}` because a bare
  city name resolved ~5% of cities to the wrong country (San José→US, Victoria→HK) and
  collided in the cache (Victoria/SC vs Victoria/HK).
- Stale-cache fallback: weather, news and country data each have a `get_stale_*_cache` variant
  that ignores TTL for offline use. `get_stale_country_cache` returns `{ data, cached_at }`; when
  the live World Bank lookup is incomplete, `getCountryData` uses its figures only if `cached_at`
  is later than the snapshot's `_meta.generated` (`mergeStaleStats` in `countryLogic.ts`):
  live > stale-but-newer-than-snapshot > snapshot. Stale figures are never written back (that
  would reset their age).
- A corrupt cache file is treated as a miss, not an error — the caller simply refetches.

**News Fetching (tiered)**:
```
fetchNewsData(countryCode)
  1. In-memory cache hit → return immediately
  2. File cache fresh (< 6h) → return cached
  3. NewsAPI.org (if news_api_key set in preferences) → top 10 + bylines
  4. RSS feeds (always available, no key) → top 10 by recency
  5. Stale file cache (any age) → offline fallback
  6. null → show "No news available"
```

**RSS feeds (`data/rss-feeds.json`) — keep them healthy**:
- All fetching goes through `fetch_feed()` in `main.rs` (shared by the app and the health check):
  browser-like User-Agent (many publishers 403 without one), gzip/brotli/deflate (The Independent
  sends gzip unasked), HTTP status checked (a 404 page used to surface as "not RSS"), UTF-16 feeds
  transcoded (`normalize_xml_encoding`), RSS 2.0 / RSS 1.0 (RDF) only — **Atom is not supported**.
- Headlines are sorted by **parsed** date (RFC 2822 strings sort by weekday name as text); future
  dates are clamped to now; undated items sort last.
- **Health check** — run before every release; it retries failures once and fails on any feed that
  errors, has no usable items, or whose newest item is > 7 days old:
  ```bash
  cd src-tauri && cargo test feed_health -- --ignored --nocapture
  FEEDS_FILE=/path/candidates.json cargo test feed_health -- --ignored --nocapture  # vet replacements
  ```
- Last refreshed 2026-12-14: Antara (ID, whole site times out) → detik.com; Prothom Alo (BD, feed redirects to an empty stories.rss) → Dhaka Tribune, Inquirer (PH,
  Cloudflare 403) → GMA News. rt.com (RU) dropped 2026-12-27: intermittent timeouts (#38). Previous refresh 2026-11-03 replaced 15 of 69.
  Prefer feeds with `<pubDate>` — undated ones (nltimes, tuoitrenews) rarely reach the top 10.

### Rust Backend (main.rs)

**load_countries_geojson Command**:
- Dev mode: Reads from `data/static/countries.geojson` (relative to project root)
- Production: Reads from bundled resources via Tauri's path resolver
- Returns entire GeoJSON as string (parsed in frontend)

**Tauri Configuration (tauri.conf.json)**:
- HTTP scope: a scoped capability in `src-tauri/capabilities/default.json` (World Bank + OpenWeatherMap).
  Not a `https://**` catch-all. Flag images go through `window.fetch`, so they are governed by CSP, not this scope.
- FS allowlist: Allows reading/writing APPDATA and RESOURCE directories
- Window config: Fullscreen, unresizable, no decorations (screensaver mode)
- Bundle resources (map form, so they install at `data/...` where `BaseDirectory::Resource`
  lookups expect them; the list form put them under `_up_/data/...` and broke the release build):
  `data/static/`, `data/rss-feeds.json`, `data/scrape-targets.json`.
  Deliberately **not** `data/**/*` — that shipped the developer's `data/config/preferences.json`
  (API keys) and local caches into the installer. Cache and config dirs are created at
  runtime under `%APPDATA%`, so they must not be bundled.

**Preferences files** (in `data/config/` dev / `%APPDATA%\com.earthscreensaver.app\config\` prod):
- `preferences.json` — OpenWeatherMap API key + URL, NewsAPI key.
  **Git-ignored: it holds live credentials.** Copy `preferences.example.json` to
  `preferences.json`, or just leave it absent and enter the keys in the Settings modal —
  a missing file falls back to `WeatherPreferences::default()` (correct `api_url`, empty keys),
  so the app runs fine without it.
- `globe-preferences.json` — rotation speed, auto-select interval, temperature unit, day/night lighting
  - Rotation is **time-based** (issue #23): `rotation_speed_rad_s` × frame delta (`THREE.Clock`, capped at 0.1s),
    so speed no longer depends on refresh rate. Older files only have `rotation_speed` (rad/**frame**, tuned at
    60fps); `GlobePreferences::migrated()` fills `rotation_speed_rad_s = rotation_speed × 60` when absent and
    keeps writing the legacy field as `rad_s / 60` for older builds. Keyed on the new field's presence → can't double-migrate.
  - Settings UI (issue #36, replacing #23's log slider): whole **multiples of real Earth speed**
    (`src/rotationSpeed.ts`; ×1 = 2π / 86164.0905 s, exact). A number box takes any integer 0–10000 and is the
    source of truth; a linear slider (0–1000, step 100, drawn tick labels every 100) follows it and sets it,
    pegged at 1000 above that. "Numbers below 100 may be hard to discern movement" shows for 1–99.
    **Default ×300** for new installs (Rust `DEFAULT_ROTATION_RAD_S`, TS `DEFAULT_ROTATION_RAD_S`); saved
    speeds are kept as-is. The slider has an explicit 16px thumb and no padding/border so the CSS tick row
    lines up with the thumb — don't restyle it without re-checking alignment.

## Common Development Patterns

### Adding a New Data Source

1. Add domain to `tauri.conf.json` HTTP allowlist scope
2. Create fetch function in `dataService.ts` with proper error handling
3. Update `CountryData` interface in `dataService.ts` if adding new fields
4. Cache results in the existing Map or add new cache structure
5. Update `updateCallout()` in `main.ts` to display new data

### Adding a New Tauri Command

1. Define Rust function in `src-tauri/src/main.rs` with `#[tauri::command]` macro
2. Add command name to `invoke_handler!` macro in `main()` function
3. Call from frontend: `await invoke('command_name', { arg1: value1 })`
4. Handle errors with Result<T, String> return type

### Modifying Globe Rendering

- All globe rendering logic is in `Globe` class (globe.ts)
- Country meshes stored in `countryMeshMap` (Map<ISO2, Mesh>)
- Three groups: `bordersGroup` (visible borders), `countriesGroup` (invisible meshes for raycasting)
- To add visual effects: modify mesh materials in `highlightCountry()` or create new methods
- Performance: Consider LOD (Level of Detail) for complex geometries

## Known Limitations & TODOs

1. **Screensaver preview (`/p`) is a static image**: the Screen Saver Settings preview monitor shows a still globe
   thumbnail, not the live globe. `src-tauri/src/preview.rs` paints `src-tauri/assets/preview.png` (embedded with
   `include_bytes!`, regenerate with `scripts/gen-preview-png.ps1`) into a child of the given HWND with GDI
   (`StretchDIBits`, HALFTONE, letterboxed). `main()` handles `/p <hwnd>` / `/p:<hwnd>` before
   `relaunch_from_install_dir` and before Tauri starts, so no WebView and no second process; the child's
   `WM_DESTROY` (Windows tears it down with the dialog) ends the process. Non-Windows: `/p` just exits 0.

2. **Weather**: the weather Tauri commands (`fetch_weather`, `get_weather_cache`, `get_stale_weather_cache`,
   `update_weather_cache`, `fetch_forecast`) power the callout Weather tab (current conditions + 5-day forecast).

   OWM lookups are **country-qualified** (`?q={city},{iso2}`) and cached to `data/cache/weather-cache-v2.json` (12h TTL, keyed by `{city},{ISO2}`). This is not cosmetic: querying by bare city name resolved ~5% of cities to the wrong country (San José→US, Victoria→HK, St Petersburg→US), and the bare name also collides in the cache (Victoria/SC vs Victoria/HK).

   **Zoomed-in cities and weather badges (issue #20)** — at camera distance ≤ `CITY_DETAIL_ZOOM` (2.05), `data/static/cities-extended.json`
   (~5,600 GeoNames cities, CC BY 4.0, on top of `cities.json`; regenerate with `scripts/gen-cities-extended.mjs`) is loaded once and labelled
   around the base cities. At the default zoom nothing changes. A first attempt at icons was scrapped as too large and far from their cities, so:
   - `src/cityLayer.ts`: a pool of flat planes in `citiesGroup`, handed to whichever cities win the 8 Hz declutter pass (≤ 70 extra labels,
     ≤ 60 badges), redrawn only when they change city. The badge lies in the label's own plane, just south of the name, at the label's scale,
     so it can't drift off or outgrow it. Glyphs are drawn on canvas from OWM icon codes; no image files.
   - `src/cityDetailLogic.ts` (pure, tested): threshold with hysteresis, label size (readable, but under the country label), priority, °C/°F.
   - `src/cityWeather.ts`: lifecycle. The visible set goes to `src/cityWeatherQueue.ts` 500 ms after it settles (3 s at most, as the globe may
     keep turning): cache first, then ≤ 30 OWM calls/min **by lat/lon**, failures backed off. No key, weather off, or the Settings → Weather
     toggle (`city_weather_enabled`) off = labels only, no requests.
   - `weather-cache-v2.json` holds up to 6,500 cities: a smaller cap would evict fresh entries and refetch them. The callout looks cities up by
     lat/lon too (forecast included); `q={city},{iso2}` is the fallback when no coordinates are given.

   **Cloud overlay (issue #5)** — OWM `clouds_new` tiles, **OWM key required** (no key → no clouds; a bundled
   static fallback is a possible follow-up). See `docs/research-cloud-overlay.md` for why not NASA GIBS.
   - Backend (`src-tauri/src/clouds.rs`): `fetch_cloud_tiles` fetches the 16 z=2 tiles with **reqwest** using the
     stored key (the key never reaches the webview, and no HTTP capability scope is needed), stitches them to one
     1024×1024 PNG (`png` crate), caches `clouds-z2.png` + `clouds-meta.json` atomically under `lock_cache_writes`,
     and returns raw bytes (`tauri::ipc::Response`). Any failed tile = nothing cached. `get_cloud_cache(max_age_secs)`
     (fresh or stale) and `get_cloud_meta`. Dev builds log the session's tile-request count.
   - Frontend: `loadCloudTexture()` (dataService) = fresh cache → fetch → stale cache → null. `clouds.ts` decides
     whether the layer exists (`weather_enabled && clouds_enabled && key`) and refreshes at most once per 3h TTL,
     even when fetches fail. `globe.setCloudImage(null)` removes the mesh — never a blank sphere.
   - Shader (`globe.ts`): reprojects the sphere's latitude to Web Mercator `v` (same formula as `mercatorV()` in
     `cloudLogic.ts`; the unit test checks they match), discards beyond ±85.05°, alpha × `uOpacity`, darkened on
     the night side with the shared sun uniforms. Texture `flipY = false` (PNG row 0 = north). `depthWrite: false`,
     `renderOrder = -1` so labels (r 1.015, also transparent) draw over it; borders (1.005) show through.
   - Settings → Weather: `clouds_enabled` (default on), `cloud_opacity` 0–100 (default 60) in `globe-preferences.json`.
     Opacity previews live (`previewCloudOpacity`), Cancel reverts. Without a key the controls are disabled.
   - Dev spike: `OWM_KEY=... CLOUDS_OUT=x.png cargo test live_cloud_stitch -- --ignored --nocapture` writes the
     stitched PNG plus an opaque `.preview.png` for eyeballing.

   **Tropical storms (issue #32)** — `src-tauri/src/storms.rs` (fetch + cache), `src/storms.ts` (hourly refresh), `src/stormLogic.ts`
   (pure, tested), markers in `globe.ts`, callout `selectStorm()` in `main.ts`. Toggle `storms_enabled` (Settings → Weather), no key needed.
   - GDACS quirks: `iscurrent` is the string `"true"` and stays so for days after the last fix, so the callout shows the position time;
     `severitytext` is the storm's **peak** wind, not the current one; without `alertlevel=` Green storms are left out.
   - Its RSS feed rejects non-browser clients: use the JSON API only.

### Completed (no longer TODO)

- ✅ **Windows screensaver registration (1.2.0)**: the Screen Saver Settings list only shows `.scr` files in
  `System32`, so the NSIS installer (`src-tauri/windows/installer-hooks.nsh`, `installMode: perMachine` → UAC)
  copies the exe to `System32\Earth Screensaver.scr` and writes `HKLM\Software\Earth Screensaver\InstallDir`.
  That copy can't find `data/...`, so `screensaver::relaunch_from_install_dir` runs the installed exe with the
  same args and **waits** (Windows locks on resume when the launched process exits). First normal launch shows
  a "use as your screensaver?" prompt (`src/screensaverPrompt.ts`; answered once, marker `config/screensaver-prompted`);
  "Set" calls `rundll32 desk.cpl,InstallScreenSaver` (Explorer's own "Install" verb). Settings → Globe has the same button.
  **MSI dropped** (`targets: ["nsis"]`): doing the System32 copy in WiX wasn't worth it.
- ✅ **City callouts show the country's stats**: a tiny country's capital label covers the country (Bridgetown/Barbados),
  so the click lands on the city. City mode tabs are Weather · Stats · News; `renderStatsSection()` is shared.
- ✅ **Backend helpers (issue #8)**: `read_data_file()` (dev/prod resource path), `write_json_atomic()` (unique temp
  name per write) + `lock_cache_writes()` around cache read-modify-write, `read_news_cache` / `read_weather_cache`
  with an optional `max_age` behind the fresh/stale commands. `Globe.applyDragTo()` shared by mouse and touch.

- ✅ **Custom logo (1.0.0)**: Settings → Branding uploads a logo. `src/logo.ts` (DOM) + `src/logoLogic.ts` (pure, tested).
  - **Default logo**: `src/assets/default-logo.png` (512px, cropped from `src-tauri/icons/Adaptive-icon-black.png`),
    shown whenever no custom `logo.png` is saved. "Use default logo" = `remove_logo`.
  - **Click-through link**: `logo_link_url` in `globe-preferences.json` (default `https://www.adaptive-online.com/`,
    `''` = not clickable), opened with plugin-shell `open`. Normalised by `normalizeLogoLink` (bare host → https,
    non-http(s) rejected) and re-validated by `validate_logo_link` in Rust. `logo_enabled` hides the overlay.
    The logo takes pointer events **only** when `.linked.visible`, so a faded-out logo never blocks the globe.
  - Upload is re-encoded in the webview to a PNG ≤512px (~1s in WebView2 — Save awaits it; a token drops
    superseded uploads). Backend `save_logo` takes the **raw PNG body** (`invoke('save_logo', uint8Array)`),
    validates PNG signature + 5MB cap, writes `config/logo.png` atomically; `load_logo` returns raw bytes
    (`tauri::ipc::Response` → `ArrayBuffer`); `remove_logo` deletes it.
  - Overlay: `#brand-logo`, fades 0.5s (`LOGO_FADE_MS` must match `.brand-logo` in style.css — tested).
    Corners: top-left / bottom-left / bottom-right only (**top-right is the callout's**). `moveLogoToNextCorner()`
    runs at the start of every `selectCountry` (auto or manual; not city clicks): fade out → jump → fade in.
  - Staged like other settings: applied on Save, discarded on Cancel/close.
  - **Accent colour (issue #40)**: the callout is a dark box (`rgba(28,30,33,0.94)`, white text) with a 1px outline
    and active-tab underline in `--accent`. `applyAccent()` in `logo.ts` sets it whenever the custom logo changes
    (load, Save, "Use default logo"): `dominantColor()` (`logoLogic.ts`, tested on the bundled logo → ≈ #42A346)
    samples the logo at 128px, skips transparent and grey/white/black pixels and returns the busiest colour bucket.
    No custom logo, or no coloured pixels → `DEFAULT_ACCENT_COLOR` #42A346. Not persisted; recomputed each launch.
- ✅ **News / Weather toggles**: `news_enabled` / `weather_enabled` in `globe-preferences.json` (default on).
  Off = the callout tab is hidden **and nothing is fetched** (`newsEnabled` / `weatherEnabled` in `main.ts`).
  `visibleTabs(mode)` decides the callout tabs; `applyTabVisibility()` hides the tab bar when < 2 tabs remain and
  re-applies live on Save. A city with both off shows a "turned off in Settings" message.
- ✅ **Tabbed Settings**: 680px dialog, Globe / News / Weather / Ticker / Branding tabs (`.settings-tab` / `.settings-panel`,
  separate from the callout's `.tab-button`). Opens on Globe (the most-used settings; Branding is one-time setup);
  arrow keys switch tabs, wrapping at both ends. Hidden panels need a tab
  click before Playwright can interact with their inputs. The footer shows `vX.Y.Z` (`#app-version`) from
  `getVersion()` (tauri.conf.json), falling back to `__APP_VERSION__` (package.json, Vite `define`) in browser mode.
- ✅ **Usage / exit hint**: `#exit-hint`, bottom centre, grey on black: "Mouse drag to move, scroll to zoom, click to
  select." + "Press any key to exit." in `/s` mode ("Press Esc to exit." otherwise — Esc closes the callout first).
  Shown on mousemove/touchstart, fades `EXIT_HINT_IDLE_MS` (3s) after input stops; hidden while Settings or the
  screensaver prompt is open (MutationObserver on their `hidden` class). `src/exitHint.ts` (DOM) +
  `src/exitHintLogic.ts` (pure, tested). `exitHintMaxWidth()` reserves the logo box (`LOGO_INSET_PX` +
  `logoBoxPx()`, mirroring `.brand-logo` CSS) on **both** sides, so a logo corner hop can never cause an overlap.

- ✅ **Stock ticker (issue #39)**: 40px bar across the top, `#stock-ticker` (`src/ticker.ts` DOM, `src/tickerLogic.ts`
  pure + tested, `src/tickerSettings.ts` Settings panel). Data: **Yahoo Finance keyless** v8 `chart` (quotes) + v1 `search`
  (symbol lookup), fetched in Rust with reqwest + the browser-like `RSS_USER_AGENT` (Yahoo rejects bare clients), so no HTTP
  capability scope (`src-tauri/src/quotes.rs`). **Unofficial endpoint** — may change or rate-limit, hence the stale-cache
  fallback. Commands `fetch_quotes`, `get_quotes_cache(max_age_secs)`, `get_stale_quotes_cache`, `search_symbols`. Frontend:
  fresh cache (5 min; startup/symbol change only, and only if it covers every symbol) → fetch → stale fills what the
  fetch missed → `'—'`. Refreshed every 5 min while shown; timer refreshes skip the fresh cache (its age ≈ the interval). Browser mode never invokes (all `'—'`).
  - Symbols validated by the same pattern in TS (`SYMBOL_PATTERN`) and Rust (`is_valid_symbol`): `^[A-Za-z0-9.^=-]{1,20}$`;
    max 30 symbols, labels ≤ 16 chars (empty → symbol). Rust re-sanitises prefs on load/save.
  - Prefs (`globe-preferences.json`): `ticker_enabled` (true), `ticker_symbols` (14 defaults: S&P 500 … SOL),
    `ticker_direction` (`rtl`), `ticker_match_rotation` (true: px/s = 0.2 × rotation multiple, clamped 20–240),
    `ticker_speed_px_s` (manual, 10–200, default 60). An empty list stays empty (not refilled) and hides the bar.
  - Scroll = a Web Animations API transform animation (duration = loop width at 1 px/s, `playbackRate` = px/s), so
    it runs on the compositor: a per-frame rAF loop stuttered whenever a globe frame ran long. Don't go back to rAF.
  - Layout: `--ticker-h` on `:root` (40px, `0px` when off/empty) pushes the callout and the top-left logo down.
    `pointer-events: none` (drags over it still rotate the globe), `z-index: 6` (above logo/callout line, below banner/modals).
  - Settings → Ticker: on/off, reorder (↑/↓), remove (✕), editable labels, Reset to defaults, search-as-you-type + Enter to
    validate a typed symbol live ("Lookup needs the desktop app" in browser mode), direction, match-rotation / speed slider.
    Staged like other settings: applied on Save, discarded on Cancel.
- ✅ **Persistent caching**: News cached to `data/cache/news-cache.json` (6h TTL) via Rust backend
- ✅ **News/RSS integration**: 66 country-specific RSS feeds (27 countries) + 8 global; tiered fetch chain: NewsAPI.org (optional BYOK) → RSS → HTML scraping → stale cache; top 10 headlines with author/byline
- ✅ **HTML scraping fallback**: `fetch_scraped_headlines` command scrapes homepages for countries with dead RSS feeds (13 countries covered in `data/scrape-targets.json`)
- ✅ **NewsAPI.org optional key**: Settings modal input; app works without it (RSS is always-available base)
- ✅ **Country flags**: Flag image shown next to country name in callout header; pre-loaded into blob URL cache via `window.fetch` in `dataService.ts`
- ✅ **User preferences UI**: Settings modal for NewsAPI key, rotation speed, auto-select interval
- ✅ **Multi-polygon country support**: All landmasses of archipelago nations (Indonesia, Philippines, etc.) are clickable
- ✅ **E2E test suite**: Playwright smoke tests; run with `node tests/e2e.test.cjs` against `npm run vite`
- ✅ **Per-country zoom**: Camera zooms to appropriate distance based on country size (tiny territories ~1.2, continental ~2.8); MIN_ZOOM reduced to 1.1
- ✅ **Bigger labels for large countries**: Label scale applies up to 25% size boost for large countries via smooth curve

## Performance Considerations

- **Target**: 60fps rotation, <400MB memory, <5% CPU idle, <3s startup
- **Current bottlenecks**:
  - GeoJSON parsing on startup (150-200ms)
  - ~~`selectCountry` awaited World Bank then news serially~~ — fixed: instant render from bundled
    data, live stats/news in parallel, camera no longer waits on the network
- **Measured (issue #34, 2026-12-14, 2880×1800 @150%, Radeon 890M, WebView2)**: idle CPU was ~9% of 24 cores and
  ~930 MB working set. Cause: ~5,500 draw calls a frame — the 1,620 click-detection meshes were opacity-0 transparent
  double-sided Phong meshes, *drawn* twice each, plus 1,632 separate border lines. Now: pick meshes share one
  `visible: false` material (Raycaster ignores material visibility, so clicks still work), borders are one merged
  `LineSegments` (`buildMergedBorders`; the per-country lines stay hidden and `highlightCountry` shows just those in red,
  `renderOrder 1`), and `animate()` renders at 30 fps while idle (full rate for ACTIVE_HOLD_MS after input or whenever
  the camera moves). Result: ~700 draw calls, idle CPU ~2–3%. E2E T1.11 guards the draw-call count.
  Memory is still ~800 MB (GPU process ~600–770 MB private): MSAA at 2880×1606 costs ~170 MB; the 5400×2700 earth
  texture ~78 MB with mips.
- **Optimization strategies**:
  - Use requestAnimationFrame for smooth animation
  - Pause rendering when window minimized (not yet implemented)
  - Simplify GeoJSON borders if needed (currently using Natural Earth 50m resolution)

## macOS and Linux builds (since v1.5.0)

- `.github/workflows/ci.yml` tests and bundles all three platforms on every PR (unsigned; artifacts `test-build-*`), then
  `scripts/ci-smoke-test.sh` starts the packages and uploads screenshots (`smoke-*`). The macOS globe is black in some CI
  screenshots: a VM compositing limit, not the app (pixel readback shows it drawn).
- Per-OS overrides: `tauri.linux.conf.json` (binary `earth-screensaver`, AppImage + deb), `tauri.macos.conf.json` (app + dmg).
  Both set `resizable: true`: a fixed-size fullscreen window stays 800×600 under GTK and gets no keyboard focus on macOS.
  These files replace the whole `windows` array, so repeat any window change made in `tauri.conf.json`.
- Launch flags: `screensaver::parse_mode`. Windows matches `/s` `/c` `/p` by prefix; elsewhere only exact `-s` / `-c`. The mode
  reaches the page as `window.__SCREENSAVER_RUN__` / `__SCREENSAVER_CONFIGURE__` through an init script.
- **Start when idle (issues #51, #52)**: `src-tauri/src/idle.rs` + `idle/{linux,macos}.rs`; UI `src/idleStart.ts` + `idleStartLogic.ts`
  (tested). A login item (LaunchAgent / XDG autostart, both `com.earthscreensaver.app.idle.*`) runs the binary with `--idle-watch`, which
  never reaches Tauri. **The login item file is the on/off switch**, not a preference: deleting it stops the watcher within 2 s, so
  `uninstall.sh` needs no kill. Only the delay (`idle_start_minutes`) is in `globe-preferences.json`, re-read live. Every globe holds a shared
  lock on `config/globe-open.lock`, so the watcher never starts a second one. Linux: `ext-idle-notify-v1`; launches install.sh's wrapper when
  that is the copy in use (the bare AppImage fails on current Mesa), else `$APPIMAGE`. macOS: polls CoreGraphics + IOKit assertions every 2 s,
  no permissions. Disabled in debug builds.
- `write_json_atomic` creates files 0600 on Unix, because `preferences.json` holds API keys.
- macOS release (issue #49): `release.yml` `build-macos` (no secrets) → `macos-sign` (`release` environment) runs
  `scripts/macos-sign.sh`: throwaway keychain, Developer ID + hardened runtime (no entitlements), notarise and staple
  the `.app` and then the `.dmg`, fail on any `codesign`/`spctl`/`stapler` check. Off until repo variable
  `MACOS_SIGNING_ENABLED` = `true`; secrets `APPLE_CERTIFICATE` (base64 .p12), `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, `APPLE_API_KEY_P8`. CI runs the script with `MACOS_SIGN_DRY_RUN=1` (ad hoc).
  With it on, a release needs two approvals (`macos-sign`, then `release`).
- Linux install: `linux/install.sh` / `uninstall.sh` (any x86-64 distro; on Omarchy 4 it swaps in an adapted copy of Omarchy's idle
  service, patched by exact-match strings, so re-check after Omarchy updates). The wrapper preloads the system `libwayland`:
  the AppImage's bundled one makes current Mesa fail with `EGL_BAD_PARAMETER`. CI runs install → app → uninstall in a temp HOME.

## Releasing

Push a tag `vX.Y.Z` (after bumping `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`).
`.github/workflows/release.yml` builds the NSIS installer on `windows-latest`, signs it through SignPath when the
`SIGNPATH_*` repo variables/secret exist (SignPath Foundation OSS application — see README "Code signing policy"),
and publishes `Earth-Screensaver-setup-x64.exe` + `SHA256SUMS.txt`.

**winget (issue #25)**: the `winget` job (`vedantmgoyal9/winget-releaser@v2`, i.e. komac) opens the
`Taggs.EarthScreensaver` version-bump PR at microsoft/winget-pkgs from the `Taggs/winget-pkgs` fork. It is skipped
until the repo variable `WINGET_ENABLED` is `true`, and for pre-release tags. Set it, and add `WINGET_TOKEN` (classic PAT,
`public_repo`) to the `release` environment,
only after the package is in winget-pkgs (komac can't update a package that isn't there). Manual fallback:
`wingetcreate update Taggs.EarthScreensaver -v X.Y.Z -u https://github.com/Taggs/earth-ss2/releases/download/vX.Y.Z/Earth-Screensaver-setup-x64.exe -s`.

**Release security (issue #47)**: all release secrets live in the GitHub environment `release` (v* tags only, owner approves
each run), never at repo level. Only the owner can create or move `v*` tags (repo ruleset). Actions are pinned to commit SHAs;
the build job has no secrets, a read-only token and no cache.

Workflow actions must run on Node 24 (Node 20 is deprecated on runners, issue #26): before bumping one,
read `runs.using` in its `action.yml` at the new tag.

**Self-update (issue #31, `tauri-plugin-updater`)** — installed apps fetch
`https://github.com/Taggs/earth-ss2/releases/latest/download/latest.json`, verify the installer's
**minisign** signature against `plugins.updater.pubkey` in `tauri.conf.json`, and run it (NSIS passive,
UAC prompt). This signature is independent of Authenticode/SignPath.
- **Secrets, in the `release` environment only**: `TAURI_SIGNING_PRIVATE_KEY` (contents of the private key file) and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty — the current key has no password). The release job fails
  without the key rather than publish a release installed apps can't update to.
- **Signing happens in the release job, not the build**: after SignPath (if active) the final installer is
  signed with `tauri signer sign` (CLI version from `package-lock.json`), as are the AppImage and the macOS update archive, so each `.sig` covers
  the exact bytes published. `bundle.createUpdaterArtifacts` is deliberately **not** set in `tauri.conf.json`, so a
  local `npm run build` needs no key.
- **`latest.json`** is generated in the release job: `version` (tag without `v`), `notes` (GitHub's generated
  release notes, also used as the release body), `pub_date`, `platforms.{windows-x86_64,linux-x86_64,darwin-aarch64,darwin-x86_64}.{url, signature}`
  (both darwin entries are the universal archive; left out while `MACOS_SIGNING_ENABLED` is off).
  It is uploaded with the packages, both `.sig` files and `SHA256SUMS.txt`. A missing platform fails the release.
- **Pre-release tags** (`v1.3.0-rc.1`) are published as GitHub pre-releases; `releases/latest` skips them,
  so they never reach installed apps (use them for manual updater tests).
- ⚠️ **Back up the private key offline** (owner's copy: `~/.tauri/earth-ss2.key`). If it is lost, every
  existing install can never update again — a new key means users must reinstall manually. Never commit it.
- App side: `src/updater.ts` (plugin + banner) and `src/updateLogic.ts` (pure, tested). Checks only on a
  normal launch (never `/s` `/c` `/p`), at most once per calendar day (`last_update_check` in
  `globe-preferences.json`, written by `record_update_check` after a check completes and kept across Settings
  saves), never in `npm run dev`. Downloads in the background, then a non-modal "Restart to update / Later"
  banner — nothing installs without that click. Settings → Globe → Updates: `auto_update_check` toggle and
  "Check now", which closes Settings once an update is downloaded so the banner can be seen, first asking whether to save any unsaved
  changes (issues #44, #75). Automatic-check failures are console-only. The NSIS `installer-hooks.nsh` post-install hook runs on updates too,
  so `System32\Earth Screensaver.scr` is refreshed.
- **Linux (issue #50)**: only an AppImage in a writable folder updates (`can_self_update` in `src-tauri/src/self_update.rs`);
  `.deb` copies never check. The plugin overwrites the file named by
  `$APPIMAGE`, which can be unset when an AppImage runs unpacked, so the `install.sh` wrapper exports it. The plugin doesn't
  restart the app on Linux or macOS; `restart_after_update` does.
- **macOS (issue #50)**: updates from `Earth-Screensaver-macos-universal.app.tar.gz`, the notarised and stapled `.app`, packed by
  `macos-sign.sh` without `._` files (the plugin can't unpack them). A copy opened from the .dmg or translocated by Gatekeeper
  never checks; Settings says to move it to Applications.
- **Installing on Windows (issue #75)**: the plugin sits in `ShellExecuteW` until the UAC prompt is answered, so the app must stay
  alive until then. `begin_update_install` makes the backend refuse to close the window and leaves full screen so the prompt can't be
  hidden; "Updating… please wait" is drawn before each step. `end_update_install` undoes both if the prompt is refused or times out. Copies up to v1.5.0 lack this.
- `updater-test.yml` runs a good and a tampered update end to end with a throwaway key; its `updater-test-linux`
  and `updater-test-macos` artifacts are the same kits for a real desktop (`bash updater-test.sh good|tampered`,
  `updater-test-macos.sh` on a Mac).
- The Rust crate and `@tauri-apps/plugin-updater` must share a major.minor (both 2.12) or `tauri build`
  refuses with "version mismatched Tauri packages".

## Testing the Application

**Automated E2E tests**:
```bash
npm run vite          # terminal 1 — must be running on port 1420
node tests/e2e.test.cjs   # terminal 2 — Playwright Chromium headless
# CHROMIUM_PATH=/path/to/brave.exe node tests/e2e.test.cjs  — use another Chromium (e.g. Brave)
```
Tests run in browser-only mode (no Tauri IPC); Tauri `invoke()` calls fail gracefully. They cover
UI structure, interactions, and CSS — not live API data.

**Baseline: 122 passed / 0 failed** (Plan 4 = stock ticker, issue #39; Plan 5 = Check now, issue #44, with a faked updater backend;
Plan 6 = Start when idle, faked backend).
`E2E_PLANS=1-4` and `E2E_PLANS=5` (5 and 6) run the two independent halves, which can go at the same time. By default both run. The suite exits non-zero on any failure or abort, so it
can gate a release. (It used to abort at 12/1 on two stale assertions — fixed in 1.0.0, issue #6.)

**Unit / integration suites** (plain `node`, no framework):
```bash
node tests/logo.test.mjs                # logo corners, sizing, 0.5s fade, dominant colour (default logo ≈ #42A346)
node tests/exit-hint.test.mjs           # exit hint wording, 3s idle fade, never overlaps a bottom-corner logo
node tests/storms.test.mjs              # storms: wind/name/time parsing, marker size, one request an hour
node tests/e2e-storms.test.cjs          # needs vite + CHROMIUM_PATH: placement, click, offline, off (faked Tauri)
cd src-tauri && cargo test live_storms -- --ignored --nocapture   # hits LIVE GDACS
node tests/idle-start.test.mjs          # Start when idle: delay limits, where it is offered, notes
node tests/drag.test.mjs                # drag speed: unchanged at default zoom, 1:1 with the pointer close in
node tests/city-detail.test.mjs         # zoomed-in cities: threshold, label size, priority, badge text
node tests/city-weather-queue.test.mjs  # weather queue: ≤ 30 calls/min, no repeats, dropped when out of view, back-off
node tests/e2e-cities.test.cjs          # needs vite + CHROMIUM_PATH: zoom threshold, badges, no-key (faked Tauri, no live calls)
node tests/clouds.test.mjs              # mercatorV (Mercator v, matches the shader), cloud refresh TTL
cd src-tauri && cargo test cloud_tests  # tile stitching (synthetic 4×4 tiles → 1024² in XYZ order)
node tests/update-check.test.mjs        # self-update: once per day, never in /s /c /p, never when disabled
cd src-tauri && cargo test logo_tests   # backend logo validation (PNG only, size cap)
node tests/data-integrity.test.mjs      # bundled data: no dupes, resolvable ISO2, valid areas
node tests/label-scale.test.mjs         # country labels stay larger than city labels at all zooms
node tests/sun.test.cjs                 # subsolar point: declination, equation of time
node tests/rotation-speed.test.mjs      # rotation box ↔ slider: multiples round-trip, ×300 default, warning < 100
cd src-tauri && cargo test legacy_rotation_speed   # rad/frame → rad/s prefs migration runs once
node tests/ticker.test.mjs              # ticker: symbols, price formatting, speeds, scroll offset, list edits, --ticker-h CSS
cd src-tauri && cargo test quote_tests  # Yahoo chart/search parsing, symbol validation, cache freshness
cd src-tauri && cargo test ticker_prefs_tests   # ticker prefs defaults + sanitising
cd src-tauri && cargo test live_quotes -- --ignored --nocapture   # hits LIVE Yahoo Finance
node tests/regression.test.mjs          # guards the REST Countries / callout fallback bugs
node tests/country-composition.test.mjs # hits the LIVE World Bank API for 10 countries
```

**Manual testing workflow**:
1. Run `npm run dev`
2. Globe should appear with country borders
3. Click any country → callout appears with stats, camera animates to country
4. Wait 20 seconds → auto-selection picks random country
5. Press ESC → closes callout and clears highlight

**Known test countries with reliable data**:
- US, GB, JP, BR, IN, CN, DE, FR, AU, CA

## Data Sources

- **Country Borders**: Natural Earth 50m (public domain)
- **Country Stats**: bundled `data/static/countries-meta.json`, generated from
  [mledoze/countries](https://github.com/mledoze/countries) (ODbL — see `NOTICE`).
  Population and GDP come live from World Bank. `flagcdn.com` for flag images
  (URL derived from the ISO2 code, so flags render offline-first from cache).
- **GDP Data**: World Bank Open Data API (free, CC BY 4.0)
- **Weather**: OpenWeatherMap API (BYOK, free tier available)
- **Tropical storms**: GDACS event list (keyless; no explicit reuse licence, so attribute it and say "indicative only")
- **Stock ticker**: Yahoo Finance keyless chart/search endpoints (unofficial, delayed quotes; no key)
- **News**: RSS feeds in `data/rss-feeds.json` (66 country-specific across 27 countries + 8 global); optional NewsAPI.org (BYOK, 100 req/day free tier) for wider coverage and bylines

All data sources are free and scalable. BYOK for weather (OpenWeatherMap) and enhanced news (NewsAPI).

## Design Decisions

### Why Tauri over Electron?
- Memory footprint: 30MB vs 150MB base
- Startup time: Uses system webview (already loaded)
- Performance: Critical for hitting <5% CPU idle target

### Why Three.js over Native OpenGL?
- Development speed: 5-day timeline required web technologies
- Rich ecosystem: Extensive examples for globe rendering
- Good-enough performance: WebGL can hit 60fps target

### Why Hybrid File Approach (JSON) over SQLite?
- Faster development: No schema design, just read/write JSON
- GeoJSON compatibility: Three.js works directly with GeoJSON format
- Easy debugging: Human-readable files
- Can migrate to SQLite later if query performance becomes bottleneck

### Why Invisible Meshes for Raycasting?
- Three.js Line geometries don't support raycasting
- Need filled polygons (Mesh) to detect clicks
- Kept invisible to avoid visual clutter (borders already visible)
