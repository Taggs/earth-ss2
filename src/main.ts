import './style.css';
import { Globe } from './globe';
import { invoke } from '@tauri-apps/api/tauri';
import { open } from '@tauri-apps/api/shell';
import { getCountryData, formatNumber, formatCurrency, CountryData, fetchWeatherData, WeatherData, fetchNewsData, NewsResponse, formatTimestamp } from './dataService';

let globe: Globe | null = null;
let selectedCountry: string | null = null;
let autoSelectTimer: number | null = null;
let userSelectedTab: 'stats' | 'weather' | 'news' = 'stats';  // Remember user's tab preference
const AUTO_SELECT_INTERVAL = 20000;  // 20 seconds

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
    const geojsonString = await invoke('load_countries_geojson') as string;
    console.log('GeoJSON received, length:', geojsonString.length);
    const geojsonData = JSON.parse(geojsonString);
    console.log('GeoJSON parsed, features:', geojsonData.features?.length);
    await globe.loadCountryBorders(geojsonData);
    console.log('Country borders loaded successfully');

    // Add click handler to globe
    const container = document.getElementById('globe-container');
    if (container) {
      container.addEventListener('click', handleGlobeClick);
    }

    // Start auto-select timer
    startAutoSelect();
  } catch (error) {
    console.error('Error loading country borders:', error);
    // Show error on screen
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
}

// Weather preferences interface
interface WeatherPreferences {
  api_url: string;
  api_key: string;
}

// Set up settings modal handlers
async function setupSettingsModal() {
  const settingsBtn = document.getElementById('settings-btn');
  const settingsModal = document.getElementById('settings-modal');
  const settingsCloseBtn = document.getElementById('settings-close-btn');
  const settingsSaveBtn = document.getElementById('settings-save-btn');
  const settingsCancelBtn = document.getElementById('settings-cancel-btn');
  const openweatherLink = document.getElementById('openweather-link');
  const apiUrlInput = document.getElementById('weather-api-url') as HTMLInputElement;
  const apiKeyInput = document.getElementById('weather-api-key') as HTMLInputElement;

  if (!settingsBtn || !settingsModal || !settingsCloseBtn || !settingsSaveBtn || !settingsCancelBtn) {
    console.error('Settings modal elements not found');
    return;
  }

  // Load current preferences
  async function loadPreferences() {
    try {
      const prefs = await invoke<WeatherPreferences>('get_weather_preferences');
      if (apiUrlInput) apiUrlInput.value = prefs.api_url;
      if (apiKeyInput) apiKeyInput.value = prefs.api_key;
    } catch (error) {
      console.error('Failed to load preferences:', error);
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
      api_key: apiKeyInput?.value || ''
    };

    try {
      await invoke('save_weather_preferences', { prefs });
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
    // Stop auto-select timer when user clicks (will resume when callout closed)
    stopAutoSelect();
    selectCountry(iso2, false);  // false = user-initiated, don't auto-close
  }
}

let autoCloseTimer: number | null = null;

async function selectCountry(iso2: string, isAutoSelect: boolean = false) {
  console.log(`Selecting country: ${iso2} (auto: ${isAutoSelect})`);
  selectedCountry = iso2;

  // Clear any existing auto-close timer
  if (autoCloseTimer !== null) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }

  // Pause globe rotation
  if (globe) {
    globe.pauseRotation();
  }

  // Fetch country data
  const data = await getCountryData(iso2);
  if (!data) {
    console.error(`Failed to get data for ${iso2}`);
    return;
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
    await globe.animateCameraToCountry(iso2);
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
    weatherHTML += `
      <div class="weather-section">
        <div class="stat-item">
          <span class="stat-label">Location:</span>
          <span class="stat-value">${data.capital}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">Temperature:</span>
          <span class="stat-value">${Math.round(weather.temp)}°${weather.temp_unit}</span>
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
    // Show top 5 headlines
    const topHeadlines = news.headlines.slice(0, 5);
    topHeadlines.forEach(headline => {
      newsHTML += `
        <div class="news-item" data-url="${headline.url}">
          <a href="#" class="news-headline">${headline.headline}</a>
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

function startAutoSelect() {
  if (!globe) return;

  autoSelectTimer = window.setInterval(() => {
    if (!globe) return;

    const countries = globe.getCountryCodes();
    if (countries.length === 0) return;

    const randomCountry = countries[Math.floor(Math.random() * countries.length)];
    console.log(`Auto-selecting: ${randomCountry}`);
    selectCountry(randomCountry, true);  // true = auto-selected
  }, AUTO_SELECT_INTERVAL);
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
