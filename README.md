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
- **Zoom in for more cities**: thousands of extra cities appear as you get closer, each with its current weather and
  temperature if you add an OpenWeatherMap key.
- **Tropical storms**: active cyclones worldwide are marked on the globe, coloured by alert level. Click one for details.
  Indicative only, not an official warning.
- **Live clouds** (optional): a translucent, near-real-time cloud layer from OpenWeatherMap wraps the globe and
  turns with it, refreshed every 3 hours. Needs an OpenWeatherMap key; opacity is adjustable.
- **Auto-tour**: a random country is selected on a timer. Your own clicks pause it.
- **Logo**: the Adaptive logo by default, or upload your own square logo in Settings. It fades into a corner
  of the screen and moves to a different corner every time a country is selected, so it never burns into one
  spot. Click it to open a web page of your choice (default [www.adaptive-online.com](https://www.adaptive-online.com)).
- **Works offline**: country data and a population/GDP snapshot are bundled, so cards fill instantly. Live
  figures, news and weather refresh in the background and are cached locally.

Press **Esc** to close the information card.

## Install

| | Download | Needs |
|---|---|---|
| [Windows](#windows) | [setup.exe](https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-setup-x64.exe) | Windows 10/11, 64-bit |
| [macOS](#macos) | [.dmg](https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-macos-universal.dmg) | Apple silicon or Intel |
| [Linux](#linux) | [AppImage](https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-linux-x86_64.AppImage) or [.deb](https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-linux-amd64.deb) | x86-64 |

[All releases](https://github.com/Taggs/earth-ss2/releases) include `SHA256SUMS.txt` to verify the download. Once
installed, the app updates itself (except the `.deb`): when a new version is ready it offers **Restart to update**.

> **Earth Screensaver doesn't lock your screen.** Keep your system's own lock enabled.

### Windows

Download and run
**[Earth-Screensaver-setup-x64.exe](https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-setup-x64.exe)**.
(A winget package is [awaiting approval](https://github.com/microsoft/winget-pkgs/pull/495355).)

> Until code signing is approved (see [Code signing policy](#code-signing-policy)), browsers and Windows
> SmartScreen may warn about the installer. Keep the download, then choose **More info → Run anyway**.

The installer asks for administrator approval: it installs for all users and adds Earth Screensaver to the
Windows **Screen Saver Settings** list. On first launch it offers to make it your screensaver; you can also
do that later from **Settings → Globe**.

> **Upgrading from 1.1.0 installed with the `.msi`?** Uninstall it first (Settings → Apps), then run the
> new installer. The `.msi` is no longer published.

### macOS

1. Open the [.dmg](https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-macos-universal.dmg)
   and drag **Earth Screensaver** to **Applications**. It is signed and notarised by Apple.
2. Open it from Applications. It can only update itself from there.
3. To have it start by itself, turn on **Settings → Globe → Start when idle**.

It's an app, not a macOS screen saver module, so it isn't listed under System Settings → Screen Saver.

### Linux

Any x86-64 distro. This installs the AppImage for your user, without root:

```bash
curl -fLO https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-linux-x86_64.AppImage
curl -fLO https://raw.githubusercontent.com/Taggs/earth-ss2/main/linux/install.sh
bash install.sh Earth-Screensaver-linux-x86_64.AppImage
earth-screensaver        # normal launch (also in your app menu)
earth-screensaver -s     # screensaver mode: any key exits
```

On **Omarchy 4** the installer also makes it the screensaver, in place of Omarchy's own. On
other Hyprland setups, Sway and KDE, turn on **Settings → Globe → Start when idle**, or use the **hypridle** or
**swayidle** line the installer prints, not both. GNOME and X11 can't start it when idle. Details, uninstalling and
what it changes: [linux/README.md](linux/README.md).

## Configuration

Open **Settings** with the ⚙ button. Settings are grouped into tabs:

| Tab | Setting | What it does |
|---|---|---|
| **Branding** | **Logo** | The default Adaptive logo, or your own (see below). |
| | **Show logo on screen** | Turn the logo overlay off entirely. |
| | **Logo link** | Page opened in your default browser when the logo is clicked (default `https://www.adaptive-online.com/`). Leave blank to make the logo not clickable. |
| **News** | **Show news** | Turn news off to hide the News tab in the country popup; no headlines are fetched. |
| | **NewsAPI key** *(optional)* | Wider news coverage with author bylines. Without a key, news comes from built-in RSS feeds. |
| **Weather** | **Show weather** | Turn weather off to hide the Weather tab for cities; no weather is fetched. |
| | **OpenWeatherMap key** *(optional)* | Enables the weather tab for cities. |
| | **Temperature unit** | °F or °C. |
| | **Show weather on the globe when zoomed in** | Weather icon and temperature under each city (on by default; needs an OpenWeatherMap key). |
| | **Show tropical storms** | Marks active cyclones (on by default; no key needed). Turning weather off also removes them. |
| | **Show clouds** | Live cloud layer on the globe (on by default; needs an OpenWeatherMap key). Turning weather off also removes it. |
| | **Cloud opacity** | 0–100 % (default 60). Previews live while you drag. |
| **Globe** | **Rotation speed** | How fast the globe spins. |
| | **Auto-select interval** | Seconds between automatic country picks (default 20). |
| | **Day/night lighting** | Toggle the real-time sunlight shading. |
| | **Start when idle** *(macOS, Linux)* | Start the globe after this many minutes without input (off by default, 3 minutes). It waits while a video or call keeps the display on, and it doesn't lock the screen, so set your lock, screen saver and display-off times later. |

Both API keys are free, and the app works fully without them. The Settings page links straight to each
provider's sign-up and key pages:

- **NewsAPI**: [newsapi.org/register](https://newsapi.org/register) (free tier: 100 requests/day)
- **OpenWeatherMap**: [home.openweathermap.org/users/sign_up](https://home.openweathermap.org/users/sign_up)
  (free tier). New keys can take up to 2 hours to activate.

### Adding your logo

1. Open **Settings** (⚙), go to the **Branding** tab and click **Upload logo…**.
2. Choose an image: PNG, JPEG, WebP or SVG. **Square works best**. Other shapes are shown letterboxed, and
   Settings tells you so.
3. Click **Save**. The logo fades in (0.5s) at a random corner: top left, bottom left or bottom right. Top right
   is left free for the information card.
4. Each time a country is selected, automatically or by you, the logo fades out and reappears in one of the
   other corners.

To go back to the Adaptive logo, click **Use default logo** and then **Save**; to hide the logo altogether,
untick **Show logo on screen**. Your logo is scaled to at most 512 px and kept on your machine. Only the logo
itself is clickable; while it is faded out it never blocks clicks on the globe.

Settings, including your logo, are stored on your machine only, in `%APPDATA%\com.earthscreensaver.app\config\`
(macOS: `~/Library/Application Support/com.earthscreensaver.app/config/`, Linux: `~/.local/share/com.earthscreensaver.app/config/`).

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
[World Bank Open Data API](https://data.worldbank.org) (CC BY 4.0). Extended city list from
[GeoNames](https://www.geonames.org) (CC BY 4.0). Flags from [flagcdn.com](https://flagcdn.com).
Storm data: [GDACS](https://www.gdacs.org).
Weather and cloud tiles from [OpenWeatherMap](https://openweathermap.org) (your own key).
Full attributions are in [`NOTICE`](NOTICE).

## License

Code is released under the [MIT License](LICENSE). Bundled data keeps its own licence (ODbL for country
metadata, CC BY 4.0 for World Bank figures and the GeoNames city list, public domain for borders). See [`NOTICE`](NOTICE).

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)
(application in progress; releases are unsigned until it is approved).

- Releases are built from this repository by the [release workflow](.github/workflows/release.yml) on
  GitHub-hosted runners, and each signing request is approved manually.
- Committers and reviewers: [Taggs](https://github.com/Taggs)
- Approvers: [Taggs](https://github.com/Taggs)

### Privacy

Earth Screensaver has no telemetry and no accounts. To show its content it contacts only these services, sending
nothing but the country or city being displayed (and your own API keys, if you add them):

- World Bank Open Data (population and GDP), flagcdn.com (flags)
- The news feeds listed in [`data/rss-feeds.json`](data/rss-feeds.json) and
  [`data/scrape-targets.json`](data/scrape-targets.json), and NewsAPI.org if you add a key
- GDACS (active tropical storms, once an hour), unless storms or weather are turned off
- OpenWeatherMap (city weather and cloud map tiles), only if you add a key

News and weather can each be turned off in Settings, which stops those requests.

