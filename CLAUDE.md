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

## Tech Stack

- **Frontend**: TypeScript + Three.js (3D globe) + Vite (build tool) + GSAP (animations)
- **Backend**: Rust (Tauri v2) - handles file I/O, OS integration, API calls
- **3D Rendering**: Three.js with custom geometry for country borders/fills, raycasting for click detection
- **APIs**: World Bank API (GDP + population), RSS feeds / NewsAPI (news), OpenWeatherMap (weather).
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
     ├─ bordersGroup (Line geometries for country borders)
     ├─ countriesGroup (Invisible Mesh geometries for raycasting)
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
│   ├── types.ts             # TypeScript interfaces
│   └── style.css            # UI styling
├── src-tauri/
│   ├── src/main.rs          # Rust backend, Tauri commands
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
  - `country-cache-v2.json` — 30-day TTL, keyed by ISO2
  - `weather-cache-v2.json` — 12-hour TTL, keyed by `{city},{ISO2}`
  - `news-cache.json` — 6-hour TTL, keyed by ISO2 country code
- Weather is keyed by `{city},{ISO2}` and queried as `?q={city},{iso2}` because a bare
  city name resolved ~5% of cities to the wrong country (San José→US, Victoria→HK) and
  collided in the cache (Victoria/SC vs Victoria/HK).
- Stale-cache fallback: weather and news have a `get_stale_*_cache` variant that ignores
  TTL for offline use. **Country data has no stale fallback yet** (see TODOs).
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
- Last refreshed 2026-11-03: 15 of 69 feeds were dead/stale and replaced; all 76 pass.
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

1. **Screensaver preview (`/p`) is a no-op**: Windows' little preview pane stays blank (rendering into a foreign
   HWND is not implemented). `/s` and `/c` work.

2. **Country cache gaps**: `country-cache-v2.json` (30-day TTL) exists and works, but:
   - No **stale offline fallback** — `getCountryData` returns `null` on a cache miss when the
     network is down. Add a `get_stale_country_cache` command and call it when the fetch fails.
   - No **eviction policy** — the file grows without bound. Consider capping at ~250 entries
     or evicting entries past their TTL.

3. **Weather overlay (TODO)**: The weather Tauri commands all exist and are registered in `invoke_handler!` (`main.rs`): `fetch_weather`, `get_weather_cache`, `get_stale_weather_cache`, `update_weather_cache`, and `fetch_forecast`. `dataService.ts fetchWeatherData()` calls them, and the callout Weather tab renders current conditions + a 5-day forecast for a selected city.

   OWM lookups are **country-qualified** (`?q={city},{iso2}`) and cached to `data/cache/weather-cache-v2.json` (12h TTL, keyed by `{city},{ISO2}`). This is not cosmetic: querying by bare city name resolved ~5% of cities to the wrong country (San José→US, Victoria→HK, St Petersburg→US), and the bare name also collides in the cache (Victoria/SC vs Victoria/HK).

   **Per-city weather icons on the globe were built and then scrapped** — they read as too large and sat nowhere near their cities. The icon half is gone; the fetch/cache half survives and is what powers the callout. Do not reinstate on-globe icons without first solving placement and scale. The remaining live work is the **cloud overlay** half of issue #5 — see `docs/research-cloud-overlay.md` (OpenWeatherMap `clouds_new` recommended over NASA GIBS).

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
- ✅ **News / Weather toggles**: `news_enabled` / `weather_enabled` in `globe-preferences.json` (default on).
  Off = the callout tab is hidden **and nothing is fetched** (`newsEnabled` / `weatherEnabled` in `main.ts`).
  `visibleTabs(mode)` decides the callout tabs; `applyTabVisibility()` hides the tab bar when < 2 tabs remain and
  re-applies live on Save. A city with both off shows a "turned off in Settings" message.
- ✅ **Tabbed Settings**: 680px dialog, Branding / News / Weather / Globe tabs (`.settings-tab` / `.settings-panel`,
  separate from the callout's `.tab-button`). Opens on Branding; arrow keys switch tabs. Hidden panels need a tab
  click before Playwright can interact with their inputs.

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
- **Optimization strategies**:
  - Use requestAnimationFrame for smooth animation
  - Pause rendering when window minimized (not yet implemented)
  - Simplify GeoJSON borders if needed (currently using Natural Earth 50m resolution)

## Releasing

Push a tag `vX.Y.Z` (after bumping `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`).
`.github/workflows/release.yml` builds the NSIS installer on `windows-latest`, signs it through SignPath when the
`SIGNPATH_*` repo variables/secret exist (SignPath Foundation OSS application — see README "Code signing policy"),
and publishes `Earth-Screensaver-setup-x64.exe` + `SHA256SUMS.txt`. Then update the winget manifest
(`Taggs.EarthScreensaver` in microsoft/winget-pkgs) with the new URL and SHA256.

Workflow actions must run on Node 24 (Node 20 is deprecated on runners, issue #26): before bumping one,
read `runs.using` in its `action.yml` at the new tag.

**Self-update (issue #31, `tauri-plugin-updater`)** — installed apps fetch
`https://github.com/Taggs/earth-ss2/releases/latest/download/latest.json`, verify the installer's
**minisign** signature against `plugins.updater.pubkey` in `tauri.conf.json`, and run it (NSIS passive,
UAC prompt). This signature is independent of Authenticode/SignPath.
- **Repo secrets**: `TAURI_SIGNING_PRIVATE_KEY` (contents of the private key file) and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty — the current key has no password). The release job fails
  without the key rather than publish a release installed apps can't update to.
- **Signing happens in the release job, not the build**: after SignPath (if active) the final installer is
  signed with `tauri signer sign` (CLI version from `package-lock.json`), so the `.sig` covers the exact
  bytes published. `bundle.createUpdaterArtifacts` is deliberately **not** set in `tauri.conf.json`, so a
  local `npm run build` needs no key.
- **`latest.json`** is generated in the release job: `version` (tag without `v`), `notes` (GitHub's generated
  release notes, also used as the release body), `pub_date`, `platforms.windows-x86_64.{url, signature}`.
  It is uploaded with the installer, its `.sig` and `SHA256SUMS.txt`.
- **Pre-release tags** (`v1.3.0-rc.1`) are published as GitHub pre-releases; `releases/latest` skips them,
  so they never reach installed apps (use them for manual updater tests).
- ⚠️ **Back up the private key offline** (owner's copy: `~/.tauri/earth-ss2.key`). If it is lost, every
  existing install can never update again — a new key means users must reinstall manually. Never commit it.
- App side: `src/updater.ts` (plugin + banner) and `src/updateLogic.ts` (pure, tested). Checks only on a
  normal launch (never `/s` `/c` `/p`), at most once per calendar day (`last_update_check` in
  `globe-preferences.json`, written by `record_update_check` after a check completes and kept across Settings
  saves), never in `npm run dev`. Downloads in the background, then a non-modal "Restart to update / Later"
  banner — nothing installs without that click. Settings → Globe → Updates: `auto_update_check` toggle and
  "Check now". Failures are console-only. The NSIS `installer-hooks.nsh` post-install hook runs on updates too,
  so `System32\Earth Screensaver.scr` is refreshed.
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

**Baseline: 66 passed / 0 failed**, and the suite exits non-zero on any failure or abort, so it
can gate a release. (It used to abort at 12/1 on two stale assertions — fixed in 1.0.0, issue #6.)

**Unit / integration suites** (plain `node`, no framework):
```bash
node tests/logo.test.mjs                # logo corners never repeat / never top-right, sizing, 0.5s fade
node tests/update-check.test.mjs        # self-update: once per day, never in /s /c /p, never when disabled
cd src-tauri && cargo test logo_tests   # backend logo validation (PNG only, size cap)
node tests/data-integrity.test.mjs      # bundled data: no dupes, resolvable ISO2, valid areas
node tests/label-scale.test.mjs         # country labels stay larger than city labels at all zooms
node tests/sun.test.cjs                 # subsolar point: declination, equation of time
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
