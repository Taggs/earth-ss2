# Next steps

Between-sessions memo. Replaced at each session close; history lives in git and the issues.

## Current state (2026-11-04)

- **v1.1.0 released** (latest): https://github.com/Taggs/earth-ss2/releases/tag/v1.1.0 — default Adaptive
  logo, clickable logo link, Show-logo toggle, News/Weather on/off toggles, tabbed Settings, globe-jump fix.
- `main` = f22d984 (#16 squash-merged). Tests green: E2E 66/0, logo 40, cargo 8, regression 45,
  data-integrity 12, label-scale 9, sun 17.
- Repo is still **private**, so the README "latest download" link 404s for anonymous users until it is made public.

## Residual from this session

- #17 — release-app verification of the globe-jump fix, the weather toggle on a city click, and a real
  logo click. Stopped because those were only verified on the dev server.

## Next session (5 h)

| Time | Item | Done when |
|---|---|---|
| 0.5 h | #17 verify v1.1.0 in the installed app | all three criteria ticked on the installed build |
| 2.5 h | #7 country cache: stale offline fallback + eviction | offline selection shows cached stats; cache capped |
| 1.5 h | #8 dedupe helpers in main.rs / globe.ts drag handlers | no behaviour change; all suites still green |

Needs you (≈5 min): decide when to make the repo public (`gh repo edit --visibility public`).

## Decisions worth not relitigating

See `CLAUDE.md` → Critical Implementation Details and Completed (camera azimuth rebase, bundled
country metadata, RSS health check, resource bundling map form).
