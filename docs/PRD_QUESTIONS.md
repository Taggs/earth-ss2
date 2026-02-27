# Product Requirements Questionnaire

**Project**: Earth Screensaver 2.0
**Date**: 2026-01-07

**Foundation (from interactive session)**:

- **Vision**: An interactive screensaver featuring a spinning Earth globe that displays contextual information (country stats, city weather, regional/country/city news) in callouts - either automatically appearing or user-selected. Designed to be visually elegant and informative, with optional branding capabilities for use as a marketing tool.
- **Problem**: Current screensavers are boring and uninformative. People get LOCAL weather/news actively, but miss global perspectives. This provides serendipitous discovery of global information.
- **Target Users**: Office workers (interactive desktop use), Lobbies/waiting rooms (passive displays), News/marketing teams (branded versions with custom feeds)
- **Inspiration**: The Economist screensaver (2001) for its low resource use and fun country stat popups, improved with online/offline hybrid data model to avoid staleness while maintaining offline functionality
- **Success Vision**: High download numbers (consumer adoption) + paid contracts to customize for specific brands/news sources (B2B revenue) + strong monthly active user base (engagement and retention)

---

## Instructions

- Replace `[YOUR ANSWER]` with your response
- Be as detailed or brief as needed
- Skip optional sections marked (Optional) if not applicable
- Feel free to add notes/context anywhere
- **Save this file and run**: `/prd --process PRD_QUESTIONS.md`

---

## Section 1: Core Features

⚠️ **STAY NON-TECHNICAL**: Focus on WHAT users need to do, NOT HOW it will be implemented.

### 1.1 The ONE Must-Have Feature

**What's the ONE thing users absolutely must be able to do?**

See a pretty spinning globe with pop-out info boxes appearing periodically

**Why is this essential?**

It must be a fun distraction, like a desktop toy

---

### 1.2 User Journey

**Walk me through a typical user's journey from start to finish:**

1. User installs screensaver with defined timeout, per standard OS installation.
2. Screensaver starts at timeout, with globe filling most of screen, spinning gently. Every few seconds, it pauses above a country and a callout box appears from that country with a news/stats/weather info box
3. The user can spin the globe and select other countries. For each country they select the globe focuses on that country, the callout box appears, with icon menu buttons at the top for them to select stats (default), weather or news. 
4. The user can continue spinning and selecting other countries or they can close the screensaver

---

### 1.3 All Features List

**List all features/capabilities you envision (we'll prioritize in next questions):**

1. spinning globe, zoomable enough to see small countries like Barbados
2. Callout box that displays information about highlighted country, state or city
3. Information should include statistics (economic or demographic)
4. Information should include weather 
5. Information should include news headlines
6. system periodically selects country, state or city to highlight
7. User can select country, state or city to highlight
8. admin user can set information feeds globally or by region or country or state or city

---

### 1.4 Feature Prioritization

**From your list above, which are MUST HAVE (P0) - can't launch without these:**

1,2,3,6

**Which are SHOULD HAVE (P1) - important but can wait:**

4,5,7

**Which are NICE TO HAVE (P2) - future enhancements:**

8

---

### 1.5 Content & Navigation (if applicable)

**What types of content will users see?** (e.g., country stats, city weather, news articles, images, videos)

country demographic and economic stats, city weather, news headlines

**How should users navigate through the content?** (e.g., click on countries, search for cities, automatic rotation, manual spin, zoom controls)

Automatic rotation, with periodic random country or city selection, user spin, zoom and click on country or city

**What actions can users take?** (e.g., pause globe, click on locations, select information types, customize data feeds, save favorites)

Pause globe; click on country, state or city; select stats, weather or news from callout; click on news article to open in browser; close screensaver via button

---

## Section 2: Technical Constraints

⚠️ **NOTE**: This captures constraints, NOT specific technology choices. Technology decisions happen in `/tech-req` command.

### 2.1 Deployment

**Where should this run?**

- [ ] Cloud (AWS/Azure/GCP)
- [x] Local/On-premises
- [x] Hybrid
- [x] Desktop application (Windows/Mac/Linux)
- [ ] Other: [Specify]

**Your Choice**: desktop app, with local, locally cached and web-refreshed data (news, weather)

**If Cloud, any provider preference?**

- [ ] AWS
- [ ] Azure
- [ ] GCP
- [ ] No preference

**Your Choice**: N/A

**Why this deployment approach?**

It is a desktop screensaver so needs to function adequately on desktop regardless of connectivity. The data should not be stale, so needs to be able to periodically refresh from the web when feasible.

---

### 2.2 Scale & Performance

**How many people would use this at once?**

- [ ] Just me
- [ ] Small team (<10)
- [ ] Department (10-100)
- [ ] Organization (100-1000)
- [ ] Public internet (1000+)
- [x] Millions of individual installs (desktop app model)

**Your Choice**: [YOUR ANSWER]

**Any performance requirements?** (e.g., smooth 60fps globe rotation, startup time < 3s, memory usage < 200MB, low CPU when idle)

smooth 60fps globe rotation, startup time < 3s, memory usage < 400MB, low CPU and medium GPU when idle (no fans)

---

### 2.3 Data & Integration

**Does this need to connect to any existing systems?** (APIs, databases, third-party services)

yes

**If yes, what systems and why?**

- Weather APIs for city weather data,
- News APIs for global/regional/city news,
- Economic/demographic data sources for country stats
- Analytics for tracking usage

**Do you need to store data?** (beyond simple static content)

yes

**If yes, what kind and how much?** (e.g., cached weather data - refresh every hour, news articles - last 24 hours, country stats - static dataset 50MB, user preferences, branding configurations)

user preferences, branding config (including custom RSS feeds), country ISO and city data, most economic and demographic data (updated maybe monthly), and cached news headlines (every day) and weather data (every hour). Basic usage stats for non-personal aggregated online analysis.

**Do you need user authentication?**

- [x] No authentication needed
- [ ] Single user only (local preferences)
- [ ] Multiple users (team/organization)
- [ ] Public users (anyone can sign up)
- [ ] Third-party login needed (Google, GitHub, etc.)
- [ ] B2B client authentication (for branded versions)

**Your Choice**: [YOUR ANSWER]

---

### 2.4 Team & Technology

**What's your team's technical comfort level?**

- [ ] Beginner - Prefer simple, managed solutions
- [x] Intermediate - Comfortable with most tools
- [ ] Advanced - Can handle complex setups

**Your Choice**: [YOUR ANSWER]

**Any existing technologies you MUST use?** (company standards, existing stack, licensing)

No requirements

**Any technologies you MUST avoid?** (licensing issues, past problems, company policy)

licensing issues for use of offline maps, demographic and economic data. License limits for weather and news info - they should be free, with options for user to add own API keys.

---

## Section 3: Constraints & Scope

### 3.1 Timeline

**When would you like this working?**

in 5 days

**Any key milestones or deadlines?**

No specific milestones

---

### 3.2 Budget

**Any budget constraints for infrastructure/hosting costs?**

No budget at this stage, so using free / open source tech. Brand monetisation should cover costs of optional paid news or weather APIs

**How much time can you invest in development?**

 "As needed"

---

### 3.3 Security & Compliance

**Any security or compliance requirements?** (HIPAA, SOC2, GDPR, data residency, enterprise security for B2B clients, etc.)

"No specific requirements"

**If yes, explain:**

[YOUR ANSWER]

---

### 3.4 Maintenance

**What are you comfortable maintaining long-term?**

Simple setup I can manage myself

---

### 3.5 Out of Scope

**What is explicitly OUT of scope for the first version?**

N/A

**If you had to cut features, what's the absolute minimum viable version?**

Spinning globe with locally cached demographic and economic stats for random countries automatically popping up in callout box every 20 seconds. No user interaction.

---

## Section 4: Success Metrics

### 4.1 User Success Metrics

**How will you know this is working well for users?**

number of downloads and number of screensaver activations.

**What metrics would you track?** (e.g., daily active users, session duration, interactions per session, information callouts viewed, countries explored)

1. weekly active users
2. number of clicks by country/state/city
3. information callouts viewed by type (stats, weather, news)

---

### 4.2 Technical Success Metrics

**What technical metrics matter?** (e.g., uptime, response time, error rate, resource consumption, data freshness, offline capability)

resource consumption, response time, data freshness, offline capability

**Any specific targets?** (e.g., 99% uptime, startup < 3s, memory < 200MB, CPU < 5% when idle)

startup <3s , CPU < 5% when idle, GPU < 20% when idle, news data < 24h old, weather data < 12h old, currency data < 12h old

---

### 4.3 Acceptance Criteria

**What specific things must work for you to consider this "done"?**

- [x] resource targets met
- [x] demographic and economic data works offline

---

### 6.2 Risks & Concerns

**What could go wrong? What are you worried about?**

- Data API costs scaling with user base
- Keeping globe visually interesting without being distracting
- Balancing elegance with information density

---

## Section 7: Branding & Customization (Special for this project)

### 7.1 Branding Capabilities

**What should be customizable for B2B clients?**

- Logo placement
- Color scheme
- Custom news feeds
- Specific data sources

---

### 7.2 Distribution Model

**How will different versions be distributed?**

- Free consumer version with limited features
- Paid pro version with more customization
- Custom enterprise versions with full branding
- Subscription model vs one-time purchase (former includes API costs, latter is BYOK)

---

## Next Steps

**When you're done**:

1. Save this file
2. Run: `/prd --process PRD_QUESTIONS.md`
3. I'll generate your comprehensive PRD.md!
