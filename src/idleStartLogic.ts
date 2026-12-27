// Pure wording and limits for "Start when idle" (issues #51, #52), used by idleStart.ts.
// Backend: src-tauri/src/idle.rs.

export interface IdleStartStatus {
  platform: string;        // "windows" | "linux" | "macos"
  enabled: boolean;
  blocked: string | null;  // why it can't be turned on here
}

export const DEFAULT_IDLE_MINUTES = 3;
const MAX_IDLE_MINUTES = 120;

/** Whole minutes, 1–120; anything unreadable becomes the default. Same limits as idle.rs. */
export function normalizeIdleMinutes(value: unknown): number {
  const n = typeof value === 'string' && value.trim() === '' ? NaN : Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(MAX_IDLE_MINUTES, Math.max(1, n)) : DEFAULT_IDLE_MINUTES;
}

/** Windows has its own screensaver settings, and there is no backend in browser mode. */
export function showIdleStart(status: IdleStartStatus | null): boolean {
  return status?.platform === 'macos' || status?.platform === 'linux';
}

/** It can always be turned off, even where it can't be turned on. */
export function canToggleIdleStart(status: IdleStartStatus): boolean {
  return status.enabled || !status.blocked;
}

const BLOCKED: Record<string, string> = {
  'no-idle-protocol': "This desktop doesn't tell apps when it is idle (GNOME and X11 don't). See “Start when idle” in the Linux README for other ways.",
  omarchy: 'Already set up by install.sh: Omarchy starts Earth Screensaver when idle.',
  'move-app': 'Move Earth Screensaver to your Applications folder and open it from there to use this.',
  'dev-build': 'Not available in development builds.',
};

/** The note under the toggle. */
export function idleStartNote(status: IdleStartStatus): string {
  if (status.blocked) return BLOCKED[status.blocked] ?? "This copy can't be started automatically.";
  if (status.platform === 'macos') {
    return "In System Settings, set the screen saver and “Turn display off” times later than this one. Earth Screensaver doesn't lock the screen.";
  }
  return "Set your desktop's lock and display-off times later than this one: Earth Screensaver doesn't lock the screen. Use this or a swayidle/hypridle setup, not both.";
}
