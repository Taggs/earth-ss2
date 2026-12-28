# Next steps

Between-sessions memo. Replaced at each session close; history lives in git and the issues
([issues](https://github.com/Taggs/earth-ss2/issues), [board](https://github.com/users/Taggs/projects/10)).

Last revised: 2026-12-28.

## Current state

- **v1.5.0** is out: the first release with macOS and Linux downloads. **v1.5.1** fixes updating on Windows (#75) and makes
  "Check now" close Settings. The fix is in the app that starts the update, so it helps from v1.5.1 onwards: updating *to* v1.5.1
  can still fail on Windows, and then the installer has to be run by hand.
- **Tropical storms** (#32) is ready in draft PR #70, waiting for GDACS.
- `cargo audit` still lists advisories in `zip` 4.6.1, pinned by `tauri-plugin-updater` 2.12. It only unpacks updates
  that have passed the signature check. Update the plugin when a newer one drops it.

## Next

- **#75**: close once an update from v1.5.1 has installed on a Windows PC with the permission prompt on.
- **#48, #49, #50, #51, #52**: fix what device testing finds, then close them.
- **#27** code signing (SignPath), so Windows stops warning about the installer.

**Needs Neil, can't be delegated**

- **#48, #52**: test on Omarchy, then get the friend to. **#49, #51**: get the friend to test on the Mac.
- **#32**: written OK from GDACS before a release ships the storms.
- **#25**: microsoft/winget-pkgs#495355 is still waiting for a moderator.
- **#27**: SignPath application.
- New dates for the slipped targets: #25 (2026-12-10), #48 (2026-12-19), #49 (2026-12-20), #52 (2026-12-21),
  #51 (2026-12-22), #30 and #53 (2026-12-23), and milestone v1.5.0.

## Decisions worth not relitigating

There's still no decision log; reasons live in `CLAUDE.md`. For "Start when idle", see its section under macOS and Linux
builds: the login item file is the on/off switch, and only the delay is a preference.
