import './style.css';
import { Globe, CityEntry } from './globe';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getVersion } from '@tauri-apps/api/app';

declare const window: Window & { __TAURI_INTERNALS__?: unknown };
import { open } from '@tauri-apps/plugin-shell';
import { getCountryData, getCountryBasics, formatNumber, formatCurrency, CountryData, fetchNewsData, fetchWeatherData, fetchForecastData, WeatherData, ForecastEntry, NewsResponse, formatTimestamp, getCachedFlagUrl, flagUrlForIso2 } from './dataService';
import { initLogo, setCustomLogo, getCustomLogoUrl, setLogoEnabled, setLogoLink, getLogoLink, moveLogoToNextCorner, prepareLogoFile, PreparedLogo, DEFAULT_LOGO_URL } from './logo';
import { DEFAULT_LOGO_LINK, normalizeLogoLink } from './logoLogic';
import { loadIdleStartSettings, readIdleMinutes, saveIdleStart } from './idleStart';
import { initScreensaverPrompt, isScreensaverPromptOpen, dismissScreensaverPrompt, refreshScreensaverSettings } from './screensaverPrompt';
import { initExitHint } from './exitHint';
import { resolveCountryName, escapeHtml as esc, isSafeExternalUrl } from './countryLogic';
import { DEFAULT_ROTATION_RAD_S, LOW_SPEED_WARNING, legacyPerFrameToRadPerSec, multipleToSpeed, speedToMultiple, parseMultiple, sliderPositionFor, showLowSpeedWarning } from './rotationSpeed';
import { applyCloudSettings, getCloudSettings, previewCloudOpacity, revertCloudOpacity } from './clouds';
import { applyStormSettings, getStormsEnabled } from './storms';
import { parseWindKmh, positionTime, stormColour, stormName, stormUrl } from './stormLogic';
import type { Storm } from './stormLogic';
import { applyCityWeatherSettings, getCityWeatherEnabled, initCityDetail } from './cityWeather';
import { DEFAULT_CLOUD_OPACITY, normalizeCloudOpacity } from './cloudLogic';
import {
  dismissUnsavedPrompt, initUpdater, initUpdateSettings, isInstallingUpdate, isUnsavedPromptOpen, type SettingsDialog,
} from './updater';
import { applyTickerSettings, tickerSettingsFromPrefs } from './ticker';
import type { TickerSymbol } from './tickerLogic';
import { initTickerSettings, loadTickerSettings, readTickerSettings, commitTickerSettings } from './tickerSettings';

let globe: Globe | null = null;
let autoSelectTimer: number | null = null;
let userSelectedTab: 'stats' | 'news' = 'stats';  // Remember user's tab preference
let currentAutoSelectInterval = 20000;  // ms; updated when preferences are loaded/saved
let temperatureUnit: string = 'F';
// Settings → News / Weather toggles. Off = the tab is hidden and nothing is fetched.
let newsEnabled = true;
let weatherEnabled = true;
let calloutMode: 'country' | 'city' | 'storm' = 'country';

// Click history — last 50 user-clicked countries, newest first
const MAX_HISTORY = 50;
const clickHistory: Array<{ iso2: string; name: string }> = [];

function addToHistory(iso2: string, name: string): void {
  // Remove any existing entry for this country so it moves to front
  const existing = clickHistory.findIndex(e => e.iso2 === iso2);
  if (existing !== -1) clickHistory.splice(existing, 1);
  clickHistory.unshift({ iso2, name });
  if (clickHistory.length > MAX_HISTORY) clickHistory.length = MAX_HISTORY;
}

// Initialize the application
async function init() {
  console.log('Initializing Earth Screensaver...');

  // Get globe container
  const container = document.getElementById('globe-container');
  if (!container) {
    console.error('Globe container not found');
    return;
  }

  // Create globe
  globe = new Globe(container);
  if (import.meta.env.DEV) (window as any).__globe = globe; // E2E hook (dev server only)
  console.log('Globe initialized');

  // Stop timer on globe interaction; start idle timer when user lets go (if callout is closed)
  globe.onInteractionStart = () => {
    stopAutoSelect();
    cancelIdleTimer();
  };
  globe.onInteractionEnd = () => {
    const callout = document.getElementById('callout-container');
    if (!callout || callout.classList.contains('hidden')) {
      startIdleTimer();
    }
  };

  // Load country borders
  try {
    console.log('Loading country borders...');
    let geojsonData: any;
    if ('__TAURI_INTERNALS__' in window) {
      const geojsonString = await invoke('load_countries_geojson') as string;
      console.log('GeoJSON received via Tauri, length:', geojsonString.length);
      geojsonData = JSON.parse(geojsonString);
    } else {
      // Fallback for browser-only dev (npm run vite without Tauri)
      console.log('Tauri IPC not available, loading GeoJSON via fetch...');
      const res = await fetch('/data/static/countries.geojson');
      if (!res.ok) throw new Error(`Failed to fetch GeoJSON: ${res.status}`);
      geojsonData = await res.json();
    }
    console.log('GeoJSON parsed, features:', geojsonData.features?.length);
    await globe.loadCountryBorders(geojsonData);
    console.log('Country borders loaded successfully');

    // Load cities
    try {
      let citiesData: CityEntry[];
      if ('__TAURI_INTERNALS__' in window) {
        const citiesString = await invoke('load_cities_json') as string;
        citiesData = JSON.parse(citiesString);
      } else {
        const res = await fetch('/data/static/cities.json');
        if (!res.ok) throw new Error(`Failed to fetch cities: ${res.status}`);
        citiesData = await res.json();
      }
      globe.loadCities(citiesData);
      initCityDetail(globe);
      console.log('Cities loaded:', citiesData.length);
    } catch (e) {
      console.warn('Failed to load cities:', e);
    }

    // Hide loading overlay
    const loadingOverlay = document.getElementById('loading-overlay');
    if (loadingOverlay) {
      loadingOverlay.classList.add('hidden');
      // Remove from DOM after transition
      loadingOverlay.addEventListener('transitionend', () => loadingOverlay.remove(), { once: true });
    }

    // Logo overlay (Settings → Branding): the saved logo, or the bundled default
    invoke<GlobePreferences>('get_globe_preferences')
      .catch(() => ({} as Partial<GlobePreferences>))
      .then(p => initLogo({
        enabled: p.logo_enabled ?? true,
        link: normalizeLogoLink(p.logo_link_url ?? DEFAULT_LOGO_LINK) ?? '',
      }));

    // Add click handler to globe
    const container = document.getElementById('globe-container');
    if (container) {
      container.addEventListener('click', handleGlobeClick);
    }

    // Start auto-select timer
    startAutoSelect();
  } catch (error) {
    console.error('Error loading country borders:', error);
    // Hide loading overlay and show error
    const loadingOverlay = document.getElementById('loading-overlay');
    if (loadingOverlay) loadingOverlay.remove();
    const errorDiv = document.createElement('div');
    errorDiv.style.cssText = 'position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); background: rgba(255,0,0,0.9); color: white; padding: 20px; border-radius: 10px; font-family: monospace; max-width: 80%; z-index: 9999;';
    errorDiv.textContent = `Error loading borders: ${error}`;
    document.body.appendChild(errorDiv);
  }

  // Set up close button
  const closeBtn = document.getElementById('close-btn');
  if (closeBtn) {
    closeBtn.addEventListener('click', async () => {
      await closeCallout();
    });
  }

  // Stop auto-select while user is interacting with the callout
  const calloutContainer = document.getElementById('callout-container');
  if (calloutContainer) {
    calloutContainer.addEventListener('mousedown', () => {
      stopAutoSelect();
      cancelIdleTimer();
    });
    calloutContainer.addEventListener('touchstart', () => {
      stopAutoSelect();
      cancelIdleTimer();
    }, { passive: true });
  }

  // Set up ESC key to close callout or exit app
  document.addEventListener('keydown', async (e) => {
    if (isInstallingUpdate()) return;
    if (e.key === 'Escape') {
      if (isUnsavedPromptOpen()) {
        dismissUnsavedPrompt();
        return;
      }
      if (isScreensaverPromptOpen()) {
        await dismissScreensaverPrompt();
        return;
      }
      const callout = document.getElementById('callout-container');
      if (callout && !callout.classList.contains('hidden')) {
        // Close callout if it's open
        await closeCallout();
      } else {
        // Exit app if callout is already closed
        handleClose();
      }
    }
  });

  // Set up tab switching
  const tabButtons = document.querySelectorAll('.tab-button');
  tabButtons.forEach(button => {
    button.addEventListener('click', () => {
      const tabName = button.getAttribute('data-tab');
      if (tabName) {
        switchTab(tabName as 'stats' | 'news' | 'weather', true);  // true = user action
      }
    });
  });


  // Set up settings modal
  initUpdateSettings(setupSettingsModal());

  // First normal launch: offer to make this the Windows screensaver (no-op outside Windows/Tauri)
  initScreensaverPrompt();

  // Usage / exit hint at the bottom centre on mouse or touch (issue #21)
  initExitHint(() => !!(window as any).__SCREENSAVER_RUN__);

  // Screensaver configure mode (/c, flag set by the backend): open settings immediately
  if ((window as any).__SCREENSAVER_CONFIGURE__) {
    document.getElementById('settings-btn')?.click(); // the normal way in: loads the saved values first
  }

  // Screensaver mode (/s, or -s on macOS/Linux): any keypress exits (standard screensaver behavior).
  // Mouse interaction (click/drag) is intentionally kept so users can explore the globe;
  // keyboard is reserved for dismissal since there are no keyboard interactions in the UI.
  if ((window as any).__SCREENSAVER_RUN__) {
    document.addEventListener('keydown', () => { void handleClose(); });
  }

  // Apply saved globe preferences on startup
  try {
    const savedGlobePrefs = await invoke<GlobePreferences>('get_globe_preferences');
    globe?.setRotationSpeed(rotationRadPerSec(savedGlobePrefs));
    if (savedGlobePrefs.temperature_unit) temperatureUnit = savedGlobePrefs.temperature_unit;
    globe?.setDayNightLighting(savedGlobePrefs.day_night_lighting ?? true);
    newsEnabled = savedGlobePrefs.news_enabled ?? true;
    weatherEnabled = savedGlobePrefs.weather_enabled ?? true;
    applyTabVisibility();
    void applyCloudSettings(globe, {
      weatherEnabled,
      cloudsEnabled: savedGlobePrefs.clouds_enabled ?? true,
      opacity: savedGlobePrefs.cloud_opacity ?? DEFAULT_CLOUD_OPACITY,
    });
    void applyCityWeatherSettings({
      weatherEnabled,
      cityWeatherEnabled: savedGlobePrefs.city_weather_enabled ?? true,
      unit: temperatureUnit,
    });
    applyStormSettings(globe, { weatherEnabled, stormsEnabled: savedGlobePrefs.storms_enabled ?? true });
    // Restart auto-select with the saved interval (replaces the default-interval timer started above)
    startAutoSelect(savedGlobePrefs.auto_select_interval * 1000);
    // Daily self-update check (issue #31): background, normal launches only
    void initUpdater({ enabled: savedGlobePrefs.auto_update_check ?? true, lastCheck: savedGlobePrefs.last_update_check });
    // Stock ticker (issue #39); Settings → Save calls applyTickerSettings again
    applyTickerSettings(tickerSettingsFromPrefs(savedGlobePrefs, speedToMultiple(rotationRadPerSec(savedGlobePrefs))));

  } catch (error) {
    console.error('Failed to load globe preferences on startup:', error);
    // No prefs (e.g. browser-only `npm run vite`): ticker with defaults, prices shown as '—'
    applyTickerSettings(tickerSettingsFromPrefs({}, speedToMultiple(DEFAULT_ROTATION_RAD_S)));
  }
}

// Preferences interfaces (news_api_key lives inside WeatherPreferences on the Rust side)
interface WeatherPreferences {
  api_url: string;
  api_key: string;
  news_api_key: string;
}

// Globe preferences interface
interface GlobePreferences {
  rotation_speed: number;          // legacy rad/frame — kept in step for older builds
  rotation_speed_rad_s?: number;   // rad/s (issue #23); the backend fills it in on load
  auto_select_interval: number;
  temperature_unit?: string;
  day_night_lighting?: boolean;
  logo_enabled?: boolean;
  logo_link_url?: string;   // '' = logo not clickable
  news_enabled?: boolean;
  weather_enabled?: boolean;
  clouds_enabled?: boolean;
  storms_enabled?: boolean;  // tropical storm markers (issue #32)
  city_weather_enabled?: boolean;  // weather badges on the zoomed-in globe (issue #20)
  cloud_opacity?: number;   // 0–100
  auto_update_check?: boolean;  // Settings → Globe; daily self-update check (issue #31)
  last_update_check?: string;   // YYYY-MM-DD; written by the backend, kept on Save
  // Stock ticker (issue #39)
  ticker_enabled?: boolean;
  ticker_symbols?: TickerSymbol[];
  ticker_direction?: 'rtl' | 'ltr';
  ticker_match_rotation?: boolean;
  ticker_speed_px_s?: number;
  idle_start_minutes?: number;  // Settings → Globe, macOS and Linux (issues #51, #52)
}

/** Rotation speed in rad/s, falling back to the legacy per-frame field (×60). */
function rotationRadPerSec(prefs: Partial<GlobePreferences>): number {
  if (typeof prefs.rotation_speed_rad_s === 'number') return prefs.rotation_speed_rad_s;
  if (typeof prefs.rotation_speed === 'number') return legacyPerFrameToRadPerSec(prefs.rotation_speed);
  return DEFAULT_ROTATION_RAD_S;
}

// Set up settings modal handlers
function setupSettingsModal(): SettingsDialog | null {
  const settingsBtn = document.getElementById('settings-btn');
  const settingsModal = document.getElementById('settings-modal');
  const settingsCloseBtn = document.getElementById('settings-close-btn');
  const settingsSaveBtn = document.getElementById('settings-save-btn');
  const settingsCancelBtn = document.getElementById('settings-cancel-btn');
  const newsApiKeyInput = document.getElementById('news-api-key') as HTMLInputElement;
  const weatherApiKeyInput = document.getElementById('weather-api-key') as HTMLInputElement;
  const temperatureUnitSelect = document.getElementById('temperature-unit') as HTMLSelectElement;
  const rotationSpeedInput = document.getElementById('rotation-speed') as HTMLInputElement;
  const rotationMultipleInput = document.getElementById('rotation-speed-multiple') as HTMLInputElement | null;
  const rotationSpeedWarning = document.getElementById('rotation-speed-warning');
  const autoSelectIntervalInput = document.getElementById('auto-select-interval') as HTMLInputElement;
  const dayNightToggle = document.getElementById('day-night-toggle') as HTMLInputElement;
  const logoFileInput = document.getElementById('logo-file-input') as HTMLInputElement | null;
  const logoRemoveBtn = document.getElementById('logo-remove-btn') as HTMLButtonElement | null;
  const logoPreview = document.getElementById('logo-preview');
  const logoPreviewImg = document.getElementById('logo-preview-img') as HTMLImageElement | null;
  const logoMessage = document.getElementById('logo-message');
  const logoPreviewBadge = document.getElementById('logo-preview-badge');
  const newsEnabledToggle = document.getElementById('news-enabled-toggle') as HTMLInputElement | null;
  const weatherEnabledToggle = document.getElementById('weather-enabled-toggle') as HTMLInputElement | null;
  const logoEnabledToggle = document.getElementById('logo-enabled-toggle') as HTMLInputElement | null;
  const logoLinkInput = document.getElementById('logo-link-url') as HTMLInputElement | null;
  const logoLinkMessage = document.getElementById('logo-link-message');
  const cloudsEnabledToggle = document.getElementById('clouds-enabled-toggle') as HTMLInputElement | null;
  const stormsToggle = document.getElementById('storms-toggle') as HTMLInputElement | null;
  const cityWeatherToggle = document.getElementById('city-weather-toggle') as HTMLInputElement | null;
  const cloudOpacityInput = document.getElementById('cloud-opacity') as HTMLInputElement | null;
  const cloudOpacityValue = document.getElementById('cloud-opacity-value');
  const cloudsKeyMessage = document.getElementById('clouds-key-message');
  const settingsTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.settings-tab'));
  const settingsPanels = Array.from(document.querySelectorAll<HTMLElement>('.settings-panel'));

  // Version in the Settings footer: tauri.conf.json via getVersion(); package.json
  // (Vite define) when there is no Tauri IPC (browser mode / E2E).
  const appVersionEl = document.getElementById('app-version');
  if (appVersionEl) {
    appVersionEl.textContent = `v${__APP_VERSION__}`;
    getVersion().then(v => { if (v) appVersionEl.textContent = `v${v}`; }).catch(() => {});
  }

  // Settings sections sit behind tabs; only the active panel is shown.
  function showSettingsTab(name: string, focus = false) {
    for (const tab of settingsTabs) {
      const active = tab.dataset.settingsTab === name;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    }
    for (const panel of settingsPanels) panel.hidden = panel.dataset.settingsPanel !== name;
  }
  settingsTabs.forEach((tab, i) => {
    tab.addEventListener('click', () => showSettingsTab(tab.dataset.settingsTab!));
    tab.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = settingsTabs[(i + step + settingsTabs.length) % settingsTabs.length];
      showSettingsTab(next.dataset.settingsTab!, true);
    });
  });

  function setLogoLinkMessage(text: string) {
    if (!logoLinkMessage) return;
    logoLinkMessage.textContent = text;
    logoLinkMessage.className = `help-text logo-message ${text ? 'error' : ''}`.trim();
  }
  logoLinkInput?.addEventListener('input', () => setLogoLinkMessage(''));

  // Logo edits are staged and only applied on Save (Cancel discards them), like the
  // other settings. undefined = unchanged, null = remove, PreparedLogo = new logo.
  let pendingLogo: PreparedLogo | null | undefined = undefined;
  // Re-encoding takes ~1s in WebView2. Save awaits this; the token discards a
  // result that was superseded (newer upload, Remove, Cancel) while it ran.
  let logoProcessing: Promise<void> | null = null;
  let logoToken = 0;

  function setLogoMessage(text: string, kind: '' | 'warning' | 'error' = '') {
    if (!logoMessage) return;
    logoMessage.textContent = text;
    logoMessage.className = `help-text logo-message ${kind}`.trim();
  }

  // `url` = the user's logo, or null to preview the bundled default.
  function renderLogoPreview(url: string | null) {
    if (logoRemoveBtn) logoRemoveBtn.disabled = !url;
    if (logoPreviewBadge) logoPreviewBadge.hidden = !!url;
    if (!logoPreview || !logoPreviewImg) return;
    logoPreviewImg.src = url ?? DEFAULT_LOGO_URL;
    logoPreview.classList.remove('empty');
  }

  function resetLogoSetting() {
    logoToken++;
    logoProcessing = null;
    if (pendingLogo) URL.revokeObjectURL(pendingLogo.url);
    pendingLogo = undefined;
    if (logoFileInput) logoFileInput.value = '';
    setLogoMessage('');
    renderLogoPreview(getCustomLogoUrl());
  }

  logoFileInput?.addEventListener('change', () => {
    const file = logoFileInput.files?.[0];
    if (!file) return;
    const token = ++logoToken;
    setLogoMessage('Processing image…');
    logoProcessing = processLogoFile(file, token);
  });

  async function processLogoFile(file: File, token: number): Promise<void> {
    try {
      const prepared = await prepareLogoFile(file);
      if (token !== logoToken) { URL.revokeObjectURL(prepared.url); return; } // superseded
      if (pendingLogo) URL.revokeObjectURL(pendingLogo.url);
      pendingLogo = prepared;
      renderLogoPreview(prepared.url);
      setLogoMessage(
        prepared.square
          ? 'Ready. Click Save to apply.'
          : "This image isn't square, so it will be letterboxed. Click Save to apply.",
        prepared.square ? '' : 'warning',
      );
    } catch (error) {
      if (token === logoToken) setLogoMessage(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      if (token === logoToken) logoProcessing = null;
      if (logoFileInput) logoFileInput.value = ''; // allow re-selecting the same file
    }
  }

  logoRemoveBtn?.addEventListener('click', () => {
    logoToken++; // drop any upload still processing
    logoProcessing = null;
    if (pendingLogo) URL.revokeObjectURL(pendingLogo.url);
    pendingLogo = null;
    renderLogoPreview(null);
    setLogoMessage('The default logo will be restored when you click Save.');
  });

  // Apply the staged logo change. The overlay updates even if persisting fails
  // (e.g. browser-only dev mode), so the change is visible this session.
  async function applyPendingLogo() {
    if (logoProcessing) await logoProcessing; // Save clicked mid-processing
    if (pendingLogo === undefined) return;
    if (pendingLogo === null) {
      setCustomLogo(null);
      try { await invoke('remove_logo'); } catch (error) { console.error('Failed to remove saved logo:', error); }
    } else {
      const { bytes, url } = pendingLogo;
      setCustomLogo(url);
      try { await invoke('save_logo', bytes); } catch (error) { console.error('Failed to save logo:', error); }
    }
    pendingLogo = undefined; // ownership of the blob URL passed to the overlay
  }

  if (!settingsBtn || !settingsModal || !settingsCloseBtn || !settingsSaveBtn || !settingsCancelBtn) {
    console.error('API Settings modal elements not found');
    return null;
  }

  // Rotation speed (issue #36): a number box (whole multiples of real Earth speed,
  // 0–10000) is the source of truth; the slider (0–1000, step 100) follows it and
  // sets it. The saved speed is kept exactly unless the box changes, so opening
  // Settings and saving never rounds it.
  let loadedRotationSpeed = DEFAULT_ROTATION_RAD_S;
  const updateRotationWarning = (multiple: number | null) => {
    if (!rotationSpeedWarning) return;
    const show = multiple !== null && showLowSpeedWarning(multiple);
    rotationSpeedWarning.textContent = show ? LOW_SPEED_WARNING : '';
    rotationSpeedWarning.hidden = !show;
  };
  const setRotationControls = (multiple: number) => {
    if (rotationMultipleInput) rotationMultipleInput.value = String(multiple);
    if (rotationSpeedInput) rotationSpeedInput.value = String(sliderPositionFor(multiple));
    updateRotationWarning(multiple);
  };
  const setRotationSlider = (radPerSec: number) => {
    loadedRotationSpeed = radPerSec;
    setRotationControls(speedToMultiple(radPerSec));
  };
  const sliderRotationSpeed = (): number => {
    const multiple = parseMultiple(rotationMultipleInput?.value ?? '');
    if (multiple === null) return loadedRotationSpeed;
    return multiple === speedToMultiple(loadedRotationSpeed) ? loadedRotationSpeed : multipleToSpeed(multiple);
  };
  rotationSpeedInput?.addEventListener('input', () => {
    setRotationControls(parseInt(rotationSpeedInput.value, 10) || 0);
  });
  if (rotationMultipleInput) {
    rotationMultipleInput.addEventListener('input', () => {
      const multiple = parseMultiple(rotationMultipleInput.value);
      if (multiple !== null && rotationSpeedInput) rotationSpeedInput.value = String(sliderPositionFor(multiple));
      updateRotationWarning(multiple);
    });
    // On leaving the box, replace anything invalid with the nearest valid value.
    rotationMultipleInput.addEventListener('change', () => {
      const multiple = parseMultiple(rotationMultipleInput.value);
      if (multiple !== null) return;
      const n = Number(rotationMultipleInput.value);
      setRotationControls(Number.isFinite(n) ? speedToMultiple(multipleToSpeed(n)) : speedToMultiple(loadedRotationSpeed));
    });
  }
  setRotationSlider(DEFAULT_ROTATION_RAD_S);

  // Settings → Ticker (issue #39): its "matched" speed follows the (unsaved) rotation box.
  initTickerSettings({
    rotationMultiple: () => parseMultiple(rotationMultipleInput?.value ?? '') ?? speedToMultiple(loadedRotationSpeed),
  });

  // Cloud controls (Settings → Weather) need an OWM key; they follow the key field live.
  function updateCloudControls() {
    const hasKey = !!weatherApiKeyInput?.value.trim();
    if (cloudsEnabledToggle) cloudsEnabledToggle.disabled = !hasKey;
    if (cloudOpacityInput) cloudOpacityInput.disabled = !hasKey;
    if (cityWeatherToggle) cityWeatherToggle.disabled = !hasKey;
    if (cloudsKeyMessage) cloudsKeyMessage.hidden = hasKey;
    const cityWeatherKeyMessage = document.getElementById('city-weather-key-message');
    if (cityWeatherKeyMessage) cityWeatherKeyMessage.hidden = hasKey;
  }
  function setCloudOpacityInput(pct: number) {
    if (cloudOpacityInput) cloudOpacityInput.value = String(pct);
    if (cloudOpacityValue) cloudOpacityValue.textContent = `${pct}%`;
  }
  weatherApiKeyInput?.addEventListener('input', updateCloudControls);
  // Opacity previews live while dragging; Save keeps it, Cancel/close reverts.
  cloudOpacityInput?.addEventListener('input', () => {
    const pct = normalizeCloudOpacity(cloudOpacityInput.value);
    if (cloudOpacityValue) cloudOpacityValue.textContent = `${pct}%`;
    previewCloudOpacity(pct);
  });

  // Load current preferences
  async function loadPreferences() {
    // Start from what's live, so a failed prefs read can't reset these on Save
    if (logoLinkInput) logoLinkInput.value = getLogoLink();
    if (newsEnabledToggle) newsEnabledToggle.checked = newsEnabled;
    if (weatherEnabledToggle) weatherEnabledToggle.checked = weatherEnabled;
    if (cityWeatherToggle) cityWeatherToggle.checked = getCityWeatherEnabled();
    if (stormsToggle) stormsToggle.checked = getStormsEnabled();
    const liveClouds = getCloudSettings();
    if (cloudsEnabledToggle) cloudsEnabledToggle.checked = liveClouds.cloudsEnabled;
    setCloudOpacityInput(liveClouds.opacity);
    loadTickerSettings(null); // last saved values; replaced below once prefs are read
    try {
      const prefs = await invoke<WeatherPreferences>('get_weather_preferences');
      if (newsApiKeyInput) newsApiKeyInput.value = prefs.news_api_key || '';
      if (weatherApiKeyInput) weatherApiKeyInput.value = prefs.api_key || '';
    } catch (error) {
      console.error('Failed to load preferences:', error);
    }
    updateCloudControls();
    let idleMinutes: number | undefined;
    try {
      const globePrefs = await invoke<GlobePreferences>('get_globe_preferences');
      setRotationSlider(rotationRadPerSec(globePrefs));
      if (autoSelectIntervalInput) autoSelectIntervalInput.value = String(globePrefs.auto_select_interval);
      if (temperatureUnitSelect) temperatureUnitSelect.value = globePrefs.temperature_unit || 'F';
      if (dayNightToggle) dayNightToggle.checked = globePrefs.day_night_lighting ?? true;
      if (logoEnabledToggle) logoEnabledToggle.checked = globePrefs.logo_enabled ?? true;
      if (newsEnabledToggle) newsEnabledToggle.checked = globePrefs.news_enabled ?? true;
      if (weatherEnabledToggle) weatherEnabledToggle.checked = globePrefs.weather_enabled ?? true;
      if (cloudsEnabledToggle) cloudsEnabledToggle.checked = globePrefs.clouds_enabled ?? true;
      if (cityWeatherToggle) cityWeatherToggle.checked = globePrefs.city_weather_enabled ?? true;
      if (stormsToggle) stormsToggle.checked = globePrefs.storms_enabled ?? true;
      setCloudOpacityInput(normalizeCloudOpacity(globePrefs.cloud_opacity ?? DEFAULT_CLOUD_OPACITY));
      const autoUpdateToggle = document.getElementById('auto-update-toggle') as HTMLInputElement | null;
      if (autoUpdateToggle) autoUpdateToggle.checked = globePrefs.auto_update_check ?? true;
      if (logoLinkInput) logoLinkInput.value = globePrefs.logo_link_url ?? DEFAULT_LOGO_LINK;
      loadTickerSettings(globePrefs);
      idleMinutes = globePrefs.idle_start_minutes;
    } catch (error) {
      console.error('Failed to load globe preferences:', error);
    }
    await loadIdleStartSettings(idleMinutes);
  }

  // Every value Save would write, to tell whether anything was edited since Settings opened.
  const settingsValues = () => JSON.stringify([
    [...settingsModal.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[id], select[id]')]
      .filter(el => el.type !== 'file' && el.id !== 'ticker-symbol-search')
      .map(el => (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type) ? el.checked : el.value)),
    readTickerSettings(),
  ]);
  let openedValues = '';

  /** Close without saving (X, Cancel, click outside, or an update found by "Check now"). */
  function closeSettings() {
    resetLogoSetting();
    revertCloudOpacity();
    settingsModal!.classList.add('hidden');
  }

  // Open settings modal
  settingsBtn.addEventListener('click', async () => {
    refreshScreensaverSettings();
    resetLogoSetting();
    setLogoLinkMessage('');
    showSettingsTab('globe');
    await loadPreferences();
    openedValues = settingsValues();
    settingsModal.classList.remove('hidden');
  });

  // Close settings modal (X button)
  settingsCloseBtn.addEventListener('click', closeSettings);

  // Cancel button
  settingsCancelBtn.addEventListener('click', closeSettings);

  /** Save and close. Stays open if the logo link is invalid or saving fails. */
  async function saveSettings(): Promise<void> {
    const logoLink = normalizeLogoLink(logoLinkInput?.value);
    if (logoLink === null) {
      showSettingsTab('branding');
      setLogoLinkMessage('Enter a web address such as www.example.com, or leave it blank.');
      logoLinkInput?.focus();
      return;
    }
    const prefs: WeatherPreferences = {
      api_url: 'https://api.openweathermap.org/data/2.5',
      api_key: weatherApiKeyInput?.value || '',
      news_api_key: newsApiKeyInput?.value || '',
    };

    try {
      await invoke('save_weather_preferences', { prefs });

      const selectedUnit = temperatureUnitSelect?.value || 'F';
      const rotationSpeed = sliderRotationSpeed();
      const tickerPrefs = readTickerSettings();
      const globePrefs: GlobePreferences = {
        ...tickerPrefs,
        rotation_speed: rotationSpeed / 60,
        rotation_speed_rad_s: rotationSpeed,
        auto_select_interval: parseInt(autoSelectIntervalInput?.value ?? '20', 10),
        temperature_unit: selectedUnit,
        day_night_lighting: dayNightToggle?.checked ?? true,
        logo_enabled: logoEnabledToggle?.checked ?? true,
        logo_link_url: logoLink,
        news_enabled: newsEnabledToggle?.checked ?? true,
        weather_enabled: weatherEnabledToggle?.checked ?? true,
        clouds_enabled: cloudsEnabledToggle?.checked ?? true,
        city_weather_enabled: cityWeatherToggle?.checked ?? true,
        storms_enabled: stormsToggle?.checked ?? true,
        cloud_opacity: normalizeCloudOpacity(cloudOpacityInput?.value ?? DEFAULT_CLOUD_OPACITY),
        auto_update_check: (document.getElementById('auto-update-toggle') as HTMLInputElement | null)?.checked ?? true,
        idle_start_minutes: readIdleMinutes(),
      };
      await invoke('save_globe_preferences', { prefs: globePrefs });

      // Apply changes immediately
      globe?.setRotationSpeed(rotationSpeed);
      loadedRotationSpeed = rotationSpeed;
      globe?.setDayNightLighting(globePrefs.day_night_lighting ?? true);
      if (logoLinkInput) logoLinkInput.value = logoLink;
      setLogoLink(logoLink);
      setLogoEnabled(globePrefs.logo_enabled ?? true);
      newsEnabled = globePrefs.news_enabled ?? true;
      weatherEnabled = globePrefs.weather_enabled ?? true;
      applyTabVisibility();
      void applyCloudSettings(globe, {
        weatherEnabled,
        cloudsEnabled: globePrefs.clouds_enabled ?? true,
        opacity: globePrefs.cloud_opacity ?? DEFAULT_CLOUD_OPACITY,
      });
      commitTickerSettings(tickerPrefs);
      applyTickerSettings({
        enabled: tickerPrefs.ticker_enabled,
        symbols: tickerPrefs.ticker_symbols,
        direction: tickerPrefs.ticker_direction,
        matchRotation: tickerPrefs.ticker_match_rotation,
        speedPxS: tickerPrefs.ticker_speed_px_s,
        rotationMultiple: speedToMultiple(rotationSpeed),
      });
      temperatureUnit = selectedUnit;
      void applyCityWeatherSettings({
        weatherEnabled,
        cityWeatherEnabled: globePrefs.city_weather_enabled ?? true,
        unit: selectedUnit,
      });
      applyStormSettings(globe, { weatherEnabled, stormsEnabled: globePrefs.storms_enabled ?? true });
      if (autoSelectTimer !== null) {
        stopAutoSelect();
        startAutoSelect(globePrefs.auto_select_interval * 1000);
      }

      await applyPendingLogo();
      await saveIdleStart();

      console.log('Preferences saved successfully');
      settingsModal!.classList.add('hidden');
    } catch (error) {
      console.error('Failed to save preferences:', error);
      alert('Failed to save settings. Please try again.');
    }
  }

  // Save button
  settingsSaveBtn.addEventListener('click', () => { void saveSettings(); });

  // "Get a free API key" / "View my existing keys" links: open data-url in the
  // system browser (the app window is fullscreen and has no navigation).
  document.querySelectorAll<HTMLAnchorElement>('.api-key-link').forEach(link => {
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      const url = link.dataset.url;
      if (!url) return;
      try {
        await open(url);
      } catch (error) {
        console.error('Failed to open URL:', error);
      }
    });
  });

  // Close modal when clicking outside
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) closeSettings();
  });

  return {
    isOpen: () => !settingsModal.classList.contains('hidden'),
    hasUnsavedChanges: () => settingsValues() !== openedValues || pendingLogo !== undefined || logoProcessing !== null,
    close: closeSettings,
    save: saveSettings,
  };
}

function handleGlobeClick(event: MouseEvent) {
  if (!globe) return;

  const storm = globe.getStormAtPoint(event.clientX, event.clientY);
  if (storm) {
    selectStorm(storm);
    return;
  }

  const city = globe.getCityAtPoint(event.clientX, event.clientY);
  if (city) {
    console.log(`Clicked city: ${city.name} (${city.iso2})`);
    selectCity(city);
    return;
  }

  const iso2 = globe.getCountryAtPoint(event.clientX, event.clientY);
  if (iso2) {
    console.log(`Clicked country: ${iso2}`);
    const clickedPosition = globe.getLastClickedPosition();
    selectCountry(iso2, false, clickedPosition ?? undefined);
  }
}

let autoCloseTimer: number | null = null;
// Bumped on every new selection and on close. Async results tagged with an older
// value are stale (the user has moved on) and must not touch the callout.
let selectionSeq = 0;
let idleTimer: number | null = null;

type CalloutTab = 'stats' | 'news' | 'weather';

/** Tabs the callout offers for a mode, given the News / Weather settings. */
function visibleTabs(mode: 'country' | 'city' | 'storm'): CalloutTab[] {
  if (mode === 'storm') return ['weather']; // one tab, so no tab bar
  // A city callout also shows its country's stats: a tiny country's capital label can
  // cover the whole country (Bridgetown/Barbados), so the click lands on the city.
  const tabs: CalloutTab[] = mode === 'country' ? ['stats'] : weatherEnabled ? ['weather', 'stats'] : ['stats'];
  if (newsEnabled) tabs.push('news');
  return tabs;
}

/**
 * Show only the tab buttons the current mode + settings allow (the tab bar is
 * hidden when there is nothing to choose between). If the active tab just
 * disappeared, fall back to the first remaining one.
 */
function applyTabVisibility(): void {
  const tabs = visibleTabs(calloutMode);
  document.querySelectorAll<HTMLElement>('.tab-button').forEach(btn => {
    btn.classList.toggle('hidden', !tabs.includes(btn.dataset.tab as CalloutTab));
  });
  document.querySelector('.tab-menu')?.classList.toggle('hidden', tabs.length < 2);
  const active = document.querySelector<HTMLElement>('.tab-button.active')?.dataset.tab as CalloutTab | undefined;
  if (!active || !tabs.includes(active)) switchTab(tabs[0] ?? 'weather');
}

function setTabMode(mode: 'country' | 'city' | 'storm') {
  calloutMode = mode;
  applyTabVisibility();
  switchTab(visibleTabs(mode)[0]);
}

/** Render the Statistics tab. `heading` names the country when shown for one of its cities. */
function renderStatsSection(data: CountryData | null, heading = 'Statistics'): void {
  const statsSection = document.getElementById('stats-section');
  if (!statsSection) return;
  if (!data) {
    statsSection.innerHTML = `<h3 class="section-title">${esc(heading)}</h3><p class="news-unavailable">Statistics unavailable</p>`;
    return;
  }
  statsSection.innerHTML = `
    <h3 class="section-title">${esc(heading)}</h3>
    <div class="stat-item">
      <span class="stat-label">Population:</span>
      <span class="stat-value">${formatNumber(data.population)}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">GDP:</span>
      <span class="stat-value">${formatCurrency(data.gdp)}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">GDP per capita:</span>
      <span class="stat-value">${data.gdp !== undefined && data.population ? formatCurrency(data.gdp / data.population) : 'N/A'}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">Capital:</span>
      <span class="stat-value">${esc(data.capital || 'N/A')}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">Languages:</span>
      <span class="stat-value">${esc(data.languages?.join(', ') || 'N/A')}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">Area:</span>
      <span class="stat-value">${formatNumber(data.area)} km²</span>
    </div>
  `;
}

function renderWeatherSection(weather: WeatherData | null, forecast: ForecastEntry[] | null = null): void {
  const section = document.getElementById('weather-section');
  if (!section) return;

  if (!weatherEnabled) {
    section.innerHTML = newsEnabled
      ? ''
      : '<p class="weather-unavailable-dark">Weather and news are turned off in Settings.</p>';
    return;
  }
  if (!weather) {
    section.innerHTML = '<p class="weather-unavailable-dark">Add an OpenWeatherMap API key in Settings to see weather.</p>';
    return;
  }

  const toDisplay = (f: number) => temperatureUnit === 'C'
    ? Math.round((f - 32) * 5 / 9)
    : Math.round(f);
  const unit = temperatureUnit;
  const iconUrl = `https://openweathermap.org/img/wn/${encodeURIComponent(weather.icon)}@2x.png`;

  const forecastHTML = forecast && forecast.length > 0
    ? `<div class="weather-forecast">
        ${forecast.map(day => `
          <div class="forecast-day">
            <span class="forecast-day-name">${esc(day.date)}</span>
            <img class="forecast-icon" src="https://openweathermap.org/img/wn/${encodeURIComponent(day.icon)}.png" alt="${esc(day.conditions)}">
            <div class="forecast-temps">
              <span class="forecast-hi">${toDisplay(day.temp_high)}°</span>
              <span class="forecast-lo">${toDisplay(day.temp_low)}°</span>
            </div>
          </div>
        `).join('')}
      </div>`
    : '';

  section.innerHTML = `
    <div class="weather-dark-card">
      <div class="weather-current">
        <img class="weather-current-icon" src="${esc(iconUrl)}" alt="${esc(weather.conditions)}">
        <div>
          <div class="weather-temp-large">${toDisplay(weather.temp)}°${unit}</div>
          <div class="weather-conditions-label">${esc(weather.conditions)}</div>
        </div>
      </div>
      ${forecastHTML}
      <div class="weather-updated-dark">Updated ${formatTimestamp(weather.last_updated)}</div>
    </div>
  `;
}

/** Callout for a storm marker (issue #32), shown in the weather section. */
function selectStorm(storm: Storm): void {
  selectionSeq++; // anything still loading belongs to the previous selection
  hideCalloutLine();
  stopAutoSelect();
  cancelIdleTimer();
  if (autoCloseTimer !== null) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }
  globe?.pauseRotation();
  globe?.clearHighlight();

  const nameEl = document.getElementById('country-name');
  if (nameEl) nameEl.textContent = stormName(storm.name);
  const flagEl = document.getElementById('country-flag');
  if (flagEl) flagEl.style.display = 'none';
  setTabMode('storm');

  const section = document.getElementById('weather-section');
  if (section) {
    const wind = parseWindKmh(storm.severity);
    const windText = wind === null ? 'Unknown' : `${wind} km/h (${Math.round(wind / 1.609344)} mph)`;
    section.innerHTML = `
      <h3 class="section-title">Tropical cyclone</h3>
      <div class="weather-dark-card storm-card">
        <div><span>Alert level</span><strong><i style="background:${stormColour(storm.alert)}"></i>${esc(storm.alert || 'Unknown')}</strong></div>
        <div><span>Peak wind so far</span><strong>${windText}</strong></div>
        <div><span>Last position</span><strong>${esc(positionTime(storm.position_time) ?? 'Unknown')}</strong></div>
        <a href="#" class="storm-link">Full report on gdacs.org ↗</a>
      </div>
      <p class="storm-source">Source: GDACS. Indicative only, not an official warning.</p>`;
    section.querySelector('.storm-link')?.addEventListener('click', async e => {
      e.preventDefault();
      try { await open(stormUrl(storm.id)); } catch (err) { console.error('Failed to open URL:', err); }
    });
  }
  document.getElementById('callout-container')?.classList.remove('hidden');
}

async function selectCity(city: { name: string; lat: number; lon: number; iso2: string }) {
  console.log(`Selecting city: ${city.name} (${city.iso2})`);
  const seq = ++selectionSeq;
  hideCalloutLine();
  stopAutoSelect();
  cancelIdleTimer();

  if (autoCloseTimer !== null) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }

  globe?.pauseRotation();

  // Show callout immediately with city name + country flag
  const callout = document.getElementById('callout-container');
  const nameEl = document.getElementById('country-name');
  if (callout && nameEl) {
    nameEl.textContent = city.name;
    callout.classList.remove('hidden');
  }

  // Set flag from the ISO2 code (derivable without any fetch); hide if it fails
  const flagEl = document.getElementById('country-flag') as HTMLImageElement | null;
  if (flagEl && city.iso2) {
    const flagUrl = flagUrlForIso2(city.iso2);
    flagEl.onerror = () => { flagEl.style.display = 'none'; };
    flagEl.src = getCachedFlagUrl(city.iso2, flagUrl);
    flagEl.alt = `${city.name} flag`;
    flagEl.style.display = '';
  } else if (flagEl) {
    flagEl.style.display = 'none';
  }

  setTabMode('city');

  // Country stats for the Stats tab: bundled data first (instant, offline), live figures when they land
  renderStatsSection(null, 'Loading statistics…');
  let liveStatsShown = false;
  getCountryBasics(city.iso2).then(basics => {
    if (seq === selectionSeq && !liveStatsShown) renderStatsSection(basics, basics ? `${basics.name} — Statistics` : 'Statistics');
  });
  getCountryData(city.iso2).then(live => {
    if (!live || seq !== selectionSeq) return;
    liveStatsShown = true;
    renderStatsSection(live, `${live.name} — Statistics`);
  }).catch(() => { /* keep the bundled figures */ });

  // Fetch weather, forecast, and news in parallel (skipping whatever is turned off)
  const [weather, forecast, news] = await Promise.all([
    weatherEnabled ? fetchWeatherData(city.name, city.iso2, city) : null,
    weatherEnabled ? fetchForecastData(city.name, city.iso2, city) : null,
    newsEnabled ? fetchNewsData(city.iso2) : null,
  ]);
  if (seq !== selectionSeq) return; // user picked something else meanwhile

  renderWeatherSection(weather, forecast);

  // Render news into news section
  const newsSection = document.getElementById('news-section');
  if (newsSection) {
    const feedLabel = news?.feedType === 'country' ? `News (${esc(city.name)} region)` : 'News (World)';
    let newsHTML = `<h3 class="section-title">${feedLabel}</h3>`;
    if (news && news.headlines.length > 0) {
      newsHTML += '<div class="news-section">';
      news.headlines.slice(0, 10).forEach(headline => {
        const byline = headline.author ? `<span class="news-byline">${esc(headline.author)}</span>` : '';
        newsHTML += `
          <div class="news-item" data-url="${esc(headline.url)}">
            <a href="#" class="news-headline">${esc(headline.headline)}</a>
            ${byline}
            <div class="news-meta">
              <span class="news-source">${esc(headline.source)}</span>
              <span class="news-time">${formatTimestamp(headline.published)}</span>
            </div>
          </div>
        `;
      });
      newsHTML += '</div>';
      newsSection.innerHTML = newsHTML;
      newsSection.querySelectorAll('.news-item').forEach(item => {
        const url = item.getAttribute('data-url');
        if (isSafeExternalUrl(url)) {
          item.addEventListener('click', async (e) => {
            e.preventDefault();
            try { await open(url!); } catch (err) { console.error('Failed to open URL:', err); }
          });
        }
      });
    } else {
      newsSection.innerHTML = newsHTML + '<p class="news-unavailable">No news available</p>';
    }
  }
}

function cancelIdleTimer() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function startIdleTimer() {
  cancelIdleTimer();
  idleTimer = window.setTimeout(() => {
    idleTimer = null;
    globe?.resumeRotation();
    globe?.resetTilt();
    startAutoSelect();
  }, 5000);
}

async function selectCountry(iso2: string, isAutoSelect: boolean = false, clickedPosition?: ReturnType<Globe['getLastClickedPosition']>) {
  console.log(`Selecting country: ${iso2} (auto: ${isAutoSelect})`);
  hideCalloutLine();
  setTabMode('country');

  // Record user-initiated clicks in history
  if (!isAutoSelect) {
    const name = globe?.getCountryName(iso2) ?? iso2;
    addToHistory(iso2, name);
  }

  // Stop auto-select while a country is being displayed
  stopAutoSelect();
  cancelIdleTimer();

  // Clear any existing auto-close timer
  if (autoCloseTimer !== null) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }

  // Pause globe rotation
  if (globe) {
    globe.pauseRotation();
  }

  const seq = ++selectionSeq;
  const isCurrent = () => seq === selectionSeq;

  // The custom logo hops to a different corner on every country selection
  moveLogoToNextCorner();

  // 1. Instant: bundled metadata + World Bank snapshot (no network). Falls back to
  //    the GeoJSON name (never the ISO2 code) if the country isn't in the dataset.
  const geoName = globe?.getCountryName(iso2) ?? null;
  const fallback: CountryData = { name: resolveCountryName(null, geoName, iso2), iso2, iso3: '' };
  let data: CountryData = (await getCountryBasics(iso2)) ?? fallback;
  let news: NewsResponse | null = null;
  let newsPending = newsEnabled;
  if (!isCurrent()) return;
  updateCallout(data, null, isAutoSelect, { newsLoading: newsEnabled });

  // 2. Start the camera now; don't make the globe wait for the network.
  let cameraDone: Promise<void> = Promise.resolve();
  if (globe) {
    globe.highlightCountry(iso2);
    cameraDone = globe.animateCameraToCountry(iso2, 1000, clickedPosition ?? undefined, isAutoSelect);
  }

  // 3. Live stats and news in parallel; each re-renders as it lands (tab untouched).
  const refresh = () => updateCallout(data, news, isAutoSelect, { selectTab: false, newsLoading: newsPending });
  const statsDone = getCountryData(iso2).catch(() => null).then(fetched => {
    if (!isCurrent()) return;
    if (fetched) data = fetched;
    else console.warn(`Could not fetch data for ${iso2} — showing bundled data`);
    refresh();
  });
  const newsDone = !newsEnabled ? Promise.resolve() : fetchNewsData(iso2).catch(() => null).then(result => {
    if (!isCurrent()) return;
    news = result;
    newsPending = false;
    refresh();
  });

  await cameraDone;
  if (!isCurrent()) return;

  if (isAutoSelect) {
    showCalloutLine(iso2);
    // Close the auto-selected callout 10s after the camera arrives
    autoCloseTimer = window.setTimeout(async () => {
      await closeCallout();
    }, 10000);
  }

  await Promise.allSettled([statsDone, newsDone]);
}

function updateCallout(
  data: CountryData,
  news: NewsResponse | null = null,
  isAutoSelect: boolean = false,
  opts: { selectTab?: boolean; newsLoading?: boolean } = {},
) {
  const callout = document.getElementById('callout-container');
  const nameEl = document.getElementById('country-name');
  const statsSection = document.getElementById('stats-section');
  const newsSection = document.getElementById('news-section');

  if (!callout || !nameEl || !statsSection || !newsSection) {
    console.error('Callout elements not found');
    return;
  }

  // Set country name
  nameEl.textContent = data.name;

  // Set country flag. The URL is derivable from the ISO2 code alone, so the flag
  // renders even when country stats are unavailable. Hide it (never show broken)
  // if the image fails to load.
  const flagEl = document.getElementById('country-flag') as HTMLImageElement | null;
  if (flagEl) {
    if (data.iso2) {
      const flagUrl = data.flag || flagUrlForIso2(data.iso2);
      flagEl.onerror = () => { flagEl.style.display = 'none'; };
      flagEl.src = getCachedFlagUrl(data.iso2, flagUrl);
      flagEl.alt = `${data.name} flag`;
      flagEl.style.display = '';
    } else {
      flagEl.style.display = 'none';
    }
  }

  renderStatsSection(data);

  // Build news section HTML with feed type indicator
  const feedLabel = news?.feedType === 'country'
    ? `News (${esc(data.name)})`
    : 'News (World)';
  let newsHTML = `<h3 class="section-title">${feedLabel}</h3>`;
  if (news && news.headlines.length > 0) {
    newsHTML += '<div class="news-section">';
    // Show top 10 headlines
    const topHeadlines = news.headlines.slice(0, 10);
    topHeadlines.forEach(headline => {
      const byline = headline.author ? `<span class="news-byline">${esc(headline.author)}</span>` : '';
      newsHTML += `
        <div class="news-item" data-url="${esc(headline.url)}">
          <a href="#" class="news-headline">${esc(headline.headline)}</a>
          ${byline}
          <div class="news-meta">
            <span class="news-source">${esc(headline.source)}</span>
            <span class="news-time">${formatTimestamp(headline.published)}</span>
          </div>
        </div>
      `;
    });
    newsHTML += '</div>';
  } else {
    newsHTML += opts.newsLoading
      ? '<p class="news-unavailable">Loading headlines…</p>'
      : '<p class="news-unavailable">No news available</p>';
  }
  newsSection.innerHTML = newsHTML;

  // Add click handlers for news items
  if (news && news.headlines.length > 0) {
    const newsItems = newsSection.querySelectorAll('.news-item');
    newsItems.forEach(item => {
      const url = item.getAttribute('data-url');
      if (isSafeExternalUrl(url)) {
        item.addEventListener('click', async (e) => {
          e.preventDefault();
          try {
            await open(url!);
          } catch (error) {
            console.error('Failed to open URL:', error);
          }
        });
      }
    });
  }

  // Select tab - random for auto-select, user's remembered choice for manual.
  // Skipped on refreshes so a late data update doesn't yank the user's tab.
  if (opts.selectTab === false) {
    // keep current tab
  } else if (isAutoSelect) {
    const tabs = visibleTabs('country');
    switchTab(tabs[Math.floor(Math.random() * tabs.length)]);
  } else {
    // User's remembered tab, unless it has since been turned off
    switchTab(visibleTabs('country').includes(userSelectedTab) ? userSelectedTab : 'stats');
  }

  // Show callout
  callout.classList.remove('hidden');
}

function switchTab(tabName: 'stats' | 'news' | 'weather', isUserAction: boolean = false) {
  // Remember user's choice for country tabs (but not auto-select's random choice or city tabs)
  if (isUserAction && (tabName === 'stats' || tabName === 'news')) {
    userSelectedTab = tabName;
  }

  // Update tab button states
  const tabButtons = document.querySelectorAll('.tab-button');
  tabButtons.forEach(button => {
    if (button.getAttribute('data-tab') === tabName) {
      button.classList.add('active');
    } else {
      button.classList.remove('active');
    }
  });

  // Update tab section visibility
  const tabSections = document.querySelectorAll('.tab-section');
  tabSections.forEach(section => {
    if (section.getAttribute('data-section') === tabName) {
      section.classList.remove('hidden');
    } else {
      section.classList.add('hidden');
    }
  });
}

function startAutoSelect(interval?: number) {
  stopAutoSelect();  // always clear any existing timer first
  if (!globe) return;

  if (interval !== undefined) currentAutoSelectInterval = interval;

  autoSelectTimer = window.setInterval(() => {
    if (!globe) return;

    const countries = globe.getCountryCodes();
    if (countries.length === 0) return;

    const randomCountry = countries[Math.floor(Math.random() * countries.length)];
    console.log(`Auto-selecting: ${randomCountry}`);
    selectCountry(randomCountry, true);
  }, currentAutoSelectInterval);
}

function stopAutoSelect() {
  if (autoSelectTimer !== null) {
    clearInterval(autoSelectTimer);
    autoSelectTimer = null;
  }
}

function showCalloutLine(iso2: string) {
  const svgLine = document.getElementById('callout-line') as SVGLineElement | null;
  const svgDot  = document.getElementById('callout-dot')  as SVGCircleElement | null;
  const callout = document.getElementById('callout-container');
  if (!svgLine || !svgDot || !callout || !globe) return;

  const countryPos = globe.getCountryScreenPosition(iso2);
  if (!countryPos) { hideCalloutLine(); return; }

  const rect = callout.getBoundingClientRect();
  // Attach line to the left-centre of the callout box
  const boxX = rect.left;
  const boxY = rect.top + rect.height / 2;

  svgLine.setAttribute('x1', String(countryPos.x));
  svgLine.setAttribute('y1', String(countryPos.y));
  svgLine.setAttribute('x2', String(boxX));
  svgLine.setAttribute('y2', String(boxY));
  svgLine.setAttribute('opacity', '0.85');

  svgDot.setAttribute('cx', String(countryPos.x));
  svgDot.setAttribute('cy', String(countryPos.y));
  svgDot.setAttribute('opacity', '1');
}

function hideCalloutLine() {
  const svgLine = document.getElementById('callout-line') as SVGLineElement | null;
  const svgDot  = document.getElementById('callout-dot')  as SVGCircleElement | null;
  if (svgLine) svgLine.setAttribute('opacity', '0');
  if (svgDot)  svgDot.setAttribute('opacity', '0');
}

async function closeCallout() {
  selectionSeq++; // drop any in-flight updates for the closed selection
  hideCalloutLine();

  // Clear auto-close timer if any
  if (autoCloseTimer !== null) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }

  const callout = document.getElementById('callout-container');
  if (callout) {
    callout.classList.add('hidden');
  }
  if (globe) {
    globe.clearHighlight();
    await globe.resetCamera();
    globe.resumeRotation();
  }

  // Resume auto-select after 5s idle
  startIdleTimer();
}

async function handleClose() {
  if (isInstallingUpdate()) return; // exiting now would cancel the update (issue #75)
  console.log('Closing screensaver...');
  if (globe) {
    globe.dispose();
    globe = null;
  }
  // window.close() is a no-op for a Tauri main window, so use the Tauri window
  // API to actually close the OS window (which exits the app). Fall back to
  // window.close() for browser-only dev (npm run vite, no Tauri runtime).
  if ('__TAURI_INTERNALS__' in window) {
    try {
      await getCurrentWindow().close();
    } catch (err) {
      console.error('Failed to close Tauri window:', err);
    }
  } else {
    window.close();
  }
}

// Start the application
init();
