# Plan: Accurate Day/Night Terminator Lighting

## Status: SHIPPED (commit 104630f, issue #4 closed)

Retained as a design record. The implementation follows this plan; the corrections below
were applied after the shader was written and verified.

GitHub issue #4 — "Accurate day/night terminator lighting based on current time, toggleable in settings".

## TODOs (deferred / follow-up)

- [ ] **Night-side city-lights texture** — a black-marble equirectangular layer blended on the dark hemisphere. Deferred: the terminator alone delivers most of the value and a night texture adds bundle weight (see Open Questions). Ship the terminator first.
- [ ] **Accelerated "time-lapse" terminator mode** — explicitly out of scope for v1 per the issue; wall-clock only.

---

## Problem

The globe is lit by a fixed `AmbientLight(0.6)` + `DirectionalLight(0.8)` at `(5,3,5)` (`globe.ts:554-563`). The illuminated hemisphere has no relationship to the time of day. For a screensaver whose premise is "what is happening on Earth right now", the single highest-impact ambience is an accurate terminator: the hemisphere under the sun is lit, the far side is night, and the boundary sits where it really is for the current UTC date/time — tilting with the seasons.

**Desired behaviour:** compute the subsolar point (lat/lon beneath the sun) from the system clock in UTC, turn it into a direction vector, and shade the Earth sphere with a soft twilight gradient. Toggleable in settings; persists to `globe-preferences.json`; reverts to the current fixed lighting when off.

---

## Key facts established from the code (these drive every design choice)

1. **Only the Earth sphere is affected by lighting.** `createLandFill` (`globe.ts:287`) is defined but **never called** (no call site in `loadCountryBorders`). Country border lines are `LineBasicMaterial` black (`globe.ts:348`), country labels are `MeshBasicMaterial` (`globe.ts:213`), city markers/labels are `MeshBasicMaterial` gold (`globe.ts:963/984`), highlight is red `LineBasicMaterial` (`globe.ts:797`), and the invisible raycast meshes have `opacity: 0`. All of these are **unlit** and unaffected by scene lights. The only object that visibly responds to lighting is `this.globe`, a `MeshPhongMaterial` with `map: earthTexture` (`globe.ts:157-173`). **We therefore only need to modify one material.**

2. **`latLonToVector3(lat, lon, r)` (`globe.ts:176-185`) returns object-space coordinates on the *unrotated* sphere.** The globe mesh spins cosmetically via `this.globe.rotation.y += this.rotationSpeed` (`globe.ts:576`) and can be tilted on drag (`globe.ts:616`). A subsolar point is a *geographic* location; it must stay glued to geography as the mesh rotates. If we compare the sun direction against the mesh's **object-space normal** inside its own shader, the comparison is invariant to `rotation.y`/`rotation.x` — the lit region stays pinned to the correct geography with **zero per-frame math**. This is the decisive reason to shade in the material rather than move a scene light.

3. **The day texture is bright and has no city lights.** `public/world-texture.jpg` is a NASA Blue-Marble-style equirectangular map (5400x2700, ~2.5 MB), saturated day colours, white poles, dark-blue oceans. At low light the oceans fall to near-black. There is no night/emissive data.

4. **Cosmetic spin != real Earth rotation.** Default `rotationSpeed` is `0.001 rad/frame` (~3.4 deg/s at 60 fps) — far faster than Earth. Because the sun direction is compared against the **object-space** normal (fact 2), the lit hemisphere is glued to geography and **rotates rigidly with the mesh**. The cosmetic spin does *not* sweep geography through the terminator: the same countries stay lit as the globe turns, and the terminator only moves as wall-clock time advances (15°/hour). The subsolar geographic point is correct at every instant.

   > **Correction.** An earlier draft of this fact — and Open Question 4 below — claimed the fast spin "carries geography through the boundary", producing a day/night sweep every few tens of seconds. That is what a *world-space* normal would do, and it is wrong for the shipped implementation. Do not "fix" the code to match that description.

---

## Architecture

```
                       new Date()  (system clock, UTC)
                            |
              src/sun.mjs   v   subsolarPoint(date) — PURE, no imports
                     { lat: decl , lon: sunLon }
                            |
        globe.ts  v  latLonToVector3(lat, lon, 1).normalize()
                     sunDirLocal : object-space unit vector
                            |
        set uniform uSunDirLocal on the Earth sphere material
                            |
   fragment shader:  f = smoothstep(-tw, +tw, dot(N_object, uSunDirLocal))
                     rgb *= mix(nightAmbient, 1.0, f)     <- soft terminator
                            |
        recompute every 60 s  +  on tab-visible  ->  updateSunUniform()
```

Toggle path:
```
index.html  #day-night-toggle (checkbox)
   -> main.ts save handler - invoke('save_globe_preferences', {day_night_lighting}) - main.rs GlobePreferences
                           -> globe.setDayNightLighting(bool)   (swap material, start/stop 60s timer)
```

---

## Ordered, independently reviewable steps

Each step lists the files it touches and a done-condition tied to an acceptance criterion.

### Step 1 — Subsolar point as a pure, testable function

**Files:** `src/sun.mjs` (new)

Author the solar-position math as a **pure ES-module JavaScript file with no imports** so it can be (a) imported by the app through Vite and (b) unit-tested by plain `node tests/*.cjs` via dynamic `import()`. Plain `.mjs` (not `.ts`) is chosen deliberately: `tsconfig.json` uses `moduleResolution: "bundler"` + `noEmit`, `include: ["src"]`, and Vite bundles `.mjs` directly; Node can `await import('../src/sun.mjs')` from a CommonJS test with no transpiler and no test framework. It will be the only JS source file — the small stylistic tradeoff bought against zero build tooling for the unit test.

Algorithm: the **USNO / NOAA low-precision "approximate solar coordinates"** method. Accurate to well under a degree — far beyond what is perceptible on the rendered globe. Inputs: a JS `Date` (UTC). Output: `{ lat, lon }` in degrees, `lat` = solar declination (seasonal tilt), `lon` = subsolar longitude (includes the equation of time).

```js
// src/sun.mjs
const mod360 = x => ((x % 360) + 360) % 360;
const wrap180 = x => { x = ((x + 180) % 360 + 360) % 360 - 180; return x; };

/**
 * Subsolar point (lat/lon of the point directly beneath the Sun) for a UTC instant.
 * Low-precision USNO/NOAA algorithm — sub-degree accuracy; accounts for
 * solar declination (seasonal terminator tilt) and the equation of time.
 * @param {Date} date
 * @returns {{ lat: number, lon: number }} degrees
 */
export function subsolarPoint(date) {
  const rad = Math.PI / 180, deg = 180 / Math.PI;

  const jd = date.getTime() / 86400000 + 2440587.5; // Unix ms -> Julian Date
  const n  = jd - 2451545.0;                         // days since J2000.0

  const L      = mod360(280.460 + 0.9856474 * n);            // mean longitude (deg)
  const g      = mod360(357.528 + 0.9856003 * n) * rad;      // mean anomaly (rad)
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad; // ecliptic lon
  const eps    = (23.439 - 0.0000004 * n) * rad;             // obliquity (rad)

  const decl  = Math.asin(Math.sin(eps) * Math.sin(lambda)) * deg;                 // = subsolar lat
  const alpha = mod360(Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) * deg); // RA (deg)

  // Equation of time (degrees): mean sun - apparent sun, wrapped to [-180,180]
  let eqTimeDeg = wrap180(L - alpha);

  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60
                 + date.getUTCSeconds() / 3600 + date.getUTCMilliseconds() / 3600000;

  // Sun overhead where local apparent solar time = 12h:
  //   LAST = UTC + lon/15 + eqTime = 12  ->  lon = -15*(UTC-12) - eqTimeDeg
  const lon = wrap180(-15 * (utcHours - 12) - eqTimeDeg);

  return { lat: decl, lon };
}
```

Note the sign of the equation-of-time term is the one place conventions differ between references; **Step 8's unit tests pin it down** against known values rather than trusting it by inspection.

**Done when:** `import { subsolarPoint } from './sun.mjs'` returns `{lat, lon}` for any `Date`, with no THREE/Tauri imports. (Enables acceptance criteria 1 & 2; verified in Step 8.)

### Step 2 — Convert subsolar point to an object-space sun direction

**Files:** `src/globe.ts`

Add a private helper and a field:

```ts
import { subsolarPoint } from './sun.mjs';
// ...
private sunDirLocal = new THREE.Vector3(1, 0, 0);

private computeSunDirLocal(): THREE.Vector3 {
  const { lat, lon } = subsolarPoint(new Date());
  // latLonToVector3 returns object-space coords on the UNROTATED sphere ->
  // comparing against object-space normals makes the term rotation-invariant.
  return this.latLonToVector3(lat, lon, 1).normalize();
}
```

**Done when:** `computeSunDirLocal()` returns a unit vector that, for a fixed `Date`, points at the correct geographic lat/lon on the unrotated sphere (checked in Step 8 by feeding a known timestamp and comparing to `latLonToVector3`).

### Step 3 — Day/night shader on the Earth sphere (soft terminator)

**Files:** `src/globe.ts` (`createGlobe` region `157-173`, `setupLighting` region `554-563`)

**Chosen approach: `onBeforeCompile` injection on a `MeshBasicMaterial` for the sphere while the effect is ON.** Rationale, evaluated against the three realistic options for *this* codebase:

- **Move the `DirectionalLight`** (cheapest to write): rejected. The light lives in scene space (`globe.ts:562`), so to keep the lit region glued to geography it would have to be **counter-rotated every frame** to cancel `rotation.y`/`rotation.x`. `MeshPhong` diffuse falloff also gives a comparatively hard terminator with no independent control of twilight width, and its specular highlight would swim across the oceans. More per-frame work, less control.
- **Full hand-written `ShaderMaterial`**: rejected. We would have to reproduce THREE r160's sRGB/colour-management pipeline by hand to keep the day texture's colours correct; easy to get subtly wrong.
- **`onBeforeCompile` on a `MeshBasicMaterial({ map: earthTexture })`** (chosen): inherits THREE's texture colour-management and tone-mapping chunks for free, is unlit (so scene `AmbientLight`/`DirectionalLight` are irrelevant while ON), and lets us inject exactly one multiply. Cost: a handful of GLSL lines and a varying. Best control-to-risk ratio.

Keep both materials so toggling is a swap, not a rebuild:

```ts
private dayMaterial!: THREE.MeshPhongMaterial;   // the existing fixed-lighting material
private nightMaterial!: THREE.MeshBasicMaterial; // day/night terminator material
private sunUniform = { value: new THREE.Vector3(1, 0, 0) };
private twilightUniform = { value: 0.10 };       // soft band; see Step 5 for tuning
private nightAmbientUniform = { value: 0.14 };   // night-side floor; see Step 6 legibility
```

Build `nightMaterial` in `createGlobe` from the same loaded `earthTexture`:

```ts
const nightMat = new THREE.MeshBasicMaterial({ map: earthTexture });
nightMat.onBeforeCompile = (shader) => {
  shader.uniforms.uSunDirLocal  = this.sunUniform;
  shader.uniforms.uTwilight     = this.twilightUniform;
  shader.uniforms.uNightAmbient = this.nightAmbientUniform;

  // pass the object-space normal to the fragment shader
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vObjNormal;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjNormal = normal;');

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>',
      '#include <common>\nvarying vec3 vObjNormal;\n' +
      'uniform vec3 uSunDirLocal;\nuniform float uTwilight;\nuniform float uNightAmbient;')
    // multiply the final colour by the day/night factor, after the map is applied
    .replace('#include <dithering_fragment>',
      'float sunDot = dot(normalize(vObjNormal), normalize(uSunDirLocal));\n' +
      'float dayFactor = smoothstep(-uTwilight, uTwilight, sunDot);\n' +
      'gl_FragColor.rgb *= mix(uNightAmbient, 1.0, dayFactor);\n' +
      '#include <dithering_fragment>');
};
this.nightMaterial = nightMat;
this.dayMaterial = material; // the existing MeshPhongMaterial
```

`smoothstep(-uTwilight, +uTwilight, sunDot)` produces a **soft gradient** whose half-width is `asin(uTwilight)` ~ 5.7 deg at `0.10` — a few degrees of twilight, per the issue, not a hard edge.

**Done when:** with `nightMaterial` on the sphere and `uSunDirLocal` set, the globe shows a lit hemisphere fading smoothly to a dim night hemisphere. (Acceptance criterion 3: soft gradient.)

### Step 4 — Toggle the effect on/off at runtime

**Files:** `src/globe.ts`

```ts
private dayNightEnabled = false;
private sunTimer: number | null = null;

public setDayNightLighting(enabled: boolean): void {
  this.dayNightEnabled = enabled;
  this.globe.material = enabled ? this.nightMaterial : this.dayMaterial;
  if (enabled) {
    this.updateSunUniform();               // immediate, no wait for first tick
    if (this.sunTimer === null) {
      this.sunTimer = window.setInterval(() => this.updateSunUniform(), 60_000);
    }
  } else if (this.sunTimer !== null) {
    clearInterval(this.sunTimer);
    this.sunTimer = null;
  }
}

private updateSunUniform(): void {
  this.sunUniform.value.copy(this.computeSunDirLocal());
}
```

Also clear `sunTimer` in `dispose()` (`globe.ts:689`).

Reverting to `dayMaterial` restores the exact current fixed-lighting look (the `AmbientLight`/`DirectionalLight` are untouched and only affect the sphere).

**Done when:** calling `setDayNightLighting(true/false)` switches between terminator and fixed lighting with no restart and no forced rebuild. (Acceptance criterion 6: applies immediately.)

### Step 5 — Update cadence, sleep/wake, and long sessions

**Files:** `src/globe.ts` (timer above; `visibilitychange` handler at `140-151`)

- The subsolar point moves 15 deg/hour = 0.25 deg per 60 s, well under the ~11 deg smoothstep band, so a **60 s** `setInterval` (Step 4) is imperceptibly smooth and effectively free. **Do not recompute per frame.**
- **No stutter at recompute:** the tick only writes `uSunDirLocal`; the next frame's `smoothstep` shifts by <= 0.25 deg. There is no geometry change, no material recompile, no reflow.
- **Sleep/wake and multi-hour sessions:** every tick reads `new Date()` fresh, so the lighting is always derived from the *current* wall clock — it can never freeze at a pre-sleep position; the worst-case error after wake is one interval (<= 60 s). To make wake **instant**, also call `updateSunUniform()` from the existing `visibilitychange` handler when `!document.hidden` (the screensaver typically un-hides on wake/interaction), guarded by `if (this.dayNightEnabled)`. Optionally add a `window.addEventListener('focus', ...)` for the same reason. Because the timer never accumulates state, `setInterval` throttling while hidden is harmless.

**Done when:** advancing the system clock by several hours (or sleep/wake) and un-hiding the window corrects the terminator within one interval, and instantly on visibility change. (Acceptance criteria 4 & 5.)

### Step 6 — Legibility on the night side

**Files:** `src/globe.ts` (tune `nightAmbientUniform`), visual check only

Inventory of overlay materials and their night-side behaviour:
- **Country borders** — black `LineBasicMaterial` (`globe.ts:348`). **Risk:** black-on-near-black vanishes on the night hemisphere. **Mitigation:** the `uNightAmbient` floor (default `0.14`) keeps the darkened Earth well above black so black borders retain contrast. This floor is the single knob to tune here.
- **Country labels** — white text + dark shadow `MeshBasicMaterial` (`globe.ts:203-208`): *more* legible on a dark hemisphere, fine on the light one. Unaffected.
- **City markers/labels** — gold `#FFD700` (`globe.ts:960/984`): legible on both. Unaffected.
- **Highlight** — red (`globe.ts:797`): legible on both. Unaffected.
- **Callout line + dot** — red SVG (`index.html:14-15`) drawn in an overlay above the canvas: always legible. Unaffected.

**Check method:** run the app at (or feed) a timestamp that places a border-dense region (e.g. Europe, ~UTC 00:00) on the night side, screenshot, and confirm borders and labels are readable. If black borders still disappear at an acceptable ambient floor, escalate to a follow-up (subtle border colour lift) — flagged, not done blindly.

**Done when:** borders, highlights, labels and the callout line are readable with a region on the night side. (Acceptance criterion 8.)

### Step 7 — Settings: markup, persistence, live apply

**Files:** `index.html`, `src-tauri/src/main.rs`, `src/main.ts`

**7a. Markup** — add to the "Globe Behavior" section (`index.html`, after `auto-select-interval`, line ~89):
```html
<div class="form-group">
  <label for="day-night-toggle">Day/Night Lighting</label>
  <input type="checkbox" id="day-night-toggle">
</div>
```

**7b. Rust struct** — extend `GlobePreferences` (`main.rs:66-83`) with a serde field that is backward-compatible with existing `globe-preferences.json` files:
```rust
#[serde(default = "default_day_night")]
day_night_lighting: bool,
// ...
fn default_day_night() -> bool { true }   // marquee feature on by default (see Open Questions)
```
Add `day_night_lighting: default_day_night()` to `impl Default`. **No new command** — the existing `get_globe_preferences`/`save_globe_preferences` (`main.rs:86-119`) round-trip the whole struct, and `#[serde(default)]` means old files load cleanly.

**7c. Frontend interface + wiring** (`src/main.ts`):
- Add `day_night_lighting?: boolean` to the `GlobePreferences` interface (`main.ts:206-210`).
- In `loadPreferences` (`main.ts:241-260`) set `dayNightToggle.checked = globePrefs.day_night_lighting ?? true`.
- In the Save handler (`main.ts:279-311`) include `day_night_lighting: dayNightToggle?.checked ?? true` in the `globePrefs` object, and after save call `globe?.setDayNightLighting(globePrefs.day_night_lighting)`.
- In startup application (`main.ts:187-195`) call `globe?.setDayNightLighting(savedGlobePrefs.day_night_lighting ?? true)`.

**Done when:** the toggle appears in Settings, changes apply live via `setDayNightLighting`, and the value survives an app restart in `globe-preferences.json`. (Acceptance criteria 6 & 7.)

### Step 8 — Tests and performance verification

**Files:** `tests/sun.test.cjs` (new), `tests/e2e.test.cjs` (extend), manual

**8a. Unit test (pure solar math)** — `tests/sun.test.cjs`, plain `node`, no framework, mirroring `tests/e2e.test.cjs`'s `pass/fail` console style:
```js
// node tests/sun.test.cjs
(async () => {
  const { subsolarPoint } = await import('../src/sun.mjs');
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  // Equinox: declination ~ 0
  let s = subsolarPoint(new Date('2026-03-20T12:00:00Z'));
  console.assert(near(s.lat, 0, 1.0), 'March equinox lat ~0');
  // Solstices: |declination| ~ 23.44 deg
  s = subsolarPoint(new Date('2026-06-21T12:00:00Z'));
  console.assert(near(s.lat, 23.44, 0.6), 'June solstice lat ~+23.4');
  s = subsolarPoint(new Date('2026-12-21T12:00:00Z'));
  console.assert(near(s.lat, -23.44, 0.6), 'Dec solstice lat ~-23.4');
  // Longitude sweeps ~ -15 deg/hour and is near 0 deg at ~noon UTC on a low-EoT date
  const a = subsolarPoint(new Date('2026-04-16T12:00:00Z')); // EoT ~ 0 mid-April
  console.assert(Math.abs(a.lon) < 4, 'noon-UTC subsolar lon near Greenwich');
  const b = subsolarPoint(new Date('2026-04-16T13:00:00Z'));
  console.assert(near(b.lon - a.lon, -15, 1.5), 'lon advances ~ -15 deg/hour');
})();
```
Cross-check the exact spot values against **timeanddate.com's Day and Night map** / NOAA's solar calculator before locking the tolerances. These fixed-input assertions pin the equation-of-time sign from Step 1.

**8b. Terminator vs external reference (manual)** — run `npm run dev`, open timeanddate.com's day/night map for the current UTC time, and confirm the lit hemisphere and terminator position match. Repeat at 2-3 times of day.

**8c. Seasonal tilt & poles (manual/deterministic)** — temporarily substitute a fixed `Date` (equinox vs June/December solstice) in `computeSunDirLocal`; confirm the terminator is near-vertical at equinox, visibly tilted at solstice, and that the summer pole is in continuous daylight (fully lit) while the winter pole is in continuous night. (Acceptance criterion 2.)

**8d. e2e (structure only)** — extend `tests/e2e.test.cjs`: assert `#day-night-toggle` exists in the settings modal. Persistence/live-apply can't be asserted in browser mode (Tauri IPC is stubbed there), so keep this DOM-level, consistent with the existing suite.

**8e. Performance (CLAUDE.md targets)** — confirm **60 fps rotation** and **<5% CPU idle** with the effect ON. The 60 s uniform write adds ~0 cost and there is no per-frame solar math, so no regression is expected; verify with the browser Performance panel / Task Manager per CLAUDE.md's "Performance Considerations". (Acceptance criterion 9.)

**Done when:** `node tests/sun.test.cjs` passes, the manual terminator/seasonal/pole checks match the reference, the toggle e2e assertion passes, and fps/CPU targets hold.

---

## Files Changed

| File | Change |
|------|--------|
| `src/sun.mjs` (new) | Pure `subsolarPoint(date)` — declination + equation of time |
| `src/globe.ts` | `nightMaterial` via `onBeforeCompile`, `sunDirLocal`, `computeSunDirLocal`, `setDayNightLighting`, `updateSunUniform`, 60 s timer, `visibilitychange`/`dispose` hooks |
| `index.html` | `#day-night-toggle` checkbox in "Globe Behavior" |
| `src-tauri/src/main.rs` | `day_night_lighting: bool` on `GlobePreferences` (+ `#[serde(default)]`, `Default`) |
| `src/main.ts` | `GlobePreferences` interface field; load/save wiring; startup + live apply |
| `tests/sun.test.cjs` (new) | Fixed-timestamp unit tests for the solar math |
| `tests/e2e.test.cjs` | Assert the toggle exists in settings |

---

## Open questions & risks (flagged, not invented)

1. **Does the existing day texture have enough dynamic range at low light, or is a separate night texture required?** Unresolved by code inspection — it needs a visual judgment call. `public/world-texture.jpg` is a bright day map with **no city lights**; the night hemisphere is produced purely by the `uNightAmbient` multiply, so it will read as a dimmed day image rather than a lit-cities night. This is acceptable for v1 (the terminator is the value), but if it reads as a flat blob, add a black-marble night texture as a **follow-up**. Bundle cost estimate: a 2K night JPEG ~ 1-3 MB, matching the current 2.5 MB day texture; a 5400x2700 match ~ 5 MB+. Deferred in TODOs.

2. **Black country borders on the night side** may lose contrast. Mitigated by the `uNightAmbient` floor (Step 6) but confirmed only by the Step 6 visual check; escalate to a border-colour tweak only if needed.

3. **Default on vs off.** RESOLVED: shipped **on**, with a border-contrast lift so black country borders stay legible against the dimmed night terrain.

4. ~~**Cosmetic spin is much faster than Earth.**~~ **RESOLVED — the premise was wrong.** The terminator is glued to geography and rotates with the mesh; the spin does not sweep geography through it. See the correction under fact 4.

5. **Equation-of-time sign convention.** The one formula detail that varies between references; deliberately pinned by the Step 8 fixed-input unit tests rather than trusted by inspection.
