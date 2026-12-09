// Pure helpers for the "how to use / how to exit" hint (no DOM, no Tauri) —
// unit-tested in tests/exit-hint.test.mjs. DOM side: src/exitHint.ts.
import { LOGO_INSET_PX, logoBoxPx } from './logoLogic.ts';

/** The hint fades out this long after the last mouse/touch input, in ms. */
export const EXIT_HINT_IDLE_MS = 3000;

/** Fade duration, in ms. Must match `.exit-hint` in style.css (tested). */
export const EXIT_HINT_FADE_MS = 500;

/** Clear space kept between the hint and the logo's box, in px. */
export const EXIT_HINT_LOGO_GAP_PX = 16;

/**
 * Hint text, one entry per line. In Windows screensaver `/s` mode any key exits;
 * in a normal launch Esc closes the callout, then exits.
 */
export function exitHintLines(screensaverRun: boolean): string[] {
  return [
    'Mouse drag to move, scroll to zoom, click to select.',
    screensaverRun ? 'Press any key to exit.' : 'Press Esc to exit.',
  ];
}

/** The hint is never shown over Settings or the first-run screensaver prompt. */
export function canShowExitHint(state: { settingsOpen: boolean; promptOpen: boolean }): boolean {
  return !state.settingsOpen && !state.promptOpen;
}

/**
 * Widest the bottom-centred hint may be so it clears the logo whichever bottom
 * corner it is in (both are reserved, so a corner hop never causes an overlap).
 */
export function exitHintMaxWidth(viewportWidth: number, viewportHeight: number): number {
  const reserved = LOGO_INSET_PX + logoBoxPx(viewportWidth, viewportHeight) + EXIT_HINT_LOGO_GAP_PX;
  return Math.max(0, Math.floor(viewportWidth - 2 * reserved));
}
