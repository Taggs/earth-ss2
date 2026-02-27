# Product Requirement Document: Earth Screensaver 2.0

**Created**: 2026-01-07
**Version**: 1.0
**Status**: Ready for Review → Technical Requirements or Implementation

---

## Executive Summary

Earth Screensaver 2.0 is an interactive desktop screensaver that solves the problem of boring, uninformative screensavers while providing serendipitous discovery of global information. It features an elegant spinning Earth globe that displays contextual information (country stats, city weather, regional/country/city news) in callouts - either automatically appearing or user-selected. Success will be measured by high download numbers (consumer adoption), paid B2B contracts for branded versions, and strong monthly active user engagement.

---

## Vision Statement

An interactive screensaver featuring a spinning Earth globe that displays contextual information (country stats, city weather, regional/country/city news) in callouts - either automatically appearing or user-selected. Designed to be visually elegant and informative, with optional branding capabilities for use as a marketing tool.

---

## Problem Statement

### The Problem

Current screensavers are boring and uninformative. People actively get LOCAL weather and news, but miss global perspectives. There's no engaging way to passively discover global information while your computer is idle.

### Current Situation

Traditional screensavers provide no value beyond screen protection. Users have to actively seek out global news, weather, and statistics, which limits their perspective to intentional searches rather than serendipitous discovery.

### Impact

This creates missed opportunities for:
- **Office workers**: Learning about the world during idle moments
- **Lobbies/waiting rooms**: Providing engaging, educational content for visitors
- **Organizations**: Showcasing branded content and curated information feeds in a visually appealing way

---

## Target Users

### Primary Users

- **Office Workers**: Desktop users who want an interactive, informative screensaver during work hours
  - **Needs**: Visual interest, global information discovery, occasional interaction during breaks
  - **Current Pain**: Boring default screensavers or black screens that provide no value

### Secondary Users

- **Lobbies/Waiting Rooms**: Passive displays in public spaces
  - **Needs**: Elegant, non-distracting visual content that educates and entertains visitors
  - **Current Pain**: Static displays or basic slideshows with limited engagement

- **News/Marketing Teams**: Organizations wanting branded versions with custom feeds
  - **Needs**: Customizable branding, curated data sources, professional presentation
  - **Current Pain**: Expensive custom solutions or generic displays that don't match brand identity

### User Success

- **Office workers**: Discover interesting global facts and news during natural work breaks
- **Lobby visitors**: Engage with educational content while waiting
- **B2B clients**: Successfully deploy branded screensavers that reinforce their message and look professional

---

## Inspiration & Context

**Examples/Inspiration**: The Economist screensaver (2001) for its low resource use and fun country stat popups

**What to Emulate**:
- Lightweight resource footprint
- Engaging popup information about countries
- Fun, educational approach to global data

**What to Avoid**:
- Stale data from purely offline model
- Resource-intensive implementations

**Improvement Strategy**: Implement online/offline hybrid data model to avoid staleness while maintaining offline functionality

---

## Goals & Success Criteria

### Product Goals

1. **Consumer Adoption**: Achieve high download numbers through engaging visual design and informative content that provides value during idle screen time
2. **B2B Revenue**: Secure paid contracts to customize screensaver for specific brands/news sources, creating sustainable business model
3. **User Engagement**: Build strong monthly active user base demonstrating regular usage and retention

### Success Metrics

**User Metrics**:
1. Weekly active users (screensaver activations)
2. Number of clicks by country/state/city (interaction depth)
3. Information callouts viewed by type (stats, weather, news) - content engagement

**Technical Metrics**:
- Resource consumption: CPU < 5% when idle, GPU < 20% when idle, memory < 400MB
- Response time: Startup < 3s, smooth 60fps globe rotation
- Data freshness: News data < 24h old, weather data < 12h old, currency data < 12h old
- Offline capability: Full functionality with cached data when internet unavailable

### Acceptance Criteria

- ✅ Resource targets met (CPU < 5% idle, GPU < 20% idle, memory < 400MB, startup < 3s, 60fps)
- ✅ Demographic and economic data works offline with locally cached datasets
- ✅ Globe is visually elegant and zoomable to small countries (e.g., Barbados)
- ✅ Callout boxes display automatically every ~20 seconds with country statistics
- ✅ Hybrid data model maintains freshness (news < 24h, weather < 12h) while supporting offline mode

---

## Core Features

### Must Have (P0) - Launch Blockers

1. **Spinning Globe**
   - **Description**: Interactive 3D Earth globe that spins gently, filling most of the screen. Must be zoomable enough to see small countries like Barbados
   - **User Value**: Primary visual attraction - the "desktop toy" that makes the screensaver engaging and fun
   - **Priority**: P0
   - **Success Criteria**: Smooth 60fps rotation, responsive to user input, visually elegant without being distracting

2. **Information Callout Box**
   - **Description**: Pop-out box that appears from a highlighted country, displaying contextual information. Must support automatic and user-triggered display
   - **User Value**: Delivers the core educational value - serendipitous discovery of global information
   - **Priority**: P0
   - **Success Criteria**: Appears periodically (every ~20 seconds), readable from distance, non-intrusive design, responds to user clicks

3. **Country Statistics Display**
   - **Description**: Demographic and economic statistics for each country (e.g., population, GDP, literacy rate)
   - **User Value**: Core information type that works fully offline, providing consistent educational content
   - **Priority**: P0
   - **Success Criteria**: Comprehensive dataset, accurate data, works offline, updates monthly

6. **Automatic Country Selection**
   - **Description**: System periodically selects a country, state, or city to highlight without user interaction
   - **User Value**: Provides passive educational experience - users learn about the world without effort
   - **Priority**: P0
   - **Success Criteria**: Random selection algorithm, smooth transitions, appropriate pause duration (~20 seconds)

### Should Have (P1) - Important But Can Wait

4. **Weather Information**
   - **Description**: Current weather conditions and forecasts for cities
   - **User Value**: Practical, frequently updated information that increases daily utility
   - **Priority**: P1
   - **Success Criteria**: Refresh every 12 hours, display temperature/conditions, work with free APIs

5. **News Headlines**
   - **Description**: Global, regional, country, and city news headlines
   - **User Value**: Timely, relevant information that keeps users informed about world events
   - **Priority**: P1
   - **Success Criteria**: Refresh every 24 hours, multiple regions covered, clickable to open in browser

7. **User Interaction and Selection**
   - **Description**: Users can spin the globe, zoom, and select specific countries, states, or cities to view information. Callout includes icon menu buttons to switch between stats, weather, and news
   - **User Value**: Transforms from passive to active learning - users explore areas of interest
   - **Priority**: P1
   - **Success Criteria**: Intuitive controls, responsive selection, smooth zoom, clear UI for switching information types

### Nice to Have (P2) - Future Enhancements

8. **Admin Customization of Data Feeds**
   - **Description**: Admin users can set information feeds globally or by region, country, state, or city. Enables branded versions with custom RSS feeds and data sources
   - **User Value**: B2B monetization - organizations can customize content for their audience and brand
   - **Priority**: P2
   - **Success Criteria**: Simple configuration interface, supports custom RSS feeds, logo/color scheme customization

---

## User Journeys

### Primary User Journey: Passive Screensaver Experience

1. User installs screensaver with defined timeout, per standard OS installation
2. Screensaver starts at timeout, with globe filling most of screen, spinning gently
3. Every ~20 seconds, globe pauses above a country and a callout box appears with news/stats/weather info
4. User watches passively or closes screensaver to resume work
5. User gains serendipitous knowledge about global facts during idle moments

### Secondary User Journey: Active Exploration Mode

1. Screensaver activates (as above)
2. User sees interesting callout and decides to explore further
3. User spins the globe and clicks on other countries to trigger callouts
4. For each selected country, globe focuses on that location and callout appears
5. User clicks icon menu buttons at top of callout to switch between stats (default), weather, or news
6. User continues exploring multiple countries, or clicks on news article to open in browser
7. User closes screensaver when satisfied or returns to work

### Tertiary User Journey: B2B Branded Deployment (Future - P2)

1. Organization administrator customizes screensaver with company logo, color scheme, and custom news feeds
2. IT department deploys branded screensaver to all company desktops or lobby displays
3. Employees/visitors see elegant globe with organization's branding and curated content
4. Organization tracks usage analytics to measure engagement
5. Organization renews subscription based on successful deployment

---

## Technical Constraints

⚠️ **Note**: These are constraints only. Specific technology choices will be evaluated in Technical Requirements phase using `/tech-req` command.

### Deployment

- **Environment**: Desktop application (Windows/Mac/Linux)
- **Data Model**: Hybrid - local installation with locally cached data plus web-refreshed content
- **Rationale**: As a desktop screensaver, it must function adequately regardless of connectivity. Data should not be stale, so it needs to periodically refresh from web sources when feasible. Offline mode is critical for reliability.

### Scale & Performance

- **Expected Concurrency**: Millions of individual desktop installs (standard consumer desktop app distribution model)
- **Performance Requirements**:
  - Smooth 60fps globe rotation
  - Startup time < 3s
  - Memory usage < 400MB
  - CPU < 5% when idle (no fans spinning)
  - GPU < 20% when idle (efficient graphics rendering)

### Data & Integration

**External Systems**:
- Weather APIs for city weather data (refresh every 12 hours)
- News APIs for global/regional/city news (refresh every 24 hours)
- Economic/demographic data sources for country stats (refresh monthly)
- Analytics service for tracking usage (non-personal aggregated data)

**Data Storage Needs**:
- User preferences (local settings file)
- Branding configurations including custom RSS feeds (local config)
- Country ISO and city data (static dataset, ~50MB)
- Economic and demographic data (mostly static, updated monthly, ~100MB)
- Cached news headlines (last 24 hours, ~5MB)
- Cached weather data (last 12 hours, ~2MB)
- Basic usage stats for non-personal aggregated online analysis

**Authentication Requirements**: No authentication needed for consumer version. B2B branded versions may require client authentication for analytics and configuration management (P2 feature).

### Team & Technology

- **Technical Comfort Level**: Intermediate - comfortable with most tools
- **Must Use**: No specific requirements
- **Must Avoid**:
  - Licensing issues for use of offline maps, demographic, and economic data
  - Paid API licenses for weather and news (must use free tiers with option for users to add own API keys)
  - Technologies with restrictive commercial licensing

---

## Constraints & Assumptions

### Timeline

- **Target Launch**: 5 days from 2026-01-07 (target: 2026-01-12)
- **Key Milestones**: No specific milestones defined

### Budget

- **Infrastructure Budget**: No budget at this stage - using free/open source technologies. Brand monetization (P2 feature) should eventually cover costs of optional paid news or weather APIs
- **Development Time Available**: As needed (full-time sprint over 5-day period)

### Security & Compliance

No specific security or compliance requirements identified (HIPAA, SOC2, GDPR not applicable for basic consumer version). Future B2B versions may require enterprise security considerations.

### Maintenance Expectations

Simple setup that can be managed independently without ongoing infrastructure or operational complexity. Prefer solutions that minimize long-term maintenance burden.

### Assumptions

- Users have internet connectivity most of the time, but screensaver must gracefully handle offline periods
- Free API tiers will be sufficient for initial user base (weather/news APIs)
- Users will accept slightly stale data (12-24 hours) during offline periods
- Desktop screensaver format remains relevant and useful for target audience
- Cross-platform distribution is achievable with single codebase approach

---

## Explicitly Out of Scope

The following are **NOT** included in the first version:

- Multi-user authentication and user accounts
- Cloud sync of preferences across devices
- Social features (sharing discoveries, favorites)
- Mobile versions (iOS/Android apps)
- Browser-based version
- Real-time data updates (push notifications)
- Advanced analytics dashboard for end users
- Integration with smart home devices
- VR/AR globe experience

### Minimum Viable Product (MVP)

If all features were cut except the absolute essentials:

**Spinning globe with locally cached demographic and economic stats for random countries automatically popping up in callout box every 20 seconds. No user interaction.**

This MVP demonstrates the core "desktop toy" value proposition and proves the technical feasibility of the hybrid data model.

---

## Open Questions & Risks

### Open Questions

- Which specific free weather and news APIs have sufficient rate limits for anticipated user base?
- What is the optimal balance between globe visual detail and performance on older hardware?
- Should initial release be single-platform (e.g., Windows only) or cross-platform from day one?
- What data format and compression approach will keep install size reasonable while maintaining offline capability?

### Risks & Concerns

1. **Data API costs scaling with user base**
   - **Risk**: Free API tiers may be exhausted as user base grows, requiring paid tiers
   - **Mitigation**: Design for API key configuration from start; implement aggressive caching; allow users to bring their own API keys (BYOK); monitor usage patterns early

2. **Keeping globe visually interesting without being distracting**
   - **Risk**: Either too boring (users disable) or too flashy (users find annoying/resource-intensive)
   - **Mitigation**: Design multiple visual modes (subtle, standard, vibrant); user preference settings; extensive testing with target users; iterative visual refinement

3. **Balancing elegance with information density**
   - **Risk**: Callout boxes either show too little information (not useful) or too much (overwhelming/cluttered)
   - **Mitigation**: Progressive disclosure UI; start with minimal info, expand on interaction; A/B test different layouts; follow "glanceable information" design principles

4. **Cross-platform compatibility complexity**
   - **Risk**: Building for Windows, Mac, and Linux simultaneously may slow initial development
   - **Mitigation**: Consider phased rollout (start with single platform); choose framework with strong cross-platform support; plan for platform-specific optimizations later

5. **Offline data staleness**
   - **Risk**: Users with poor connectivity get outdated information, reducing value
   - **Mitigation**: Clear "last updated" timestamps; graceful degradation (show stats when news unavailable); visual indicators for data freshness

---

## Dependencies

### External Dependencies

- **Weather API provider**: Free tier with reasonable rate limits (refresh every 12 hours per user)
- **News API provider**: Free tier with global coverage (refresh every 24 hours per user)
- **Economic/demographic data source**: Open data with permissive licensing for offline bundling
- **Geographic data (maps/borders)**: Open-source map data with commercial-friendly license
- **Analytics service**: Free tier for aggregated usage tracking (non-personal data)

### Internal Dependencies

- 3D graphics rendering engine/library (for globe visualization)
- OS-specific screensaver APIs (Windows/Mac/Linux integration)
- Data caching and update management system
- Network layer with offline fallback handling
- Configuration management for user preferences and branding

---

## Additional Considerations: Branding & Customization (P2 Feature)

### Branding Capabilities for B2B Clients

- **Logo placement**: Custom logo in corner or on splash screen
- **Color scheme**: Customizable globe colors, callout box styling
- **Custom news feeds**: Organization-specific RSS feeds or curated content
- **Specific data sources**: Replace default APIs with client-preferred sources

### Distribution Model

- **Free consumer version**: Limited features (P0 + some P1), community support
- **Paid pro version**: Full customization, all features, priority support
- **Custom enterprise versions**: Full branding, dedicated feeds, analytics dashboard
- **Subscription vs one-time purchase**:
  - Subscription model includes API costs and updates
  - One-time purchase with BYOK (Bring Your Own Keys) for power users

---

## Next Steps

### Immediate Actions

1. **Review & Approve PRD** - Ensure this captures the vision accurately. Make any necessary revisions.
2. **Gather Technical Requirements** - Run `/tech-req` to evaluate technology choices and architecture (3D engines, cross-platform frameworks, API providers, data formats)
3. **Begin Implementation** - Choose appropriate workflow:
   - **For well-defined projects**: `/tech-req` → `/epcc-plan` → `/epcc-code`
   - **For greenfield exploration**: `/epcc-explore` → `/tech-req` → `/epcc-plan` → `/epcc-code`
   - **For rapid prototyping**: Start implementing P0 features directly from this PRD

### Recommended Path

Given the 5-day timeline and clear vision, recommended approach:

1. **Run `/tech-req`** to evaluate:
   - 3D graphics frameworks (Three.js/WebGL vs native 3D engines)
   - Cross-platform desktop frameworks (Electron, Tauri, native)
   - Data management approach (SQLite, JSON files, binary formats)
   - API providers (OpenWeatherMap, News API, World Bank data)

2. **Run `/epcc-plan`** to create implementation strategy focusing on P0 features

3. **Run `/epcc-code`** to begin rapid development sprint

---

## Appendix

### Reference Materials

- The Economist screensaver (2001) - inspiration for lightweight, informative approach
- Hybrid online/offline data model - key architectural decision for reliability and freshness

### Version History

- v1.0 (2026-01-07): Initial PRD generated from discovery questionnaire - Ready for technical requirements phase
