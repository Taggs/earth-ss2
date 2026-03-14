import './style.css';
import { Globe } from './globe';
import { invoke } from '@tauri-apps/api/tauri';

declare const window: Window & { __TAURI_IPC__?: unknown };
import { open } from '@tauri-apps/api/shell';
import { getCountryData, formatNumber, formatCurrency, CountryData, fetchWeatherData, WeatherData, fetchNewsData, NewsResponse, formatTimestamp, getCachedFlagUrl } from './dataService';

let globe: Globe | null = null;
let selectedCountry: string | null = null;
let autoSelectTimer: number | null = null;
let userSelectedTab: 'stats' | 'weather' | 'news' = 'stats';  // Remember user's tab preference
let currentAutoSelectInterval = 20000;  // ms; updated when preferences are loaded/saved
let temperatureUnit: string = 'F';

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
  console.log('Globe initialized');

  // Load country borders
  try {
    console.log('Loading country borders...');
    let geojsonData: any;
    if ('__TAURI_IPC__' in window) {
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

    // Hide loading overlay
    const loadingOverlay = document.getElementById('loading-overlay');
    if (loadingOverlay) {
      loadingOverlay.classList.add('hidden');
      // Remove from DOM after transition
      loadingOverlay.addEventListener('transitionend', () => loadingOverlay.remove(), { once: true });
    }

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

  // Set up ESC key to close callout or exit app
  document.addEventListener('keydown', async (e) => {
    if (e.key === 'Escape') {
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
        switchTab(tabName as 'stats' | 'weather' | 'news', true);  // true = user action
      }
    });
  });

  // Comment out API test - we'll test with real interactions now
  // testAPIIntegration();

  // Set up settings modal
  setupSettingsModal();

  // Windows screensaver /c mode: open settings immediately when signaled by Rust backend
  window.addEventListener('screensaver-configure', () => {
    const settingsModal = document.getElementById('settings-modal');
    if (settingsModal) {
      settingsModal.classList.remove('hidden');
    }
  });

  // Windows screensaver /s mode: any keypress exits (standard screensaver behavior).
  // Mouse interaction (click/drag) is intentionally kept so users can explore the globe;
  // keyboard is reserved for dismissal since there are no keyboard interactions in the UI.
  if ((window as any).__SCREENSAVER_RUN__) {
    document.addEventListener('keydown', () => handleClose(), { once: true });
  }

  // Apply saved globe preferences on startup
  try {
    const savedGlobePrefs = await invoke<GlobePreferences>('get_globe_preferences');
    temperatureUnit = savedGlobePrefs.temperature_unit;
    globe?.setRotationSpeed(savedGlobePrefs.rotation_speed);
    // Restart auto-select with the saved interval (replaces the default-interval timer started above)
    startAutoSelect(savedGlobePrefs.auto_select_interval * 1000);
  } catch (error) {
    console.error('Failed to load globe preferences on startup:', error);
  }
}

// Weather preferences interface
interface WeatherPreferences {
  api_url: string;
  api_key: string;
  news_api_key: string;
}

// Globe preferences interface
interface GlobePreferences {
  rotation_speed: number;
  auto_select_interval: number;
  temperature_unit: string;
}

// Set up settings modal handlers
async function setupSettingsModal() {
  const settingsBtn = document.getElementById('settings-btn');
  const settingsModal = document.getElementById('settings-modal');
  const settingsCloseBtn = document.getElementById('settings-close-btn');
  const settingsSaveBtn = document.getElementById('settings-save-btn');
  const settingsCancelBtn = document.getElementById('settings-cancel-btn');
  const openweatherLink = document.getElementById('openweather-link');
  const newsapiLink = document.getElementById('newsapi-link');
  const apiUrlInput = document.getElementById('weather-api-url') as HTMLInputElement;
  const apiKeyInput = document.getElementById('weather-api-key') as HTMLInputElement;
  const newsApiKeyInput = document.getElementById('news-api-key') as HTMLInputElement;
  const rotationSpeedInput = document.getElementById('rotation-speed') as HTMLInputElement;
  const rotationSpeedValue = document.getElementById('rotation-speed-value') as HTMLSpanElement;
  const autoSelectIntervalInput = document.getElementById('auto-select-interval') as HTMLInputElement;
  const temperatureUnitSelect = document.getElementById('temperature-unit') as HTMLSelectElement;

  if (!settingsBtn || !settingsModal || !settingsCloseBtn || !settingsSaveBtn || !settingsCancelBtn) {
    console.error('API Settings modal elements not found');
    return;
  }

  // Update rotation speed display in real-time
  if (rotationSpeedInput && rotationSpeedValue) {
    rotationSpeedInput.addEventListener('input', () => {
      rotationSpeedValue.textContent = rotationSpeedInput.value;
    });
  }

  // Load current preferences
  async function loadPreferences() {
    try {
      const prefs = await invoke<WeatherPreferences>('get_weather_preferences');
      if (apiUrlInput) apiUrlInput.value = prefs.api_url;
      if (apiKeyInput) apiKeyInput.value = prefs.api_key;
      if (newsApiKeyInput) newsApiKeyInput.value = prefs.news_api_key || '';
    } catch (error) {
      console.error('Failed to load weather preferences:', error);
    }
    try {
      const globePrefs = await invoke<GlobePreferences>('get_globe_preferences');
      if (rotationSpeedInput) {
        rotationSpeedInput.value = String(globePrefs.rotation_speed);
        if (rotationSpeedValue) rotationSpeedValue.textContent = String(globePrefs.rotation_speed);
      }
      if (autoSelectIntervalInput) autoSelectIntervalInput.value = String(globePrefs.auto_select_interval);
      if (temperatureUnitSelect) temperatureUnitSelect.value = globePrefs.temperature_unit;
    } catch (error) {
      console.error('Failed to load globe preferences:', error);
    }
  }

  // Open settings modal
  settingsBtn.addEventListener('click', async () => {
    await loadPreferences();
    settingsModal.classList.remove('hidden');
  });

  // Close settings modal (X button)
  settingsCloseBtn.addEventListener('click', () => {
    settingsModal.classList.add('hidden');
  });

  // Cancel button
  settingsCancelBtn.addEventListener('click', () => {
    settingsModal.classList.add('hidden');
  });

  // Save button
  settingsSaveBtn.addEventListener('click', async () => {
    const prefs: WeatherPreferences = {
      api_url: apiUrlInput?.value || 'https://api.openweathermap.org/data/2.5',
      api_key: apiKeyInput?.value || '',
      news_api_key: newsApiKeyInput?.value || '',
    };

    try {
      await invoke('save_weather_preferences', { prefs });

      const globePrefs: GlobePreferences = {
        rotation_speed: parseFloat(rotationSpeedInput?.value ?? '0.001'),
        auto_select_interval: parseInt(autoSelectIntervalInput?.value ?? '20', 10),
        temperature_unit: temperatureUnitSelect?.value ?? 'F'
      };
      await invoke('save_globe_preferences', { prefs: globePrefs });

      // Apply changes immediately
      globe?.setRotationSpeed(globePrefs.rotation_speed);
      temperatureUnit = globePrefs.temperature_unit;
      if (autoSelectTimer !== null) {
        stopAutoSelect();
        startAutoSelect(globePrefs.auto_select_interval * 1000);
      }

      console.log('Preferences saved successfully');
      settingsModal.classList.add('hidden');
    } catch (error) {
      console.error('Failed to save preferences:', error);
      alert('Failed to save settings. Please try again.');
    }
  });

  // Open OpenWeatherMap link in browser
  if (openweatherLink) {
    openweatherLink.addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await open('https://openweathermap.org/api');
      } catch (error) {
        console.error('Failed to open URL:', error);
      }
    });
  }

  // Open NewsAPI link in browser
  if (newsapiLink) {
    newsapiLink.addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await open('https://newsapi.org');
      } catch (error) {
        console.error('Failed to open URL:', error);
      }
    });
  }

  // Close modal when clicking outside
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) {
      settingsModal.classList.add('hidden');
    }
  });
}

// Test function to verify API integrations work
async function testAPIIntegration() {
  console.log('Testing API integration...');

  // Test with a few sample countries
  const testCountries = ['US', 'GB', 'JP', 'BR', 'IN'];

  for (const countryCode of testCountries) {
    try {
      const data = await getCountryData(countryCode);
      if (data) {
        console.log(`${data.name} (${data.iso2}):`);
        console.log(`  Population: ${formatNumber(data.population)}`);
        console.log(`  GDP: ${formatCurrency(data.gdp)}`);
        console.log(`  Capital: ${data.capital || 'N/A'}`);
        console.log(`  Region: ${data.region || 'N/A'}`);
        console.log(`  Languages: ${data.languages?.join(', ') || 'N/A'}`);
        console.log('---');
      }
    } catch (error) {
      console.error(`Failed to fetch data for ${countryCode}:`, error);
    }

    // Small delay to avoid rate limiting
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  console.log('API integration test complete!');
}

function handleGlobeClick(event: MouseEvent) {
  if (!globe) return;

  const iso2 = globe.getCountryAtPoint(event.clientX, event.clientY);
  if (iso2) {
    console.log(`Clicked country: ${iso2}`);
    const clickedPosition = globe.getLastClickedPosition();
    selectCountry(iso2, false, clickedPosition ?? undefined);
  }
}

let autoCloseTimer: number | null = null;

async function selectCountry(iso2: string, isAutoSelect: boolean = false, clickedPosition?: ReturnType<Globe['getLastClickedPosition']>) {
  console.log(`Selecting country: ${iso2} (auto: ${isAutoSelect})`);
  selectedCountry = iso2;

  // Stop auto-select while a country is being displayed
  stopAutoSelect();

  // Clear any existing auto-close timer
  if (autoCloseTimer !== null) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }

  // Pause globe rotation
  if (globe) {
    globe.pauseRotation();
  }

  // Fetch country data; fall back to a minimal offline record rather than silently failing
  const fetchedData = await getCountryData(iso2);
  const data: CountryData = fetchedData ?? {
    name: iso2,
    iso2: iso2,
    iso3: '',
  };
  if (!fetchedData) {
    console.warn(`Could not fetch data for ${iso2} — showing offline fallback`);
  }

  // Fetch weather data for capital city
  let weatherData: WeatherData | null = null;
  if (data.capital) {
    console.log(`Fetching weather for ${data.capital}...`);
    try {
      weatherData = await fetchWeatherData(data.capital);
      console.log('Weather data received:', weatherData);
    } catch (err) {
      console.error('Weather fetch error:', err);
    }
  }

  // Fetch news data for country
  console.log(`Fetching news for ${iso2}...`);
  const newsData = await fetchNewsData(iso2);

  // Update UI
  updateCallout(data, weatherData, newsData, isAutoSelect);

  // Trigger globe effects
  if (globe) {
    globe.highlightCountry(iso2);
    await globe.animateCameraToCountry(iso2, 1000, clickedPosition ?? undefined);
  }

  // If auto-selected, set timer to close callout after 10 seconds
  if (isAutoSelect) {
    autoCloseTimer = window.setTimeout(async () => {
      await closeCallout();
    }, 10000);  // 10 seconds
  }
}

function updateCallout(data: CountryData, weather: WeatherData | null = null, news: NewsResponse | null = null, isAutoSelect: boolean = false) {
  const callout = document.getElementById('callout-container');
  const nameEl = document.getElementById('country-name');
  const statsSection = document.getElementById('stats-section');
  const weatherSection = document.getElementById('weather-section');
  const newsSection = document.getElementById('news-section');

  if (!callout || !nameEl || !statsSection || !weatherSection || !newsSection) {
    console.error('Callout elements not found');
    return;
  }

  // Set country name
  nameEl.textContent = data.name;

  // Set country flag (use pre-loaded blob URL if ready, else fall back to remote URL)
  const flagEl = document.getElementById('country-flag') as HTMLImageElement | null;
  if (flagEl) {
    if (data.flag) {
      flagEl.src = getCachedFlagUrl(data.iso2, data.flag);
      flagEl.alt = `${data.name} flag`;
      flagEl.style.display = '';
    } else {
      flagEl.style.display = 'none';
    }
  }

  // Build stats section HTML
  const statsHTML = `
    <h3 class="section-title">Statistics</h3>
    <div class="stat-item">
      <span class="stat-label">Population:</span>
      <span class="stat-value">${formatNumber(data.population)}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">GDP:</span>
      <span class="stat-value">${formatCurrency(data.gdp)}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">Capital:</span>
      <span class="stat-value">${data.capital || 'N/A'}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">Region:</span>
      <span class="stat-value">${data.region || 'N/A'}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">Languages:</span>
      <span class="stat-value">${data.languages?.join(', ') || 'N/A'}</span>
    </div>
    <div class="stat-item">
      <span class="stat-label">Area:</span>
      <span class="stat-value">${formatNumber(data.area)} km²</span>
    </div>
  `;
  statsSection.innerHTML = statsHTML;

  // Build weather section HTML
  let weatherHTML = '<h3 class="section-title">Weather</h3>';
  if (weather) {
    const iconUrl = weather.icon
      ? `https://openweathermap.org/img/wn/${weather.icon}@2x.png`
      : '';
    weatherHTML += `
      <div class="weather-section">
        ${iconUrl ? `<img class="weather-icon" src="${iconUrl}" alt="${weather.conditions}" onerror="this.style.display='none'">` : ''}
        <div class="stat-item">
          <span class="stat-label">Location:</span>
          <span class="stat-value">${data.capital || 'N/A'}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">Temperature:</span>
          <span class="stat-value">${temperatureUnit === 'C' ? Math.round((weather.temp - 32) * 5 / 9) : Math.round(weather.temp)}°${temperatureUnit}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">Conditions:</span>
          <span class="stat-value">${weather.conditions}</span>
        </div>
        <div class="stat-item weather-updated">
          <span class="stat-label">Updated:</span>
          <span class="stat-value">${formatTimestamp(weather.last_updated)}</span>
        </div>
      </div>
    `;
  } else {
    weatherHTML += `
      <div class="weather-section">
        <p class="weather-unavailable">Weather data unavailable</p>
      </div>
    `;
  }
  weatherSection.innerHTML = weatherHTML;

  // Build news section HTML with feed type indicator
  const feedLabel = news?.feedType === 'country'
    ? `News (${data.name})`
    : 'News (World)';
  let newsHTML = `<h3 class="section-title">${feedLabel}</h3>`;
  if (news && news.headlines.length > 0) {
    newsHTML += '<div class="news-section">';
    // Show top 10 headlines
    const topHeadlines = news.headlines.slice(0, 10);
    topHeadlines.forEach(headline => {
      const byline = headline.author ? `<span class="news-byline">${headline.author}</span>` : '';
      newsHTML += `
        <div class="news-item" data-url="${headline.url}">
          <a href="#" class="news-headline">${headline.headline}</a>
          ${byline}
          <div class="news-meta">
            <span class="news-source">${headline.source}</span>
            <span class="news-time">${formatTimestamp(headline.published)}</span>
          </div>
        </div>
      `;
    });
    newsHTML += '</div>';
  } else {
    newsHTML += '<p class="news-unavailable">No news available</p>';
  }
  newsSection.innerHTML = newsHTML;

  // Add click handlers for news items
  if (news && news.headlines.length > 0) {
    const newsItems = newsSection.querySelectorAll('.news-item');
    newsItems.forEach(item => {
      const url = item.getAttribute('data-url');
      if (url) {
        item.addEventListener('click', async (e) => {
          e.preventDefault();
          try {
            await open(url);
          } catch (error) {
            console.error('Failed to open URL:', error);
          }
        });
      }
    });
  }

  // Select tab - random for auto-select, user's remembered choice for manual
  if (isAutoSelect) {
    const tabs: ('stats' | 'weather' | 'news')[] = ['stats', 'weather', 'news'];
    const randomTab = tabs[Math.floor(Math.random() * tabs.length)];
    switchTab(randomTab);
  } else {
    switchTab(userSelectedTab);  // Use user's remembered tab preference
  }

  // Show callout
  callout.classList.remove('hidden');
}

function switchTab(tabName: 'stats' | 'weather' | 'news', isUserAction: boolean = false) {
  // Remember user's choice (but not auto-select's random choice)
  if (isUserAction) {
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

async function closeCallout() {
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
  selectedCountry = null;

  // Resume auto-select timer
  startAutoSelect();
}

function handleClose() {
  console.log('Closing screensaver...');
  if (globe) {
    globe.dispose();
    globe = null;
  }
  // In a real screensaver, this would close the window
  // For dev, we'll just log
  window.close();
}

// Start the application
init();
