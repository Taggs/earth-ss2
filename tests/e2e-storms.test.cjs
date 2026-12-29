// @ts-check
/**
 * Tropical storm markers (issue #32), end to end with a faked Tauri backend: no live calls.
 * Needs `npm run vite` on port 1420; CHROMIUM_PATH picks the browser, as in e2e.test.cjs.
 * SHOTS=dir saves screenshots.
 */
const { chromium } = require('@playwright/test');
const APP_URL = process.env.APP_URL || 'http://localhost:1420';

let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`  ${cond ? '✅ PASS' : '❌ FAIL'}  ${name} ${cond ? '' : extra}`); if (!cond) failed++; };
const storm = (id, name, alert, lat, lon) => ({ id, name, alert, lat, lon,
  severity: 'Tropical Storm (maximum wind speed of 120 km/h)', position_time: '2026-12-25T06:00:00' });
const STORMS = [storm(1, 'ZITA-26', 'Green', -15.3, -148.9), storm(2, 'AAA-26', 'Orange', 20, -150), storm(3, 'BBB-26', 'Red', 5, -165)];

/** `mode`: online, offline (only a stale cache) or off (disabled in Settings). */
async function open(browser, mode) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(({ mode, storms }) => {
    const w = /** @type {any} */ (window);
    w.__calls = [];
    const file = p => fetch(p).then(r => r.text());
    const prefs = { rotation_speed: 0, rotation_speed_rad_s: 0, auto_select_interval: 3600, ticker_enabled: false,
      auto_update_check: false, storms_enabled: mode !== 'off' };
    const report = { fetched_at: Math.floor(Date.now() / 1000) - (mode === 'offline' ? 4 * 3600 : 0), storms };
    const api = {
      load_countries_geojson: () => file('/data/static/countries.geojson'),
      load_countries_meta: () => file('/data/static/countries-meta.json'),
      load_cities_json: () => file('/data/static/cities.json'),
      get_weather_preferences: () => ({ api_url: '', api_key: '', news_api_key: '' }),
      save_weather_preferences: () => null,
      get_globe_preferences: () => ({ ...prefs }),
      save_globe_preferences: a => { Object.assign(prefs, a.prefs); },
      get_storms_cache: a => (mode === 'offline' && a.maxAgeSecs >= 4 * 3600 ? report : null),
      fetch_storms: () => { if (mode === 'offline') throw new Error('offline'); return report; },
    };
    w.__TAURI_INTERNALS__ = {
      transformCallback: () => 0, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      invoke: async (cmd, args) => {
        w.__calls.push({ cmd, args });
        if (!(cmd in api)) throw new Error(`not faked: ${cmd}`);
        return api[cmd](args);
      },
    };
  }, { mode, storms: STORMS });
  await page.goto(APP_URL);
  await page.waitForFunction(() => /** @type {any} */ (window).__globe?.cityLabelMeshes?.length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  return page;
}

/** Face a place from `dist`; return each storm's screen position and distance from its true place in km. */
const look = (page, lat, lon, dist) => page.evaluate(async a => {
  const g = /** @type {any} */ (window).__globe;
  g.pauseRotation();
  g.camera.position.copy(g.latLonToVector3(a.lat, a.lon, a.dist).applyEuler(g.globe.rotation));
  g.camera.lookAt(0, 0, 0);
  await new Promise(r => setTimeout(r, 400));
  g.globe.updateMatrixWorld(true);
  return g.stormsGroup.children.map(m => {
    const s = m.userData.storm, at = m.getWorldPosition(m.position.clone());
    const truth = g.globe.localToWorld(g.latLonToVector3(s.lat, s.lon, 1));
    const p = at.clone().project(g.camera);
    return { name: s.name, km: at.angleTo(truth) * 6371, x: (p.x + 1) / 2 * innerWidth, y: (1 - p.y) / 2 * innerHeight };
  });
}, { lat, lon, dist });
const count = (page, cmd) => page.evaluate(c => window['__calls'].filter(x => x.cmd === c).length, cmd);
const markers = page => page.evaluate(() => window['__globe'].stormsGroup.children.length);

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const [page, offline, off] = await Promise.all(['online', 'offline', 'off'].map(m => open(browser, m)));
    const shot = async name => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

    let at = await look(page, 3, -155, 3);
    ok('one marker per storm, each within 50 km of its place', at.length === 3 && at.every(s => s.km < 50), JSON.stringify(at));
    ok('one request', await count(page, 'fetch_storms') === 1);
    await shot('storms-far');

    at = await look(page, -15.3, -148.9, 1.6);
    await shot('storms-near');
    await page.mouse.click(at[0].x, at[0].y);
    await page.waitForTimeout(300);
    const text = await page.$eval('#callout-container', e => /** @type {HTMLElement} */ (e).innerText);
    ok('click shows name, alert, wind, time and the source line',
      ['Zita', 'Green', '120 km/h', '25 Dec, 06:00 UTC', 'Indicative only'].every(t => text.includes(t)), text);
    ok('storm callout has no tab bar', await page.$eval('.tab-menu', e => e.classList.contains('hidden')));
    await shot('storms-callout');

    await look(page, 15, 30, 3);
    ok('a storm behind the globe cannot be clicked', await page.evaluate(() => {
      const g = window['__globe'];
      for (let x = 0; x < innerWidth; x += 8) for (let y = 0; y < innerHeight; y += 8) if (g.getStormAtPoint(x, y)) return false;
      return true;
    }));

    await page.click('#settings-btn');
    await page.click('#settings-tab-weather');
    ok('Settings toggle is there and on', await page.isChecked('#storms-toggle'));
    await page.uncheck('#storms-toggle');
    await page.click('#settings-save-btn');
    await page.waitForTimeout(500);
    ok('turning it off removes the markers', await markers(page) === 0);

    ok('offline: last known storms from a 4-hour-old cache', await markers(offline) === 3 && await count(offline, 'fetch_storms') === 1);
    ok('off: no markers and no requests', await markers(off) === 0 && await count(off, 'fetch_storms') === 0 && await count(off, 'get_storms_cache') === 0);
  } catch (e) {
    ok('suite ran to the end', false, String(e));
  } finally {
    await browser.close();
  }
  console.log(failed ? `\n${failed} failed` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
