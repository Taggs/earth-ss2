# Next steps

Between-sessions memo. Replaced at each session close; history lives in git and the issues
([issues](https://github.com/Taggs/earth-ss2/issues), [board](https://github.com/users/Taggs/projects/10)).

Last revised: 2026-12-10.

## Current state

- **v1.3.1 released** (latest): https://github.com/Taggs/earth-ss2/releases/tag/v1.3.1 — rotation speed as
  whole multiples of real speed (number box 0–10000 + slider 0–1000, default ×300, #36). v1.3.0 shipped the #33
  batch earlier today.
- **Self-update proven end to end**: an installed v1.3.0 picked up v1.3.1, the banner appeared, and Restart installed,
  relaunched and refreshed `System32\Earth Screensaver.scr`. The release job signs with `TAURI_SIGNING_PRIVATE_KEY`.
- `main` = 343599d. Green: E2E 78/0 (Brave), cargo 27 passed / 2 ignored, all node unit suites. RSS health check:
  76 feeds, rt.com intermittently times out (#38).
- **winget**: microsoft/winget-pkgs#495355 is still waiting on a moderator. The `winget` release job (#35) is in place and
  skips itself until the `WINGET_TOKEN` secret exists.
- Milestones: **v1.3.0** closed 2026-12-10 (v1.3.0 + v1.3.1 shipped; #25 and #34 moved to v1.4.0).
  **v1.4.0** due 2027-01-28.

## Residual from 2026-12-10

- **#34 Verify v1.3.0/1.3.1 in the installed app**: the updater, `/p` preview, version, rotation and Node 24 checks are
  ticked. Still open: a tampered `.sig` is refused and an offline launch shows no error (#31), clouds vs a reference plus
  CPU/memory (#5), and offline country stats from an expired cache (#7).
- **#25 winget**: the automation has merged; the package itself still waits on the moderator.
- **#38 rt.com feed flaky**: it timed out on 2 of 4 `feed_health` runs. Opened today; this time the release went out
  anyway, because the tag command didn't stop on the failed check.
- **#32 storms**: specced today (GDACS JSON API, all basins, no key). GDACS publishes no explicit licence, so the spec
  asks for attribution plus written permission from GDACS.

## Next session (5 h)

Blocking item first. Times total 4.5 h.

| # | Item | Est. | Done when |
|---|---|---|---|
| 1 | **#38** replace or drop rt.com | 0.5 h | `cargo test feed_health -- --ignored` passes 5 runs in a row |
| 2 | **#34** updater negatives: build a test copy whose endpoint points at a hand-made `latest.json` with a corrupted signature; also launch with the network off | 1 h | install refused with nothing changed; offline launch shows no error; #34 boxes ticked |
| 3 | **#32** storm indicators: `storms.rs` fetch + 1 h cache, `stormLogic.ts`, glyphs + callout, Settings toggle, tests | 3 h | #32 criteria met against live GDACS data; E2E + unit + cargo green |

From now on, release by running `feed_health` on its own and tagging only if it passes (not a `&&` chain through `grep`).

**Needs Neil, can't be delegated** (~1 h)

- **#34**: clouds against zoom.earth at three longitudes, plus idle CPU/memory, with your OWM key. Offline country
  stats: hand-age one entry in `%APPDATA%\com.earthscreensaver.app\cache\country-cache-v2.json`, then disconnect.
- **#32**: email GDACS (https://www.gdacs.org/About/contactus.aspx) for written OK to display their storm data.
- **#25**: once #495355 merges, add the `WINGET_TOKEN` secret (classic PAT, `public_repo`).
- **#27** SignPath application; **#30** Apple Developer ID certificate and App Store Connect API key as repo secrets.
- Back up `C:\Users\User\.tauri\earth-ss2.key` offline, if not done yet.

Parked in **Plan** (not promoted by this memo): #20 cities + weather, #27 signing, #30 macOS/Linux.

## Decisions worth not relitigating

There's no decision log yet; draft entries D-01 to D-05 were proposed at the 2026-12-09 close-out and are still
waiting on approval. Until then: clouds are OWM-only (no key, no clouds). The updater signature is made in the release
job over the published bytes. The `/p` preview is a static GDI thumbnail. The country cache is pruned by key and size,
never by age. Rotation is stored in rad/s and shown as whole multiples of real speed, default ×300 (#36).
