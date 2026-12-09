# Next steps

Between-sessions memo. Replaced at each session close; history lives in git and the issues
([issues](https://github.com/Taggs/earth-ss2/issues), [board](https://github.com/users/Taggs/projects/10)).

Last revised: 2026-12-09.

## Current state

- `main` = 9b0dc60 (#33 squash-merged): nine issues shipped — Settings tab order (#29), version in footer (#22),
  usage/exit hint (#21), time-based rotation + real-Earth-speed tick (#23), stale country-cache fallback + pruning
  (#7), `/p` preview thumbnail (#28), OWM cloud overlay (#5), Node 24 actions (#26), daily self-update (#31).
- Green on main: E2E **78/0** (Brave), cargo 27 passed / 2 ignored, all node unit suites, `tsc`, `vite build`.
- **Not released.** Latest release is still v1.2.0 (unsigned). `TAURI_SIGNING_PRIVATE_KEY` is set as a repo
  secret, so the next tag publishes `latest.json`; the release job fails on purpose if that secret goes missing.
- **winget**: microsoft/winget-pkgs#495355 validated, still waiting on a moderator (#25).
- Milestones: **v1.3.0** due 2026-12-10 (open: #25, #34), **v1.4.0** due 2027-01-28 (open: #20, #27, #30, #32).

## Residual from 2026-12-09

- **#34 Verify v1.3.0 in the installed app** — everything in #33 that only an installed build or a real release
  can show: update banner/install/`.scr` refresh, tampered `.sig` refused, `/p` in the real dialog, cloud alignment
  and perf, offline country cache, slider tick alignment, no Node 20 annotations. Needs the v1.3.0 tag first.
- **#25 winget** — still waiting on the moderator; release-workflow automation of the manifest bump not started.
- `cargo clippy` reports 5 style warnings in older `main.rs` code (`sort_by_key`, `chunks_exact`, `if let` on
  `Ok`); not tracked, fix opportunistically.
- One stale agent worktree is locked under `.claude/worktrees/` (`git worktree remove -f -f` it).

## Next session (5 h) — ships v1.3.0

Blocking item first. Times total 4.5 h.

| # | Item | Est. | Done when |
|---|---|---|---|
| 1 | Release **v1.3.0**: bump `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`; tag; watch the run | 0.75 h | release has installer + `.sig` + `latest.json` + `SHA256SUMS.txt`; no Node 20 annotations (#34, #26) |
| 2 | **#34** automatable checks: `/p` against a stand-in window on the release build; offline cache with a hand-aged entry; tick alignment screenshot | 1 h | those #34 boxes ticked with evidence in a comment |
| 3 | **#31** update path: publish `v1.3.1-rc.1` (pre-release), point a test build at it, Restart → new build + new `.scr`; tamper the `.sig` | 1.25 h | #34 updater boxes ticked |
| 4 | **#25** automate winget manifest bump in `release.yml` (komac / winget-releaser) | 1 h | dry run produces a correct manifest PR, or the manual `wingetcreate update` command is in CLAUDE.md → Releasing |
| 5 | **#32** pick the storm feed (GDACS vs NHC), finish its spec | 0.5 h | #32 has source, licence and criteria; moved to Ready |

**Needs Neil, can't be delegated** — ~1 h

- **#34** — the installed-app eyeballing: clouds vs zoom.earth at three longitudes, preview monitor in Screen
  Saver Settings, idle CPU/memory.
- **#25** — a fine-grained PAT for winget-pkgs PRs (repo secret) if the automation route is taken; keep watching #495355.
- **#27** — SignPath Foundation application (still in Plan).
- **#30** — Apple Developer ID certificate + App Store Connect API key exported as repo secrets before macOS
  signing/notarisation can be built (issue is in Plan; spec says full signed launch).
- Back up `C:\Users\User\.tauri\earth-ss2.key` offline if not done — losing it strands every installed copy.

Parked in **Plan** by Neil (not promoted by this memo): #20 cities + weather, #27 signing, #30 macOS/Linux.

## Decisions worth not relitigating

No decision log yet. Until there is one, see `CLAUDE.md` and the specs in #5, #7, #28, #31: clouds are
OWM-only (no key → no clouds); the updater signature is made in the release job over the bytes actually
published (SignPath or not); the `/p` preview is a static GDI thumbnail, not a WebView; the country cache is
pruned by key and size, never by age (the stale fallback needs old entries); rotation is stored in rad/s.
