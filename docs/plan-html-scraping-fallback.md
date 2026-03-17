# Plan: HTML Scraping Fallback for Dead RSS Feeds

## Status: COMPLETED

## Problem

25 RSS feed URLs in `data/rss-feeds.json` were confirmed dead — they return HTML pages instead of XML. After removing them, several countries (SA, TR, IT, ZA, KR, etc.) were left with zero or one working feed.

## Solution

Add a new tier (step 4b) to the existing news fetch chain: scrape the homepages/listing pages of those news sites for article headlines when their RSS path is broken.

**Constraint**: Sites protected by Cloudflare JS challenges (egypttoday, ahram, news24, addisstandard) and Telegraph (403) are NOT scrapable with `reqwest` and are excluded.

---

## Architecture

### New Tier in the Fetch Chain

```
1. In-memory cache
2. File cache (< 6h TTL)
3. NewsAPI.org (if key configured)
4. RSS feeds
4b. HTML scraping  ← NEW
5. Stale cache (offline fallback)
6. null → "No news available"
```

### Two-Stage HTML Extraction

1. **JSON-LD** — parse every `<script type="application/ld+json">` block; collect `@type: NewsArticle|Article` items → `headline`, `url`, `author.name`, `datePublished`

2. **CSS selectors** (fallback via `scraper` crate) — common article-listing patterns:
   - `article h2 a`, `article h3 a`, `.article-title a`, `.entry-title a`, `.story-title a`

Returns up to 10 articles. Gracefully returns empty on JS-rendered pages (React/Next.js), falling through to stale cache.

---

## Files Changed

| File | Change |
|------|--------|
| `src-tauri/Cargo.toml` | Added `scraper = "0.20"` |
| `data/scrape-targets.json` | New — scrape target URLs per country |
| `src-tauri/src/main.rs` | Added `scrape_html_headlines()`, `resolve_url()`, `load_scrape_targets()`, `fetch_scraped_headlines` command |
| `src/dataService.ts` | Added step 4b (`fetch_scraped_headlines`) to tiered chain |

---

## Scrape Targets (`data/scrape-targets.json`)

Countries covered (all confirmed to return real HTML, not Cloudflare):

| Country | Sources |
|---------|---------|
| ID | The Jakarta Post, Tempo |
| BD | Dhaka Tribune, bdnews24 |
| BR | The Brazil Times |
| MX | El Universal |
| JP | Kyodo News |
| ET | AllAfrica Ethiopia |
| TR | Daily Sabah, Hurriyet Daily News |
| DE | Deutsche Welle Germany |
| IT | ANSA |
| ZA | Times Live |
| KR | Korea Herald, Yonhap News |
| CA | CTV News |
| SA | Arab News, Al Arabiya |

---

## TODOs

- [ ] **Verify scraping results** — click each country above in the running app and confirm headlines appear from the expected sources
- [ ] **Monitor JS-rendered sites** — sites using React/Next.js will return 0 articles; consider adding fallback sources or noting them in comments
- [ ] **Date parsing from CSS selectors** — Stage 2 currently uses `Utc::now()` as publish date; could be improved by reading `time[datetime]` attribute near the link element
- [ ] **Author extraction from CSS selectors** — Stage 2 doesn't extract author; could add `[rel='author']`, `.author`, `.byline` selector lookup
- [ ] **Add more scrape targets** as more dead RSS feeds are discovered
- [ ] **Cloudflare-blocked sites** — egypttoday, ahram, news24, addisstandard, Telegraph are excluded; consider alternatives (official APIs, partner feeds) if those countries need coverage
- [ ] **Bundle `scrape-targets.json`** in production Tauri bundle — verify it's included in `tauri.conf.json` resources glob (`data/**/*` should cover it, but confirm)
- [ ] **Add E2E test coverage** for scraping tier — add test cases in `tests/e2e.test.cjs` verifying the scrape step is reached when RSS fails (may require mocking Tauri invoke)

---

## Verification

1. `npm run dev` → click Indonesia → news should show Jakarta Post or Tempo content
2. Click Saudi Arabia → should show Arab News or Al Arabiya (previously had zero feeds)
3. Click a country with working RSS (e.g. US) → scraping tier is never reached (RSS succeeds first)
4. Disable network → stale cache still returned (scraping errors gracefully, chain continues)

---

## Notes

- The `scraper` crate adds ~2MB to the binary and ~15-30s to first compile.
- `scrape-targets.json` is intentionally separate from `rss-feeds.json` so the two sources remain independently maintainable.
- The reqwest User-Agent is set to a generic Chrome string to avoid trivial bot-blocking.
- Sites using server-side JS rendering (React/Next.js) will likely yield 0 articles from both stages; the command returns `Err` in that case and the chain falls through gracefully.
