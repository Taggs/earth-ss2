// Stock & index ticker (issue #39): quotes and symbol search from Yahoo Finance's
// keyless chart/search endpoints. Fetched with reqwest (like the cloud tiles), so no
// HTTP capability scope is involved. Yahoo rejects requests without a browser-like
// User-Agent, so the RSS one is reused.
//
// Cache: data/cache/quotes-cache.json, symbol → { quote, fetched_at }, merged on every
// successful fetch under lock_cache_writes. A corrupt file is treated as empty.
// The frontend contract is src/tickerLogic.ts (`Quote`, `SymbolSearchResult`).

use super::{current_unix_ts, get_cache_dir, lock_cache_writes, write_json_atomic, RSS_USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use tauri::AppHandle;

const CHART_URL: &str = "https://query1.finance.yahoo.com/v8/finance/chart";
const SEARCH_URL: &str = "https://query1.finance.yahoo.com/v1/finance/search";
const QUOTES_CACHE: &str = "quotes-cache.json";
const QUOTE_TIMEOUT_SECS: u64 = 8;
/// Same cap as MAX_TICKER_SYMBOLS in tickerLogic.ts.
pub const MAX_TICKER_SYMBOLS: usize = 30;
/// Same cap as MAX_LABEL_LENGTH in tickerLogic.ts.
pub const MAX_LABEL_CHARS: usize = 16;
const SEARCH_LIMIT: usize = 8;
const MAX_QUERY_CHARS: usize = 50;

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Quote {
    pub symbol: String,
    pub name: String,
    pub price: f64,
    pub prev_close: Option<f64>,
    pub currency: String,
    /// Unix seconds of the last trade.
    pub market_time: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct SymbolSearchResult {
    pub symbol: String,
    pub name: String,
    pub exchange: String,
    #[serde(rename = "type")]
    pub kind: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct QuoteCacheEntry {
    quote: Quote,
    fetched_at: u64,
}

type QuoteCache = HashMap<String, QuoteCacheEntry>;

/// Yahoo symbols only (^GSPC, 000001.SS, GBP=X, BTC-USD): letters, digits and `.^=-`,
/// 1–20 chars. Same pattern as SYMBOL_PATTERN in tickerLogic.ts. Nothing URL-meaningful
/// can get through, so a symbol can be put in a URL path safely.
pub fn is_valid_symbol(s: &str) -> bool {
    (1..=20).contains(&s.len())
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'^' | b'=' | b'-'))
}

/// Percent-encode a (validated) symbol for the URL path: only `^` and `=` need it.
fn encode_symbol(s: &str) -> String {
    s.replace('^', "%5E").replace('=', "%3D")
}

/// Collapse runs of whitespace: Yahoo pads some names ("EURO STOXX 50        I").
fn tidy_name(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Parse a v8 chart response into a quote. `None` on chart.error, an empty result,
/// or a missing/non-finite price.
pub fn parse_chart(body: &Value) -> Option<Quote> {
    let chart = body.get("chart")?;
    if chart.get("error").map_or(false, |e| !e.is_null()) {
        return None;
    }
    let meta = chart.get("result")?.as_array()?.first()?.get("meta")?;
    let symbol = meta.get("symbol")?.as_str()?.to_string();
    let price = meta.get("regularMarketPrice")?.as_f64().filter(|p| p.is_finite())?;
    let prev_close = ["previousClose", "chartPreviousClose"]
        .iter()
        .find_map(|k| meta.get(*k).and_then(Value::as_f64))
        .filter(|p| p.is_finite());
    let str_field = |k: &str| meta.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
    let name = tidy_name(str_field("shortName").or_else(|| str_field("longName")).unwrap_or(&symbol));
    Some(Quote {
        name,
        price,
        prev_close,
        currency: str_field("currency").unwrap_or("").to_string(),
        market_time: meta.get("regularMarketTime").and_then(Value::as_i64),
        symbol,
    })
}

/// Parse a v1 search response: top results with a valid symbol.
pub fn parse_search(body: &Value) -> Vec<SymbolSearchResult> {
    let Some(quotes) = body.get("quotes").and_then(Value::as_array) else {
        return Vec::new();
    };
    quotes
        .iter()
        .filter_map(|q| {
            let s = |k: &str| q.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
            let symbol = s("symbol").filter(|sym| is_valid_symbol(sym))?;
            Some(SymbolSearchResult {
                symbol: symbol.to_string(),
                name: tidy_name(s("shortname").or_else(|| s("longname")).unwrap_or(symbol)),
                exchange: s("exchDisp").or_else(|| s("exchange")).unwrap_or("").to_string(),
                kind: s("quoteType").unwrap_or("").to_string(),
            })
        })
        .take(SEARCH_LIMIT)
        .collect()
}

fn yahoo_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(QUOTE_TIMEOUT_SECS))
        .user_agent(RSS_USER_AGENT)
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))
}

async fn fetch_quote(client: &reqwest::Client, symbol: &str) -> Result<Quote, String> {
    let url = format!("{}/{}", CHART_URL, encode_symbol(symbol));
    let resp = client.get(&url).query(&[("range", "1d"), ("interval", "1d")]).send().await
        .map_err(|e| format!("{}: request failed: {}", symbol, e.without_url()))?;
    // Yahoo answers an unknown symbol with 404 + a chart.error body; either way it's a miss.
    let status = resp.status();
    let body: Value = resp.json().await
        .map_err(|e| format!("{}: HTTP {}, bad JSON: {}", symbol, status, e.without_url()))?;
    parse_chart(&body).ok_or_else(|| format!("{}: no quote (HTTP {})", symbol, status))
}

/// Validate a requested symbol list: every symbol valid (else the whole call fails), at most 30.
fn check_symbols(symbols: &[String]) -> Result<(), String> {
    if symbols.len() > MAX_TICKER_SYMBOLS {
        return Err(format!("Too many symbols ({}, max {})", symbols.len(), MAX_TICKER_SYMBOLS));
    }
    match symbols.iter().find(|s| !is_valid_symbol(s)) {
        Some(bad) => Err(format!("Invalid symbol: {:?}", bad)),
        None => Ok(()),
    }
}

fn read_cache(app: &AppHandle) -> QuoteCache {
    get_cache_dir(app)
        .ok()
        .and_then(|dir| fs::read_to_string(dir.join(QUOTES_CACHE)).ok())
        .and_then(|s| serde_json::from_str(&s).ok()) // corrupt = miss
        .unwrap_or_default()
}

/// Cached quotes for `symbols`, in request order; with `max_age`, older entries are skipped.
fn cached_quotes(cache: &QuoteCache, symbols: &[String], max_age: Option<u64>, now: u64) -> Vec<Quote> {
    symbols
        .iter()
        .filter_map(|s| cache.get(s))
        .filter(|e| max_age.map_or(true, |m| now.saturating_sub(e.fetched_at) <= m))
        .map(|e| e.quote.clone())
        .collect()
}

/// Fetch live quotes in parallel. Failed symbols are dropped; the successes are merged
/// into the cache and returned in request order. Err only if every symbol failed.
#[tauri::command]
pub async fn fetch_quotes(app: AppHandle, symbols: Vec<String>) -> Result<Vec<Quote>, String> {
    check_symbols(&symbols)?;
    if symbols.is_empty() {
        return Ok(Vec::new());
    }
    let client = yahoo_client()?;
    let results = futures::future::join_all(symbols.iter().map(|s| fetch_quote(&client, s))).await;

    let mut quotes = Vec::new();
    let mut errors = Vec::new();
    for (requested, r) in symbols.iter().zip(results) {
        match r {
            // Key by the requested symbol so cache lookups match what the frontend asks for.
            // Return it under the requested symbol too: the frontend matches quotes by symbol.
            Ok(q) => quotes.push((requested.clone(), Quote { symbol: requested.clone(), ..q })),
            Err(e) => errors.push(e),
        }
    }
    #[cfg(debug_assertions)]
    if !errors.is_empty() {
        eprintln!("[quotes] {} of {} failed: {}", errors.len(), symbols.len(), errors.join("; "));
    }
    if quotes.is_empty() {
        return Err(format!("No quotes fetched: {}", errors.join("; ")));
    }

    let cache_dir = get_cache_dir(&app)?;
    {
        let _guard = lock_cache_writes();
        let mut cache = read_cache(&app);
        let now = current_unix_ts();
        for (sym, q) in &quotes {
            cache.insert(sym.clone(), QuoteCacheEntry { quote: q.clone(), fetched_at: now });
        }
        write_json_atomic(&cache_dir.join(QUOTES_CACHE), &cache)?;
    }
    Ok(quotes.into_iter().map(|(_, q)| q).collect())
}

/// Cached quotes no older than `max_age_secs`, in request order (missing/expired skipped).
#[tauri::command]
pub fn get_quotes_cache(app: AppHandle, symbols: Vec<String>, max_age_secs: u64) -> Result<Vec<Quote>, String> {
    check_symbols(&symbols)?;
    Ok(cached_quotes(&read_cache(&app), &symbols, Some(max_age_secs), current_unix_ts()))
}

/// Cached quotes of any age (offline fallback), in request order.
#[tauri::command]
pub fn get_stale_quotes_cache(app: AppHandle, symbols: Vec<String>) -> Result<Vec<Quote>, String> {
    check_symbols(&symbols)?;
    Ok(cached_quotes(&read_cache(&app), &symbols, None, current_unix_ts()))
}

/// Search Yahoo for symbols matching `query` (Settings → Ticker "add symbol"). Top 8.
#[tauri::command]
pub async fn search_symbols(query: String) -> Result<Vec<SymbolSearchResult>, String> {
    let q = query.trim();
    let len = q.chars().count();
    if len == 0 || len > MAX_QUERY_CHARS {
        return Err(format!("Search must be 1–{} characters", MAX_QUERY_CHARS));
    }
    let count = SEARCH_LIMIT.to_string();
    let resp = yahoo_client()?
        .get(SEARCH_URL)
        .query(&[("q", q), ("quotesCount", count.as_str()), ("newsCount", "0")])
        .send()
        .await
        .map_err(|e| format!("Symbol search failed: {}", e.without_url()))?;
    if !resp.status().is_success() {
        return Err(format!("Symbol search returned HTTP {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| format!("Symbol search: bad JSON: {}", e.without_url()))?;
    Ok(parse_search(&body))
}

#[cfg(test)]
mod quote_tests {
    use super::*;

    /// Trimmed from a real `v8/finance/chart/%5EGSPC?range=1d&interval=1d` response.
    const CHART: &str = r#"{"chart":{"result":[{"meta":{"currency":"USD","symbol":"^GSPC",
        "exchangeName":"SNP","fullExchangeName":"SNP","instrumentType":"INDEX",
        "firstTradeDate":-1325583000,"regularMarketTime":1765573200,"hasPrePostMarketData":false,
        "gmtoffset":-18000,"timezone":"EST","exchangeTimezoneName":"America/New_York",
        "regularMarketPrice":6827.41,"fiftyTwoWeekHigh":6920.34,"fiftyTwoWeekLow":4835.04,
        "regularMarketDayHigh":6880.5,"regularMarketDayLow":6801.2,"regularMarketVolume":2875043000,
        "longName":"S&P 500","shortName":"S&P 500","chartPreviousClose":6901.0,"priceHint":2,
        "dataGranularity":"1d","range":"1d","validRanges":["1d","5d","1mo"]},
        "timestamp":[1765549800],"indicators":{"quote":[{"close":[6827.41],"open":[6880.1]}],
        "adjclose":[{"adjclose":[6827.41]}]}}],"error":null}}"#;

    const SEARCH: &str = r#"{"explains":[],"count":4,"quotes":[
        {"exchange":"NMS","shortname":"Apple Inc.","quoteType":"EQUITY","symbol":"AAPL","index":"quotes","score":31000,"typeDisp":"Equity","longname":"Apple Inc.","exchDisp":"NASDAQ","isYahooFinance":true},
        {"exchange":"NEO","shortname":"APPLE CDR (CAD HEDGED)","quoteType":"EQUITY","symbol":"AAPL.NE","exchDisp":"NEO","isYahooFinance":true},
        {"exchange":"CCC","longname":"Weird","quoteType":"CRYPTOCURRENCY","symbol":"BAD/SYM"},
        {"exchange":"FGI","quoteType":"INDEX","symbol":"^XAPPL"},
        {"index":"no-symbol","shortname":"Nothing"}
    ],"news":[]}"#;

    #[test]
    fn parses_chart_meta() {
        let q = parse_chart(&serde_json::from_str(CHART).unwrap()).unwrap();
        assert_eq!(q, Quote {
            symbol: "^GSPC".into(),
            name: "S&P 500".into(),
            price: 6827.41,
            prev_close: Some(6901.0),
            currency: "USD".into(),
            market_time: Some(1765573200),
        });
        // Serialized field names are the TS `Quote` interface's.
        let v = serde_json::to_value(&q).unwrap();
        for k in ["symbol", "name", "price", "prev_close", "currency", "market_time"] {
            assert!(v.get(k).is_some(), "missing {}", k);
        }
    }

    #[test]
    fn previous_close_wins_and_name_falls_back() {
        let body = serde_json::json!({"chart":{"result":[{"meta":{"symbol":"X","regularMarketPrice":2.5,
            "previousClose":2.0,"chartPreviousClose":1.0,"longName":"Long   X  I"}}],"error":null}});
        let q = parse_chart(&body).unwrap();
        assert_eq!(q.prev_close, Some(2.0));
        assert_eq!(q.name, "Long X I");
        assert_eq!((q.currency.as_str(), q.market_time), ("", None));

        let bare = serde_json::json!({"chart":{"result":[{"meta":{"symbol":"Y","regularMarketPrice":1}}],"error":null}});
        let q = parse_chart(&bare).unwrap();
        assert_eq!((q.name.as_str(), q.prev_close, q.price), ("Y", None, 1.0));
    }

    #[test]
    fn chart_error_or_empty_is_none() {
        let err = serde_json::json!({"chart":{"result":null,"error":{"code":"Not Found","description":"No data found, symbol may be delisted"}}});
        assert_eq!(parse_chart(&err), None);
        assert_eq!(parse_chart(&serde_json::json!({"chart":{"result":[],"error":null}})), None);
        assert_eq!(parse_chart(&serde_json::json!({"chart":{"result":[{"meta":{"symbol":"Z"}}],"error":null}})), None);
        assert_eq!(parse_chart(&serde_json::json!({"finance":{"error":{}}})), None);
    }

    #[test]
    fn parses_search_and_skips_bad_symbols() {
        let r = parse_search(&serde_json::from_str(SEARCH).unwrap());
        let syms: Vec<_> = r.iter().map(|s| s.symbol.as_str()).collect();
        assert_eq!(syms, ["AAPL", "AAPL.NE", "^XAPPL"]);
        assert_eq!(r[0], SymbolSearchResult {
            symbol: "AAPL".into(), name: "Apple Inc.".into(), exchange: "NASDAQ".into(), kind: "EQUITY".into(),
        });
        assert_eq!((r[2].name.as_str(), r[2].exchange.as_str()), ("^XAPPL", "FGI"));
        // `kind` is `type` on the wire.
        assert_eq!(serde_json::to_value(&r[0]).unwrap()["type"], "EQUITY");
        assert!(parse_search(&serde_json::json!({})).is_empty());
    }

    #[test]
    fn search_is_capped_at_eight() {
        let many: Vec<_> = (0..12).map(|i| serde_json::json!({"symbol": format!("S{}", i)})).collect();
        assert_eq!(parse_search(&serde_json::json!({ "quotes": many })).len(), 8);
    }

    #[test]
    fn symbol_validation() {
        for ok in ["^GSPC", "000001.SS", "GBP=X", "BTC-USD", "AAPL", &"A".repeat(20)] {
            assert!(is_valid_symbol(ok), "{} should be valid", ok);
        }
        for bad in ["a/b", "x?y", "", &"A".repeat(21), "BTC USD", " AAPL", "a&b", "a#b", "%5E"] {
            assert!(!is_valid_symbol(bad), "{:?} should be invalid", bad);
        }
        assert_eq!(encode_symbol("^GSPC"), "%5EGSPC");
        assert_eq!(encode_symbol("GBP=X"), "GBP%3DX");
    }

    #[test]
    fn check_symbols_rejects_whole_call() {
        assert!(check_symbols(&["AAPL".into(), "MSFT".into()]).is_ok());
        assert!(check_symbols(&["AAPL".into(), "a/b".into()]).is_err());
        assert!(check_symbols(&vec!["AAPL".to_string(); 31]).is_err());
        assert!(check_symbols(&vec!["AAPL".to_string(); 30]).is_ok());
    }

    #[test]
    fn cache_lookup_respects_age_and_order() {
        let q = |s: &str| Quote { symbol: s.into(), name: s.into(), price: 1.0, prev_close: None, currency: "USD".into(), market_time: None };
        let mut cache = QuoteCache::new();
        cache.insert("A".into(), QuoteCacheEntry { quote: q("A"), fetched_at: 1000 });
        cache.insert("B".into(), QuoteCacheEntry { quote: q("B"), fetched_at: 100 });
        let req = vec!["B".to_string(), "C".to_string(), "A".to_string()];
        let syms = |v: Vec<Quote>| v.into_iter().map(|q| q.symbol).collect::<Vec<_>>();
        assert_eq!(syms(cached_quotes(&cache, &req, None, 1100)), ["B", "A"]);
        assert_eq!(syms(cached_quotes(&cache, &req, Some(300), 1100)), ["A"]);
        // The cache file round-trips.
        let json = serde_json::to_string(&cache).unwrap();
        assert_eq!(serde_json::from_str::<QuoteCache>(&json).unwrap().len(), 2);
        assert!(serde_json::from_str::<QuoteCache>("{not json").is_err());
    }

    /// Live check of the 14 default ticker symbols against Yahoo. Opt-in (network):
    ///   cargo test live_quotes -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_quotes() {
        let defaults = crate::default_ticker_symbols();
        let client = yahoo_client().unwrap();
        let results = futures::future::join_all(defaults.iter().map(|t| fetch_quote(&client, &t.symbol))).await;
        let mut failed = Vec::new();
        for (t, r) in defaults.iter().zip(results) {
            match r {
                Ok(q) => println!(
                    "{:<10} {:<11} {:>12.4} prev {:>12} {:<4} t={:?} {}",
                    t.symbol, t.label, q.price,
                    q.prev_close.map_or("-".into(), |p| format!("{:.4}", p)),
                    q.currency, q.market_time, q.name
                ),
                Err(e) => {
                    println!("{:<10} FAIL {}", t.symbol, e);
                    failed.push(t.symbol.clone());
                }
            }
        }
        let search = search_symbols("apple".into()).await;
        println!("search 'apple': {:?}", search.as_ref().map(|v| v.iter().map(|s| s.symbol.clone()).collect::<Vec<_>>()));
        assert!(failed.is_empty(), "failed: {:?}", failed);
        assert!(!search.unwrap().is_empty());
    }
}
