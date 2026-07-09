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
- **Backend**: Rust (Tauri v1.x) - handles file I/O, OS integration, API calls
- **3D Rendering**: Three.js with custom geometry for country borders/fills, raycasting for click detection
- **APIs**: REST Countries API (country metadata), World Bank API (GDP data), RSS feeds (news)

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
  ├─ fetchRestCountriesData() ─┼──HTTP──> REST Countries API
  ├─ fetchWorldBankGDP()       ─┼──HTTP──> World Bank API
  └─ In-memory caching          │                   │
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
              getCountryData(iso2)          ← sequential today; see TODO
                    ↓
              fetchWeatherData + fetchNewsData  ← sequential; see TODO
                    ↓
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
│   ├── dataService.ts       # API integration (REST Countries, World Bank)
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

### Data Loading (dataService.ts)

**REST Countries API**:
- Fetches country metadata: population, capital, languages, currencies, flag, region, area
- Returns ISO3 code needed for World Bank API lookup
- Caches results in Map to avoid repeated API calls

**World Bank API**:
- Fetches most recent GDP data (indicator: NY.GDP.MKTP.CD)
- Uses ISO3 country codes (e.g., "USA" not "US")
- Returns array format: `[metadata, [data_points]]`
- Queries 2020-2023 range to get latest available data

**Caching Strategy**:

- **In-memory** `Map` cache for REST Countries / World Bank data and flag blob URLs — fast within a session, lost on restart (persistent file cache planned, see TODOs)
- **File-based** persistent cache via Rust backend:
  - `data/cache/weather-cache.json` — 12-hour TTL, keyed by city name
  - `data/cache/news-cache.json` — 6-hour TTL, keyed by ISO2 country code
- Stale-cache fallback: both weather and news commands have a `get_stale_*_cache` variant that ignores TTL for offline use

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

### Rust Backend (main.rs)

**load_countries_geojson Command**:
- Dev mode: Reads from `data/static/countries.geojson` (relative to project root)
- Production: Reads from bundled resources via Tauri's path resolver
- Returns entire GeoJSON as string (parsed in frontend)

**Tauri Configuration (tauri.conf.json)**:
- HTTP allowlist: `https://**` catch-all (covers REST Countries, World Bank, OpenWeatherMap, NewsAPI, flagcdn.com)
- FS allowlist: Allows reading/writing APPDATA and RESOURCE directories
- Window config: Fullscreen, unresizable, no decorations (screensaver mode)
- Bundle resources: `data/static/*`, `data/rss-feeds.json`, `data/scrape-targets.json`.
  Deliberately **not** `data/**/*` — that shipped the developer's `data/config/preferences.json`
  (API keys) and local caches into the installer. Cache and config dirs are created at
  runtime under `%APPDATA%`, so they must not be bundled.

**Preferences files** (in `data/config/` dev / `%APPDATA%/earth-screensaver/config/` prod):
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

1. **Windows screensaver integration incomplete**: App runs fullscreen but doesn't register as a Windows screensaver
   - Need to handle `/s`, `/c`, `/p <hwnd>` command-line args in `src-tauri/src/main.rs`
   - Post-build: rename `.exe` → `.scr` for Windows screensaver installation

2. **Persistent country data cache**: REST Countries and World Bank data is re-fetched on every app restart — no file-based cache exists yet (implementation plan: `docs/plan-country-cache.md`)

3. **Weather overlay (TODO)**: Weather feature was removed from the callout tabs. Add it back as a map overlay layer rather than a callout tab. All weather Tauri commands (`fetch_weather`, `get_weather_cache`, `get_stale_weather_cache`, `update_weather_cache`) have been deleted; see git history to restore if needed.

### Completed (no longer TODO)

- ✅ **Persistent caching**: News cached to `data/cache/news-cache.json` (6h TTL) via Rust backend
- ✅ **News/RSS integration**: 50+ country-specific RSS feeds + global fallback; tiered fetch chain: NewsAPI.org (optional BYOK) → RSS → HTML scraping → stale cache; top 10 headlines with author/byline
- ✅ **HTML scraping fallback**: `fetch_scraped_headlines` command scrapes homepages for countries with dead RSS feeds (13 countries covered in `data/scrape-targets.json`)
- ✅ **NewsAPI.org optional key**: Settings modal input; app works without it (RSS is always-available base)
- ✅ **Country flags**: Flag image shown next to country name in callout header; pre-loaded into blob URL cache via `window.fetch` in `dataService.ts`
- ✅ **User preferences UI**: Settings modal for NewsAPI key, rotation speed, auto-select interval
- ✅ **Multi-polygon country support**: All landmasses of archipelago nations (Indonesia, Philippines, etc.) are clickable
- ✅ **E2E test suite**: 42 Playwright tests across 3 plans; run with `node tests/e2e.test.cjs` against `npm run vite`
- ✅ **Per-country zoom**: Camera zooms to appropriate distance based on country size (tiny territories ~1.2, continental ~2.8); MIN_ZOOM reduced to 1.1
- ✅ **Bigger labels for large countries**: Label scale applies up to 25% size boost for large countries via smooth curve

## Performance Considerations

- **Target**: 60fps rotation, <400MB memory, <5% CPU idle, <3s startup
- **Current bottlenecks**:
  - GeoJSON parsing on startup (150-200ms)
  - `selectCountry` awaits REST Countries + World Bank sequentially, then weather, then news (4 serial round-trips on first select) — see TODO 2 and 3
- **Optimization strategies**:
  - Use requestAnimationFrame for smooth animation
  - Pause rendering when window minimized (not yet implemented)
  - Simplify GeoJSON borders if needed (currently using Natural Earth 50m resolution)

## Testing the Application

**Automated E2E tests**:
```bash
npm run vite          # terminal 1 — must be running on port 1420
node tests/e2e.test.cjs   # terminal 2 — Playwright Chromium headless, 42 tests
```
Tests run in browser-only mode (no Tauri IPC); Tauri `invoke()` calls fail gracefully. Tests cover UI structure, interactions, and CSS — not live API data. See `tests/test_status.md` for full results.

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
- **Country Stats**: REST Countries API (free, no API key) — `flagcdn.com` for flag images
- **GDP Data**: World Bank Open Data API (free, CC BY 4.0)
- **Weather**: OpenWeatherMap API (BYOK, free tier available)
- **News**: RSS feeds in `data/rss-feeds.json` (50+ country-specific + global fallback feeds); optional NewsAPI.org (BYOK, 100 req/day free tier) for wider coverage and bylines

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
