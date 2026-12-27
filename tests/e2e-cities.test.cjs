// @ts-check
/**
 * Zoomed-in city detail (issue #20), end to end with a faked Tauri backend: no live calls.
 * Needs `npm run vite` on port 1420; CHROMIUM_PATH picks the browser, as in e2e.test.cjs.
 */
const { chromium } = require('@playwright/test');
const APP_URL = process.env.APP_URL || 'http://localhost:1420';

let failed = 0;
const ok = (name, cond, extra = '') => { console.log(`  ${cond ? '✅ PASS' : '❌ FAIL'}  ${name} ${cond ? '' : extra}`); if (!cond) failed++; };

async function open(browser, apiKey) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(key => {
    const w = /** @type {any} */ (window);
    w.__calls = [];
    const file = p => fetch(p).then(r => r.text());
    const prefs = { rotation_speed: 0, rotation_speed_rad_s: 0, auto_select_interval: 3600, temperature_unit: 'C', clouds_enabled: false,
      ticker_enabled: false, auto_update_check: false };
    const api = {
      load_countries_geojson: () => file('/data/static/countries.geojson'),
      load_countries_meta: () => file('/data/static/countries-meta.json'),
      load_cities_json: () => file('/data/static/cities.json'),
      load_extended_cities_json: () => file('/data/static/cities-extended.json'),
      get_weather_preferences: () => ({ api_url: '', api_key: key, news_api_key: '' }),
      save_weather_preferences: () => null,
      get_globe_preferences: () => ({ ...prefs }),
      save_globe_preferences: a => { Object.assign(prefs, a.prefs); },
      get_weather_cache_batch: () => ({}),
      update_weather_cache: () => null,
      fetch_weather: () => ({ temp: 68, temp_unit: 'F', conditions: 'Rain', icon: '10d', last_updated: new Date().toISOString() }),
    };
    w.__TAURI_INTERNALS__ = {
      transformCallback: () => 0, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      invoke: async (cmd, args) => {
        w.__calls.push({ cmd, args });
        if (!(cmd in api)) throw new Error(`not faked: ${cmd}`);
        return api[cmd](args);
      },
    };
  }, apiKey);
  await page.goto(APP_URL);
  await page.waitForFunction(() => /** @type {any} */ (window).__globe?.cityLabelMeshes?.length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(1000);
  return page;
}

/** Look straight at a place from `dist`, then report what the city layer shows. */
const look = (page, lat, lon, dist, wait = 400) => page.evaluate(async a => {
  const g = /** @type {any} */ (window).__globe;
  g.pauseRotation();
  g.camera.position.copy(g.latLonToVector3(a.lat, a.lon, a.dist).applyEuler(g.globe.rotation));
  g.camera.lookAt(0, 0, 0);
  await new Promise(r => setTimeout(r, a.wait));
  const shown = pool => pool.filter(p => p.mesh.visible);
  const labels = shown(g.cityLayer.labels), badges = shown(g.cityLayer.badges);
  // How far each badge is from its own city on screen, in label heights: must be constant.
  const gaps = badges.map(b => b.mesh.position.distanceTo(b.owner.dir.clone().multiplyScalar(1.015)) / (0.0625 * b.mesh.scale.x));
  return {
    labels: labels.length, badges: badges.length, visible: g.getVisibleCities().length, content: badges[0]?.content,
    gapMin: Math.min(...gaps), gapMax: Math.max(...gaps),
    weatherCalls: window['__calls'].filter(c => c.cmd === 'fetch_weather').map(c => `${c.args.cityName},${c.args.iso2}`),
    coords: window['__calls'].filter(c => c.cmd === 'fetch_weather').every(c => typeof c.args.lat === 'number' && typeof c.args.lon === 'number'),
    extraLoads: window['__calls'].filter(c => c.cmd === 'load_extended_cities_json').length,
  };
}, { lat, lon, dist, wait });

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const [page, noKey] = await Promise.all([open(browser, 'test-key'), open(browser, '')]);

    let s = await look(page, 48, 8, 3);
    ok('default zoom: no extra cities, not even loaded', s.labels === 0 && s.badges === 0 && s.extraLoads === 0, JSON.stringify(s));
    ok('default zoom: no weather requests', s.weatherCalls.length === 0);

    s = await look(page, 48, 8, 1.5, 6000);
    ok('zoomed in: extra cities appear', s.labels > 10 && s.extraLoads === 1, JSON.stringify(s));
    ok('badges fill in with the glyph and °C', s.badges > 5 && s.content === 'rain 20°', JSON.stringify(s));
    ok('badge sits just under its city', s.gapMin > 0.2 && s.gapMax < 0.35, `${s.gapMin}–${s.gapMax}`);
    ok('at most 30 requests in the first minute, none repeated, all by coordinates',
      s.weatherCalls.length <= 30 && new Set(s.weatherCalls).size === s.weatherCalls.length && s.coords, String(s.weatherCalls.length));

    s = await look(page, 48, 8, 1.2);
    ok('fully in: badges still attached', s.badges > 0 && s.gapMin > 0.2 && s.gapMax < 0.35, `${s.gapMin}–${s.gapMax}`);

    s = await look(page, 48, 8, 3);
    ok('zoomed back out: extra cities and badges gone', s.labels === 0 && s.badges === 0 && s.visible === 0, JSON.stringify(s));

    s = await look(noKey, 48, 8, 1.5, 2500);
    ok('no key: cities but no badges and no requests', s.labels > 10 && s.badges === 0 && s.weatherCalls.length === 0, JSON.stringify(s));
  } catch (e) {
    ok('suite ran to the end', false, String(e));
  } finally {
    await browser.close();
  }
  console.log(failed ? `\n${failed} failed` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
