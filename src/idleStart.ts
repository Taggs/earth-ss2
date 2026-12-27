// Settings → Globe → "Start when idle" (macOS and Linux; issues #51, #52). Applied on Save, like the
// other settings. Whether it is on lives in the login item (src-tauri/src/idle.rs), the delay in
// globe-preferences.json (`idle_start_minutes`).
import { invoke } from '@tauri-apps/api/core';
import { IdleStartStatus, canToggleIdleStart, idleStartNote, normalizeIdleMinutes, showIdleStart } from './idleStartLogic';

let status: IdleStartStatus | null = null;

const toggle = () => document.getElementById('idle-start-toggle') as HTMLInputElement | null;
const minutes = () => document.getElementById('idle-start-minutes') as HTMLInputElement | null;

/** Fill in the section from what is really set up. Hidden on Windows and in browser mode. */
export async function loadIdleStartSettings(savedMinutes: unknown): Promise<void> {
  status = await invoke<IdleStartStatus>('get_idle_start_status').catch(() => null);
  const section = document.getElementById('idle-start-settings');
  const box = toggle();
  const delay = minutes();
  const note = document.getElementById('idle-start-note');
  if (!section || !box || !delay || !note) return;
  delay.value = String(normalizeIdleMinutes(savedMinutes));
  section.hidden = !showIdleStart(status);
  if (!status) return;
  box.checked = status.enabled;
  box.disabled = !canToggleIdleStart(status);
  delay.disabled = box.disabled;
  note.textContent = idleStartNote(status);
}

export function readIdleMinutes(): number {
  return normalizeIdleMinutes(minutes()?.value);
}

/** After the preferences are saved: add or remove the login item. Throws if that fails. */
export async function saveIdleStart(): Promise<void> {
  const wanted = toggle()?.checked ?? false;
  if (!showIdleStart(status) || !status || (!wanted && !status.enabled)) return;
  if (wanted && status.blocked) return; // left on from before; nothing to renew
  await invoke('set_idle_start', { enabled: wanted }); // when already on, this renews a moved app's path
  status.enabled = wanted;
}
