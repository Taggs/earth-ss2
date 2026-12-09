// "Mouse drag to move… Press any key to exit." hint, bottom centre (issue #21).
// Shown on mouse/touch input, fades EXIT_HINT_IDLE_MS after input stops, and is
// hidden while Settings or the screensaver prompt is open. Pure logic: exitHintLogic.ts.
import { EXIT_HINT_IDLE_MS, exitHintLines, canShowExitHint, exitHintMaxWidth } from './exitHintLogic.ts';

const isOpen = (id: string) => {
  const el = document.getElementById(id);
  return !!el && !el.classList.contains('hidden');
};

/** `isScreensaverRun` is read on every show: the backend sets the /s flag via eval, possibly after init. */
export function initExitHint(isScreensaverRun: () => boolean): void {
  const hint = document.getElementById('exit-hint');
  if (!hint) return;

  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const hide = () => {
    clearTimeout(idleTimer);
    hint.classList.remove('visible');
  };
  const blocked = () => !canShowExitHint({ settingsOpen: isOpen('settings-modal'), promptOpen: isOpen('screensaver-prompt') });

  const onInput = () => {
    if (blocked()) { hide(); return; }
    hint.textContent = exitHintLines(isScreensaverRun()).join('\n');
    hint.style.maxWidth = `${exitHintMaxWidth(window.innerWidth, window.innerHeight)}px`;
    hint.classList.add('visible');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(hide, EXIT_HINT_IDLE_MS);
  };
  window.addEventListener('mousemove', onInput, { passive: true });
  window.addEventListener('touchstart', onInput, { passive: true });

  // Settings / the prompt opening (click, /c mode, first run) hides the hint at once.
  const observer = new MutationObserver(() => { if (blocked()) hide(); });
  for (const id of ['settings-modal', 'screensaver-prompt']) {
    const el = document.getElementById(id);
    if (el) observer.observe(el, { attributes: true, attributeFilter: ['class'] });
  }
}
