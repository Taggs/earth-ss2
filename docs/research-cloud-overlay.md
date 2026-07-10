# Research: Cloud overlay data sources

**Status: research complete, no decision committed.** Input for the cloud half of
GitHub issue #5. Every finding below was verified by probing the live services on
2026-07-09, not read off documentation.

Note: the per-city weather icon half of #5 was built and then scrapped; its plan doc has
been deleted. Its GIBS findings are reproduced in full below.

---

## The shortlist

| | **A. OWM `clouds_new`** | **B. NASA GIBS true-colour** | **C. NASA GIBS cloud fraction** | **D. RainViewer** | **E. Bundled static texture** |
|---|---|---|---|---|---|
| API key | **Yes** (already BYOK) | **No** | No | No | n/a |
| Alpha channel | **Baked in, graded** | Must be derived in shader | Must be derived in shader | n/a | Baked in |
| Colour | Near-white `(242,241,255)` | True-colour RGB | **False-colour rainbow** | n/a | White |
| Projection | Web Mercator (XYZ tiles) | **Equirectangular (native)** | Equirectangular | Web Mercator | Equirectangular |
| Requests per refresh | 16 (z=2) / 64 (z=3) | **1** | 1 | many | **0** |
| Payload | 1.1 MB (z=2) / 3.6 MB (z=3) | 563 KB @ 2048×1024 JPEG | 563 KB | — | bundled |
| Liveness | Near-real-time | **Daily composite** | Daily composite | Radar only | **Never** |
| Global coverage | Yes, ±85.05° | Yes | Yes | **No — ground radar** | Yes |
| Verdict | **Recommended** | Viable, ambient only | **Rejected** | **Rejected** | Offline fallback |

---

## A. OpenWeatherMap `clouds_new` — recommended

`https://tile.openweathermap.org/map/clouds_new/{z}/{x}/{y}.png?appid=KEY`

Probed with the key already in `data/config/preferences.json`:

- Returns `200 image/png`, `Access-Control-Allow-Origin: *`.
- **Alpha is baked in and graded**: 0% of pixels fully opaque, ~30% fully
  transparent, the remainder graded (alpha p50 = 107, max = 127). It is designed
  as an overlay — no shader keying, no colormap inversion, no heuristics.
- Colour is near-white (`242,241,255`). It already looks like a cloud veil.
- Max alpha 127 means it is *already* ~50% translucent; the user's opacity slider
  multiplies down from there.

**Cost, measured:**

| Zoom | Tiles | Payload | Wall time | Stitched size |
|---|---|---|---|---|
| z=2 | 16 | 1.1 MB | 2.5 s | 1024×1024 |
| z=3 | 64 | 3.6 MB | 8.0 s | 2048×2048 |

z=2 is likely enough for a globe that is mostly viewed whole; z=3 if it looks
soft. Tile requests count against the free tier (60/min, 1M/month), so refresh
hourly at most — 64 tiles/hour is ~46k/month, comfortably inside the cap. Note the
callout's per-city weather already draws on that same quota; budget them together.

**Web Mercator is not a problem.** This was my initial concern and it is wrong:

- The polar cutoff (±85.0511°) discards **0.37% of the sphere's surface area**
  (0.19% per cap).
- The reprojection is one closed-form line in the fragment shader — sample the
  Mercator texture using a `v` derived from the sphere's latitude. No CPU
  resampling, no stitching maths beyond laying tiles into one canvas:

```glsl
// v_equirect is the sphere's own UV.y
float lat  = (0.5 - vUv.y) * PI;
float ymer = log(tan(PI/4.0 + lat/2.0));
float vmer = 0.5 - ymer / (2.0 * PI);
vec4 cloud = texture2D(uCloudTex, vec2(vUv.x, vmer));
```

Clamp alpha to 0 above |lat| > 85° so the missing caps read as clear sky rather
than a stretched smear.

**Downsides:** requires the OWM key, which the callout's weather tab already needs.
It does mean the cloud layer is absent for keyless users, which is the majority
default. See "The keyless problem".

---

## B. NASA GIBS corrected-reflectance true colour — viable, ambient only

`https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?...&LAYERS=VIIRS_NOAA20_CorrectedReflectance_TrueColor`

- **No API key**, `Access-Control-Allow-Origin: *`.
- **WMS beats WMTS here**: one `GetMap` with `BBOX=-90,-180,90,180` returns a
  whole-globe equirectangular image at any size. No tile stitching. 563 KB JPEG
  at 2048×1024 in ~1.6 s. Natively equirectangular — maps straight onto sphere UV.
  At 4096×2048 the same request is **2.4 MB and ~5.6 s** — too slow for a startup
  path; fetch asynchronously and swap the texture in.
- Clouds are bright and desaturated, so `alpha = f(luminance, saturation)`
  isolates them. 37.5% of pixels key as cloud-like on a real frame, consistent
  with true global cloud cover.
- Three interchangeable true-colour layers, all key-free and confirmed working:
  `VIIRS_NOAA20_CorrectedReflectance_TrueColor`,
  `VIIRS_SNPP_CorrectedReflectance_TrueColor`, and
  `MODIS_Terra_CorrectedReflectance_TrueColor`.

**Three real caveats:**

1. **Snow and ice are false-positive clouds.** They are bright and desaturated
   too, so Antarctica and Greenland read as permanent overcast. This is the thing
   that decides whether it looks good or cheap.
2. **It is a daily composite, not a nowcast.** It answers "where were the clouds
   today", not "where is the storm now". A short TTL buys nothing.
3. ~27% of a frame is near-black (polar night, unlit swath); under luminance
   keying these go transparent — a *false absence* of cloud rather than a seam.

Good enough for ambience, wrong for anything that claims to be current weather.

---

## C. NASA GIBS cloud fraction — rejected

`MODIS_Terra_Cloud_Fraction_Day` is the layer you would reach for by name, and it
is unusable as a drop-in:

- **~95% opaque** — a filled raster over the entire globe, not clouds over clear sky.
- Palette is **100% non-grayscale**; dominant colours are red `(255,0,5)` and
  purple `(102,0,119)`. It is a false-colour scientific colormap.

Compositing it paints a garish red-purple sphere. You cannot alpha-key it by
luminance, because luminance encodes *palette position*, not cloud density.
`MODIS_Terra_Brightness_Temp_Band31_Day/_Night` fail the same test (also 100%
non-grayscale).

Recovering density would mean inverting GIBS's published colormap (colour → value)
via a LUT in the shader. Possible, and it would give genuinely correct cloud
density including at night — but it is a lot of machinery for a screensaver, and
the source is still a daily composite.

---

## D. RainViewer — rejected

`https://api.rainviewer.com/public/weather-maps.json` returns `200` and needs no key,
but the payload shows the fatal gap:

```
radar.past           : 12 frames
satellite.infrared   : 0  frames   <-- empty
```

Only ground-based **radar**, which is regional (land, instrumented countries) and
is precipitation, not cloud. The global satellite infrared list is empty. Wrong
tool for a whole-globe cloud veil. Would be a reasonable source for a future
*precipitation* overlay over populated regions.

---

## E. Bundled static cloud texture — the offline fallback

A single equirectangular cloud PNG shipped in `public/`, exactly like
`world-texture.jpg`. Zero network, zero keys, works on first run offline. It is
not live, and a fixed cloud pattern that never changes will be noticed over a long
screensaver session.

Its real role is as the **no-key / no-network fallback** under option A, not as a
primary source.

---

## The keyless problem (the actual design decision)

Issue #5 requires: *"With no OpenWeatherMap API key configured, the app runs
normally, the weather overlays are cleanly absent."* Option A satisfies that by
being absent. But "cleanly absent" means most users — who never configure a key —
never see a cloud layer at all.

Three coherent products, in ascending cost:

1. **OWM-only.** Cloud layer is a BYOK feature. Keyless users get a bare globe.
   Simplest; consistent with the city-icon half of #5.
2. **OWM when keyed, GIBS true-colour otherwise.** Everyone gets clouds; keyed
   users get near-real-time ones. Two code paths, two projections (Mercator +
   equirect), two alpha strategies (baked + shader-keyed). Roughly double the work.
3. **OWM when keyed, bundled static texture otherwise.** Everyone gets clouds;
   keyless users get a plausible but static sky. One network path, one fallback
   texture, no second projection. Cheap, and honest if the UI doesn't imply the
   static clouds are current.

**Recommendation: (1) to ship, with (3) as a fast follow** if a bare globe looks
wrong. Option 2 is not worth double the surface area for a screensaver.

---

## Storm indicators — not solved by any of the above

Issue #5's storm-indicator criterion needs storm **entities** (position, severity),
not a cloud raster. None of A–E provide them. The realistic sources:

- **OWM per-city conditions**, already fetched by the city-icon plan. A city whose
  `conditions` is `Thunderstorm` gets a storm glyph. Free, no new dependency, but
  only marks *cities*, not open-ocean cyclones.
- **NOAA NHC** feeds for named tropical cyclones — genuine storm entities with
  tracks, but Atlantic/E-Pacific only, and a new data source and parser.

A city-level storm glyph falls out of OWM's per-city `conditions` for free, if per-city weather is ever surfaced again.
Region-level storm indicators should probably be split into their own issue rather
than blocking the cloud overlay.

---

## Open questions

- OWM's documented refresh cadence for `clouds_new` was not verified; the tile
  responses carry no obvious timestamp. Worth confirming before choosing a TTL —
  if it updates every ~3 h, an hourly refresh is wasted requests.
- Whether z=2 (1024×1024) is sharp enough on a full-screen globe, or z=3 is needed.
  Cheap to answer: stitch one of each and look.
- Whether the cloud sphere should rotate with the globe (it must — clouds are
  geographic) and how it interacts with the day/night terminator of issue #4:
  clouds on the night side should presumably be dimmed by the same terminator
  factor, or they will glow against a dark hemisphere.
