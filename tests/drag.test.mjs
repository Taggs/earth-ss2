// Drag speed vs zoom (issue #66).
import { DRAG_EXACT_DISTANCE, DRAG_FAR, dragRadPerPixel, groundRadPerPixel } from '../src/dragLogic.ts';

let passed = 0, failed = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { console.log(`  ✅ PASS  ${name}`); passed++; } else { console.log(`  ❌ FAIL  ${name} ${extra}`); failed++; }
};
for (const h of [720, 1080, 2160]) {
  const at = d => dragRadPerPixel(d, 45, h);
  ok(`${h}px: default zoom and further out unchanged`, at(3) === DRAG_FAR && at(5) === DRAG_FAR);
  ok(`${h}px: zoomed in, the ground follows the pointer`,
    [1.1, 1.3, DRAG_EXACT_DISTANCE].every(d => Math.abs(at(d) - groundRadPerPixel(d, 45, h)) < 1e-12));
  let steady = true;
  for (let d = 1.1; d < 3; d += 0.01) if (at(d + 0.01) < at(d) || at(d + 0.01) - at(d) > 1e-4) steady = false;
  ok(`${h}px: slows smoothly as you zoom in, no jumps`, steady);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
