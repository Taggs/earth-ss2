// Unit tests for the custom logo feature's pure logic (src/logoLogic.ts).
// Run with: node tests/logo.test.mjs
import {
  LOGO_CORNERS,
  LOGO_FADE_MS,
  pickInitialCorner,
  pickNextCorner,
  fitWithin,
  isRoughlySquare,
  normalizeLogoLink,
  DEFAULT_LOGO_LINK,
  dominantColor,
  DEFAULT_ACCENT_COLOR,
} from '../src/logoLogic.ts';
import fs from 'node:fs';
import { inflateSync } from 'node:zlib';

let passed = 0;
let failed = 0;
function assert(name, cond) {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; }
  else { console.log(`  ❌ FAIL  ${name}`); failed++; }
}
const eq = (name, actual, expected) =>
  assert(`${name} (got ${JSON.stringify(actual)})`, JSON.stringify(actual) === JSON.stringify(expected));

console.log('\ncorners — top-right is reserved for the callout');
{
  eq('exactly three corners', [...LOGO_CORNERS].sort(), ['bottom-left', 'bottom-right', 'top-left']);
  assert('top-right never used', !LOGO_CORNERS.includes('top-right'));
}

console.log('\npickInitialCorner — random across all three corners');
{
  eq('rand 0 → first', pickInitialCorner(() => 0), 'top-left');
  eq('rand 0.5 → middle', pickInitialCorner(() => 0.5), 'bottom-left');
  eq('rand 0.999 → last', pickInitialCorner(() => 0.999), 'bottom-right');
  eq('rand 1.0 (out of range) clamps', pickInitialCorner(() => 1), 'bottom-right');
  const seen = new Set(Array.from({ length: 300 }, () => pickInitialCorner()));
  eq('Math.random reaches every corner', [...seen].sort(), ['bottom-left', 'bottom-right', 'top-left']);
}

console.log('\npickNextCorner — always moves to a *different* corner');
{
  for (const current of LOGO_CORNERS) {
    let moved = true;
    const targets = new Set();
    for (let i = 0; i < 300; i++) {
      const next = pickNextCorner(current);
      if (next === current) moved = false;
      targets.add(next);
    }
    assert(`from ${current}: never stays put (300 draws)`, moved);
    eq(`from ${current}: reaches both other corners`, [...targets].sort(),
       LOGO_CORNERS.filter(c => c !== current).sort());
  }
  eq('rand 1.0 clamps to a valid corner', pickNextCorner('top-left', () => 1), 'bottom-right');
}

console.log('\nfitWithin — shrink to 512px, keep aspect, never upscale');
{
  eq('large square → 512×512', fitWithin(2048, 2048), { width: 512, height: 512 });
  eq('wide → long side 512', fitWithin(2000, 1000), { width: 512, height: 256 });
  eq('tall → long side 512', fitWithin(300, 1200), { width: 128, height: 512 });
  eq('small is not upscaled', fitWithin(100, 80), { width: 100, height: 80 });
  eq('SVG with no intrinsic size → 512×512', fitWithin(0, 0), { width: 512, height: 512 });
}

console.log('\nisRoughlySquare — 5% tolerance');
{
  assert('500×500 square', isRoughlySquare(500, 500));
  assert('500×490 within 5%', isRoughlySquare(500, 490));
  assert('500×400 not square', !isRoughlySquare(500, 400));
  assert('unknown size not flagged', isRoughlySquare(0, 0));
}

console.log('\nfade timing — CSS matches LOGO_FADE_MS (0.5s)');
{
  const css = fs.readFileSync('src/style.css', 'utf8');
  const rule = css.match(/\.brand-logo\s*\{[^}]*\}/)?.[0] ?? '';
  eq('LOGO_FADE_MS', LOGO_FADE_MS, 500);
  assert('.brand-logo transitions opacity over 0.5s', /transition:\s*opacity\s+0\.5s/.test(rule));
  assert('.brand-logo ignores pointer events by default', /pointer-events:\s*none/.test(rule));
  const linked = css.match(/\.brand-logo\.linked\.visible\s*\{[^}]*\}/)?.[0] ?? '';
  assert('only a visible, linked logo takes clicks', /pointer-events:\s*auto/.test(linked));
}

console.log('\nnormalizeLogoLink — only http(s) links reach the browser');
{
  eq('default link', DEFAULT_LOGO_LINK, 'https://www.adaptive-online.com/');
  eq('default normalises to itself', normalizeLogoLink(DEFAULT_LOGO_LINK), DEFAULT_LOGO_LINK);
  eq('bare host gets https://', normalizeLogoLink('www.adaptive-online.com'), 'https://www.adaptive-online.com/');
  eq('whitespace trimmed', normalizeLogoLink('  example.com/about  '), 'https://example.com/about');
  eq('http kept', normalizeLogoLink('http://example.com'), 'http://example.com/');
  eq('host:port is not a scheme', normalizeLogoLink('example.com:8080/x'), 'https://example.com:8080/x');
  eq('blank → no link', normalizeLogoLink('   '), '');
  eq('null → no link', normalizeLogoLink(null), '');
  eq('javascript: rejected', normalizeLogoLink('javascript:alert(1)'), null);
  eq('file: rejected', normalizeLogoLink('file:///C:/Windows/calc.exe'), null);
  eq('mailto: rejected', normalizeLogoLink('mailto:a@b.com'), null);
  eq('single word rejected', normalizeLogoLink('adaptive'), null);
  eq('spaces rejected', normalizeLogoLink('exa mple.com'), null);
}


// ── Dominant logo colour (issue #40) ──────────────────────────────────────────
/** Minimal decoder for 8-bit RGBA, non-interlaced PNGs (enough for the bundled logo). */
function decodePngRgba(path) {
  const b = fs.readFileSync(path);
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  if (b[24] !== 8 || b[25] !== 6 || b[28] !== 0) throw new Error('expected 8-bit RGBA, non-interlaced');
  const idat = [];
  for (let p = 8; p < b.length;) {
    const len = b.readUInt32BE(p);
    if (b.toString('ascii', p + 4, p + 8) === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * 4, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], s = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[y * stride + x - 4] : 0, up = y ? out[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y ? out[(y - 1) * stride + x - 4] : 0;
      let v = raw[s + x];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      out[y * stride + x] = v & 255;
    }
  }
  return out;
}
const rgbDist = (h1, h2) => {
  const n = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [n(h1), n(h2)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};
const px = (...cols) => new Uint8Array(cols.flatMap(([r, g, b, a = 255, n = 1]) => Array.from({ length: n }, () => [r, g, b, a]).flat()));

eq('default accent is the Adaptive green', DEFAULT_ACCENT_COLOR, '#42A346');
const defaultLogoColor = dominantColor(decodePngRgba(new URL('../src/assets/default-logo.png', import.meta.url)));
console.log(`     default logo → ${defaultLogoColor}`);
assert('default logo\'s dominant colour ≈ #42A346 (distance < 24)', defaultLogoColor && rgbDist(defaultLogoColor, DEFAULT_ACCENT_COLOR) < 24);
eq('white, black and grey are ignored', dominantColor(px([255, 255, 255, 255, 50], [0, 0, 0, 255, 50], [128, 128, 128, 255, 50], [200, 30, 30, 255, 3])), '#C81E1E');
eq('transparent pixels are ignored', dominantColor(px([0, 0, 255, 0, 50], [200, 30, 30, 255, 1])), '#C81E1E');
eq('most common colour wins', dominantColor(px([200, 30, 30, 255, 5], [30, 30, 200, 255, 9])), '#1E1EC8');
eq('similar shades are averaged', dominantColor(px([66, 163, 70], [68, 165, 72])), '#43A447');
eq('no coloured pixels → null', dominantColor(px([255, 255, 255, 255, 10], [0, 0, 0, 0, 10])), null);
eq('empty input → null', dominantColor(new Uint8Array(0)), null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
