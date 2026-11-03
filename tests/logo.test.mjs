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
} from '../src/logoLogic.ts';
import fs from 'node:fs';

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

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
