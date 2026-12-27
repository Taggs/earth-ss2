// How far the globe turns per pixel dragged (issue #66). Pure, unit-tested.

/** Radians per pixel at the default zoom and further out: a light flick, faster than the pointer. */
export const DRAG_FAR = 0.005;
const DEFAULT_DISTANCE = 3;
/** From here in, the ground follows the pointer exactly, like a map. */
export const DRAG_EXACT_DISTANCE = 1.6;

/** Radians per pixel that keep the ground at the screen centre under the pointer (globe radius 1). */
export function groundRadPerPixel(distance: number, fovDeg: number, viewportHeight: number): number {
  return (2 * Math.tan((fovDeg * Math.PI) / 360) * (distance - 1)) / viewportHeight;
}

export function dragRadPerPixel(distance: number, fovDeg: number, viewportHeight: number): number {
  const far = Math.min(1, Math.max(0, (distance - DRAG_EXACT_DISTANCE) / (DEFAULT_DISTANCE - DRAG_EXACT_DISTANCE)));
  const exact = groundRadPerPixel(distance, fovDeg, viewportHeight);
  return Math.min(DRAG_FAR, exact + (DRAG_FAR - exact) * far * far);
}
