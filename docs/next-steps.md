# Next steps

Between-sessions memo. Replaced at each session close; history lives in git and the issues
([issues](https://github.com/Taggs/earth-ss2/issues), [board](https://github.com/users/Taggs/projects/10)).

Last revised: 2026-12-14.

## Current state

- **v1.4.2 released** (latest): https://github.com/Taggs/earth-ss2/releases/tag/v1.4.2. It cuts idle CPU from ~9% to
  ~2–3% (#34; the click meshes are no longer drawn, the borders are merged into one draw call, and the globe renders
  at 30 fps while idle). It also stops the ticker showing "−0.00%", and swaps Antara (ID) for detik.com.
  Earlier today: v1.4.0, the stock ticker (#39), and v1.4.1, the accent-coloured callout (#40).
- `main` = 1138437. Green: E2E 102/0 (Brave), cargo 38 passed / 3 ignored, all node unit suites, `feed_health` 76/76.
- #34's memory target was raised to < 800 MB by the owner today; an empty WebView2 window already uses ~250 MB.
- **winget**: the job still skips itself (no `WINGET_TOKEN`); #25 waits on the winget-pkgs moderator.
- Milestone **v1.4.0** due 2027-01-28: 7 open, 4 closed.

## Residual from 2026-12-14

- **#34 Verify installed app** — passed today: offline launch (#31), offline stats from an expired cache (#7), cloud
  alignment / opacity / readability / no-key (#5). Still open: the tampered `.sig` check (left out on purpose today),
  and idle CPU/memory measured on the *installed* v1.4.2 (the fix was measured in the dev build only).
- **#44 Update banner hidden behind Settings** — logged today, decided: close Settings when an update is found, warn
  first if there are unsaved edits; "You are up to date" otherwise.
- **#38 rt.com flaky** — passed both `feed_health` runs today; Antara failed instead and was replaced.

## Next session (5 h)

Blocking item first. Times total 4.5 h.

| # | Item | Est. | Done when |
|---|---|---|---|
| 1 | **#44** Check now: close Settings on update (warn on unsaved edits), "You are up to date" otherwise; pure helper in `updateLogic.ts` | 1.5 h | #44 criteria ticked; `tests/update-check.test.mjs` covers result → UI action; E2E green |
| 2 | **#34** tampered `.sig`: build a test copy whose endpoint points at a hand-made `latest.json` with a corrupted signature | 1 h | install refused with nothing changed; #31 box ticked |
| 3 | **#32** storm indicators, first slice: `storms.rs` fetch + 1 h cache, `stormLogic.ts` with tests | 2 h | cargo + unit tests green against a recorded GDACS response |

Release by running `feed_health` on its own and tagging only if it passes.

**Needs Neil, can't be delegated** (~1 h)

- **#34**: update the installed app to v1.4.2 (Settings → Globe → Check now → Restart to update), then let the session
  re-measure idle CPU (< 5%) and memory (< 800 MB) and tick #5.
- **Slipped target dates** — set new ones: #34 (2026-12-10), #25 (2026-12-10), #38 (2026-12-11).
- **#32**: written OK from GDACS to display their storm data.
- **#25**: once microsoft/winget-pkgs#495355 merges, add the `WINGET_TOKEN` secret (classic PAT, `public_repo`).
- **#27** SignPath application; **#30** Apple Developer ID certificate and App Store Connect API key.
- Back up `C:\Users\User\.tauri\earth-ss2.key` offline, if not done yet.

Parked in **Plan** (not promoted by this memo): #20 cities + weather, #27 signing, #30 macOS/Linux.

## Decisions worth not relitigating

There's no decision log yet; draft entries D-01 to D-05 were proposed at the 2026-12-09 close-out and are still
waiting on approval. Until then: clouds are OWM-only (no key, no clouds). The updater signature is made in the release
job over the published bytes. The `/p` preview is a static GDI thumbnail. The country cache is pruned by key and size,
never by age. Rotation is stored in rad/s and shown as whole multiples of real speed, default ×300 (#36).
