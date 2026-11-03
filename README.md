# Earth Screensaver

A 3D spinning globe for your desktop. It picks a country every few seconds, flies the camera to it, and shows
an information card with the country's flag, key statistics and the latest news headlines. Click any country or
city yourself to explore.

![Earth Screensaver showing a country callout and a custom logo (top left)](docs/screenshot.jpg)

## What it does

- **Interactive 3D globe**: every country is clickable, including all the islands of archipelago nations.
- **Day/night lighting**: the sunlit half of the globe follows the real position of the sun.
- **Country cards**: flag, population, GDP, GDP per capita, capital, languages and area.
- **News**: top 10 headlines for the selected country, falling back to world news. Click a headline to open it
  in your browser.
- **Weather** (optional): click a city to see current conditions and a 5-day forecast.
- **Auto-tour**: a random country is selected on a timer. Your own clicks pause it.
- **Your logo** (optional): upload a square logo in Settings. It fades into a corner of the screen and moves
  to a different corner every time a country is selected, so it never burns into one spot.
- **Works offline**: country data and a population/GDP snapshot are bundled, so cards fill instantly. Live
  figures, news and weather refresh in the background and are cached locally.

Press **Esc** to close the information card.

## Releases

**[⬇ Download the latest Windows installer](https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-setup-x64.exe)**
(Windows 10/11, 64-bit)

See [all releases](https://github.com/Taggs/earth-ss2/releases) for release notes and the `.msi` installer.

> The installer is not code-signed yet, so Windows SmartScreen may warn you. Choose **More info → Run anyway**.

## Configuration

Open **Settings** with the ⚙ button.

| Setting | What it does |
|---|---|
| **Logo** *(optional)* | Show your own logo on screen (see below). |
| **NewsAPI key** *(optional)* | Wider news coverage with author bylines. Without a key, news comes from built-in RSS feeds. |
| **OpenWeatherMap key** *(optional)* | Enables the weather tab for cities. |
| **Temperature unit** | °F or °C. |
| **Rotation speed** | How fast the globe spins. |
| **Auto-select interval** | Seconds between automatic country picks (default 20). |
| **Day/night lighting** | Toggle the real-time sunlight shading. |

Both API keys are free, and the app works fully without them. The Settings page links straight to each
provider's sign-up and key pages:

- **NewsAPI**: [newsapi.org/register](https://newsapi.org/register) (free tier: 100 requests/day)
- **OpenWeatherMap**: [home.openweathermap.org/users/sign_up](https://home.openweathermap.org/users/sign_up)
  (free tier). New keys can take up to 2 hours to activate.

### Adding your logo

1. Open **Settings** (⚙) and, under **Branding — Logo**, click **Upload logo…**.
2. Choose an image: PNG, JPEG, WebP or SVG. **Square works best**. Other shapes are shown letterboxed, and
   Settings tells you so.
3. Click **Save**. The logo fades in (0.5s) at a random corner: top left, bottom left or bottom right. Top right
   is left free for the information card.
4. Each time a country is selected, automatically or by you, the logo fades out and reappears in one of the
   other corners.

To take it off, click **Remove** and then **Save**. The logo is scaled to at most 512 px and kept on your
machine. It never blocks clicks on the globe.

Settings, including your logo, are stored on your machine only, in `%APPDATA%\com.earthscreensaver.app\config\`.

## Building from source

Requirements: [Node.js](https://nodejs.org) 18+, [Rust](https://rustup.rs), and on Windows the Visual Studio
**Desktop development with C++** workload (MSVC + Windows SDK).

```bash
npm install
npm run dev     # run with hot reload
npm run build   # build installers into src-tauri/target/release/bundle/
```

Built with [Tauri](https://tauri.app) (Rust) and [Three.js](https://threejs.org).

## Data sources

Country borders from [Natural Earth](https://www.naturalearthdata.com) (public domain). Country metadata from
[mledoze/countries](https://github.com/mledoze/countries) (ODbL). Population and GDP from the
[World Bank Open Data API](https://data.worldbank.org) (CC BY 4.0). Flags from [flagcdn.com](https://flagcdn.com).
Full attributions are in [`NOTICE`](NOTICE).

## License

Code is released under the [MIT License](LICENSE). Bundled data keeps its own licence (ODbL for country
metadata, CC BY 4.0 for World Bank figures, public domain for borders). See [`NOTICE`](NOTICE).
