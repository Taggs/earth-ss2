// Self-update (issue #31) via tauri-plugin-updater. The plugin fetches latest.json from
// the GitHub release, verifies the installer's minisign signature against the public key
// in tauri.conf.json, and runs the NSIS installer (passive mode, UAC prompt: per-machine) or,
// (issue #50) replaces the AppImage or the Mac app. Copies that can't replace themselves (.deb,
// distro package, read-only folder, a Mac app opened from its .dmg) never check: see src-tauri/src/self_update.rs.
//
// - Automatic check: normal launches only, at most once per calendar day, in the
//   background after the globe is up. Failures are logged, never shown.
// - An available update is downloaded in the background, then a non-modal banner offers
//   "Restart to update" / "Later". Nothing is installed without that click.
// - Settings → Globe: "Check for updates automatically" toggle + "Check now", which closes Settings when it finds an
//   update so the banner can be seen, asking about unsaved changes first.
// - While installing, the app can't be closed: Windows drops the install if we exit before the permission
//   prompt is answered (issue #75).
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { check, Update } from '@tauri-apps/plugin-updater';
import {
  LaunchMode, cannotSelfUpdateMessage, installFailedMessage, installingMessage, localIsoDate, manualCheckStatus,
  shouldCheckForUpdate, updateReadyMessage,
} from './updateLogic';

/** Delay after startup before the automatic check, so it never competes with the first render. */
const AUTO_CHECK_DELAY_MS = 15_000;

type CheckResult =
  | { kind: 'up-to-date' }
  | { kind: 'ready'; version: string }
  | { kind: 'failed' };

let readyUpdate: Update | null = null;
let inFlight: Promise<CheckResult> | null = null;

let installing = false;

/** True while an update is being installed. The app must not close then (see installUpdate). */
export const isInstallingUpdate = () => installing;

const isWindows = () => /Win/.test(navigator.platform);

const hasTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function detectLaunchMode(): Promise<LaunchMode | null> {
  const w = window as any;
  if (w.__SCREENSAVER_RUN__) return 'screensaver';
  if (w.__SCREENSAVER_CONFIGURE__) return 'configure';
  try {
    const status = await invoke<{ launched_as_screensaver: boolean }>('get_screensaver_status');
    return status.launched_as_screensaver ? 'screensaver' : 'normal';
  } catch (err) {
    console.warn('[updater] could not determine launch mode; skipping check:', err);
    return null;
  }
}

/** Whether this copy can replace itself. False if the backend can't say. */
const canSelfUpdate = () => invoke<boolean>('can_self_update').catch(() => false);

/** Check, download if newer, record today's date. Never throws. */
function checkAndDownload(): Promise<CheckResult> {
  if (readyUpdate) return Promise.resolve({ kind: 'ready', version: readyUpdate.version });
  if (inFlight) return inFlight;
  inFlight = (async (): Promise<CheckResult> => {
    try {
      const update = await check({ timeout: 30_000 });
      await invoke('record_update_check', { date: localIsoDate() }).catch(err =>
        console.warn('[updater] failed to record check date:', err));
      if (!update) {
        return { kind: 'up-to-date' };
      }
      console.log(`[updater] v${update.version} available (running v${update.currentVersion}); downloading`);
      await update.download(); // the plugin verifies the signature here
      readyUpdate = update;
      showBanner(update);
      return { kind: 'ready', version: update.version };
    } catch (err) {
      console.warn('[updater] update check failed:', err);
      return { kind: 'failed' };
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** The message that covers the app while installing, with buttons once that has failed. */
function showInstallPanel(message: string, failed: boolean): void {
  let panel = document.getElementById('update-install-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'update-install-panel';
    panel.className = 'update-install-panel';
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-labelledby', 'update-install-title');
    panel.setAttribute('aria-describedby', 'update-install-text');
    panel.innerHTML = `
      <h2 id="update-install-title"></h2>
      <p id="update-install-text"></p>
      <div class="update-install-buttons">
        <button type="button" class="btn-primary" id="update-retry-btn">Try again</button>
        <button type="button" class="btn-secondary" id="update-dismiss-btn">Not now</button>
      </div>`;
    document.body.appendChild(panel);
    panel.querySelector('#update-retry-btn')?.addEventListener('click', () => { void installUpdate(); });
    panel.querySelector('#update-dismiss-btn')?.addEventListener('click', () => panel?.classList.add('hidden'));
  }
  const title = panel.querySelector('#update-install-title');
  if (title) title.textContent = failed ? 'Update not installed' : 'Updating… please wait';
  const text = panel.querySelector('#update-install-text');
  if (text) text.textContent = message;
  panel.querySelector('.update-install-buttons')?.classList.toggle('hidden', !failed);
  panel.classList.remove('hidden');
}

/** Let the window draw what was just changed (a moment is enough; a hidden page never gets a frame). */
const painted = () => new Promise<void>(resolve => {
  window.setTimeout(resolve, 250);
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
});

/** Install the downloaded update and restart. On Windows `install` returns only if that failed. */
async function installUpdate(): Promise<void> {
  if (!readyUpdate || installing) return;
  installing = true;
  showInstallPanel(installingMessage(isWindows()), false);
  try {
    await painted(); // the message first, then the smaller window: never a blank screen
    await invoke('begin_update_install');
    await painted(); // Windows dims whatever is on screen behind its permission prompt
    await readyUpdate.install(); // Windows: waits for the permission prompt, starts the installer, exits the app
    await invoke('restart_after_update'); // Linux, macOS: replaced in place, so start it
  } catch (err) {
    console.warn('[updater] install failed:', err);
    installing = false;
    await invoke('end_update_install').catch(() => {});
    showInstallPanel(installFailedMessage(isWindows()), true);
  }
}

function showBanner(update: Update): void {
  let banner = document.getElementById('update-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'update-banner';
    banner.className = 'update-banner';
    banner.setAttribute('role', 'status');
    banner.innerHTML = `
      <span class="update-banner-text"></span>
      <button type="button" class="btn-primary" id="update-restart-btn">Restart to update</button>
      <button type="button" class="btn-secondary" id="update-later-btn">Later</button>`;
    document.body.appendChild(banner);
    banner.querySelector('#update-later-btn')?.addEventListener('click', () => {
      banner?.classList.add('hidden'); // returns at the next day's check
    });
    banner.querySelector('#update-restart-btn')?.addEventListener('click', () => { void installUpdate(); });
  }
  const text = banner.querySelector('.update-banner-text');
  if (text) text.textContent = `${updateReadyMessage(update.version)} —`;
  banner.classList.remove('hidden');
}

/**
 * Start the automatic daily check (background, after a delay). Call once the globe is up,
 * with the saved `auto_update_check` / `last_update_check` preferences.
 */
export async function initUpdater(prefs: { enabled: boolean; lastCheck?: string }): Promise<void> {
  if (!hasTauri() || import.meta.env.DEV) return; // browser-only E2E / `npm run dev`: no auto check
  const mode = await detectLaunchMode();
  if (!mode || !shouldCheckForUpdate(prefs.lastCheck, localIsoDate(), mode, prefs.enabled)) return;
  if (!(await canSelfUpdate())) return;
  window.setTimeout(() => { void checkAndDownload(); }, AUTO_CHECK_DELAY_MS);
}

/** The Settings dialog, as far as updating is concerned (main.ts). */
export interface SettingsDialog {
  isOpen(): boolean;
  hasUnsavedChanges(): boolean;
  /** Close it, discarding unsaved edits (like Cancel). */
  close(): void;
  /** Save and close. Stays open, showing why, if something can't be saved. */
  save(): Promise<void>;
}

const unsavedPrompt = () => document.getElementById('unsaved-settings-prompt');

export function isUnsavedPromptOpen(): boolean {
  const el = unsavedPrompt();
  return !!el && !el.classList.contains('hidden');
}

/** "Keep editing" — also what Escape does. */
export function dismissUnsavedPrompt(): void {
  unsavedPrompt()?.classList.add('hidden');
}

/** Settings → Globe: show the running version and wire "Check now". */
export function initUpdateSettings(settings: SettingsDialog | null): void {
  const statusEl = document.getElementById('update-status');
  const btn = document.getElementById('check-updates-btn') as HTMLButtonElement | null;
  if (!statusEl || !btn) return;
  document.getElementById('unsaved-settings-keep')?.addEventListener('click', dismissUnsavedPrompt);
  document.getElementById('unsaved-settings-discard')?.addEventListener('click', () => {
    dismissUnsavedPrompt();
    settings?.close();
  });
  document.getElementById('unsaved-settings-save')?.addEventListener('click', () => {
    dismissUnsavedPrompt();
    void settings?.save();
  });
  if (!hasTauri()) {
    btn.disabled = true;
    return;
  }
  void (async () => {
    const [version, updatable] = await Promise.all([getVersion().catch(() => ''), canSelfUpdate()]);
    if (!updatable) {
      btn.disabled = true;
      statusEl.textContent = cannotSelfUpdateMessage(version, /Mac/.test(navigator.platform));
    } else if (version && !statusEl.textContent) {
      statusEl.textContent = `Version ${version}`;
    }
  })();
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    statusEl.textContent = 'Checking for updates…';
    const result = await checkAndDownload();
    btn.disabled = false;
    statusEl.textContent = manualCheckStatus(result.kind, result.kind === 'ready' ? result.version : '');
    if (!readyUpdate) return;
    showBanner(readyUpdate); // again, if "Later" had hidden it
    if (!settings?.isOpen()) return; // closed during the check
    if (settings.hasUnsavedChanges()) {
      unsavedPrompt()?.classList.remove('hidden');
      document.getElementById('unsaved-settings-save')?.focus();
    } else {
      settings.close();
    }
  });
}
