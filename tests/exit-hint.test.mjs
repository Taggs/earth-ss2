// Unit tests for the usage / exit hint's pure logic (src/exitHintLogic.ts).
// Run with: node tests/exit-hint.test.mjs
import {
  EXIT_HINT_IDLE_MS,
  EXIT_HINT_FADE_MS,
  EXIT_HINT_LOGO_GAP_PX,
  exitHintLines,
  canShowExitHint,
  exitHintMaxWidth,
} from '../src/exitHintLogic.ts';
import { LOGO_INSET_PX, logoBoxPx } from '../src/logoLogic.ts';
import fs from 'node:fs';

let passed = 0;
let failed = 0;
function assert(name, cond) {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; }
  else { console.log(`  ❌ FAIL  ${name}`); failed++; }
}
const eq = (name, actual, expected) =>
  assert(`${name} (got ${JSON.stringify(actual)})`, JSON.stringify(actual) === JSON.stringify(expected));

console.log('\nwording — /s mode says any key exits');
{
  eq('/s mode', exitHintLines(true), ['Mouse drag to move, scroll to zoom, click to select.', 'Press any key to exit.']);
  eq('normal launch', exitHintLines(false), ['Mouse drag to move, scroll to zoom, click to select.', 'Press Esc to exit.']);
}

console.log('\nvisibility — never over Settings or the screensaver prompt');
{
  assert('shown when nothing is open', canShowExitHint({ settingsOpen: false, promptOpen: false }));
  assert('hidden while Settings is open', !canShowExitHint({ settingsOpen: true, promptOpen: false }));
  assert('hidden while the prompt is open', !canShowExitHint({ settingsOpen: false, promptOpen: true }));
  assert('hidden while both are open', !canShowExitHint({ settingsOpen: true, promptOpen: true }));
}

console.log('\ntiming');
{
  eq('fades ~3s after input stops', EXIT_HINT_IDLE_MS, 3000);
  const css = fs.readFileSync('src/style.css', 'utf8');
  const rule = css.match(/\.exit-hint\s*\{[^}]*\}/)?.[0] ?? '';
  eq('EXIT_HINT_FADE_MS', EXIT_HINT_FADE_MS, 500);
  assert('.exit-hint transitions opacity over 0.5s', /transition:\s*opacity\s+0\.5s/.test(rule));
  assert('.exit-hint never takes clicks', /pointer-events:\s*none/.test(rule));
  assert('.exit-hint sits bottom centre', /bottom:\s*28px/.test(rule) && /left:\s*50%/.test(rule) && /translateX\(-50%\)/.test(rule));
}

console.log('\nlogo geometry mirrors style.css');
{
  const css = fs.readFileSync('src/style.css', 'utf8');
  const logo = css.match(/\.brand-logo\s*\{[^}]*\}/)?.[0] ?? '';
  assert('.brand-logo size is clamp(64px, 10vmin, 160px)', /width:\s*clamp\(64px,\s*10vmin,\s*160px\)/.test(logo));
  for (const c of ['bottom-left', 'bottom-right']) {
    const r = css.match(new RegExp(`\\.brand-logo\\.corner-${c}\\s*\\{[^}]*\\}`))?.[0] ?? '';
    assert(`corner-${c} inset is ${LOGO_INSET_PX}px`, r.includes(`bottom: ${LOGO_INSET_PX}px`) && r.includes(`${c.split('-')[1]}: ${LOGO_INSET_PX}px`));
  }
  eq('small screen → 64px floor', logoBoxPx(800, 500), 64);
  eq('1080p → 10vmin', logoBoxPx(1920, 1080), 108);
  eq('4K → 160px cap', logoBoxPx(3840, 2160), 160);
}

console.log('\nexitHintMaxWidth — centred hint never overlaps a bottom-corner logo');
{
  for (const [w, h] of [[800, 600], [1280, 720], [1366, 768], [1920, 1080], [2560, 1440], [3840, 2160], [1080, 1920]]) {
    const max = exitHintMaxWidth(w, h);
    const left = (w - max) / 2;          // centred hint's left edge at its widest
    const logoRight = LOGO_INSET_PX + logoBoxPx(w, h); // bottom-left logo's right edge
    const logoLeft = w - logoRight;                    // bottom-right logo's left edge
    assert(`${w}×${h}: max ${max}px clears both corners by ≥${EXIT_HINT_LOGO_GAP_PX}px`,
      max > 0 && left - logoRight >= EXIT_HINT_LOGO_GAP_PX && logoLeft - (left + max) >= EXIT_HINT_LOGO_GAP_PX);
  }
  assert('1920×1080 still leaves room for the text (> 600px)', exitHintMaxWidth(1920, 1080) > 600);
  eq('tiny viewport → 0, never negative', exitHintMaxWidth(100, 100), 0);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
