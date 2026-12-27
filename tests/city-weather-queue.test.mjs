// Unit tests for the city weather request queue (src/cityWeatherQueue.ts, issue #20).
// Run with: node tests/city-weather-queue.test.mjs
import {
  createCityWeatherQueue,
  cityWeatherKey,
  RATE_WINDOW_MS,
  FAILURE_BACKOFF_MS,
  FAILURE_PAUSE_MS,
  MAX_CONSECUTIVE_FAILURES,
} from '../src/cityWeatherQueue.ts';

let passed = 0;
let failed = 0;
function assert(name, cond) {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; }
  else { console.log(`  ❌ FAIL  ${name}`); failed++; }
}

const city = (name) => ({ name, iso2: 'FR', lat: 1, lon: 2 });
const cities = (prefix, n) => Array.from({ length: n }, (_, i) => city(`${prefix}${i}`));
const flush = () => new Promise((resolve) => setImmediate(resolve)); // drains all microtasks

/** A queue on a fake clock. Requests take `latency` ms, or wait for finish() when it is null. */
function harness({ latency = 100, ...options } = {}) {
  let time = 0;
  let nextId = 1;
  const timers = new Map();
  const h = {
    cache: new Map(), starts: [], results: [], lookups: 0, maxActive: 0, fail: false, pending: new Map(),
    names: () => h.starts.map((s) => s.name),
    timerCount: () => timers.size,
    finish(name) { h.pending.get(name)(); return flush(); },
    async advance(ms) {
      const end = time + ms;
      await flush();
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        time = due[1].at;
        due[1].callback();
        await flush();
      }
      time = end;
    },
  };
  const setTimer = (callback, ms) => { timers.set(nextId, { at: time + ms, callback }); return nextId++; };
  h.queue = createCityWeatherQueue({
    getCached: async (list) => {
      h.lookups++;
      const hits = new Map();
      for (const c of list) {
        const key = cityWeatherKey(c);
        if (h.cache.has(key)) hits.set(key, h.cache.get(key));
      }
      if (h.lookupGate) await h.lookupGate;
      return hits;
    },
    fetch: (c) => new Promise((resolve, reject) => {
      h.starts.push({ name: c.name, at: time });
      h.pending.set(c.name, () => {
        h.pending.delete(c.name);
        if (h.fail === 'null') return resolve(null);
        if (h.fail) return reject(new Error('offline'));
        h.cache.set(cityWeatherKey(c), `weather ${c.name}`);
        resolve(`weather ${c.name}`);
      });
      h.maxActive = Math.max(h.maxActive, h.pending.size);
      if (latency !== null) setTimer(h.pending.get(c.name), latency);
    }),
    onResult: (c, data) => h.results.push([c.name, data]),
    now: () => time,
    setTimer,
    clearTimer: (id) => timers.delete(id),
    ...options,
  });
  return h;
}

/** The most starts in any window of RATE_WINDOW_MS (one beginning at each start). */
const busiestWindow = (starts) => Math.max(...starts.map(
  ({ at }) => starts.filter((s) => s.at >= at && s.at < at + RATE_WINDOW_MS).length,
));

console.log('\nrate limit');
{
  const h = harness();
  for (let i = 0; i < 600; i++) { // 5 minutes of panning: new cities every 500 ms
    h.queue.setVisible(cities(`pan${i}-`, 20));
    await h.advance(500);
  }
  assert('continuous panning: never more than 30 starts in any 60 s', busiestWindow(h.starts) === 30);
  assert('continuous panning: the budget is used (150 starts in 5 min)', h.starts.filter((s) => s.at < 5 * RATE_WINDOW_MS).length === 150);
  assert('never more than 3 requests at once', h.maxActive === 3);
}
{
  const h = harness();
  h.queue.setVisible(cities('c', 70));
  await h.advance(RATE_WINDOW_MS - 1);
  assert('a still globe: 30 in the first minute', h.starts.length === 30);
  await h.advance(2 * RATE_WINDOW_MS);
  assert('a still globe: the rest follow without another setVisible', h.starts.length === 70 && h.results.length === 70);
  assert('fetched in priority order', h.names().join() === cities('c', 70).map((c) => c.name).join());
  assert('no timer left when idle', h.timerCount() === 0);
}

console.log('\ncache and duplicates');
{
  const h = harness();
  const list = cities('c', 10);
  for (const c of list) h.cache.set(cityWeatherKey(c), 'cached');
  h.queue.setVisible([...list, city('miss')]);
  await h.advance(1000);
  assert('cache hits cost no calls, only the miss is fetched', h.names().join() === 'miss');
  assert('every city got a result', h.results.length === 11);
  assert('one cache lookup for the whole set', h.lookups === 1);
}
{
  const h = harness({ latency: null });
  h.queue.setVisible([city('a'), city('a'), city('b')]);
  await flush();
  h.queue.setVisible([city('b'), city('a')]);
  await flush();
  assert('no second call while one is in flight', h.names().join() === 'a,b');
  await h.finish('a');
  await h.finish('b');
  h.queue.setVisible([city('a'), city('b')]);
  await flush();
  assert('no call after the result is cached', h.starts.length === 2);
}
{
  const h = harness({ latency: null });
  h.queue.setVisible([city('a')]);
  await flush();
  let open;
  h.lookupGate = new Promise((resolve) => { open = resolve; });
  h.queue.setVisible([city('a')]); // reads the cache before the result is in it
  await flush();
  await h.finish('a');
  open();
  await flush();
  assert('a result that lands during a cache lookup is not fetched again', h.starts.length === 1);
}

console.log('\nout of view');
{
  const h = harness({ latency: null });
  h.queue.setVisible(cities('old', 10));
  await flush();
  h.queue.setVisible([city('new')]);
  await flush();
  for (const name of ['old0', 'old1', 'old2']) await h.finish(name);
  await h.finish('new');
  assert('queued cities that left the view are never fetched', h.names().join() === 'old0,old1,old2,new');
  assert('in-flight results for them are not delivered', h.results.map((r) => r[0]).join() === 'new');
  h.queue.setVisible([city('old1')]);
  await flush();
  assert('but they are cached for when the city returns', h.starts.length === 4 && h.results.at(-1)[0] === 'old1');
}
{
  const h = harness();
  h.queue.setVisible(cities('c', 40));
  await h.advance(10_000);
  assert('a timer waits for the budget', h.timerCount() === 1);
  h.queue.setVisible([]);
  await h.advance(0);
  assert('an empty set cancels it', h.timerCount() === 0);
}

console.log('\nfailures');
for (const mode of ['reject', 'null']) {
  const h = harness();
  h.fail = mode;
  h.queue.setVisible([city('a')]);
  await h.advance(1000);
  assert(`failed (${mode}): no timer left`, h.timerCount() === 0);
  h.queue.setVisible([city('a')]);
  await h.advance(FAILURE_BACKOFF_MS - 2000);
  h.queue.setVisible([city('a')]);
  await h.advance(500);
  assert(`failed (${mode}): not retried within the back-off`, h.starts.length === 1);
  await h.advance(2000);
  h.fail = false;
  h.queue.setVisible([city('a')]);
  await h.advance(500);
  assert(`failed (${mode}): retried after it`, h.starts.length === 2 && h.results.length === 1);
}
{
  const h = harness();
  h.fail = true;
  h.queue.setVisible(cities('c', 30));
  await h.advance(10_000);
  const atPause = h.starts.length;
  assert('failures in a row stop the whole queue', atPause >= MAX_CONSECUTIVE_FAILURES && atPause < MAX_CONSECUTIVE_FAILURES + 3);
  assert('no timer while paused', h.timerCount() === 0);
  h.queue.setVisible(cities('d', 30));
  await h.advance(10_000);
  assert('new cities are not tried while paused', h.starts.length === atPause);
  h.fail = false;
  await h.advance(FAILURE_PAUSE_MS);
  h.queue.setVisible(cities('d', 5));
  await h.advance(1000);
  assert('requests resume after the pause', h.starts.length === atPause + 5);
}

console.log('\nclear()');
{
  const h = harness();
  h.queue.setVisible(cities('c', 40));
  await h.advance(10_000);
  h.queue.clear();
  assert('cancels the timer', h.timerCount() === 0);
  await h.advance(2 * RATE_WINDOW_MS);
  assert('cancels queued work', h.starts.length === 30);
}
{
  const h = harness({ latency: null });
  h.queue.setVisible(cities('c', 5));
  await flush();
  h.queue.clear();
  for (const name of ['c0', 'c1', 'c2']) await h.finish(name);
  assert('in-flight results are not delivered', h.results.length === 0 && h.starts.length === 3);
}
{
  const h = harness();
  h.queue.setVisible([city('a')]);
  h.queue.clear(); // the cache lookup is still running
  await h.advance(1000);
  assert('cancels a running cache lookup', h.starts.length === 0);
}
{
  const h = harness();
  h.queue.setVisible(cities('c', 30));
  await h.advance(10_000);
  h.queue.clear();
  h.queue.setVisible(cities('d', 5));
  await h.advance(10_000);
  assert('does not reset the per-minute budget', h.starts.length === 30);
}
{
  const h = harness();
  h.fail = true;
  h.queue.setVisible(cities('c', 10));
  await h.advance(10_000);
  const before = h.starts.length;
  h.queue.clear();
  h.fail = false;
  h.queue.setVisible([city('c0')]);
  await h.advance(1000);
  assert('forgets failures (for a corrected API key)', h.starts.length === before + 1);
}

console.log(`\n${passed} passed / ${failed} failed`);
process.exit(failed ? 1 : 0);
