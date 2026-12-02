// Windows screensaver registration UI: the first-run "make this your screensaver?"
// prompt and the Settings → Globe button. Backend: src-tauri/src/screensaver.rs.
import { invoke } from '@tauri-apps/api/core';

interface ScreensaverStatus {
  installed: boolean;               // .scr is in System32 (installer ran)
  is_current: boolean;              // it's the user's current screensaver
  prompted: boolean;                // first-run prompt already answered
  launched_as_screensaver: boolean; // started by Windows with /s, /c or /p
}

async function getStatus(): Promise<ScreensaverStatus | null> {
  try {
    return await invoke<ScreensaverStatus>('get_screensaver_status');
  } catch {
    return null; // browser-only dev, or not Windows
  }
}

async function setAsScreensaver(): Promise<void> {
  try {
    await invoke('set_as_screensaver');
  } catch (err) {
    console.error('Failed to set screensaver:', err);
  }
}

const prompt = () => document.getElementById('screensaver-prompt');

export function isScreensaverPromptOpen(): boolean {
  const el = prompt();
  return !!el && !el.classList.contains('hidden');
}

async function answerPrompt(accept: boolean): Promise<void> {
  prompt()?.classList.add('hidden');
  try {
    await invoke('mark_screensaver_prompted');
  } catch (err) {
    console.error('Failed to record screensaver prompt:', err);
  }
  if (accept) await setAsScreensaver();
}

/** "Not now" — also what Escape does while the prompt is open. */
export function dismissScreensaverPrompt(): Promise<void> {
  return answerPrompt(false);
}

/** Refresh the Settings → Globe section; hidden unless the installer registered the .scr. */
export async function refreshScreensaverSettings(): Promise<void> {
  const section = document.getElementById('screensaver-settings');
  const text = document.getElementById('screensaver-status-text');
  if (!section || !text) return;
  const status = await getStatus();
  section.hidden = !status?.installed;
  if (!status?.installed) return;
  text.textContent = status.is_current
    ? 'Earth Screensaver is your current screensaver.'
    : 'Earth Screensaver is installed but not selected as your screensaver.';
}

/** Wire up the prompt and Settings button; show the prompt on first normal launch. */
export async function initScreensaverPrompt(): Promise<void> {
  document.getElementById('screensaver-prompt-yes')?.addEventListener('click', () => answerPrompt(true));
  document.getElementById('screensaver-prompt-no')?.addEventListener('click', () => answerPrompt(false));
  document.getElementById('set-screensaver-btn')?.addEventListener('click', async () => {
    await setAsScreensaver();
    // The dialog writes the registry when the user clicks OK; re-check once they're back.
    window.addEventListener('focus', () => refreshScreensaverSettings(), { once: true });
  });

  const status = await getStatus();
  if (status?.installed && !status.is_current && !status.prompted && !status.launched_as_screensaver) {
    prompt()?.classList.remove('hidden');
    document.getElementById('screensaver-prompt-yes')?.focus();
  }
}
