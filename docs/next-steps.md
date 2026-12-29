# Next steps

Between-sessions memo. Replaced at each session close; history lives in git and the issues
([issues](https://github.com/Taggs/earth-ss2/issues), [board](https://github.com/users/Taggs/projects/10)).

Last revised: 2026-12-28.

## Current state

- **v1.5.2** is tagged, built and signed; at session close it was waiting for the final `release` approval
  ([run](https://github.com/Taggs/earth-ss2/actions/runs/52435011354)). v1.5.1 fixed updating on Windows (#75).
  The fix is in the app that starts the update, so updating *from* v1.5.0 or earlier can still fail, and then the installer has
  to be run by hand. v1.5.1 → v1.5.2 is the first update that uses it.
- **Tropical storms** (#32) ships in v1.5.2, on by default (`storms_enabled`).
- `cargo audit` still lists advisories in `zip` 4.6.1, pinned by `tauri-plugin-updater` 2.12. It only unpacks updates
  that have passed the signature check. Update the plugin when a newer one drops it.

## Next

- **v1.5.2, once published**: check the downloads against `SHA256SUMS.txt` and `latest.json`, and copy the Windows update warning
  from the top of the v1.5.1 release notes.
- **#75** (closed): update a Windows PC from v1.5.1 to v1.5.2 with the permission prompt on. Reopen it if that fails.
- **News feeds**: rerun `feed_health` without a VPN. With one on, five feeds failed (Dhaka Tribune, The Hindu, Indian Express, Premium
  Times, Dawn), most likely bot checks.
- **Browser tests**: `openCallout` clicks fixed points, so it can hit only ocean and time out. Rerunning passes; it should aim at a country.
- **#51, #52**: fix what device testing finds, then close them.
- **#27** code signing (SignPath), so Windows stops warning about the installer.

**Needs Neil, can't be delegated**

- **#52**: test on Omarchy, then get the friend to. **#51**: get the friend to test on the Mac.
- **#32**: compare the storm markers in the desktop app with the map on gdacs.org.
- **#25**: microsoft/winget-pkgs#495355 is still waiting for a moderator.
- **#27**: SignPath application.
- New dates for the slipped targets: #25 (2026-12-10), #52 (2026-12-21), #51 (2026-12-22), #30 (2026-12-23), and milestone v1.5.0.

## Decisions worth not relitigating

There's still no decision log; reasons live in `CLAUDE.md`. For "Start when idle", see its section under macOS and Linux
builds: the login item file is the on/off switch, and only the delay is a preference.
