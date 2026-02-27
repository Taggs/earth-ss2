# Technical Requirements Document: Earth Screensaver 2.0

**Created**: 2026-01-07
**Version**: 0.1 (In Progress)
**Status**: Discovery Phase - Question 1 of 3
**Related Documents**: PRD.md

---

## PRD Constraints Extracted

- **Deployment**: Desktop application (Windows/Mac/Linux) with hybrid data model (local + web-refreshed)
- **Scale**: Millions of individual desktop installs
- **Budget**: $0 initially - free/open source only
- **Team Comfort**: Intermediate
- **Must Use**: None specified
- **Must Avoid**: Paid API licenses, restrictive commercial licenses, paid map/data licenses
- **Performance**: 60fps, <3s startup, <400MB memory, <5% CPU idle, <20% GPU idle
- **Data**: ~157MB total (50MB country data, 100MB economic data, 7MB cached news/weather)
- **Timeline**: 5 days

---

## Question 1: 3D Graphics Technology

Based on requirements for a desktop screensaver with 60fps globe rotation and strict resource limits, here are the 2 best approaches:

---

### Option 1: Electron + Three.js (Web Technologies on Desktop)

**What it is**: Build using familiar web technologies (JavaScript/TypeScript, Three.js for 3D), packaged as desktop app with Electron

**Pros**:
- ✅ **Rapid development** - Familiar web stack, massive ecosystem, lots of globe examples
- ✅ **Cross-platform from day one** - Single codebase for Windows/Mac/Linux
- ✅ **Rich UI framework** - Easy to build elegant callout boxes with HTML/CSS
- ✅ **Three.js is mature** - Proven 3D library with excellent globe rendering examples

**Cons**:
- ❌ **Electron bloat** - Base memory ~100-150MB before your app starts (tight against 400MB limit)
- ❌ **Slower startup** - Chromium engine adds 1-2s to startup time (tight against 3s limit)
- ❌ **Higher resource usage** - May struggle to keep CPU < 5% idle with Chromium overhead

**Best for**: Fast development, web developers, when ease of UI development matters most

**Matches your**: 5-day timeline (fastest to build), intermediate skill level, cross-platform need

**Cost**: Free (Electron + Three.js both MIT licensed)

**Risk Level**: ⚠️ **Medium** - Resource constraints are tight with Electron overhead

---

### Option 2: Tauri + Three.js (Lightweight Desktop + Web Graphics)

**What it is**: Modern Electron alternative using system webview (much lighter), with Rust backend + web frontend

**Pros**:
- ✅ **Ultra-lightweight** - Base memory ~20-30MB (leaves plenty of room for your app)
- ✅ **Fast startup** - System webview is already loaded, typically <1s overhead
- ✅ **Better resource efficiency** - Much easier to hit <5% CPU idle target
- ✅ **Same development experience** - Still using Three.js + HTML/CSS for UI
- ✅ **Cross-platform** - Single codebase for all platforms

**Cons**:
- ❌ **Newer ecosystem** - Less mature than Electron (though stable for production)
- ❌ **Screensaver integration complexity** - May need custom Rust code for OS screensaver APIs
- ❌ **Webview differences** - Slight rendering differences across platforms (Safari WebKit on Mac, WebView2 on Windows)

**Best for**: Performance-critical desktop apps, when resource limits are strict

**Matches your**: All performance requirements (60fps, <3s startup, <5% CPU, <20% GPU, <400MB RAM), free/open source requirement

**Cost**: Free (Tauri + Three.js both MIT/Apache licensed)

**Risk Level**: ✅ **Low** - Best chance of hitting all performance targets

---

### Option 3: Native + OpenGL/Vulkan (Maximum Performance)

**What it is**: Build in C++/Rust with native graphics APIs

**Pros**:
- ✅ **Maximum performance** - Absolute best resource efficiency possible
- ✅ **Native screensaver APIs** - Direct OS integration

**Cons**:
- ❌ **Slow development** - Would take weeks, not days
- ❌ **Complex UI** - Building elegant callout boxes is much harder
- ❌ **Platform-specific code** - Separate implementations for Windows/Mac/Linux

**Best for**: When you have months, not days

**Risk Level**: 🚫 **High** - Can't hit 5-day timeline

---

## Recommendation

**Tauri + Three.js** because:

1. **Meets ALL performance requirements** - The 400MB memory limit with Electron is extremely tight; Tauri gives you 150-200MB headroom
2. **Fast enough development** - Still using web technologies for rapid UI/3D development (hits your 5-day timeline)
3. **Native screensaver integration** - Tauri's Rust backend makes OS screensaver API integration feasible
4. **Future-proof** - If this takes off, you won't need to rewrite for performance

**Critical consideration**: Tauri screensaver integration may require custom Rust code (OS APIs differ by platform). This is doable in 5 days but adds complexity.

**Fallback**: If screensaver API integration proves too complex with Tauri in the time available, fall back to Electron and optimize aggressively.

---

## Next Questions to Address

2. Data Management Approach (local caching, update mechanism)
3. API Provider Selection (weather, news, economic data sources)

---

## Decision: Tauri + Three.js ✅

**Selected**: Option 2 - Tauri + Three.js (Lightweight Desktop + Web Graphics)

**Rationale**: Best balance of performance requirements and development speed for 5-day timeline.

---

## Question 2: Data Management & Caching Strategy

Based on hybrid online/offline model with ~157MB of data (different refresh rates: monthly stats, daily news, 12h weather), here are the 2 best approaches:

---

### Option 1: SQLite Database (Structured Storage)

**What it is**: Single SQLite database file for all data (countries, cities, economic data, cached news/weather, user preferences)

**Pros**:
- ✅ **Efficient queries** - Fast lookups by country/city name, coordinates
- ✅ **Built into Tauri** - No extra dependencies, Rust has excellent SQLite support
- ✅ **Atomic updates** - Transaction support ensures data consistency during updates
- ✅ **Handles relationships** - Countries → Cities → Weather/News naturally modeled
- ✅ **Small footprint** - Compressed binary format, likely <100MB for all data

**Cons**:
- ❌ **Harder to bundle static data** - Need to include pre-populated .db file in installer
- ❌ **Migration complexity** - Schema changes require migration scripts

**Data Structure Example**:
```
Tables:
- countries (id, name, iso_code, coordinates, population, gdp, ...)
- cities (id, country_id, name, coordinates, population)
- weather_cache (city_id, temperature, conditions, last_updated)
- news_cache (country_id, headline, url, last_updated)
- user_preferences (key, value)
- branding_config (logo_path, colors, custom_feeds)
```

**Best for**: Complex queries, relational data, frequent lookups by different criteria

**Complexity**: Medium - Requires SQL knowledge but well-documented

---

### Option 2: Hybrid File Approach (Static Files + JSON Cache)

**What it is**: Bundle static data as compressed JSON/GeoJSON files, use separate JSON files for cache and preferences

**Pros**:
- ✅ **Simple & fast development** - No database setup, just read/write JSON files
- ✅ **Easy to bundle** - Static data ships as files in installer
- ✅ **Human-readable** - Easy to debug, inspect, and manually edit
- ✅ **Flexible updates** - Replace individual files (countries.json, cities.json) without schema migrations
- ✅ **GeoJSON for maps** - Three.js globe libraries work directly with GeoJSON format

**Cons**:
- ❌ **Load entire files** - Must load all countries into memory (50MB+ in RAM)
- ❌ **Slower lookups** - Linear search through arrays (mitigated by indexing in memory)
- ❌ **No transactions** - Concurrent writes could corrupt files (unlikely for screensaver)

**File Structure Example**:
```
data/
  static/
    countries.geojson (borders + economic data, ~50MB)
    cities.json (city list with coordinates, ~10MB)
    economic-stats.json (detailed stats, ~40MB)
  cache/
    weather-cache.json (last 12h, ~2MB)
    news-cache.json (last 24h, ~5MB)
  config/
    preferences.json (user settings)
    branding.json (logos, colors, custom feeds)
```

**Update Strategy**:
- Static data: Bundle in installer, monthly update downloads new files, replace atomically
- Dynamic data: Rust background task fetches API data, writes new JSON files with timestamp
- User data: Direct JSON writes on preference changes

**Best for**: Simple data structures, when ease of development matters most

**Complexity**: Low - Just file I/O and JSON parsing

---

## Recommendation

**Option 2: Hybrid File Approach** because:

1. **Fastest development** - Critical for 5-day timeline, minimal setup, easy debugging
2. **GeoJSON compatibility** - Three.js globe examples typically use GeoJSON for borders/geometries
3. **Simple updates** - Just replace files, no database migrations
4. **Good enough performance** - 50MB country data loads in <1s, held in memory for instant lookups
5. **Easy to optimize later** - If you need queries later, can migrate to SQLite without changing data sources

**Implementation approach**:
- Use `serde_json` (Rust) for JSON parsing/writing
- Load static data at startup into memory structures (indexed by country code)
- Background thread handles API fetches and cache file updates
- Use `tokio` for async file I/O (non-blocking)

**Fallback**: If memory usage with large JSON in RAM becomes an issue (approaching 400MB limit), switch to Option 1 (SQLite) which keeps data on disk and loads on-demand.

---

## Decision: Hybrid File Approach ✅

**Selected**: Option 2 - Hybrid File Approach (Static Files + JSON Cache)

**Rationale**: Fastest development for 5-day timeline, GeoJSON works perfectly with Three.js, simple debugging, easy to migrate to SQLite later if needed.

---

## Question 3: API & Data Source Selection

Based on requirement for FREE APIs with good rate limits and open data sources:

---

### Weather API

**Selected: OpenWeatherMap (Recommended)**

**Free Tier**:
- 1,000 calls/day per API key
- 60 calls/minute
- Current weather + 5-day forecast

**Pros**:
- ✅ Most reliable free tier - Generous limits, stable service
- ✅ Global coverage - Weather for virtually any city
- ✅ Simple API - Single endpoint, JSON response
- ✅ User can BYO key - Easy to support custom API keys

**Mitigation**: Support BYOK (Bring Your Own Key) from day one, aggressive caching (12h)

**Fallback**: Open-Meteo (10k calls/day, no API key needed)

---

### News API

**Selected: RSS Feeds (Recommended)**

**Free Tier**: Unlimited (public RSS feeds)

**Pros**:
- ✅ Completely free - No API limits or costs
- ✅ Scalable - Works for millions of users
- ✅ Customizable - Each country can have curated RSS feeds
- ✅ BYOK ready - Users/B2B clients can add their own RSS feeds easily

**Implementation**:
- Curate list of RSS feeds per country (BBC, Reuters, local news sources)
- Use Rust RSS parser (`rss` crate)
- Normalize to common format (headline, url, date, source)
- Store in news-cache.json

**Why not NewsAPI.org**: Free tier explicitly for development only, production requires $449/month

---

### Economic & Demographic Data

**Selected: World Bank Open Data (primary) + REST Countries API (supplement)**

**World Bank Open Data**:
- Completely free, open data, CC BY 4.0 license
- 16,000+ economic indicators for 200+ countries
- Key indicators: Population, GDP, GDP per capita, Life expectancy, Literacy rate

**REST Countries API**:
- Supplement with basic info: Capital, currencies, languages, flags
- Free, no API key needed

**Strategy**: Fetch once, bundle in installer, update monthly

---

### Geographic Data (Borders/Maps)

**Selected: Natural Earth Data**

**License**: Public domain

**Details**:
- Industry standard for map visualizations
- Use 50m resolution (~15MB GeoJSON) - balance of detail and file size
- Works directly with Three.js
- Download from naturalearthdata.com

---

## API & Data Source Summary

| Data Type | Provider | Free? | Scalable? | Notes |
|-----------|----------|-------|-----------|-------|
| **Weather** | OpenWeatherMap | Free tier | With BYOK | 1k calls/day free, support custom keys |
| **News** | RSS Feeds | Yes | Yes | Curate feeds per region, fully free |
| **Economic Data** | World Bank Open Data | Yes | Yes | Bundle offline, update monthly |
| **Country Basics** | REST Countries API | Yes | Yes | Supplement World Bank data |
| **Geographic Borders** | Natural Earth Data | Yes | Yes | GeoJSON format, public domain |

---

## Decisions Complete ✅

All three critical questions answered:
1. **Graphics Technology**: Tauri + Three.js
2. **Data Management**: Hybrid File Approach (JSON/GeoJSON)
3. **API/Data Sources**: OpenWeatherMap, RSS feeds, World Bank, REST Countries, Natural Earth

---

---

# COMPREHENSIVE TECHNICAL REQUIREMENTS

## Executive Summary

Earth Screensaver 2.0 will be built as a cross-platform desktop application using **Tauri** (lightweight Rust-based desktop framework) with **Three.js** (WebGL 3D graphics) for the globe visualization. Data management uses a **hybrid file approach** with GeoJSON for geographic data, JSON for caching, and in-memory indexing for fast lookups. All data sources are **free and scalable**: OpenWeatherMap (with BYOK support), curated RSS feeds for news, World Bank Open Data for economics, and Natural Earth Data for geographic borders.

**Key Decisions**:
- **Framework**: Tauri + Three.js - Lightweight desktop wrapper with web graphics engine
- **Data**: Hybrid file approach (GeoJSON + JSON) - Fast development, easy debugging
- **APIs**: Free/open sources with BYOK support - Zero cost, scales to millions
- **Estimated Monthly Cost**: $0 (free tier + user BYOK)

**Architecture Pattern**: Desktop hybrid application with offline-first data model and background sync

---

## Architecture Decision

### Pattern: Desktop Hybrid Application (Offline-First + Background Sync)

**Rationale**:
This architecture was chosen because the application is fundamentally a **desktop screensaver** that must function reliably offline while providing fresh data when connectivity is available. The hybrid approach combines:

1. **Offline-first data**: All essential data (countries, borders, economic stats) bundled with installer
2. **Background sync**: Non-blocking updates for weather/news when internet available
3. **Graceful degradation**: Falls back to cached data during offline periods
4. **User control**: No forced updates or cloud dependencies

**Key Characteristics**:
- Single desktop application, no backend servers required
- Local data storage with periodic web refreshes
- OS screensaver API integration (platform-specific via Tauri)
- Event-driven updates (background tasks for API fetches)
- Minimal attack surface (no user accounts, no persistent connections)

**System Components**:

```
┌─────────────────────────────────────────────────────────────┐
│                    DESKTOP APPLICATION                       │
│  ┌────────────────────────────────────────────────────────┐ │
│  │              FRONTEND (Web Technologies)                │ │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │ │
│  │  │   Three.js   │  │   HTML/CSS   │  │  TypeScript  │ │ │
│  │  │  (3D Globe)  │  │  (Callouts)  │  │   (Logic)    │ │ │
│  │  └──────────────┘  └──────────────┘  └──────────────┘ │ │
│  └────────────────────────────────────────────────────────┘ │
│                            ▲                                 │
│                            │ Tauri IPC                       │
│                            ▼                                 │
│  ┌────────────────────────────────────────────────────────┐ │
│  │              BACKEND (Rust)                            │ │
│  │  ┌────────────┐  ┌────────────┐  ┌────────────┐      │ │
│  │  │   File     │  │  Network   │  │   OS API   │      │ │
│  │  │  Manager   │  │  Manager   │  │ Screensaver│      │ │
│  │  └────────────┘  └────────────┘  └────────────┘      │ │
│  │  ┌────────────┐  ┌────────────┐  ┌────────────┐      │ │
│  │  │   Data     │  │  Cache     │  │  Analytics │      │ │
│  │  │   Loader   │  │  Manager   │  │  Reporter  │      │ │
│  │  └────────────┘  └────────────┘  └────────────┘      │ │
│  └────────────────────────────────────────────────────────┘ │
│                            ▲                                 │
│                            │                                 │
│  ┌────────────────────────────────────────────────────────┐ │
│  │              LOCAL DATA STORAGE                        │ │
│  │                                                         │ │
│  │  data/static/          data/cache/        data/config/ │ │
│  │  • countries.geojson   • weather.json    • prefs.json │ │
│  │  • cities.json         • news.json       • brand.json │ │
│  │  • economic-stats.json                   • feeds.json │ │
│  └────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
                            ▲
                            │ Background sync (12h/24h intervals)
                            ▼
        ┌───────────────────────────────────────────┐
        │       EXTERNAL APIS (Free Tier)           │
        │  • OpenWeatherMap (weather)               │
        │  • RSS Feeds (news)                       │
        │  • World Bank API (monthly economic data) │
        │  • REST Countries API (country metadata)  │
        └───────────────────────────────────────────┘
```

**Data Flow**:

1. **Startup** (<3s target):
   - Load static data (countries.geojson, cities.json, economic-stats.json) into memory
   - Index by country code for O(1) lookups
   - Check cache freshness (weather < 12h, news < 24h)
   - Render globe with Three.js

2. **Passive Mode** (auto-selection every 20s):
   - Timer triggers random country selection
   - Lookup country data from in-memory index
   - Render callout box with stats
   - No network calls during passive viewing

3. **Background Sync** (non-blocking):
   - Separate Rust task checks cache age
   - Fetch weather/news if stale (12h/24h threshold)
   - Write new cache files atomically
   - Frontend hot-reloads on cache update

4. **User Interaction** (P1 feature):
   - User clicks country → lookup data → display callout
   - User switches tabs (stats/weather/news) → switch view
   - User clicks news headline → open in default browser

**Trade-offs Accepted**:
- ✅ **Gaining**: Complete offline functionality, no cloud costs, user privacy, fast startup
- ⚠️ **Accepting**: Slightly stale data during offline periods (mitigated with timestamps), larger installer size (~150MB with bundled data)

---

## Technology Stack

### Desktop Framework: Tauri v1.x

**Rationale**: Tauri provides the perfect balance for this project:
- **Memory efficient**: 20-30MB base footprint (vs 100-150MB for Electron)
- **Fast startup**: Uses system webview already loaded in OS
- **Rust backend**: Excellent for file I/O, network requests, OS API integration
- **Cross-platform**: Single codebase for Windows/Mac/Linux
- **Mature enough**: Production-ready, used by major projects

**Alternatives Considered**:
- **Electron**: Rejected due to memory/startup overhead (would consume 150MB+ of 400MB budget)
- **Native (C++/Rust)**: Rejected due to slow UI development (can't hit 5-day timeline)

**Key Features We'll Use**:
- **Tauri Commands**: Rust functions callable from JavaScript (file reads, API calls, analytics)
- **Window Management**: Fullscreen screensaver mode, close button handling
- **System Integration**: Screensaver API integration via platform-specific Rust code
- **Auto-updater**: Built-in update system for monthly data refreshes

---

### 3D Graphics: Three.js r160+

**Rationale**: Industry-standard WebGL library with extensive globe rendering examples

**Key Features We'll Use**:
- **SphereGeometry**: Base globe sphere with texture mapping
- **GeoJSON Loader**: Load Natural Earth Data country borders directly
- **OrbitControls**: User interaction (spin, zoom) with smooth animations
- **Raycasting**: Click detection for country selection
- **Performance Optimizations**: LOD (Level of Detail), instancing for markers

**Globe Implementation Strategy**:
1. Base sphere with Earth texture (NASA Blue Marble or similar open-source)
2. Country borders as line geometries from GeoJSON
3. Highlight shader for selected country (glow effect)
4. CSS3D for callout boxes (overlay HTML on 3D scene)
5. Rotation animation using `requestAnimationFrame` (target 60fps)

**Performance Targets**:
- 60fps rotation at 1920x1080 resolution
- <20% GPU usage when idle (gentle rotation)
- <100MB VRAM usage

---

### Frontend Stack: TypeScript + Vite

**Rationale**: Modern, fast build tooling with excellent TypeScript support

**Libraries**:
- **TypeScript**: Type safety for data structures (Country, City, WeatherData interfaces)
- **Vite**: Fast dev server, optimized production builds
- **CSS Modules or Tailwind**: For callout box styling (TBD based on preference)

**Styling Approach**: TBD - will be determined during implementation based on design needs

---

### Backend Stack: Rust

**Key Crates**:
- **tauri**: Desktop framework
- **tokio**: Async runtime for background tasks
- **reqwest**: HTTP client for API calls
- **serde / serde_json**: JSON serialization/deserialization
- **rss**: RSS feed parser for news
- **chrono**: Date/time handling for cache freshness checks
- **geojson**: GeoJSON parsing if needed

**Architecture**:
```rust
// Tauri command example
#[tauri::command]
async fn get_country_data(country_code: String) -> Result<CountryData, String> {
    // Load from in-memory cache or file
}

#[tauri::command]
async fn update_weather_cache() -> Result<(), String> {
    // Background task: fetch OpenWeatherMap, update cache
}
```

---

### Content Management: Git-based (Markdown for RSS Feed Configuration)

**Workflow**:
- RSS feed list stored as JSON or TOML config file
- Update feeds by editing config, rebuilding installer
- Future P2 feature: In-app feed editor for B2B clients

---

## Infrastructure & Deployment

### Platform: Desktop Application (Native Installers)

**Deployment Targets**:
- **Windows**: `.msi` installer (via Tauri's built-in Windows support)
- **macOS**: `.dmg` installer with notarization (requires Apple Developer account - $99/year)
- **Linux**: `.deb`, `.AppImage` (via Tauri's Linux support)

**Distribution Strategy**:
1. **Phase 1** (MVP): Windows only (largest market, easiest to test)
2. **Phase 2**: Add macOS and Linux after Windows validation

**No Cloud Infrastructure Needed**:
- Application is fully local
- Updates via GitHub Releases (free)
- Analytics via aggregated client-side reporting (P1 feature)

---

### Screensaver Integration

**Platform-Specific Implementation**:

**Windows**:
- Build as `.scr` executable (rename `.exe` to `.scr`)
- Handle command-line arguments: `/s` (run), `/c` (configure), `/p` (preview)
- Register with Windows screensaver system

**macOS**:
- Build as `.saver` bundle (ScreenSaverView framework)
- Place in `~/Library/Screen Savers/`
- More complex than Windows - may need Swift wrapper

**Linux**:
- XScreenSaver or gnome-screensaver integration
- Less standardized across distros

**Timeline Consideration**: Given 5-day timeline, focus on **Windows first**. macOS/Linux can follow in Phase 2.

---

### CI/CD Pipeline

**Approach**: GitHub Actions (free for public repos)

**Pipeline Steps**:
1. Developer commits code → Git push
2. GitHub Actions triggered on push to `main`
3. Run tests (Rust unit tests, frontend tests)
4. Build Tauri app for target platform(s)
5. Create GitHub Release with installers
6. (Future) Upload to download site

**Estimated Build Time**: 5-10 minutes per platform

---

## Data Management Details

### Static Data (Bundled with Installer)

**countries.geojson** (~15MB, Natural Earth 50m):
```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": {
        "iso_a2": "US",
        "name": "United States",
        "population": 331002651,
        "gdp": 21427700000000
      },
      "geometry": {
        "type": "Polygon",
        "coordinates": [[[...]]]
      }
    }
  ]
}
```

**cities.json** (~10MB):
```json
[
  {
    "name": "New York",
    "country_code": "US",
    "lat": 40.7128,
    "lon": -74.0060,
    "population": 8336817
  }
]
```

**economic-stats.json** (~40MB, World Bank data):
```json
{
  "US": {
    "gdp": 21427700000000,
    "gdp_per_capita": 65298,
    "life_expectancy": 78.9,
    "literacy_rate": 99,
    "last_updated": "2024-01-01"
  }
}
```

---

### Dynamic Data (Cached, Refreshed Periodically)

**weather-cache.json** (~2MB):
```json
{
  "cities": {
    "New York": {
      "temp": 72,
      "conditions": "Partly Cloudy",
      "last_updated": "2026-01-07T14:00:00Z"
    }
  }
}
```

**news-cache.json** (~5MB):
```json
{
  "global": [
    {
      "headline": "Breaking News...",
      "url": "https://...",
      "source": "BBC",
      "published": "2026-01-07T12:00:00Z"
    }
  ],
  "countries": {
    "US": [...]
  }
}
```

---

### Configuration Files

**preferences.json**:
```json
{
  "rotation_speed": 1.0,
  "auto_select_interval": 20,
  "default_info_type": "stats",
  "openweathermap_api_key": "user_provided_key"
}
```

**branding.json** (P2 feature):
```json
{
  "logo_path": "custom_logo.png",
  "colors": {
    "primary": "#007acc",
    "secondary": "#ffffff"
  },
  "custom_feeds": [
    "https://company.com/feed.rss"
  ]
}
```

**rss-feeds.json** (curated list):
```json
{
  "global": [
    "https://feeds.bbci.co.uk/news/world/rss.xml",
    "https://rss.nytimes.com/services/xml/rss/nyt/World.xml"
  ],
  "countries": {
    "US": [
      "https://rss.nytimes.com/services/xml/rss/nyt/US.xml"
    ],
    "GB": [
      "https://feeds.bbci.co.uk/news/uk/rss.xml"
    ]
  }
}
```

---

## Performance & Scalability

### Performance Targets (From PRD)

| Metric | Target | Strategy |
|--------|--------|----------|
| Startup Time | < 3s | Load static data in background, show globe immediately with loading indicator |
| Globe Rotation | 60fps | Optimize Three.js scene (disable shadows, use low-poly sphere, LOD for borders) |
| Memory Usage | < 400MB | Tauri base ~30MB, Three.js ~50MB, Data ~150MB, Leaves 170MB headroom |
| CPU (Idle) | < 5% | Use requestAnimationFrame, throttle rotation when idle, pause rendering when minimized |
| GPU (Idle) | < 20% | Reduce draw calls, use instancing, disable anti-aliasing if needed |

### Performance Optimization Strategies

**Startup Optimization**:
1. Show globe immediately with simple texture
2. Load country borders in background (progressive rendering)
3. Defer weather/news cache loading until after first render

**Runtime Optimization**:
1. **LOD (Level of Detail)**: Reduce border complexity when zoomed out
2. **Culling**: Don't render countries on back of globe
3. **Instancing**: If adding city markers, use instanced rendering
4. **Throttling**: Reduce rotation speed when idle, pause when minimized
5. **Memory management**: Unload unused textures, clear Three.js caches

**Data Loading Optimization**:
1. **GeoJSON simplification**: Pre-simplify borders to reduce parse time
2. **Indexing**: Build in-memory hash map for O(1) country lookups by code
3. **Lazy loading**: Only load economic stats for viewed countries (optional optimization)

---

### Scalability Plan

**Phase 1: MVP** (0-10k users):
- Single default OpenWeatherMap API key (1k calls/day)
- ~40 active users max per day with 12h caching
- Manual RSS feed curation (20-30 global feeds)
- GitHub Releases for distribution

**Phase 2: Growth** (10k-100k users):
- Push BYOK (Bring Your Own Key) prominently in UI
- Add Open-Meteo fallback for users without API keys
- Expand RSS feed list to 100+ feeds (community contributions)
- Add CDN for installer downloads (Cloudflare Pages - free)

**Phase 3: Scale** (100k+ users):
- BYOK becomes default (free version shows stats only, weather/news require user key)
- B2B licensing for custom branding (these clients provide their own API keys)
- Community-driven RSS feed repository
- Dedicated download site with analytics

**Cost Projection**:
- Phase 1: $0/month (free tiers, GitHub hosting)
- Phase 2: $0-10/month (CDN bandwidth if needed)
- Phase 3: $0/month for consumer, B2B subscriptions cover any costs

---

## Cost Estimation

### Monthly Infrastructure Costs

**Itemized Breakdown**:
| Component | Cost | Notes |
|-----------|------|-------|
| Desktop App Hosting | $0 | No servers needed |
| API Costs (Weather) | $0 | Free tier + user BYOK |
| API Costs (News) | $0 | RSS feeds are free |
| API Costs (Data) | $0 | World Bank/REST Countries free |
| Distribution (GitHub Releases) | $0 | Free for public repos |
| CDN (Future) | $0-5 | Cloudflare Pages free tier |
| **Total** | **$0-5/month** | |

**Cost Variables**:
- **Traffic-dependent**: Only CDN bandwidth if installer downloads exceed free tier
- **Fixed**: None - no servers or subscriptions required

**Optimization Opportunities**:
- Installer hosting on GitHub Releases (unlimited for reasonable use)
- BitTorrent distribution for popular releases (community bandwidth sharing)
- Mirror sites (community-hosted)

**Cost Scaling with User Base**:
- 0-10k users: $0/month
- 10k-100k users: $0-10/month (CDN if GitHub Releases bandwidth becomes issue)
- 100k-1M users: $0/month (push BYOK, B2B revenue covers infrastructure)

---

## Technology Decision Summary

| Decision Category | Chosen Technology | Rationale | Alternatives Considered |
|------------------|-------------------|-----------|------------------------|
| Desktop Framework | Tauri v1.x | Memory efficient (30MB base vs 150MB Electron), fast startup | Electron (too heavy), Native (too slow) |
| 3D Graphics | Three.js r160+ | Mature, extensive examples, WebGL performance | Babylon.js (heavier), Native OpenGL (too complex) |
| Frontend Language | TypeScript + Vite | Type safety, fast builds, modern tooling | Plain JavaScript (no type safety) |
| Backend Language | Rust | Tauri native, excellent performance, memory safety | Node.js (would require Electron) |
| Data Storage | JSON/GeoJSON Files | Fast development, GeoJSON works with Three.js, easy debugging | SQLite (slower development), Binary formats (harder debugging) |
| Weather API | OpenWeatherMap | Most reliable free tier, good docs, BYOK support | Open-Meteo (less mature), WeatherAPI (limited free) |
| News Source | Curated RSS Feeds | Completely free, scalable, customizable | NewsAPI (requires $449/month for production) |
| Economic Data | World Bank Open Data | Authoritative, comprehensive, free CC BY 4.0 | UN Data (less comprehensive), IMF (more complex API) |
| Country Metadata | REST Countries API | Simple, free, includes flags/currencies | Wikipedia API (inconsistent), Manual curation (too slow) |
| Geographic Data | Natural Earth 50m | Industry standard, GeoJSON format, public domain | OpenStreetMap (too detailed), GADM (restrictive license) |
| Build Tool | Vite | Fast dev server, optimized builds, Tauri recommended | Webpack (slower), Rollup (less features) |
| HTTP Client (Rust) | reqwest | Async, widely used, excellent docs | hyper (lower level), ureq (sync only) |
| RSS Parser (Rust) | rss crate | Simple, works with Atom too, maintained | feed-rs (more complex), atom_syndication (RSS only) |

---

## Implementation Roadmap

### Phase 1: Foundation (Days 1-2)

**Day 1: Project Setup & Basic Globe**
- [ ] Initialize Tauri project with TypeScript + Vite
- [ ] Set up Three.js with basic spinning sphere
- [ ] Test cross-platform build (Windows first)
- [ ] Configure dev environment and hot reload

**Day 2: Data Pipeline**
- [ ] Download Natural Earth 50m data, convert to GeoJSON if needed
- [ ] Fetch World Bank economic data via API, save to JSON
- [ ] Fetch REST Countries data, merge with economic stats
- [ ] Create data loader in Rust (read JSON, expose to frontend)
- [ ] Render country borders on globe from GeoJSON

**Milestone**: Spinning globe with country borders, data loading working

---

### Phase 2: Core Features - P0 (Days 3-4)

**Day 3: Country Selection & Stats Callouts**
- [ ] Implement raycasting for country click detection
- [ ] Build callout box UI component (HTML/CSS overlay on Three.js)
- [ ] Display country economic stats in callout (population, GDP, etc.)
- [ ] Add automatic country selection (timer-based, random selection)
- [ ] Smooth camera transitions when focusing on country

**Day 4: Polish P0 Features**
- [ ] Optimize globe performance (LOD, culling, target 60fps)
- [ ] Add visual polish (country highlight shader, smooth animations)
- [ ] Implement close button and screensaver exit
- [ ] Test memory/CPU usage, optimize if needed
- [ ] Package as Windows `.scr` screensaver

**Milestone**: MVP complete - spinning globe with auto-selection and stats callouts

---

### Phase 3: P1 Features & Testing (Day 5)

**Day 5 Morning: Weather & News (P1)**
- [ ] Implement OpenWeatherMap integration (Rust HTTP client)
- [ ] Add weather display to callout box
- [ ] Curate initial RSS feed list (20-30 global + major country feeds)
- [ ] Implement RSS parser and news cache
- [ ] Add news display to callout box with tab switching (stats/weather/news)

**Day 5 Afternoon: User Interaction & Final Testing**
- [ ] Add user controls (spin globe, zoom, click countries)
- [ ] Implement click-to-open-news in default browser
- [ ] Add BYOK support for OpenWeatherMap (preferences.json)
- [ ] Comprehensive testing on Windows
- [ ] Performance validation (all targets met)
- [ ] Create installer and test fresh install

**Milestone**: Full P0 + P1 features complete, ready for initial release

---

### Future Phases (Post-Launch)

**Phase 4: Cross-Platform (Week 2)**
- macOS `.dmg` installer with notarization
- Linux `.deb` and `.AppImage` packages
- Test on all three platforms

**Phase 5: P2 Features (Weeks 3-4)**
- Branding customization UI (logo, colors)
- Custom RSS feed configuration
- Analytics dashboard
- Auto-updater for data refreshes

---

## Risks & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **Tauri screensaver integration complexity** | Medium | High | Focus on Windows first (`.scr` is straightforward). macOS/Linux in Phase 2. Fallback: Run as fullscreen app with timer instead of OS screensaver API. |
| **Three.js performance on older hardware** | Medium | Medium | Test on low-end hardware early (Day 2). Implement LOD and quality settings. Offer "performance mode" that reduces visual complexity. |
| **Memory usage exceeds 400MB limit** | Low | Medium | Profile memory usage on Day 4. If needed: reduce GeoJSON resolution, switch to SQLite (loads data on-demand), or compress textures. |
| **5-day timeline too aggressive** | Medium | High | Prioritize ruthlessly - P0 features only for Day 5. P1 features move to post-launch if needed. MVP = spinning globe + stats callouts. |
| **OpenWeatherMap rate limits exhausted** | Medium | Low | BYOK support from day one. Clear messaging: "Add your own API key for weather". Fallback to Open-Meteo for users without keys. |
| **RSS feed maintenance burden** | Low | Medium | Start with small curated list (20-30 feeds). Community contributions via GitHub issues. Future: crowdsourced feed database. |
| **GeoJSON file size bloat** | Low | Low | Natural Earth 50m is only ~15MB. If needed, simplify geometry further with mapshaper tool. |
| **Windows screensaver preview mode** | Medium | Low | Preview mode (`/p` flag) is non-essential for MVP. Can show static screenshot or skip for initial release. |
| **Data staleness during long offline periods** | Low | Low | Clear "last updated" timestamps in UI. Graceful degradation: show stats (always available) when weather/news unavailable. |

---

## Open Questions

**For Immediate Resolution** (Before Implementation):
- [ ] **RSS Feed Curation**: Start building RSS feed list now? (1-2 hours work)
- [ ] **Windows Screensaver Priority**: Confirm Windows-only for Day 5 is acceptable?
- [ ] **Styling Approach**: Tailwind CSS or custom CSS for callout boxes?
- [ ] **Globe Texture**: Use NASA Blue Marble or simpler texture for performance?

**For Later Resolution** (During Implementation):
- [ ] **Analytics Implementation**: Where to send aggregated analytics? (Could use free tier of Posthog, Mixpanel, or skip entirely)
- [ ] **Auto-Update Strategy**: Use Tauri's built-in updater or manual update prompts?
- [ ] **macOS Notarization**: Will need Apple Developer account ($99/year) - skip for MVP?

---

## Next Steps

### Immediate Actions

1. **Review & Approve Tech-Req** - Confirm all technology choices align with vision
2. **Set Up Development Environment**:
   - Install Rust toolchain
   - Install Node.js (for Vite)
   - Install Tauri CLI: `cargo install tauri-cli`
   - Install VS Code with Rust Analyzer + TypeScript extensions
3. **Begin Implementation**: Choose workflow:
   - **Option A**: Direct implementation using roadmap above
   - **Option B**: Run `/epcc-explore` to analyze similar projects first
   - **Option C**: Run `/epcc-plan` to create detailed implementation tasks

### Recommended Path

Given the clear technical decisions and tight 5-day timeline:

**Start implementing immediately** following the Phase 1-3 roadmap above.

**Alternative**: If unfamiliar with Tauri + Three.js, spend 2-3 hours on Day 1 exploring examples:
- Tauri official examples: https://github.com/tauri-apps/tauri
- Three.js globe examples: https://threejs.org/examples/#webgl_geometry_extrude_splines
- Combine learnings into starter template

---

## Appendix: Useful Resources

### Documentation Links

**Core Technologies**:
- **Tauri**: https://tauri.app/v1/guides/
- **Three.js**: https://threejs.org/docs/
- **Rust**: https://doc.rust-lang.org/book/
- **TypeScript**: https://www.typescriptlang.org/docs/

**APIs & Data Sources**:
- **OpenWeatherMap API**: https://openweathermap.org/api
- **World Bank API**: https://datahelpdesk.worldbank.org/knowledgebase/articles/889392-about-the-indicators-api-documentation
- **REST Countries**: https://restcountries.com/
- **Natural Earth Data**: https://www.naturalearthdata.com/downloads/

**Rust Crates**:
- **tokio**: https://tokio.rs/
- **reqwest**: https://docs.rs/reqwest/
- **serde_json**: https://docs.rs/serde_json/
- **rss**: https://docs.rs/rss/

### Example Projects

**Three.js Globe Visualizations**:
- **Globe.GL**: https://github.com/vasturiano/globe.gl (React/Three.js globe library - can reference implementation)
- **Cesium Ion**: https://cesium.com/ (More complex but shows best practices)
- **Three.js Earth**: https://github.com/dataarts/webgl-globe (Google's WebGL globe example)

**Tauri Desktop Apps**:
- **Tauri Examples**: https://github.com/tauri-apps/tauri/tree/dev/examples
- **Awesome Tauri**: https://github.com/tauri-apps/awesome-tauri (Community projects for reference)

**Screensaver Development**:
- **Windows .scr format**: https://learn.microsoft.com/en-us/troubleshoot/windows-client/shell-experience/screen-saver-command-line
- **macOS Screen Savers**: https://developer.apple.com/documentation/screensaver

### Data Acquisition Scripts

**World Bank Data Fetcher** (to run before implementation):
```bash
# Fetch key indicators for all countries
curl "http://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&per_page=500" > population.json
curl "http://api.worldbank.org/v2/country/all/indicator/NY.GDP.MKTP.CD?format=json&per_page=500" > gdp.json
# Process and merge into economic-stats.json
```

**Natural Earth Data Download**:
```bash
# Download 50m cultural data (countries)
wget https://www.naturalearthdata.com/http//www.naturalearthdata.com/download/50m/cultural/ne_50m_admin_0_countries.zip
unzip ne_50m_admin_0_countries.zip
# Convert .shp to GeoJSON using ogr2ogr or mapshaper
```

---

## Version History

- v0.1 (2026-01-07): Initial discovery phase - 3 critical questions answered
- v1.0 (2026-01-07): Comprehensive technical requirements document complete - Ready for implementation

---

**Technical Requirements Complete!** 🚀

All technology decisions made:
- ✅ **Desktop Framework**: Tauri + Three.js
- ✅ **Data Management**: Hybrid file approach (JSON/GeoJSON)
- ✅ **APIs**: OpenWeatherMap, RSS, World Bank, REST Countries, Natural Earth
- ✅ **Cost**: $0/month (free tier + BYOK)
- ✅ **Timeline**: 5-day roadmap defined

**Ready to start building!**
