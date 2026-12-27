// Weather requests for the cities visible on the zoomed-in globe (issue #20).
// Pure logic: no DOM or Tauri imports, clock and timers are injectable.
// Tested by tests/city-weather-queue.test.mjs.
//
// OpenWeatherMap's free tier allows 60 calls/min, shared with the callout's weather and
// forecast and the 16 cloud tiles, so this queue may start at most 30 per rolling minute.

export interface WeatherCity {
  name: string;
  iso2: string;
  lat: number;
  lon: number;
}

/** Same key as the Rust weather cache: "{city},{ISO2}". */
export function cityWeatherKey(city: { name: string; iso2: string }): string {
  return `${city.name},${city.iso2}`;
}

export const RATE_WINDOW_MS = 60_000;
/** A city whose request failed is not asked for again for this long. */
export const FAILURE_BACKOFF_MS = 10 * 60_000;
/** This many failures in a row means a bad key or no network rather than a bad city... */
export const MAX_CONSECUTIVE_FAILURES = 5;
/** ...so all requests stop for this long. */
export const FAILURE_PAUSE_MS = 2 * 60_000;

export interface CityWeatherQueueOptions<T> {
  /** Fresh cached results by `cityWeatherKey`; cities that are missing get fetched. */
  getCached: (cities: WeatherCity[]) => Promise<Map<string, T>>;
  /**
   * One API request. Must store its result where `getCached` finds it: that is how a result
   * for a city that has left the view is kept. null or a rejection counts as a failure.
   */
  fetch: (city: WeatherCity) => Promise<T | null>;
  /** Called only for cities in the current visible set; repeated for each `setVisible`. */
  onResult: (city: WeatherCity, data: T) => void;
  /** Milliseconds; should be monotonic. */
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: any) => void;
  maxPerMinute?: number;
  concurrency?: number;
}

export interface CityWeatherQueue {
  /** Replace the visible set (highest priority first). Queued work for other cities is dropped. */
  setVisible(cities: WeatherCity[]): void;
  /**
   * Empty the visible set, cancel queued work and forget past failures. Requests already in
   * flight finish silently. The per-minute budget is kept.
   */
  clear(): void;
}

export function createCityWeatherQueue<T>(options: CityWeatherQueueOptions<T>): CityWeatherQueue {
  const {
    getCached,
    fetch,
    onResult,
    now = () => performance.now(),
    setTimer = (callback, ms) => setTimeout(callback, ms),
    clearTimer = (handle) => clearTimeout(handle),
    maxPerMinute = 30,
    concurrency = 3,
  } = options;

  let visible = new Map<string, WeatherCity>();
  let queue: string[] = [];
  const inFlight = new Set<string>();
  /** Start times within the last RATE_WINDOW_MS, oldest first. */
  let starts: number[] = [];
  let timer: { handle: unknown } | null = null;

  /** Only the newest cache lookup may fill the queue. */
  let lookupSeq = 0;
  let pendingLookups = 0;
  /** Results that arrived during a cache lookup, which may have read the cache too early to see them. */
  const arrivedDuringLookup = new Map<string, T>();

  const retryAt = new Map<string, number>();
  let consecutiveFailures = 0;
  let pausedUntil = -Infinity;
  /** Bumped by clear(), so a request from before it can't count as a failure after it. */
  let epoch = 0;

  function stopTimer(): void {
    if (timer) clearTimer(timer.handle);
    timer = null;
  }

  function pump(): void {
    stopTimer();
    while (queue.length > 0 && inFlight.size < concurrency) {
      const t = now();
      starts = starts.filter((s) => t - s < RATE_WINDOW_MS);
      if (starts.length >= maxPerMinute) {
        if (starts.length > 0) {
          const wait = Math.max(1, Math.ceil(starts[0] + RATE_WINDOW_MS - t));
          timer = { handle: setTimer(() => { timer = null; pump(); }, wait) };
        }
        return;
      }
      const key = queue.shift()!;
      starts.push(t);
      inFlight.add(key);
      void run(key, visible.get(key)!);
    }
  }

  async function run(key: string, city: WeatherCity): Promise<void> {
    const startedIn = epoch;
    let data: T | null = null;
    try {
      data = await fetch(city);
    } catch {
      // Same as null: a failure.
    }
    inFlight.delete(key);

    if (data !== null) {
      consecutiveFailures = 0;
      retryAt.delete(key);
      if (pendingLookups > 0) arrivedDuringLookup.set(key, data);
      deliver(key, data);
    } else if (startedIn === epoch) {
      retryAt.set(key, now() + FAILURE_BACKOFF_MS);
      if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        pausedUntil = now() + FAILURE_PAUSE_MS;
        queue = []; // refilled by the first setVisible after the pause
      }
    }
    pump();
  }

  function deliver(key: string, data: T): void {
    const city = visible.get(key);
    if (!city) return;
    try {
      onResult(city, data);
    } catch (error) {
      console.error(`City weather callback failed for ${key}:`, error);
    }
  }

  async function lookUp(cities: WeatherCity[], seq: number): Promise<void> {
    pendingLookups++;
    let cached = new Map<string, T>();
    try {
      cached = await getCached(cities);
    } catch {
      // Unreadable cache: every city is a miss.
    }
    pendingLookups--;

    if (seq === lookupSeq) {
      const t = now();
      const misses: string[] = [];
      for (const city of cities) {
        const key = cityWeatherKey(city);
        const data = arrivedDuringLookup.get(key) ?? cached.get(key);
        if (data !== undefined) deliver(key, data);
        else if (!inFlight.has(key) && !retryAt.has(key)) misses.push(key);
      }
      queue = t < pausedUntil ? [] : misses;
    }
    if (pendingLookups === 0) arrivedDuringLookup.clear();
    pump();
  }

  return {
    setVisible(cities) {
      visible = new Map();
      for (const city of cities) {
        const key = cityWeatherKey(city);
        if (!visible.has(key)) visible.set(key, city);
      }
      queue = queue.filter((key) => visible.has(key));
      const t = now();
      for (const [key, at] of retryAt) if (at <= t) retryAt.delete(key);

      const seq = ++lookupSeq;
      if (visible.size > 0) void lookUp([...visible.values()], seq);
      else stopTimer();
    },

    clear() {
      epoch++;
      lookupSeq++;
      visible = new Map();
      queue = [];
      retryAt.clear();
      consecutiveFailures = 0;
      pausedUntil = -Infinity;
      stopTimer();
    },
  };
}
