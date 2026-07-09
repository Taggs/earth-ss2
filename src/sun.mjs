// src/sun.mjs
// Pure solar-position math. NO imports, no Date.now(), no DOM/Three.js deps —
// so it can be unit-tested with fixed timestamps via `await import('../src/sun.mjs')`.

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
  const eqTimeDeg = wrap180(L - alpha);

  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60
                 + date.getUTCSeconds() / 3600 + date.getUTCMilliseconds() / 3600000;

  // Sun overhead where local apparent solar time = 12h:
  //   LAST = UTC + lon/15 + eqTime = 12  ->  lon = -15*(UTC-12) - eqTimeDeg
  const lon = wrap180(-15 * (utcHours - 12) - eqTimeDeg);

  return { lat: decl, lon };
}
