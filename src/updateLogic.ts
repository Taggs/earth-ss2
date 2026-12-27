// Pure logic for the daily self-update check (issue #31). No DOM, no Tauri — unit-tested
// by tests/update-check.test.mjs. The plugin/DOM side lives in src/updater.ts.

/**
 * How this process was started. Only a normal launch may check for updates: a
 * screensaver (/s), its config dialog (/c) or preview (/p) must never pop a banner
 * or start an installer.
 */
export type LaunchMode = 'normal' | 'screensaver' | 'configure' | 'preview';

/** Local calendar date as YYYY-MM-DD (the format stored in `last_update_check`). */
export function localIsoDate(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Whether the automatic update check should run now: enabled, a normal launch,
 * and not already done today. `lastCheck` is the stored date ('' / null = never).
 */
export function shouldCheckForUpdate(
  lastCheck: string | null | undefined,
  today: string,
  mode: LaunchMode,
  enabled: boolean,
): boolean {
  if (!enabled) return false;
  if (mode !== 'normal') return false;
  return (lastCheck ?? '') !== today;
}

/** Settings text for a copy that can't replace itself (.deb, distro package, read-only folder; on a Mac, not installed). */
export function cannotSelfUpdateMessage(version: string, mac = false): string {
  const prefix = version ? `Version ${version.replace(/^v/i, '')}. ` : '';
  if (mac) return `${prefix}Move Earth Screensaver to your Applications folder and open it from there to get updates.`;
  return `${prefix}This copy can't update itself. Get new versions the same way you installed it.`;
}

/** What "Check now" found. */
export type UpdateCheckKind = 'up-to-date' | 'ready' | 'failed';

/**
 * What Settings does after "Check now" (issue #44). The banner is on the main screen, behind
 * Settings, so an available update closes Settings, after a warning if there are unsaved edits.
 */
export function afterManualCheck(
  kind: UpdateCheckKind,
  settings: { open: boolean; unsaved: boolean },
): 'stay' | 'close' | 'warn' {
  if (kind !== 'ready' || !settings.open) return 'stay';
  return settings.unsaved ? 'warn' : 'close';
}

/** The status line under "Check now" once a check has finished. */
export function manualCheckStatus(kind: UpdateCheckKind, version = ''): string {
  if (kind === 'up-to-date') return 'You are up to date.';
  if (kind === 'ready') return `Version ${version.replace(/^v/i, '')} is ready. Close Settings to install it.`;
  return "Couldn't check for updates. Check your connection and try again.";
}

/** The banner text once an update has been downloaded. */
export function updateReadyMessage(version: string): string {
  return `Earth Screensaver v${version.replace(/^v/i, '')} is ready`;
}
