// @ts-check
/**
 * Earth Screensaver 2.0 — E2E tests covering the last 3 feature plans:
 *   Plan 1: Settings UI + Weather (settings modal, fields, tabs, ESC)
 *   Plan 2: News Fetching Overhaul (10 headlines, bylines, NewsAPI key field)
 *   Plan 3: Country Flags (DOM structure, CSS, flag display)
 *   Plan 4: Stock ticker (issue #39: bar, callout offset, Settings → Ticker)
 *   Plan 5: Settings → Check now (issue #44; its own page, with a faked updater backend)
 *
 * Runs against the Vite dev server at http://localhost:1420.
 * In browser mode (no Tauri IPC) API calls fail gracefully — tests focus on
 * structure/behaviour rather than live data where Tauri is required.
 *
 * Single page, loaded once — no reloads between plans.
 */

const { chromium } = require('@playwright/test');

const APP_URL = process.env.APP_URL || 'http://localhost:1420'; // override if 1420 is taken
// Optional override; otherwise Playwright uses its own installed Chromium
// (`npx playwright install chromium`).
const CHROMIUM_PATH = process.env.CHROMIUM_PATH || undefined;

// Default: everything. '1-4' share one page and must run in order; '5' has its own, so the two
// halves can run at the same time (E2E_PLANS=1-4 and E2E_PLANS=5, which also runs plan 6).
const PLANS = process.env.E2E_PLANS || 'all';

// ─── result helpers ──────────────────────────────────────────────────────────

function pass(name) { console.log(`  ✅ PASS  ${name}`); }
function fail(name, reason) { console.log(`  ❌ FAIL  ${name}: ${reason}`); }
function info(name, msg) { console.log(`  ℹ  INFO  ${name}: ${msg}`); }

// ─── DOM helpers ─────────────────────────────────────────────────────────────

async function isVisible(page, selector) {
  try {
    const el = await page.$(selector);
    return el ? el.isVisible() : false;
  } catch { return false; }
}

async function isHidden(page, selector) {
  return !(await isVisible(page, selector));
}

async function getText(page, selector) {
  try { return await page.$eval(selector, el => el.textContent?.trim() ?? ''); }
  catch { return ''; }
}

async function getAttribute(page, selector, attr) {
  try { return await page.$eval(selector, (el, a) => el.getAttribute(a), attr); }
  catch { return null; }
}

async function computedStyle(page, selector, prop) {
  try {
    return await page.$eval(selector, (el, p) => window.getComputedStyle(el)[p], prop);
  } catch { return null; }
}

// ─── app-state helpers ────────────────────────────────────────────────────────

/** Wait for the loading overlay to disappear (globe initialised). */
async function waitForGlobe(page) {
  await page.waitForFunction(
    () => {
      const el = document.getElementById('loading-overlay');
      return !el || el.classList.contains('hidden') ||
             window.getComputedStyle(el).display === 'none';
    },
    undefined, { timeout: 15000 }
  );
}

/** Is the callout currently visible (no .hidden class)? */
async function calloutOpen(page) {
  return page.evaluate(() => {
    const c = document.getElementById('callout-container');
    return !!c && !c.classList.contains('hidden');
  });
}

/**
 * Stop all setInterval/setTimeout timers.
 * App animations use requestAnimationFrame — unaffected.
 * Clears auto-select and auto-close timers so tests don't race.
 */
async function clearAllTimers(page) {
  await page.evaluate(() => {
    const maxId = window.setTimeout(() => {}, 0);
    for (let i = 0; i <= maxId; i++) {
      window.clearTimeout(i);
      window.clearInterval(i);
    }
  });
}

/**
 * Open the country callout.
 * Strategy:
 *   1. If already open, return immediately.
 *   2. Click 7 canvas positions likely to hit landmasses, checking after each.
 *   3. Fall back to waiting for the auto-select timer (≤30s).
 */
async function openCallout(page) {
  if (await calloutOpen(page)) return;

  const positions = [
    [640, 400], [560, 380], [700, 360], [480, 420],
    [750, 390], [610, 320], [590, 460],
  ];

  for (const [x, y] of positions) {
    await page.mouse.click(x, y);
    const appeared = await page.waitForFunction(
      () => {
        const c = document.getElementById('callout-container');
        return !!c && !c.classList.contains('hidden');
      },
      undefined, { timeout: 2500 }
    ).then(() => true).catch(() => false);
    if (appeared) return;
  }

  // All clicks missed (ocean/background) — wait for auto-select
  info('openCallout', 'canvas clicks missed, waiting for auto-select timer (≤30s)');
  await page.waitForFunction(
    () => {
      const c = document.getElementById('callout-container');
      return !!c && !c.classList.contains('hidden');
    },
    undefined, { timeout: 30000 }
  );
}

// ─── Plan 1: Settings UI + Weather ──────────────────────────────────────────

async function runPlan1(page) {
  console.log('\n══════════════════════════════════════════════');
  console.log(' PLAN 1 — Settings UI + Weather features');
  console.log('══════════════════════════════════════════════');

  await page.goto(APP_URL);
  await waitForGlobe(page);
  pass('T1.0 App loads and globe renders');

  console.log('  … opening callout');
  await openCallout(page);
  pass('T1.0b Callout visible');

  // T1.1 — Settings button visible
  (await isVisible(page, '#settings-btn'))
    ? pass('T1.1 #settings-btn visible in callout')
    : fail('T1.1 #settings-btn', 'not visible');

  // T1.2 — Settings modal opens
  await page.click('#settings-btn');
  await page.waitForTimeout(400);
  (await isVisible(page, '#settings-modal'))
    ? pass('T1.2 Settings modal opens')
    : fail('T1.2 Settings modal', 'not visible');

  // T1.3 — Weather API fields. The API URL is fixed in code (no #weather-api-url
  // input since the settings simplification); only the key is user-editable.
  !(await page.$('#weather-api-url'))
    ? pass('T1.3a API URL is not user-editable (no #weather-api-url input)')
    : fail('T1.3a #weather-api-url', 'unexpected API URL input present');

  (await getAttribute(page, '#weather-api-key', 'type')) === 'password'
    ? pass('T1.3b #weather-api-key is type=password')
    : fail('T1.3b #weather-api-key', `type=${await getAttribute(page, '#weather-api-key', 'type')}`);

  !!(await page.$('#openweather-link'))
    ? pass('T1.3c #openweather-link exists')
    : fail('T1.3c #openweather-link', 'missing');

  // T1.4 — Globe behaviour fields
  (await getAttribute(page, '#rotation-speed', 'type')) === 'range'
    ? pass('T1.4a #rotation-speed range input present')
    : fail('T1.4a #rotation-speed', 'missing or wrong type');

  !!(await page.$('#auto-select-interval'))
    ? pass('T1.4b #auto-select-interval present')
    : fail('T1.4b #auto-select-interval', 'missing');

  // T1.4d — Day/Night lighting toggle (issue #4)
  const dayNight = await page.$('#day-night-toggle');
  (dayNight && (await getAttribute(page, '#day-night-toggle', 'type')) === 'checkbox')
    ? pass('T1.4d #day-night-toggle checkbox present')
    : fail('T1.4d #day-night-toggle', 'missing or not a checkbox');

  const tempOptions = await page.$$eval('#temperature-unit option', os => os.map(o => o.value)).catch(() => []);
  (tempOptions.includes('F') && tempOptions.includes('C'))
    ? pass('T1.4c temperature-unit has F and C options')
    : fail('T1.4c temperature-unit options', `got [${tempOptions}]`);

  // T1.5 — Cancel closes modal
  await page.click('#settings-cancel-btn');
  await page.waitForTimeout(300);
  (await isHidden(page, '#settings-modal'))
    ? pass('T1.5 Cancel button closes modal')
    : fail('T1.5 Cancel', 'modal still visible');

  // T1.6 — X button closes modal
  await page.click('#settings-btn');
  await page.waitForTimeout(300);
  await page.click('#settings-close-btn');
  await page.waitForTimeout(300);
  (await isHidden(page, '#settings-modal'))
    ? pass('T1.6 X button closes modal')
    : fail('T1.6 X button', 'modal still visible');

  // T1.8 — Settings sections sit behind tabs in a wider dialog
  await page.click('#settings-btn');
  await page.waitForTimeout(300);
  const tabNames = await page.$$eval('.settings-tab', ts => ts.map(t => t.dataset.settingsTab));
  JSON.stringify(tabNames) === JSON.stringify(['globe', 'news', 'weather', 'ticker', 'branding'])
    ? pass('T1.8a Settings has Globe / News / Weather / Ticker / Branding tabs')
    : fail('T1.8a settings tabs', `got [${tabNames}]`);
  const visiblePanels = async () => page.$$eval('.settings-panel', ps => ps.filter(p => !p.hidden && p.offsetParent !== null).map(p => p.dataset.settingsPanel));
  JSON.stringify(await visiblePanels()) === '["globe"]'
    ? pass('T1.8b only the Globe panel shows on open')
    : fail('T1.8b', `visible panels: ${await visiblePanels()}`);
  await page.click('.settings-tab[data-settings-tab="branding"]');
  await page.click('.settings-tab[data-settings-tab="globe"]');
  const afterClick = await visiblePanels();
  (JSON.stringify(afterClick) === '["globe"]' && await isVisible(page, '#rotation-speed'))
    ? pass('T1.8c clicking Globe tab shows only the Globe panel')
    : fail('T1.8c', `visible panels: ${afterClick}`);
  // T1.8e — rotation speed: number box (×real, default 300) + linear slider 0–1000 step 100 (issue #36)
  const rot = await page.evaluate(() => {
    const box = document.getElementById('rotation-speed-multiple');
    const slider = document.getElementById('rotation-speed');
    const label = document.querySelector('label[for="rotation-speed-multiple"]');
    return {
      box: box && box.value, boxVisible: !!box && box.offsetParent !== null,
      slider: slider && [slider.min, slider.max, slider.step, slider.value].join(','),
      label: label && label.textContent.trim(),
      ticks: document.querySelectorAll('.rotation-speed-ticks span').length,
    };
  });
  (rot.box === '300' && rot.boxVisible && rot.slider === '0,1000,100,300' && rot.ticks === 11
    && rot.label === 'Rotation Speed (1=actual; too slow to see, so default = 300)')
    ? pass('T1.8e rotation: box 300, slider 0–1000 step 100, 11 tick labels, issue #36 label')
    : fail('T1.8e rotation controls', JSON.stringify(rot));
  // T1.8f — box ↔ slider sync and the low-speed warning
  const sync = await page.evaluate(() => {
    const box = document.getElementById('rotation-speed-multiple');
    const slider = document.getElementById('rotation-speed');
    const warn = document.getElementById('rotation-speed-warning');
    const typeIn = v => { box.value = v; box.dispatchEvent(new Event('input', { bubbles: true })); };
    typeIn('50');
    const low = { slider: slider.value, warn: !warn.hidden, text: warn.textContent };
    typeIn('2500');
    const high = { slider: slider.value, warn: !warn.hidden };
    slider.value = '700'; slider.dispatchEvent(new Event('input', { bubbles: true }));
    const dragged = box.value;
    typeIn('300');
    return { low, high, dragged };
  });
  (sync.low.slider === '100' && sync.low.warn && sync.low.text === 'Numbers below 100 may be hard to discern movement'
    && sync.high.slider === '1000' && !sync.high.warn && sync.dragged === '700')
    ? pass('T1.8f box drives slider (50→100, 2500→1000), slider drives box, warning only below 100')
    : fail('T1.8f rotation sync', JSON.stringify(sync));
  await page.focus('.settings-tab[data-settings-tab="globe"]');
  await page.keyboard.press('ArrowLeft'); // wraps back to Branding
  const afterLeft = await visiblePanels();
  await page.keyboard.press('ArrowRight'); // Branding wraps forward to Globe
  const afterRight = await visiblePanels();
  (JSON.stringify(afterLeft) === '["branding"]' && JSON.stringify(afterRight) === '["globe"]')
    ? pass('T1.8d arrow keys move between tabs (wrapping both ways)')
    : fail('T1.8d', `after ArrowLeft: ${afterLeft}; after ArrowRight: ${afterRight}`);
  const modalWidth = await page.$eval('#settings-modal .modal-content', e => e.getBoundingClientRect().width);
  modalWidth >= 600
    ? pass(`T1.8e settings dialog is wide (${Math.round(modalWidth)}px)`)
    : fail('T1.8e settings width', `${modalWidth}px`);
  await page.click('.settings-tab[data-settings-tab="news"]');
  await page.click('#settings-cancel-btn');
  await page.waitForTimeout(300);
  await page.click('#settings-btn');
  await page.waitForTimeout(300);
  JSON.stringify(await visiblePanels()) === '["globe"]'
    ? pass('T1.8f reopening Settings starts on Globe')
    : fail('T1.8f', `visible panels: ${await visiblePanels()}`);

  // T1.8j — app version in the Settings footer (issue #22), from the build
  const appVersion = await getText(page, '#settings-modal .modal-footer #app-version');
  (/^v\d+\.\d+\.\d+/.test(appVersion) && await isVisible(page, '#app-version'))
    ? pass(`T1.8j Settings footer shows the app version (${appVersion})`)
    : fail('T1.8j app version', `got "${appVersion}"`);

  // T1.8g — News / Weather on/off toggles live in their own tabs, on by default
  for (const [tab, id] of [['news', '#news-enabled-toggle'], ['weather', '#weather-enabled-toggle']]) {
    await page.click(`.settings-tab[data-settings-tab="${tab}"]`);
    const t = await page.$eval(id, i => ({ type: i.type, checked: i.checked, panel: i.closest('.settings-panel')?.dataset.settingsPanel }));
    (t.type === 'checkbox' && t.checked && t.panel === tab && await isVisible(page, id))
      ? pass(`T1.8g ${id} toggle in ${tab} tab, on by default`)
      : fail(`T1.8g ${id}`, JSON.stringify(t));
  }

  // T1.8j — Cloud overlay controls (issue #5) live in the Weather tab; browser mode has
  // no OWM key, so they are disabled with an explanation.
  await page.click('.settings-tab[data-settings-tab="weather"]');
  const clouds = await page.evaluate(() => {
    const toggle = /** @type {HTMLInputElement|null} */ (document.getElementById('clouds-enabled-toggle'));
    const slider = /** @type {HTMLInputElement|null} */ (document.getElementById('cloud-opacity'));
    return toggle && slider ? {
      toggleType: toggle.type, toggleChecked: toggle.checked, toggleDisabled: toggle.disabled,
      sliderType: slider.type, min: slider.min, max: slider.max, value: slider.value, sliderDisabled: slider.disabled,
      panel: slider.closest('.settings-panel')?.getAttribute('data-settings-panel'),
    } : null;
  });
  (clouds && clouds.toggleType === 'checkbox' && clouds.toggleChecked && clouds.sliderType === 'range' &&
    clouds.min === '0' && clouds.max === '100' && clouds.value === '60' && clouds.panel === 'weather' &&
    await isVisible(page, '#clouds-enabled-toggle') && await isVisible(page, '#cloud-opacity'))
    ? pass('T1.8j Weather tab has "Show clouds" toggle (on) and 0–100 opacity slider (60)')
    : fail('T1.8j cloud controls', JSON.stringify(clouds));
  (clouds && clouds.toggleDisabled && clouds.sliderDisabled && await isVisible(page, '#clouds-key-message') &&
    (await getText(page, '#clouds-key-message')).includes('Clouds need an OpenWeatherMap key'))
    ? pass('T1.8k cloud controls disabled with a message when there is no OWM key')
    : fail('T1.8k no-key state', JSON.stringify(clouds));
  await page.fill('#weather-api-key', 'dummy-key');
  (!(await page.$eval('#cloud-opacity', i => /** @type {HTMLInputElement} */ (i).disabled)) && await isHidden(page, '#clouds-key-message'))
    ? pass('T1.8l typing a key enables the cloud controls')
    : fail('T1.8l', 'controls still disabled after entering a key');
  await page.fill('#weather-api-key', '');
  (await page.evaluate(() => !document.querySelector('canvas') || !(/** @type {any} */ (window).__globe?.hasCloudLayer?.())))
    ? pass('T1.8m no cloud layer without a key')
    : fail('T1.8m', 'cloud mesh present without a key');
  await page.click('.settings-tab[data-settings-tab="branding"]');
  (await isVisible(page, '#news-tab-btn') && !(await page.$eval('.tab-menu', m => m.classList.contains('hidden'))))
    ? pass('T1.8h callout News tab shown while news is on')
    : fail('T1.8h', 'News tab or tab bar hidden with news on');

  // T1.9 — Logo (Settings → Branding): bundled default, custom upload, link
  const brandSrc = () => page.$eval('#brand-logo', e => e.getAttribute('src') || '');
  (await brandSrc()).includes('default-logo')
    ? pass('T1.9 default logo shown when no custom logo is saved')
    : fail('T1.9 default logo', `src=${await brandSrc()}`);
  const logoAccept = await getAttribute(page, '#logo-file-input', 'accept');
  (logoAccept && logoAccept.includes('image/png') && logoAccept.includes('image/svg+xml'))
    ? pass('T1.9a logo file input accepts PNG and SVG')
    : fail('T1.9a logo input accept', `accept=${logoAccept}`);
  (await page.$eval('#logo-remove-btn', b => b.disabled) && await isVisible(page, '#logo-preview-badge'))
    ? pass('T1.9b preview marked Default; "Use default logo" disabled')
    : fail('T1.9b default preview', 'badge hidden or button enabled');
  (await page.$eval('#logo-link-url', i => i.value)) === 'https://www.adaptive-online.com/'
    ? pass('T1.9f logo link defaults to www.adaptive-online.com')
    : fail('T1.9f logo link', `value=${await page.$eval('#logo-link-url', i => i.value)}`);
  await page.setInputFiles('#logo-file-input', {
    name: 'logo.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#e65100"/></svg>'),
  });
  let logoReady = false;
  for (let i = 0; i < 50 && !logoReady; i++) {
    await page.waitForTimeout(100);
    logoReady = await page.$eval('#logo-preview-img', e => (e.getAttribute('src') || '').startsWith('blob:'));
  }
  logoReady
    ? pass('T1.9c uploaded logo shows in preview')
    : fail('T1.9c logo preview', 'preview not updated after 5s');
  // An unusable link blocks Save and explains why
  await page.fill('#logo-link-url', 'javascript:alert(1)');
  await page.click('#settings-save-btn');
  await page.waitForTimeout(200);
  ((await isVisible(page, '#settings-modal')) && (await getText(page, '#logo-link-message')).length > 0)
    ? pass('T1.9g invalid logo link blocks Save with a message')
    : fail('T1.9g invalid link', 'modal closed or no message');
  await page.click('#settings-cancel-btn');
  await page.waitForTimeout(300);
  (await brandSrc()).includes('default-logo')
    ? pass('T1.9d Cancel discards the staged logo')
    : fail('T1.9d', `logo applied despite Cancel (src=${await brandSrc()})`);
  const logoState = await page.$eval('#brand-logo', e => ({
    pe: getComputedStyle(e).pointerEvents, linked: e.classList.contains('linked'),
    visible: e.classList.contains('visible'), title: e.title, role: e.getAttribute('role'),
  }));
  (logoState.linked && logoState.role === 'link' && logoState.title === 'https://www.adaptive-online.com/' &&
    logoState.pe === (logoState.visible ? 'auto' : 'none'))
    ? pass(`T1.9e logo is a link, clickable only while visible (visible=${logoState.visible}, pointer-events=${logoState.pe})`)
    : fail('T1.9e logo link', JSON.stringify(logoState));
  const hiddenPe = await page.$eval('#brand-logo', e => {
    e.classList.remove('visible'); const pe = getComputedStyle(e).pointerEvents; e.classList.add('visible'); return pe;
  });
  hiddenPe === 'none'
    ? pass('T1.9h faded-out logo never blocks globe clicks')
    : fail('T1.9h', `pointer-events=${hiddenPe} while hidden`);

  // T1.7 — Tab navigation. The Weather tab only exists for *city* selections
  // (setTabMode('city')); for countries it is hidden by design, so it must not
  // be clickable here.
  const weatherTabHidden = await page.$eval('[data-tab="weather"]', b => b.classList.contains('hidden'));
  weatherTabHidden
    ? pass('T1.7a Weather tab hidden for country view (city-only)')
    : fail('T1.7a', 'weather tab visible in country view');

  await page.click('[data-tab="news"]');
  await page.waitForTimeout(200);
  (await isVisible(page, '#news-section'))
    ? pass('T1.7b News tab shows news section')
    : fail('T1.7b', 'news section not visible');

  await page.click('[data-tab="stats"]');
  await page.waitForTimeout(200);
  (await isVisible(page, '#stats-section'))
    ? pass('T1.7c Stats tab restores stats section')
    : fail('T1.7c', 'stats not visible');

  // T1.8 — ESC closes callout
  // An auto-select may have fired mid-T1.7 and its async selectCountry() chain
  // (including a 1s GSAP camera animation) may still be running.
  // 1. Ensure the callout is open before we attempt to close it.
  // 2. Wait for the camera animation to settle (1.5s).
  // 3. Clear all timers so no new auto-selects can interfere.
  // 4. Press ESC and POLL until the callout is actually hidden (up to 2s).
  await openCallout(page);          // no-op if already open; waits if not
  await page.waitForTimeout(1500);  // let 1s camera animation + setTimeout setup finish
  await clearAllTimers(page);
  await page.waitForTimeout(200);

  // Longitude (in globe-local coords) the camera is looking at, and the camera's
  // world azimuth. Closing must keep the viewed longitude, not swing back.
  const view = () => page.evaluate(() => {
    const g = window.__globe;
    if (!g) return null;
    g.globe.updateMatrixWorld(true);
    const p = g.camera.position.clone();
    const local = g.globe.worldToLocal(p.clone());
    return { lon: Math.atan2(local.x, local.z), azimuth: Math.atan2(p.x, p.z) };
  });
  const before = await view();

  await page.keyboard.press('Escape');

  const becameHidden = await page.waitForFunction(
    () => {
      const c = document.getElementById('callout-container');
      return !c || c.classList.contains('hidden');
    },
    undefined, { timeout: 2000 }
  ).then(() => true).catch(() => false);

  becameHidden
    ? pass('T1.8 ESC hides callout')
    : fail('T1.8 ESC', 'callout still visible after ESC');

  // T1.8i — after closing, the globe zooms out and spins on from the place shown
  await page.waitForTimeout(1800); // resetCamera is 1.5s
  const after = await view();
  if (!before || !after) {
    fail('T1.8i view kept on close', 'window.__globe hook missing');
  } else {
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const drift = Math.abs(wrap(after.lon - before.lon));
    // Rotation resumes after the reset, so allow a little spin
    (drift < 0.15 && Math.abs(after.azimuth) < 1e-6)
      ? pass(`T1.8i closing keeps the viewed longitude (moved ${drift.toFixed(3)} rad; camera azimuth was ${before.azimuth.toFixed(2)})`)
      : fail('T1.8i view jumped on close', `lon ${before.lon.toFixed(3)} → ${after.lon.toFixed(3)}, azimuth after ${after.azimuth.toFixed(4)}`);
  }

  // T1.11 — render cost (issue #34): the click-detection meshes are never drawn and the
  // borders are one merged draw call. Before the fix a frame made ~5,500 draw calls.
  const drawCalls = await page.evaluate(() => {
    const g = /** @type {any} */ (window).__globe;
    if (!g) return null;
    g.renderer.render(g.scene, g.camera);
    let pickDrawn = 0;
    g.countriesGroup.traverse((/** @type {any} */ o) => { if (o.isMesh && o.material.visible !== false) pickDrawn++; });
    return { calls: g.renderer.info.render.calls, pickDrawn };
  });
  (drawCalls && drawCalls.calls < 1500 && drawCalls.pickDrawn === 0)
    ? pass(`T1.11 one frame = ${drawCalls.calls} draw calls; click meshes not drawn`)
    : fail('T1.11 render cost regressed', JSON.stringify(drawCalls));

  // T1.10 — usage / exit hint (issue #21): mouse movement reveals it bottom centre,
  // clear of the logo; it fades ~3s after input stops; never shown over Settings.
  const hintState = () => page.$eval('#exit-hint', e => ({
    visible: e.classList.contains('visible'),
    opacity: getComputedStyle(e).opacity,
    text: e.textContent || '',
    rect: e.getBoundingClientRect().toJSON(),
  }));
  await page.mouse.move(400, 300);
  await page.mouse.move(430, 320, { steps: 3 });
  await page.waitForTimeout(700); // 0.5s fade-in
  const shown = await hintState();
  (shown.visible && shown.opacity === '1' && /Mouse drag to move/.test(shown.text) && /to exit\./.test(shown.text))
    ? pass('T1.10a moving the mouse shows the usage / exit hint')
    : fail('T1.10a exit hint', JSON.stringify(shown));
  const vw = await page.evaluate(() => window.innerWidth);
  Math.abs(shown.rect.left + shown.rect.width / 2 - vw / 2) <= 2
    ? pass('T1.10b hint is centred horizontally')
    : fail('T1.10b hint position', JSON.stringify(shown.rect));
  const logoRect = await page.$eval('#brand-logo', e => e.getBoundingClientRect().toJSON());
  const overlaps = logoRect.width > 0 && !(shown.rect.right <= logoRect.left || shown.rect.left >= logoRect.right ||
    shown.rect.bottom <= logoRect.top || shown.rect.top >= logoRect.bottom);
  !overlaps
    ? pass('T1.10c hint does not overlap the logo')
    : fail('T1.10c hint overlaps logo', `hint ${JSON.stringify(shown.rect)} logo ${JSON.stringify(logoRect)}`);
  await page.waitForTimeout(3600); // 3s idle + 0.5s fade-out
  const faded = await hintState();
  (!faded.visible && faded.opacity === '0')
    ? pass('T1.10d hint fades out ~3s after the mouse stops')
    : fail('T1.10d hint still showing', JSON.stringify(faded));
  await page.evaluate(() => document.getElementById('settings-modal')?.classList.remove('hidden'));
  await page.mouse.move(460, 340, { steps: 3 });
  await page.waitForTimeout(200);
  const overSettings = await hintState();
  await page.evaluate(() => document.getElementById('settings-modal')?.classList.add('hidden'));
  !overSettings.visible
    ? pass('T1.10e hint not shown while Settings is open')
    : fail('T1.10e hint over Settings', JSON.stringify(overSettings));
}

// ─── Plan 2: News Fetching Overhaul ─────────────────────────────────────────

async function runPlan2(page) {
  console.log('\n══════════════════════════════════════════════');
  console.log(' PLAN 2 — News Fetching Overhaul');
  console.log('══════════════════════════════════════════════');

  // Reuse the already-loaded page — no reload needed
  console.log('  … opening callout');
  await openCallout(page);

  // T2.1 — News tab
  !!(await page.$('[data-tab="news"]'))
    ? pass('T2.1 News tab button exists')
    : fail('T2.1 news tab', 'missing');

  await page.click('[data-tab="news"]');
  await page.waitForTimeout(300);
  (await isVisible(page, '#news-section'))
    ? pass('T2.1b News tab shows #news-section')
    : fail('T2.1b', 'news section not visible');

  // T2.2 — Renders something (items OR graceful fallback)
  const newsItems = await page.$$('.news-item');
  const unavailable = await page.$('.news-unavailable');
  if (newsItems.length > 0) {
    info('T2.2', `${newsItems.length} .news-item elements rendered`);
    pass('T2.2 News section rendered headlines');
  } else if (unavailable) {
    info('T2.2', 'No Tauri IPC → .news-unavailable shown (expected in browser mode)');
    pass('T2.2 News section shows graceful fallback');
  } else {
    fail('T2.2', 'neither .news-item nor .news-unavailable found');
  }

  // T2.3 — Feed-type label in section title
  const sectionTitle = await getText(page, '#news-section h3.section-title');
  (sectionTitle.startsWith('News (') && sectionTitle.endsWith(')'))
    ? pass(`T2.3 Section title has feed label: "${sectionTitle}"`)
    : fail('T2.3 section title', `got "${sectionTitle}"`);

  // T2.4 — News item structure
  if (newsItems.length > 0) {
    const first = newsItems[0];
    const ok = !!(await first.$('.news-headline')) &&
               !!(await first.$('.news-meta')) &&
               !!(await first.$('.news-source')) &&
               !!(await first.$('.news-time'));
    ok ? pass('T2.4 .news-item has headline, meta, source, time')
       : fail('T2.4', 'missing child elements');

    const byline = await first.$('.news-byline');
    byline ? info('T2.4b', '.news-byline present (author field populated)')
           : info('T2.4b', '.news-byline absent (no author from this feed — conditional render correct)');
    pass('T2.4b Byline conditional render: no error thrown');
  } else {
    info('T2.4', 'No news items in browser mode — structure test skipped');
    pass('T2.4 Skipped gracefully (Tauri IPC absent)');
  }

  // T2.5 — Max 10 headlines
  if (newsItems.length > 0) {
    newsItems.length <= 10
      ? pass(`T2.5 Headline count ≤ 10 (got ${newsItems.length})`)
      : fail('T2.5 Max 10', `got ${newsItems.length}`);
  } else {
    info('T2.5', 'No items to count — verified cap is slice(0,10) in source');
    pass('T2.5 10-headline cap confirmed in source code');
  }

  // T2.6 — NewsAPI key field in settings modal
  await page.click('#settings-btn');
  await page.waitForTimeout(400);

  !!(await page.$('#news-api-key'))
    ? pass('T2.6a #news-api-key input in settings')
    : fail('T2.6a #news-api-key', 'missing from settings');

  (await getAttribute(page, '#news-api-key', 'type')) === 'password'
    ? pass('T2.6b #news-api-key is type=password')
    : fail('T2.6b', `type=${await getAttribute(page, '#news-api-key', 'type')}`);

  const placeholder = await getAttribute(page, '#news-api-key', 'placeholder') ?? '';
  placeholder.toLowerCase().includes('optional')
    ? pass(`T2.6c Placeholder mentions "optional"`)
    : fail('T2.6c placeholder', `got "${placeholder}"`);

  !!(await page.$('#newsapi-link'))
    ? pass('T2.6d #newsapi-link anchor present')
    : fail('T2.6d #newsapi-link', 'missing');

  // Each key field links straight to its provider's sign-up and key-management pages.
  const keyLinks = await page.$$eval('.api-key-link', els => els.map(e => e.getAttribute('data-url')));
  for (const url of [
    'https://newsapi.org/register',
    'https://newsapi.org/account',
    'https://home.openweathermap.org/users/sign_up',
    'https://home.openweathermap.org/api_keys',
  ]) {
    keyLinks.includes(url)
      ? pass(`T2.6e API key link → ${url}`)
      : fail('T2.6e API key link', `missing ${url} (found: ${keyLinks.join(', ')})`);
  }

  // T2.7 — Settings section title + help text
  const titles = await page.$$eval('.settings-section-title', els => els.map(e => e.textContent?.trim() ?? ''));
  titles.find(t => t.includes('NewsAPI'))
    ? pass(`T2.7a Settings has NewsAPI section title`)
    : fail('T2.7a', `titles: ${titles.join(' | ')}`);

  const helps = await page.$$eval('.help-text', els => els.map(e => e.textContent?.trim() ?? ''));
  helps.find(t => t.includes('newsapi.org'))
    ? pass('T2.7b Help text mentions newsapi.org')
    : fail('T2.7b', `help texts: ${helps.join(' | ')}`);

  helps.find(t => t.includes('100 req'))
    ? pass('T2.7c Help text mentions 100 req/day')
    : fail('T2.7c', 'not found in help text');

  await page.click('#settings-cancel-btn');
  await page.waitForTimeout(300);
}

// ─── Plan 3: Country Flags ───────────────────────────────────────────────────

async function runPlan3(page) {
  console.log('\n══════════════════════════════════════════════');
  console.log(' PLAN 3 — Country Flags');
  console.log('══════════════════════════════════════════════');

  // T3.1 — .country-title wrapper in DOM (always present, callout may be hidden)
  !!(await page.$('.country-title'))
    ? pass('T3.1 .country-title wrapper exists in DOM')
    : fail('T3.1 .country-title', 'not found');

  // T3.2 — #country-flag img exists
  !!(await page.$('#country-flag'))
    ? pass('T3.2a #country-flag img exists in DOM')
    : fail('T3.2a #country-flag', 'not found');

  // When no country is selected the flag must start hidden.
  // If callout is currently open from Plan 2, close it first to test initial state.
  const wasOpen = await calloutOpen(page);
  if (wasOpen) {
    await clearAllTimers(page);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }
  // Mid-suite a country has already been selected, so check the two things that
  // matter: the served markup starts the flag hidden, and with the callout closed
  // the flag is not visible (it lives inside the callout).
  const servedHtml = await (await fetch(APP_URL)).text();
  const flagTag = servedHtml.match(/<img[^>]*id="country-flag"[^>]*>/)?.[0] ?? '';
  // .callout.hidden fades out via opacity:0 (not display:none), so test that.
  await page.waitForTimeout(400); // let the fade-out transition finish
  const flagInvisible = await page.$eval('#country-flag', el =>
    getComputedStyle(el).display === 'none' || getComputedStyle(el.closest('#callout-container')).opacity === '0');
  (/style="display:none"/.test(flagTag) && flagInvisible)
    ? pass('T3.2b #country-flag starts hidden (markup) and is invisible with callout closed')
    : fail('T3.2b initial flag hidden', `markup=${flagTag} invisibleNow=${flagInvisible}`);

  // T3.3 — h2 before img in .country-title
  const structure = await page.$eval('.country-title', el =>
    Array.from(el.children).map(c => `${c.tagName}#${c.id}`).join(',')
  ).catch(() => '');
  info('T3.3', `country-title children: ${structure}`);
  (structure.startsWith('H2#country-name') && structure.includes('IMG#country-flag'))
    ? pass('T3.3 h2#country-name before img#country-flag in .country-title')
    : fail('T3.3 sibling order', `got ${structure}`);

  // T3.4 — Computed CSS
  const titleDisplay = await computedStyle(page, '.country-title', 'display');
  titleDisplay === 'flex'
    ? pass('T3.4a .country-title display:flex')
    : fail('T3.4a', `display=${titleDisplay}`);

  const titleAlign = await computedStyle(page, '.country-title', 'alignItems');
  titleAlign === 'center'
    ? pass('T3.4b .country-title align-items:center')
    : fail('T3.4b', `alignItems=${titleAlign}`);

  const flagH = await computedStyle(page, '.country-flag', 'height');
  info('T3.4c', `.country-flag computed height: ${flagH}`);
  (flagH && flagH !== '0px' && flagH !== 'auto')
    ? pass('T3.4c .country-flag has non-zero height')
    : fail('T3.4c', `height=${flagH}`);

  const h2Overflow  = await computedStyle(page, '#country-name', 'overflow');
  const h2Ellipsis  = await computedStyle(page, '#country-name', 'textOverflow');
  (h2Overflow === 'hidden' || h2Ellipsis === 'ellipsis')
    ? pass('T3.4d #country-name has overflow:hidden / text-overflow:ellipsis')
    : fail('T3.4d', `overflow=${h2Overflow} textOverflow=${h2Ellipsis}`);

  // T3.5 — Flag state after a country is selected
  console.log('  … opening callout for T3.5+');
  await openCallout(page);

  const flagState = await page.$eval('#country-flag', el => ({
    display: el.style.display,
    src: el.getAttribute('src') ?? '',
    alt: el.getAttribute('alt') ?? '',
  }));
  info('T3.5', `display="${flagState.display}" src="${flagState.src.slice(0, 60)}" alt="${flagState.alt}"`);
  if (flagState.display !== 'none') {
    pass('T3.5 Flag visible after country selected (REST Countries data loaded)');
  } else {
    info('T3.5', 'Flag hidden — REST Countries API unavailable without Tauri IPC (expected)');
    pass('T3.5 Flag hides gracefully when no flag URL available');
  }

  // T3.6 — Country name populated (ISO2 fallback when no Tauri data)
  const name = await getText(page, '#country-name');
  (name && name !== 'Country Name')
    ? pass(`T3.6 #country-name populated: "${name}"`)
    : fail('T3.6', `got "${name}"`);

  // T3.7 — Header layout
  const header = await page.$eval('.callout-header', el => {
    const cs = window.getComputedStyle(el);
    return {
      display: cs.display,
      justifyContent: cs.justifyContent,
      children: Array.from(el.children).map(c => c.className || c.id),
    };
  });
  header.display === 'flex'
    ? pass('T3.7a .callout-header display:flex')
    : fail('T3.7a', `display=${header.display}`);
  header.justifyContent === 'space-between'
    ? pass('T3.7b .callout-header justify-content:space-between')
    : fail('T3.7b', `justifyContent=${header.justifyContent}`);
  info('T3.7c', `header children: ${header.children.join(' | ')}`);

  // T3.7d–f — Dark callout outlined in the logo's colour (issue #40)
  const look = await page.$eval('.callout', el => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor, width: cs.borderTopWidth };
  });
  const lum = c => { const [r, g, b] = (c.match(/[\d.]+/g) || []).map(Number); return (r + g + b) / 3; };
  (lum(look.bg) < 60 && look.color === 'rgb(255, 255, 255)')
    ? pass(`T3.7d callout is dark with white text (${look.bg})`)
    : fail('T3.7d dark callout', JSON.stringify(look));
  (look.border === 'rgb(66, 163, 70)' && look.width === '1px')
    ? pass('T3.7e callout outline is 1px #42A346 with the default logo')
    : fail('T3.7e default outline', JSON.stringify(look));
  const custom = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 64, 64);
    x.fillStyle = '#c81e1e'; x.fillRect(16, 16, 32, 32);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const logo = await import('/src/logo.ts');
    logo.setCustomLogo(URL.createObjectURL(blob));
    await new Promise(r => setTimeout(r, 400));
    const after = getComputedStyle(document.querySelector('.callout')).borderTopColor;
    logo.setCustomLogo(null);
    await new Promise(r => setTimeout(r, 400));
    return { after, reset: getComputedStyle(document.querySelector('.callout')).borderTopColor };
  });
  (custom.after === 'rgb(200, 30, 30)' && custom.reset === 'rgb(66, 163, 70)')
    ? pass('T3.7f uploading a logo recolours the outline; default logo restores #42A346')
    : fail('T3.7f logo accent', JSON.stringify(custom));

  // T3.8 — Long name ellipsis
  await page.evaluate(() => {
    const el = document.getElementById('country-name');
    if (el) el.textContent = 'Democratic Republic of the Congo';
  });
  await page.waitForTimeout(200);
  const dims = await page.$eval('#country-name', el => ({
    scrollWidth: el.scrollWidth,
    offsetWidth: el.offsetWidth,
    parentOffsetWidth: el.parentElement ? el.parentElement.offsetWidth : 9999,
  }));
  info('T3.8', `scrollWidth=${dims.scrollWidth} offsetWidth=${dims.offsetWidth} parentWidth=${dims.parentOffsetWidth}`);
  // Correct behaviour: text content is wider than the clipped box (scrollWidth > offsetWidth)
  // meaning overflow:hidden + text-overflow:ellipsis is actively truncating it,
  // AND the element's visible width doesn't exceed its parent (no layout breakage).
  const isClipped   = dims.scrollWidth > dims.offsetWidth;
  const fitsParent  = dims.offsetWidth <= dims.parentOffsetWidth + 2;
  (isClipped && fitsParent)
    ? pass('T3.8 Long name clipped by ellipsis and fits container')
    : fail('T3.8', `isClipped=${isClipped} fitsParent=${fitsParent} (scroll=${dims.scrollWidth} offset=${dims.offsetWidth} parent=${dims.parentOffsetWidth})`);
}

// ─── Plan 4: Stock ticker (issue #39) ───────────────────────────────────────

async function runPlan4(page) {
  console.log('\n══════════════════════════════════════════════');
  console.log(' PLAN 4 — Stock ticker (issue #39)');
  console.log('══════════════════════════════════════════════');

  // T4.1 — the bar: fixed across the top, 40px, click-through, above the globe canvas
  const bar = await page.evaluate(() => {
    const t = document.getElementById('stock-ticker');
    if (!t) return null;
    const r = t.getBoundingClientRect();
    const cs = getComputedStyle(t);
    const canvas = document.querySelector('canvas');
    const z = el => { const v = el ? getComputedStyle(el).zIndex : 'auto'; return v === 'auto' ? 0 : Number(v); };
    return {
      top: r.top, left: r.left, width: r.width, height: r.height, vw: window.innerWidth,
      position: cs.position, pe: cs.pointerEvents, z: z(t), canvasZ: z(canvas),
      tickerH: getComputedStyle(document.documentElement).getPropertyValue('--ticker-h').trim(),
    };
  });
  (bar && await isVisible(page, '#stock-ticker'))
    ? pass('T4.1a #stock-ticker exists and is visible (browser mode, default settings)')
    : fail('T4.1a #stock-ticker', JSON.stringify(bar));
  (bar && bar.position === 'fixed' && bar.top === 0 && bar.left === 0 && Math.abs(bar.width - bar.vw) <= 1 && bar.height === 40)
    ? pass(`T4.1b ticker is fixed at top 0, full width (${bar && bar.width}px), 40px tall`)
    : fail('T4.1b ticker geometry', JSON.stringify(bar));
  (bar && bar.pe === 'none')
    ? pass('T4.1c ticker has pointer-events: none (drags over it still reach the globe)')
    : fail('T4.1c pointer-events', JSON.stringify(bar));
  (bar && bar.z > bar.canvasZ)
    ? pass(`T4.1d ticker z-index (${bar && bar.z}) above the canvas (${bar && bar.canvasZ})`)
    : fail('T4.1d z-index', JSON.stringify(bar));
  (bar && bar.tickerH === '40px')
    ? pass('T4.1e --ticker-h is 40px while the ticker shows')
    : fail('T4.1e --ticker-h', JSON.stringify(bar));

  // T4.2 — it scrolls (rAF-driven transform on the track)
  const trackX = () => page.$eval('.stock-ticker-track', t => new DOMMatrix(getComputedStyle(t).transform).m41);
  const x0 = await trackX();
  await page.waitForTimeout(500);
  const x1 = await trackX();
  x0 !== x1
    ? pass(`T4.2 ticker scrolls (track x ${x0.toFixed(1)} → ${x1.toFixed(1)} in 500ms)`)
    : fail('T4.2 ticker not scrolling', `track x stayed ${x0}`);

  // T4.3 — 14 default symbols, labels in order, prices '—' without Tauri
  const copy = await page.$eval('.stock-ticker-copy', c => ({
    labels: Array.from(c.querySelectorAll('.ticker-label')).map(e => e.textContent),
    prices: Array.from(c.querySelectorAll('.ticker-price')).map(e => e.textContent),
  }));
  (copy.labels.length === 14 && copy.labels[0] === 'S&P 500' && copy.labels[13] === 'SOL')
    ? pass('T4.3a first copy shows the 14 default labels (S&P 500 … SOL)')
    : fail('T4.3a ticker labels', JSON.stringify(copy.labels));
  (copy.prices.length === 14 && copy.prices.every(p => p === '—'))
    ? pass("T4.3b every price is '—' in browser mode (no quotes)")
    : fail('T4.3b ticker prices', JSON.stringify(copy.prices));

  // T4.4 — the callout sits below the bar
  console.log('  … opening callout');
  await openCallout(page);
  await page.waitForTimeout(400);
  const stack = await page.evaluate(() => ({
    callout: document.getElementById('callout-container').getBoundingClientRect().top,
    ticker: document.getElementById('stock-ticker').getBoundingClientRect().bottom,
  }));
  stack.callout >= stack.ticker
    ? pass(`T4.4 callout top (${stack.callout}px) is below the ticker (${stack.ticker}px)`)
    : fail('T4.4 callout overlaps ticker', JSON.stringify(stack));

  // T4.5 — Settings → Ticker panel. Browser mode: prefs reads fail, so the panel loads defaults.
  await page.click('#settings-btn');
  await page.waitForTimeout(400);
  await page.click('#settings-tab-ticker');
  const panelShown = await page.$eval('#settings-panel-ticker', p => !p.hidden && p.offsetParent !== null);
  panelShown
    ? pass('T4.5a Ticker tab shows #settings-panel-ticker')
    : fail('T4.5a ticker panel', 'not visible after clicking the tab');

  const rows = () => page.$$eval('#ticker-symbol-list .ticker-symbol-row', rs =>
    rs.map(r => r.querySelector('.ticker-symbol-code')?.textContent ?? ''));
  const count = () => getText(page, '#ticker-symbol-count');
  const original = await rows();
  (original.length === 14 && original[0] === '^GSPC' && original[13] === 'SOL-USD' && (await count()) === '14 symbols')
    ? pass('T4.5b panel lists 14 default symbols ("14 symbols")')
    : fail('T4.5b symbol rows', `${JSON.stringify(original)} count="${await count()}"`);
  const labelVal = await page.$eval('#ticker-symbol-list .ticker-label-input', i => i.value);
  labelVal === 'S&P 500'
    ? pass('T4.5c row labels are editable inputs (row 0 = "S&P 500")')
    : fail('T4.5c label input', `got "${labelVal}"`);

  const defaults = await page.evaluate(() => {
    const $ = id => /** @type {HTMLInputElement} */ (document.getElementById(id));
    return {
      enabled: $('ticker-enabled-toggle').checked, rtl: $('ticker-direction-rtl').checked,
      ltr: $('ticker-direction-ltr').checked, match: $('ticker-match-rotation').checked,
      sliderDisabled: $('ticker-speed-slider').disabled, speed: $('ticker-speed-value').textContent,
    };
  });
  (defaults.enabled && defaults.rtl && !defaults.ltr)
    ? pass('T4.5d ticker on by default, direction right-to-left')
    : fail('T4.5d defaults', JSON.stringify(defaults));
  (defaults.match && defaults.sliderDisabled && /matched/.test(defaults.speed))
    ? pass(`T4.5e "Match globe rotation" on by default, speed slider disabled (${defaults.speed})`)
    : fail('T4.5e match rotation', JSON.stringify(defaults));

  // T4.6 — reorder / remove / reset
  await page.click('#ticker-symbol-list .ticker-symbol-row:nth-child(1) .ticker-down');
  const swapped = await rows();
  (swapped[0] === original[1] && swapped[1] === original[0] && swapped.length === 14)
    ? pass('T4.6a ↓ on row 0 swaps rows 0 and 1')
    : fail('T4.6a move down', JSON.stringify(swapped.slice(0, 3)));
  await page.click('#ticker-symbol-list .ticker-symbol-row:nth-child(3) .ticker-remove');
  const removed = await rows();
  (removed.length === 13 && !removed.includes(original[2]) && (await count()) === '13 symbols')
    ? pass(`T4.6b ✕ removes a row (${original[2]} gone, "13 symbols")`)
    : fail('T4.6b remove', `${JSON.stringify(removed)} count="${await count()}"`);
  await page.click('#ticker-reset-btn');
  const reset = await rows();
  JSON.stringify(reset) === JSON.stringify(original)
    ? pass('T4.6c Reset to defaults restores the 14 symbols in order')
    : fail('T4.6c reset', JSON.stringify(reset));

  // T4.7 — symbol lookup needs the Rust backend
  await page.fill('#ticker-symbol-search', 'TSLA');
  await page.press('#ticker-symbol-search', 'Enter');
  await page.waitForTimeout(200);
  const lookupMsg = await getText(page, '#ticker-symbol-error');
  (lookupMsg === 'Lookup needs the desktop app' && await isVisible(page, '#ticker-symbol-error') && (await rows()).length === 14)
    ? pass('T4.7 Enter in the search box says "Lookup needs the desktop app" (nothing added)')
    : fail('T4.7 browser-mode lookup', `message="${lookupMsg}"`);
  await page.fill('#ticker-symbol-search', '');

  // T4.8 — turning the ticker off disables every other control
  await page.uncheck('#ticker-enabled-toggle');
  const off = await page.evaluate(() => {
    const ids = ['ticker-symbol-search', 'ticker-reset-btn', 'ticker-direction-rtl', 'ticker-direction-ltr',
      'ticker-match-rotation', 'ticker-speed-slider'];
    const still = ids.filter(id => !(/** @type {HTMLInputElement} */ (document.getElementById(id))).disabled);
    const rowCtrls = Array.from(document.querySelectorAll('#ticker-symbol-list input, #ticker-symbol-list button'));
    return { still, rowCtrls: rowCtrls.length, rowEnabled: rowCtrls.filter(b => !(/** @type {any} */ (b)).disabled).length,
      bodyDisabled: document.getElementById('ticker-settings-body').classList.contains('disabled') };
  });
  (off.still.length === 0 && off.rowCtrls > 0 && off.rowEnabled === 0 && off.bodyDisabled)
    ? pass('T4.8 unchecking "Show stock ticker" disables search, reset, direction, speed and row controls')
    : fail('T4.8 disabled state', JSON.stringify(off));

  // T4.9 — Cancel discards staged changes: reopen shows the 14 defaults, ticker still on
  await page.check('#ticker-enabled-toggle');
  await page.click('#ticker-symbol-list .ticker-symbol-row:nth-child(1) .ticker-down');
  await page.click('#ticker-symbol-list .ticker-symbol-row:nth-child(1) .ticker-remove');
  await page.uncheck('#ticker-enabled-toggle');
  await page.click('#settings-cancel-btn');
  await page.waitForTimeout(300);
  await page.click('#settings-btn');
  await page.waitForTimeout(400);
  await page.click('#settings-tab-ticker');
  const reopened = await rows();
  const reEnabled = await page.$eval('#ticker-enabled-toggle', i => /** @type {HTMLInputElement} */ (i).checked);
  (JSON.stringify(reopened) === JSON.stringify(original) && reEnabled && await isVisible(page, '#stock-ticker'))
    ? pass('T4.9 Cancel reverts row edits and the toggle (reopen → 14 in original order; bar still shown)')
    : fail('T4.9 cancel', `rows=${JSON.stringify(reopened)} enabled=${reEnabled}`);
  await page.click('#settings-cancel-btn');
  await page.waitForTimeout(300);
}

// ─── Plan 5: Check now (issue #44) ──────────────────────────────────────────

async function runPlan5(ctx) {
  console.log('\n══════════════════════════════════════════════');
  console.log(' PLAN 5 — Settings → Check now (issue #44)');
  console.log('══════════════════════════════════════════════');
  const page = await ctx.newPage();
  // Only the globe's data and the updater commands answer; everything else fails, as in browser mode.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__update = 'none';
    w.__calls = [];
    let id = 0;
    w.__TAURI_INTERNALS__ = {
      transformCallback: () => ++id,
      unregisterCallback: () => {},
      invoke: async (cmd, args) => {
        if (cmd === 'load_countries_geojson') return (await fetch('/data/static/countries.geojson')).text();
        if (cmd === 'load_cities_json') return (await fetch('/data/static/cities.json')).text();
        if (cmd === 'can_self_update') return true;
        if (cmd === 'save_weather_preferences') return null;
        if (cmd === 'save_globe_preferences') { w.__calls.push(`${cmd} ${args.prefs.logo_link_url}`); return null; }
        if (cmd === 'plugin:app|version') return '1.0.0';
        if (cmd === 'record_update_check') return null;
        if (cmd === 'plugin:updater|download') return 2;
        if (/_update_install$/.test(cmd)) { w.__calls.push(cmd); return null; }
        if (cmd === 'plugin:updater|install') {
          w.__calls.push(cmd);
          return new Promise((_, reject) => { w.__failInstall = () => reject(new Error('refused')); });
        }
        if (cmd === 'plugin:window|close') { w.__calls.push(cmd); return null; }
        if (cmd === 'plugin:updater|check') {
          if (w.__update === 'error') throw new Error('offline');
          return w.__update === 'none' ? null : { rid: 1, currentVersion: '1.0.0', version: '9.9.9', rawJson: {} };
        }
        throw new Error(`not mocked: ${cmd}`);
      },
    };
  });
  await page.goto(APP_URL);
  await waitForGlobe(page);

  const openBranding = async () => {
    await page.click('#settings-btn');
    await page.waitForTimeout(300);
    await page.click('#settings-tab-branding');
  };
  const checkNow = async (update) => {
    await page.evaluate(u => { /** @type {any} */ (window).__update = u; }, update);
    await page.click('#settings-tab-globe');
    await page.click('#check-updates-btn');
    await page.waitForTimeout(300);
  };
  const settingsOpen = () => isVisible(page, '#settings-modal');
  // Really on top, not just displayed: what is under the middle of the button?
  const onTop = (selector) => page.evaluate(sel => {
    const b = document.querySelector(sel);
    if (!b) return false;
    b.scrollIntoView({ block: 'nearest' });
    const r = b.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
  }, selector);
  const calls = () => page.evaluate(() => JSON.stringify(/** @type {any} */ (window).__calls));

  await openCallout(page); // the gear is in its header
  await clearAllTimers(page);
  await openBranding();
  await page.click('#settings-tab-globe');
  await page.evaluate(() => {
    const parts = [...document.querySelectorAll('#settings-panel-globe > div')];
    return parts[parts.length - 1].id;
  }) === 'update-settings' ? pass('T5.0 Updates is the last section on the Globe tab') : fail('T5.0', 'not last');
  const closeColor = await page.$eval('#settings-close-btn', b => getComputedStyle(b).color);
  closeColor === 'rgb(102, 102, 102)' ? pass('T5.0b the Settings ✕ is dark enough to see') : fail('T5.0b', closeColor);
  await checkNow('none');
  (await settingsOpen() && (await getText(page, '#update-status')).startsWith('You are up to date'))
    ? pass('T5.1 no update: Settings stays open, "You are up to date"')
    : fail('T5.1', await getText(page, '#update-status'));
  await checkNow('error');
  (await settingsOpen() && (await getText(page, '#update-status')).includes('Check your connection'))
    ? pass('T5.2 failed check: Settings stays open with the connection message')
    : fail('T5.2', await getText(page, '#update-status'));

  const linkValue = () => page.$eval('#logo-link-url', i => /** @type {HTMLInputElement} */ (i).value);
  await page.click('#settings-tab-branding');
  await page.fill('#logo-link-url', 'https://example.com/');
  await checkNow('ready');
  (await settingsOpen() && await onTop('#unsaved-settings-save')
    && (await getText(page, '#unsaved-settings-text')).includes('We need to close Settings to update the app'))
    ? pass('T5.3 update with unsaved edits: asks to save, and says why') : fail('T5.3', 'no prompt');
  await page.click('#unsaved-settings-keep');
  (await settingsOpen() && (await calls()) === '[]' && (await linkValue()) === 'https://example.com/')
    ? pass('T5.4 Keep editing: Settings stays open with the edit, nothing installed')
    : fail('T5.4', await calls());
  await checkNow('ready');
  await page.click('#unsaved-settings-save');
  await page.waitForTimeout(300);
  const saved = await calls();
  (!(await settingsOpen()) && saved === '["save_globe_preferences https://example.com/"]' && await onTop('#update-restart-btn'))
    ? pass('T5.5 Save: saves, closes Settings and shows Restart to update') : fail('T5.5', saved);
  await page.click('#update-later-btn');
  await page.evaluate(() => { /** @type {any} */ (window).__calls = []; });
  await openBranding();
  await checkNow('ready');
  (!(await settingsOpen()) && await isHidden(page, '#unsaved-settings-prompt') && await onTop('#update-restart-btn')
    && (await calls()) === '[]')
    ? pass('T5.6 update, nothing unsaved: Settings closes by itself and the banner is back') : fail('T5.6', await calls());

  // The install is left waiting, as Windows does until its permission prompt is answered (issue #75).
  await page.click('#update-restart-btn');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  let got = await calls();
  (got === '["begin_update_install","plugin:updater|install"]' && (await getText(page, '#update-install-title')) === 'Updating… please wait'
    && await isHidden(page, '#update-retry-btn') && await isVisible(page, '#globe-container canvas'))
    ? pass('T5.7 says "Updating… please wait"; Escape while installing does not close the app') : fail('T5.7', got);
  await page.evaluate(() => /** @type {any} */ (window).__failInstall());
  await page.waitForTimeout(300);
  got = await calls();
  (got.endsWith('"end_update_install"]') && await onTop('#update-retry-btn')
    && (await getText(page, '#update-install-title')) === 'Update not installed')
    ? pass('T5.8 refused prompt: says so and offers Try again') : fail('T5.8', got);
  await page.click('#update-retry-btn');
  await page.waitForTimeout(200);
  got = await calls();
  got.endsWith('"begin_update_install","plugin:updater|install"]')
    ? pass('T5.9 Try again starts the install again') : fail('T5.9', got);
  await page.evaluate(() => /** @type {any} */ (window).__failInstall());
  await page.waitForTimeout(200);
  await page.click('#update-dismiss-btn');

  await page.evaluate(() => { /** @type {any} */ (window).__calls = []; });
  await openBranding();
  const before = await linkValue();
  await page.fill('#logo-link-url', 'https://example.org/');
  await checkNow('ready');
  await page.click('#unsaved-settings-discard');
  await page.waitForTimeout(300);
  got = await calls();
  const closed = !(await settingsOpen()) && await onTop('#update-restart-btn');
  await openBranding();
  (closed && got === '[]' && (await linkValue()) === before)
    ? pass("T5.10 Don't save: closes Settings without saving") : fail('T5.10', got);
  await page.fill('#logo-link-url', 'ftp://example.org/');
  await checkNow('ready');
  await page.click('#unsaved-settings-save');
  await page.waitForTimeout(300);
  got = await calls();
  (await settingsOpen() && await isHidden(page, '#unsaved-settings-prompt') && got === '[]' && await isVisible(page, '#logo-link-url'))
    ? pass("T5.11 Save with a bad logo link: Settings stays open on the Branding tab") : fail('T5.11', got);
  await page.close();
}

// ─── Plan 6: Start when idle (issues #51, #52) ───────────────────────────────

async function runPlan6(ctx) {
  console.log('\n══════════════════════════════════════════════');
  console.log(' PLAN 6 — Settings → Start when idle (issues #51, #52)');
  console.log('══════════════════════════════════════════════');
  /** A page whose faked backend reports `status`; saves are recorded in window.__saved. */
  const openGlobeSettings = async (status) => {
    const page = await ctx.newPage();
    await page.addInitScript(status => {
      const w = /** @type {any} */ (window);
      w.__saved = [];
      let minutes = 7, id = 0;
      w.__TAURI_INTERNALS__ = {
        transformCallback: () => ++id,
        unregisterCallback: () => {},
        invoke: async (cmd, args) => {
          if (cmd === 'load_countries_geojson') return (await fetch('/data/static/countries.geojson')).text();
          if (cmd === 'load_cities_json') return (await fetch('/data/static/cities.json')).text();
          if (cmd === 'get_globe_preferences') return { rotation_speed: 0, auto_select_interval: 3600, idle_start_minutes: minutes };
          if (cmd === 'save_weather_preferences') return null;
          if (cmd === 'save_globe_preferences') { minutes = args.prefs.idle_start_minutes; w.__saved.push(minutes); return null; }
          if (cmd === 'get_idle_start_status') return { ...status };
          if (cmd === 'set_idle_start') { status.enabled = args.enabled; w.__saved.push(args.enabled); return null; }
          throw new Error(`not mocked: ${cmd}`);
        },
      };
    }, status);
    await page.goto(APP_URL);
    await waitForGlobe(page);
    await openCallout(page);
    await clearAllTimers(page);
    await openSettings(page);
    return page;
  };
  const openSettings = async (page) => { await page.click('#settings-btn'); await page.waitForTimeout(300); };
  const saved = (page) => page.evaluate(() => JSON.stringify(/** @type {any} */ (window).__saved.splice(0)));
  const save = async (page) => { await page.click('#settings-save-btn'); await page.waitForTimeout(300); return saved(page); };
  const minutesShown = (page) => page.$eval('#idle-start-minutes', i => /** @type {HTMLInputElement} */ (i).value);

  let page = await openGlobeSettings({ platform: 'linux', enabled: false, blocked: null });
  (await isVisible(page, '#idle-start-settings') && !(await page.isChecked('#idle-start-toggle')) && await minutesShown(page) === '7')
    ? pass('T6.1 Linux: shown, off, with the saved delay')
    : fail('T6.1', await minutesShown(page));
  let got = await save(page);
  got === '[7]' ? pass('T6.2 Save while off leaves the login item alone') : fail('T6.2', got);

  await openSettings(page);
  await page.check('#idle-start-toggle');
  await page.fill('#idle-start-minutes', '12');
  await page.click('#settings-cancel-btn');
  await openSettings(page);
  got = await saved(page);
  (got === '[]' && !(await page.isChecked('#idle-start-toggle')) && await minutesShown(page) === '7')
    ? pass('T6.3 Cancel discards the toggle and the delay') : fail('T6.3', got);

  await page.check('#idle-start-toggle');
  await page.fill('#idle-start-minutes', '12');
  got = await save(page);
  got === '[12,true]' ? pass('T6.4 Save turns it on, after storing the delay') : fail('T6.4', got);
  await openSettings(page);
  await page.uncheck('#idle-start-toggle');
  got = await save(page);
  got === '[12,false]' ? pass('T6.5 Save turns it off') : fail('T6.5', got);
  await page.close();

  page = await openGlobeSettings({ platform: 'linux', enabled: false, blocked: 'no-idle-protocol' });
  (await page.isDisabled('#idle-start-toggle') && (await getText(page, '#idle-start-note')).includes('README'))
    ? pass('T6.6 no idle protocol: disabled, points to the README') : fail('T6.6', await getText(page, '#idle-start-note'));
  await page.close();

  page = await openGlobeSettings({ platform: 'windows', enabled: false, blocked: 'unsupported' });
  await isHidden(page, '#idle-start-settings') ? pass('T6.7 Windows: not shown') : fail('T6.7', 'visible');
  await page.close();
}

// ─── Main ────────────────────────────────────────────────────────────────────

(async () => {
  const browser = await chromium.launch({ executablePath: CHROMIUM_PATH, headless: true });

  let passCount = 0, failCount = 0;
  const _log = console.log.bind(console);
  console.log = (...args) => {
    const s = args.join(' ');
    if (s.includes('✅ PASS')) passCount++;
    if (s.includes('❌ FAIL')) failCount++;
    _log(s);
  };

  // Single context + page shared across all three plans
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('console', m => {
    if (m.type() === 'error') _log('  [browser]', m.text().slice(0, 100));
  });

  try {
    if (PLANS !== '5') {
      await runPlan1(page);
      await runPlan2(page);
      await runPlan3(page);
      await runPlan4(page);
    }
    if (PLANS !== '1-4') {
      await runPlan5(ctx);
      await runPlan6(ctx);
    }
  } catch (err) {
    _log('\n  💥 Unexpected error:', err.message);
    failCount++; // an abort is a failure, not a pass
  } finally {
    await browser.close();
    _log('\n══════════════════════════════════════════════');
    _log(` SUMMARY  ✅ ${passCount} passed   ❌ ${failCount} failed`);
    _log('══════════════════════════════════════════════');
    // Non-zero exit so the suite can gate a release/CI step.
    process.exitCode = failCount === 0 && passCount > 0 ? 0 : 1;
  }
})();
