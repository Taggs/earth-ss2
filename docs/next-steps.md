# Next steps

Between-sessions memo. Replaced at each session close; history lives in git and the issues
([issues](https://github.com/Taggs/earth-ss2/issues), [board](https://github.com/users/Taggs/projects/10)).

Last revised: 2026-12-27.

## Current state

- **v1.4.2** is the latest release. Main also has self-update on Linux and macOS (#50), zoomed-in cities with weather
  (#20), the Check now fix (#44), the drag fix (#66), and dependency security updates, all unreleased.
- **Start when idle** for macOS and Linux (#51, #52) is in PR #71. CI has passed on all three platforms, including the
  macOS tests. The packaged app hasn't been tried with it on a real Mac or Omarchy.
- **Tropical storms** (#32) is in PR #70. It conflicts with #71 in `ci.yml` and `CLAUDE.md` only, so whichever merges
  second needs both sides kept.
- `v1.5.0-rc.1` carries only the Windows installer. `MACOS_SIGNING_ENABLED` is now `true`, so the next `-rc` will be the
  first signed macOS run.
- Milestone **v1.5.0** was due 2026-12-23 and has 6 open issues.

## Residual from 2026-12-27

- **#51, #52 Start when idle**: device tests left. They need real machines; the checks are in the comments on each issue.

## Next session (5 h)

Times total 4.5 h. Merge #70 and #71 first.

| # | Item | Est. | Done when |
|---|---|---|---|
| 1 | **#53** pre-release checks: `feed_health`, unit, cargo and E2E suites, `cargo audit`, `npm audit`, no keys in the bundles | 1.5 h | the first three #53 boxes are ticked |
| 2 | **#49** cut `v1.5.0-rc.2`, with Linux and signed macOS packages | 1.5 h | the signed run passes `codesign`, `spctl` and `stapler`; all three platforms are on the pre-release |
| 3 | **#48, #51, #52** fix what device testing finds | 1 h | each issue's own checks pass |
| 4 | **#53** README install steps, download links and limitations for each OS | 0.5 h | that #53 box is ticked |

**Needs Neil, can't be delegated**

- **#48, #52**: test on Omarchy, then get the friend to. **#49, #51**: get the friend to test on the Mac.
- **#49**: approve the `macos-sign` and `release` steps for the `-rc`.
- **#32**: written OK from GDACS before a release ships the storms.
- **#25**: microsoft/winget-pkgs#495355 is still waiting for a moderator.
- **#27**: SignPath application.
- New dates for the slipped targets: #25 (2026-12-10), #48 (2026-12-19), #49 (2026-12-20), #52 (2026-12-21),
  #51 (2026-12-22), #30 and #53 (2026-12-23), and milestone v1.5.0.

## Decisions worth not relitigating

There's still no decision log; reasons live in `CLAUDE.md`. For "Start when idle", see its section under macOS and Linux
builds: the login item file is the on/off switch, and only the delay is a preference.
