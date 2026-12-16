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

Windows 10/11 (64-bit). Linux is in testing: see [Linux](#linux-in-testing).

### Recommended: winget

```powershell
winget install Taggs.EarthScreensaver
```

winget installs straight from this repo's GitHub release without a browser download, so you won't get
the browser's "dangerous download" warning. Upgrade later with `winget upgrade Taggs.EarthScreensaver`.

### Or download the installer

**[⬇ Earth-Screensaver-setup-x64.exe](https://github.com/Taggs/earth-ss2/releases/latest/download/Earth-Screensaver-setup-x64.exe)**
([all releases](https://github.com/Taggs/earth-ss2/releases), with `SHA256SUMS.txt` to verify the download)

> Until code signing is approved (see [Code signing policy](#code-signing-policy)), browsers and Windows
> SmartScreen may warn about the installer. Keep the download, then choose **More info → Run anyway**.

The installer asks for administrator approval: it installs for all users and adds Earth Screensaver to the
Windows **Screen Saver Settings** list. On first launch it offers to make it your screensaver; you can also
do that later from **Settings → Globe**.

> **Upgrading from 1.1.0 installed with the `.msi`?** Uninstall it first (Settings → Apps), then run the
> new installer. The `.msi` is no longer published.

### Linux (in testing)

Test builds (x86-64 AppImage and `.deb`, not yet released) are attached to each
[CI run](https://github.com/Taggs/earth-ss2/actions/workflows/ci.yml) as `test-build-linux`; downloading them needs a
GitHub login. To install the AppImage for your user:

```bash
install -Dm755 Earth*.AppImage ~/.local/bin/earth-screensaver
~/.local/bin/earth-screensaver      # normal launch
~/.local/bin/earth-screensaver -s   # screensaver mode: any key exits
```

On Arch and Omarchy, AppImages need `sudo pacman -S --needed fuse2`.

> **Earth Screensaver doesn't lock your screen.** Keep your desktop's own lock enabled.

#### Start when idle on Omarchy 4

Omarchy has no setting for a different screensaver, so this uses `swayidle` to start the globe and leaves Omarchy's lock
alone.

1. Install `swayidle`: `sudo pacman -S --needed swayidle`
2. In `~/.config/omarchy/shell.json`, turn off Omarchy's screensaver but keep the lock. Times are seconds since you went
   idle, so the globe below shows from 2½ minutes until the lock at 10:

   ```json
   "idle": { "screensaver": 0, "lock": 600 }
   ```

3. Save this as `~/.local/bin/earth-screensaver-idle` and run `chmod +x` on it. It respects Omarchy's
   **Stay awake** toggle and never starts a second copy:

   ```bash
   #!/bin/bash
   [[ -e ~/.local/state/omarchy/indicators/stay-awake ]] && exit
   exec flock -n "$XDG_RUNTIME_DIR/earth-screensaver.lock" ~/.local/bin/earth-screensaver -s
   ```

4. Add this to `~/.config/hypr/autostart.lua`, then log out and back in:

   ```lua
   o.launch_on_start("swayidle timeout 150 ~/.local/bin/earth-screensaver-idle")
   ```

#### Start when idle with hypridle

On older Omarchy versions and other Hyprland setups, use the same script in `~/.config/hypr/hypridle.conf`. Replace any
existing screensaver listener and keep the lock listener, with a longer timeout:

```
listener {
    timeout = 150
    on-timeout = ~/.local/bin/earth-screensaver-idle
}
```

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
| | **Show clouds** | Live cloud layer on the globe (on by default; needs an OpenWeatherMap key). Turning weather off also removes it. |
| | **Cloud opacity** | 0–100 % (default 60). Previews live while you drag. |
| **Globe** | **Rotation speed** | How fast the globe spins. |
| | **Auto-select interval** | Seconds between automatic country picks (default 20). |
| | **Day/night lighting** | Toggle the real-time sunlight shading. |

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
(Linux: `~/.local/share/com.earthscreensaver.app/config/`).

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
Weather and cloud tiles from [OpenWeatherMap](https://openweathermap.org) (your own key).
Full attributions are in [`NOTICE`](NOTICE).

## License

Code is released under the [MIT License](LICENSE). Bundled data keeps its own licence (ODbL for country
metadata, CC BY 4.0 for World Bank figures, public domain for borders). See [`NOTICE`](NOTICE).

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
- OpenWeatherMap (city weather and cloud map tiles), only if you add a key

News and weather can each be turned off in Settings, which stops those requests.

