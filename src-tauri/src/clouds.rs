// Cloud overlay (issue #5): OpenWeatherMap `clouds_new` tiles, stitched into one
// Web Mercator PNG that the globe reprojects in a shader.
//
// The OWM key is read here from preferences.json and never reaches the webview.
// Tiles are fetched with reqwest (like fetch_weather), so no HTTP capability scope
// is involved. Result: data/cache/clouds-z2.png + clouds-meta.json, written atomically.

use super::{current_unix_ts, get_cache_dir, get_weather_preferences, lock_cache_writes, write_json_atomic, PNG_SIGNATURE};
use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::AppHandle;

/// z=2 → 4×4 tiles of 256px → 1024×1024 (~1.1 MB). See docs/research-cloud-overlay.md.
pub const CLOUD_ZOOM: u32 = 2;
const TILE_SIZE: u32 = 256;
const TILE_URL: &str = "https://tile.openweathermap.org/map/clouds_new";
const CLOUD_PNG: &str = "clouds-z2.png";
const CLOUD_META: &str = "clouds-meta.json";
/// Sanity cap on a cached/served image (a 1024² RGBA PNG is ~1–4 MB).
const CLOUD_MAX_BYTES: usize = 16 * 1024 * 1024;

/// Tile requests made this session, logged so the "≤ 16 per TTL" budget can be checked in dev.
static TILE_REQUESTS: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct CloudMeta {
    /// Unix seconds when the tiles were fetched.
    pub fetched_at: u64,
    #[serde(default)]
    pub zoom: u32,
}

/// Decode a PNG of any colour type / bit depth to 8-bit RGBA. Returns (width, height, pixels).
pub fn decode_png_rgba(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().map_err(|e| format!("Invalid PNG: {}", e))?;
    let mut buf = vec![0; reader.output_buffer_size().ok_or("PNG too large")?];
    let info = reader.next_frame(&mut buf).map_err(|e| format!("Invalid PNG: {}", e))?;
    let px = (info.width * info.height) as usize;
    let src = &buf[..info.buffer_size()];
    let rgba = match info.color_type {
        png::ColorType::Rgba => src.to_vec(),
        png::ColorType::Rgb => src.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => src.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        png::ColorType::Grayscale => src.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return Err("Unexpanded indexed PNG".into()),
    };
    if rgba.len() != px * 4 {
        return Err("PNG decoded to an unexpected size".into());
    }
    Ok((info.width, info.height, rgba))
}

/// Encode 8-bit RGBA pixels as a PNG.
pub fn encode_png_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| format!("PNG encode failed: {}", e))?;
        writer.write_image_data(rgba).map_err(|e| format!("PNG encode failed: {}", e))?;
    }
    Ok(out)
}

/// Lay `n`×`n` RGBA tiles (each `tile`×`tile`) into one canvas. `tiles[y * n + x]` is the
/// XYZ tile at column x (west→east), row y (north→south), so the output's top row is the
/// northern Mercator edge (+85.05°) and its left column is 180°W.
pub fn stitch_tiles(tiles: &[Vec<u8>], n: u32, tile: u32) -> Result<Vec<u8>, String> {
    if tiles.len() != (n * n) as usize {
        return Err(format!("Expected {} tiles, got {}", n * n, tiles.len()));
    }
    let size = (n * tile) as usize;
    let row_bytes = tile as usize * 4;
    let mut canvas = vec![0u8; size * size * 4];
    for (i, t) in tiles.iter().enumerate() {
        if t.len() != row_bytes * tile as usize {
            return Err(format!("Tile {} has the wrong size", i));
        }
        let (tx, ty) = (i % n as usize, i / n as usize);
        for row in 0..tile as usize {
            let dst = ((ty * tile as usize + row) * size + tx * tile as usize) * 4;
            canvas[dst..dst + row_bytes].copy_from_slice(&t[row * row_bytes..(row + 1) * row_bytes]);
        }
    }
    Ok(canvas)
}

fn read_meta(app: &AppHandle) -> Option<CloudMeta> {
    let path = get_cache_dir(app).ok()?.join(CLOUD_META);
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok() // corrupt = miss
}

/// When the cached clouds were fetched, or null if there are none.
#[tauri::command]
pub fn get_cloud_meta(app: AppHandle) -> Option<CloudMeta> {
    read_meta(&app)
}

/// The cached cloud PNG as raw bytes (an `ArrayBuffer` in JS). Empty when there is no
/// usable cache, or when `max_age_secs` is given and the cache is older than that.
#[tauri::command]
pub fn get_cloud_cache(app: AppHandle, max_age_secs: Option<u64>) -> Result<tauri::ipc::Response, String> {
    let empty = || Ok(tauri::ipc::Response::new(Vec::new()));
    if let Some(max_age) = max_age_secs {
        match read_meta(&app) {
            Some(m) if current_unix_ts().saturating_sub(m.fetched_at) <= max_age => {}
            _ => return empty(),
        }
    }
    let path = get_cache_dir(&app)?.join(CLOUD_PNG);
    match fs::read(&path) {
        Ok(bytes) if bytes.starts_with(&PNG_SIGNATURE) && bytes.len() <= CLOUD_MAX_BYTES => {
            Ok(tauri::ipc::Response::new(bytes))
        }
        Ok(_) => empty(), // corrupt → treat as a miss
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => empty(),
        Err(e) => Err(format!("Failed to read cloud cache: {}", e)),
    }
}

async fn fetch_tile(client: &reqwest::Client, key: &str, z: u32, x: u32, y: u32) -> Result<Vec<u8>, String> {
    TILE_REQUESTS.fetch_add(1, Ordering::Relaxed);
    let url = format!("{}/{}/{}/{}.png", TILE_URL, z, x, y);
    // without_url(): reqwest errors otherwise embed the full URL, API key included.
    let resp = client.get(&url).query(&[("appid", key)]).send().await
        .map_err(|e| format!("Cloud tile request failed: {}", e.without_url()))?;
    if !resp.status().is_success() {
        return Err(format!("Cloud tile {}/{}/{} returned {}", z, x, y, resp.status()));
    }
    let bytes = resp.bytes().await
        .map_err(|e| format!("Cloud tile download failed: {}", e.without_url()))?;
    let (w, h, rgba) = decode_png_rgba(&bytes)?;
    if w != TILE_SIZE || h != TILE_SIZE {
        return Err(format!("Cloud tile {}/{}/{} is {}×{}, expected {}", z, x, y, w, h, TILE_SIZE));
    }
    Ok(rgba)
}

/// Fetch all z=2 `clouds_new` tiles with the stored OWM key, stitch them into one
/// 1024×1024 PNG, cache it, and return the PNG bytes. Fails (and caches nothing) if any
/// tile fails, so a partial globe is never stored.
#[tauri::command]
pub async fn fetch_cloud_tiles(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let prefs = get_weather_preferences(app.clone())?;
    let key = prefs.api_key.trim().to_string();
    if key.is_empty() {
        return Err("No OpenWeatherMap API key configured".to_string());
    }

    let n = 1u32 << CLOUD_ZOOM;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;
    let requests = (0..n * n).map(|i| fetch_tile(&client, &key, CLOUD_ZOOM, i % n, i / n));
    let tiles = futures::future::join_all(requests).await
        .into_iter()
        .collect::<Result<Vec<_>, _>>()?;

    let canvas = stitch_tiles(&tiles, n, TILE_SIZE)?;
    let png_bytes = encode_png_rgba(n * TILE_SIZE, n * TILE_SIZE, &canvas)?;

    let cache_dir = get_cache_dir(&app)?;
    {
        let _guard = lock_cache_writes();
        let png_path = cache_dir.join(CLOUD_PNG);
        let temp = cache_dir.join(format!("{}.{}.tmp", CLOUD_PNG, std::process::id()));
        fs::write(&temp, &png_bytes).map_err(|e| format!("Failed to write cloud cache: {}", e))?;
        fs::rename(&temp, &png_path).map_err(|e| {
            let _ = fs::remove_file(&temp);
            format!("Failed to replace cloud cache: {}", e)
        })?;
        write_json_atomic(
            &cache_dir.join(CLOUD_META),
            &CloudMeta { fetched_at: current_unix_ts(), zoom: CLOUD_ZOOM },
        )?;
    }

    #[cfg(debug_assertions)]
    eprintln!(
        "[clouds] fetched {} tiles ({} tile requests this session), {} KB",
        n * n,
        TILE_REQUESTS.load(Ordering::Relaxed),
        png_bytes.len() / 1024
    );
    Ok(tauri::ipc::Response::new(png_bytes))
}

#[cfg(test)]
mod cloud_tests {
    use super::*;

    fn colour(x: u32, y: u32) -> [u8; 4] {
        [(x * 60 + 10) as u8, (y * 60 + 10) as u8, 200, (x * 4 + y + 1) as u8 * 10]
    }

    /// A solid-colour tile, round-tripped through PNG to exercise the decoder too.
    fn tile_png(c: [u8; 4], size: u32) -> Vec<u8> {
        let px: Vec<u8> = (0..size * size).flat_map(|_| c).collect();
        encode_png_rgba(size, size, &px).unwrap()
    }

    #[test]
    fn stitches_4x4_tiles_into_1024_square_in_xyz_order() {
        let n = 4;
        let tiles: Vec<Vec<u8>> = (0..n * n)
            .map(|i| decode_png_rgba(&tile_png(colour(i % n, i / n), TILE_SIZE)).unwrap().2)
            .collect();
        let canvas = stitch_tiles(&tiles, n, TILE_SIZE).unwrap();
        let png_bytes = encode_png_rgba(1024, 1024, &canvas).unwrap();
        assert!(png_bytes.starts_with(&PNG_SIGNATURE));

        let (w, h, out) = decode_png_rgba(&png_bytes).unwrap();
        assert_eq!((w, h), (1024, 1024));
        let at = |px: u32, py: u32| {
            let o = ((py * w + px) * 4) as usize;
            [out[o], out[o + 1], out[o + 2], out[o + 3]]
        };
        for y in 0..n {
            for x in 0..n {
                let (x0, y0) = (x * TILE_SIZE, y * TILE_SIZE);
                // corners and centre of each tile carry that tile's colour
                for (px, py) in [(x0, y0), (x0 + 255, y0 + 255), (x0 + 128, y0 + 128)] {
                    assert_eq!(at(px, py), colour(x, y), "tile ({}, {}) at pixel ({}, {})", x, y, px, py);
                }
            }
        }
        // x runs west→east, y north→south
        assert_eq!(at(1023, 0), colour(3, 0));
        assert_eq!(at(0, 1023), colour(0, 3));
    }

    #[test]
    fn rejects_wrong_tile_count_or_size() {
        let good = vec![0u8; (TILE_SIZE * TILE_SIZE * 4) as usize];
        assert!(stitch_tiles(&vec![good.clone(); 15], 4, TILE_SIZE).is_err());
        let mut tiles = vec![good; 16];
        tiles[5] = vec![0u8; 16];
        assert!(stitch_tiles(&tiles, 4, TILE_SIZE).is_err());
    }

    #[test]
    fn decodes_rgb_and_rejects_garbage() {
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, 2, 1);
            enc.set_color(png::ColorType::Rgb);
            enc.set_depth(png::BitDepth::Eight);
            enc.write_header().unwrap().write_image_data(&[1, 2, 3, 4, 5, 6]).unwrap();
        }
        assert_eq!(decode_png_rgba(&out).unwrap().2, vec![1, 2, 3, 255, 4, 5, 6, 255]);
        assert!(decode_png_rgba(b"not a png").is_err());
    }

    /// Live spike: fetch the real z=2 tiles and write the stitched PNG for eyeballing.
    /// Opt-in (network + key):
    ///   OWM_KEY=... CLOUDS_OUT=clouds.png cargo test live_cloud_stitch -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_cloud_stitch() {
        let key = std::env::var("OWM_KEY").expect("set OWM_KEY");
        let out = std::env::var("CLOUDS_OUT").unwrap_or_else(|_| "clouds-live.png".into());
        let n = 1u32 << CLOUD_ZOOM;
        let client = reqwest::Client::new();
        let tiles = futures::future::join_all((0..n * n).map(|i| fetch_tile(&client, &key, CLOUD_ZOOM, i % n, i / n)))
            .await.into_iter().collect::<Result<Vec<_>, _>>().unwrap();
        let canvas = stitch_tiles(&tiles, n, TILE_SIZE).unwrap();
        let png_bytes = encode_png_rgba(n * TILE_SIZE, n * TILE_SIZE, &canvas).unwrap();
        fs::write(&out, &png_bytes).unwrap();
        // Opaque preview: clouds over navy (alpha ×2, it peaks at ~50%), equator + 0° meridian in red.
        let size = (n * TILE_SIZE) as usize;
        let preview: Vec<u8> = canvas.chunks_exact(4).enumerate().flat_map(|(i, p)| {
            let (x, y) = (i % size, i / size);
            if y == size / 2 || x == size / 2 { return [255, 0, 0, 255]; }
            let a = (p[3] as u32 * 2).min(255);
            let mix = |c: u8, bg: u32| ((c as u32 * a + bg * (255 - a)) / 255) as u8;
            [mix(p[0], 10), mix(p[1], 20), mix(p[2], 60), 255]
        }).collect();
        fs::write(format!("{}.preview.png", out), encode_png_rgba(size as u32, size as u32, &preview).unwrap()).unwrap();
        println!("wrote {} ({} KB, {} tile requests)", out, png_bytes.len() / 1024, TILE_REQUESTS.load(Ordering::Relaxed));
    }

    #[test]
    fn meta_parses_without_zoom() {
        let m: CloudMeta = serde_json::from_str(r#"{"fetched_at": 123}"#).unwrap();
        assert_eq!((m.fetched_at, m.zoom), (123, 0));
    }
}
