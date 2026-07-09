// Unit tests for the pure solar-position math in src/sun.mjs (issue #4).
// Plain node, no framework:  node tests/sun.test.cjs
//
// subsolarPoint(date) must be a PURE function of its Date argument, so every
// case below uses a FIXED UTC timestamp. It returns { lat, lon } in degrees:
//   lat = solar declination (subsolar latitude), lon = subsolar longitude.
//
// ---------------------------------------------------------------------------
// EXTERNAL REFERENCE VALUES (independent of this implementation).
// These are physical/astronomical constants and widely-published figures, not
// numbers read back from src/sun.mjs:
//
//  * Obliquity of the ecliptic epsilon ~ 23.44 deg. The subsolar latitude
//    (declination) therefore reaches +23.44 at the June solstice and -23.44 at
//    the December solstice, and passes through 0 at the equinoxes. (IAU value.)
//
//  * Equation of time (apparent solar time minus mean/clock time), from
//    published EoT tables (e.g. NOAA ESRL solar calculator, timeanddate.com):
//       - early November peak:  EoT ~ +16.4 minutes  (sundial AHEAD of clock)
//       - mid-February trough:  EoT ~ -14.2 minutes  (sundial BEHIND clock)
//    A positive EoT means the real sun crosses the Greenwich meridian BEFORE
//    12:00 UTC, so at 12:00 UTC the subsolar point has already moved WEST of
//    Greenwich -> subsolar longitude is NEGATIVE. Conversion: 1 min = 0.25 deg,
//    and subsolar_lon(12:00 UTC) ~ -EoT (in degrees).
//    Expected: 2026-11-03 12:00Z -> lon ~ -4.1 deg ; 2026-02-11 12:00Z -> +3.55 deg.
//    A version with the EoT sign FLIPPED yields lon of the wrong sign on these
//    two dates -> the sign tests below would fail. This is the classic bug.
//
//  * Cross-checked spot values against timeanddate.com "Day and Night World Map"
//    / NOAA solar calculator: at ~12:00 UTC near an equinox the subsolar point
//    sits within a couple of degrees of (0 lat, 0 lon), and subsolar longitude
//    regresses 15 deg per hour of UTC (Earth turns 360 deg / 24 h).
// ---------------------------------------------------------------------------

(async () => {
  const { subsolarPoint } = await import('../src/sun.mjs');

  let passed = 0, failed = 0;
  const pass = (n) => { console.log(`  PASS  ${n}`); passed++; };
  const fail = (n, extra) => { console.log(`  FAIL  ${n}${extra ? `  (${extra})` : ''}`); failed++; };
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const check = (cond, name, extra) => cond ? pass(name) : fail(name, extra);

  // Longitude difference respecting the +/-180 wrap (shortest signed arc a->b).
  const lonDelta = (a, b) => { let d = b - a; d = ((d + 180) % 360 + 360) % 360 - 180; return d; };

  // --- Declination at solstices / equinoxes -------------------------------
  // Tolerance rationale: this is a low-precision algorithm (sub-degree by
  // design). At the solstices declination is at a stationary extremum, so
  // sampling at 12:00Z rather than the exact solstice instant costs almost
  // nothing -> tight 0.3 deg tolerance vs the |23.44| reference.
  // At the equinoxes declination sweeps ~0.4 deg/day and 12:00Z may be up to
  // ~half a day from the true crossing, so allow 1.0 deg around 0.
  console.log('\nDeclination (subsolar latitude) vs obliquity 23.44 / equinox 0');
  {
    let s = subsolarPoint(new Date('2026-06-21T12:00:00Z'));
    check(near(s.lat, 23.44, 0.3), 'June solstice declination ~ +23.44', `lat=${s.lat.toFixed(3)}`);
    check(s.lat > 0, 'June solstice is NORTHERN (lat > 0)', `lat=${s.lat.toFixed(3)}`);

    s = subsolarPoint(new Date('2026-12-21T12:00:00Z'));
    check(near(s.lat, -23.44, 0.3), 'December solstice declination ~ -23.44', `lat=${s.lat.toFixed(3)}`);
    check(s.lat < 0, 'December solstice is SOUTHERN (lat < 0)', `lat=${s.lat.toFixed(3)}`);

    s = subsolarPoint(new Date('2026-03-20T12:00:00Z'));
    check(near(s.lat, 0, 1.0), 'March equinox declination ~ 0', `lat=${s.lat.toFixed(3)}`);

    s = subsolarPoint(new Date('2026-09-23T12:00:00Z'));
    check(near(s.lat, 0, 1.0), 'September equinox declination ~ 0', `lat=${s.lat.toFixed(3)}`);
  }

  // --- Subsolar longitude near noon UTC and 15 deg/hour regression --------
  // At the April equinox-adjacent date EoT is small, so lon ~ 0 at 12:00Z.
  // Longitude must regress (go more negative / westward) 15 deg per UTC hour.
  console.log('\nSubsolar longitude: ~0 at noon UTC, regresses -15 deg/hour');
  {
    const t12 = subsolarPoint(new Date('2026-04-16T12:00:00Z'));
    check(Math.abs(t12.lon) < 4, 'subsolar lon within 4 deg of Greenwich at 12:00Z', `lon=${t12.lon.toFixed(3)}`);

    // Sweep several hours and confirm each step is ~ -15 deg (wrap-aware).
    let okStep = true, detail = [];
    let prev = subsolarPoint(new Date('2026-04-16T00:00:00Z')).lon;
    for (let h = 1; h <= 23; h++) {
      const hh = String(h).padStart(2, '0');
      const cur = subsolarPoint(new Date(`2026-04-16T${hh}:00:00Z`)).lon;
      const d = lonDelta(prev, cur);
      if (!near(d, -15, 0.6)) { okStep = false; detail.push(`${hh}h:${d.toFixed(2)}`); }
      prev = cur;
    }
    check(okStep, 'each UTC hour regresses lon by ~ -15 deg (all 23 steps)', detail.join(' '));

    // Explicit antimeridian wrap: 00:00Z sits near +180; the step from 23:00Z
    // of the previous instant to 00:00Z must still read as ~ -15 deg once the
    // +/-180 wrap is applied (i.e. it must NOT show up as a ~+345 jump).
    const t2330 = subsolarPoint(new Date('2026-04-16T23:30:00Z')).lon;
    const t0030 = subsolarPoint(new Date('2026-04-17T00:30:00Z')).lon;
    check(near(lonDelta(t2330, t0030), -15, 0.6),
      'longitude regression is continuous across the +/-180 antimeridian',
      `23:30=${t2330.toFixed(2)} 00:30=${t0030.toFixed(2)} d=${lonDelta(t2330, t0030).toFixed(2)}`);

    // All outputs must stay inside the canonical [-180, 180] range.
    let inRange = true;
    for (let h = 0; h < 24; h++) {
      const hh = String(h).padStart(2, '0');
      const l = subsolarPoint(new Date(`2026-04-16T${hh}:00:00Z`)).lon;
      if (l < -180.0001 || l > 180.0001) inRange = false;
    }
    check(inRange, 'subsolar lon always within [-180, 180]');
  }

  // --- Equation of time: magnitude AND SIGN (catches the flipped-EoT bug) --
  // Reference EoT: +16.4 min early Nov, -14.2 min mid Feb (published tables).
  // subsolar_lon(12:00Z) ~ -EoT_deg = -(EoT_min * 0.25).
  //   Nov 3  -> expect lon ~ -4.1 deg  (must be NEGATIVE)
  //   Feb 11 -> expect lon ~ +3.55 deg (must be POSITIVE)
  // Tolerance 1.0 deg (~4 min) absorbs the exact-extreme-date drift year to year.
  console.log('\nEquation of time sign + magnitude (flipped-EoT regression guard)');
  {
    const nov = subsolarPoint(new Date('2026-11-03T12:00:00Z'));
    check(nov.lon < 0, 'early-Nov subsolar lon is NEGATIVE (EoT sign correct)', `lon=${nov.lon.toFixed(3)}`);
    check(near(nov.lon, -4.1, 1.0), 'early-Nov subsolar lon ~ -4.1 deg (EoT ~ +16.4 min)', `lon=${nov.lon.toFixed(3)}`);

    const feb = subsolarPoint(new Date('2026-02-11T12:00:00Z'));
    check(feb.lon > 0, 'mid-Feb subsolar lon is POSITIVE (EoT sign correct)', `lon=${feb.lon.toFixed(3)}`);
    check(near(feb.lon, 3.55, 1.0), 'mid-Feb subsolar lon ~ +3.55 deg (EoT ~ -14.2 min)', `lon=${feb.lon.toFixed(3)}`);

    // The two extremes must have OPPOSITE sign — a flipped EoT would keep the
    // sign structure but move both the wrong way; the absolute checks above
    // are what actually pin the sign. Belt-and-braces:
    check(Math.sign(nov.lon) !== Math.sign(feb.lon), 'Nov and Feb EoT offsets have opposite sign');
  }

  // --- Purity: same input -> identical output; no system-clock read --------
  console.log('\nPurity (deterministic, does not read the system clock)');
  {
    const d = new Date('2026-07-09T09:00:00Z');
    const a = subsolarPoint(d);
    const b = subsolarPoint(d);
    check(a.lat === b.lat && a.lon === b.lon, 'two calls with the same Date return identical results',
      `a=${JSON.stringify(a)} b=${JSON.stringify(b)}`);

    // Prove it does not consult Date.now(): sabotage the system clock and the
    // result for a fixed Date argument must be unchanged.
    const realNow = Date.now;
    const fixed = subsolarPoint(new Date('2026-05-01T06:00:00Z'));
    let sabotaged;
    try {
      Date.now = () => { throw new Error('subsolarPoint must not call Date.now()'); };
      sabotaged = subsolarPoint(new Date('2026-05-01T06:00:00Z'));
    } finally {
      Date.now = realNow;
    }
    check(sabotaged && fixed.lat === sabotaged.lat && fixed.lon === sabotaged.lon,
      'result independent of Date.now() (does not read the system clock)');
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
