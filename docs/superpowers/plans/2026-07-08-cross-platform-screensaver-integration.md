# Cross-Platform Screensaver Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Earth Screensaver 2.0 proper native OS-level screensaver integration — starting with a correct, unit-tested Windows `.scr` command-line contract, then lightweight fullscreen "run" support plus honest integration documentation for Linux and macOS.

**Architecture:** The Windows screensaver contract (`/s`, `/c`, `/c:<hwnd>`, `/p <hwnd>`, no-args) is parsed by a **pure, platform-agnostic Rust function** extracted into a new `screensaver` module so it can be exhaustively unit-tested with `cargo test`. A second pure function maps the parsed mode plus build profile to a launch action, so `main()` contains only thin glue. The existing frontend contract (`window.__SCREENSAVER_RUN__`, `window.__SCREENSAVER_CONFIGURE__`, the `screensaver-configure` event) is preserved unchanged. Post-build packaging fixes the `.scr` producer to copy the real app binary. Linux and macOS phase-1 deliverables are the already-working fullscreen window plus documentation of DE / `.saver` integration paths that are explicitly out of scope for phase 1.

**Tech Stack:** Rust (Tauri v1.5, edition 2021), TypeScript frontend (unchanged by this plan), PowerShell build script, NSIS bundler.

## Global Constraints

- **Do NOT upgrade Tauri.** Stay on Tauri v1.5 / `@tauri-apps/api` ^1.5 as pinned in `src-tauri/Cargo.toml` and `package.json`.
- **No new Rust crates in phase 1.** The parser and launch logic use only `std`. (The Windows `windows` crate appears only in the explicitly-deferred `/p` follow-up task, Task 5.)
- **The arg parser and launch-action mapper MUST be pure and platform-agnostic** — no `#[cfg(windows)]`, no reading of `std::env::args()` inside them, no side effects. They must compile and their tests must pass on Windows, Linux, and macOS. Window handles are represented as a plain `u64` (never the platform `HWND` type) so the code is portable and testable.
- **Preserve the existing frontend contract verbatim:** the backend must still set `window.__SCREENSAVER_RUN__ = true` for run mode and set `window.__SCREENSAVER_CONFIGURE__ = true` + dispatch a `screensaver-configure` DOM event for config mode. Do not rename these; `src/main.ts:170-183` depends on them.
- **Windows arg matching is case-insensitive** and accepts both `/` and `-` prefixes (`/s`, `/S`, `-s`, etc.).
- **Rust binary name is `earth-screensaver`** (from `[package].name` in `Cargo.toml`; there is no `[[bin]]` override), so the release binary is `src-tauri/target/release/earth-screensaver.exe`. The user-facing product name is `Earth Screensaver`.
- **Platform priority order: Windows → Linux → macOS.** Do the Windows tasks first and most thoroughly.
- All Rust unit tests live in `#[cfg(test)]` modules and run with `cargo test` executed from the `src-tauri/` directory.

---

## File Structure

| File | Responsibility |
|------|----------------|
| `src-tauri/src/screensaver.rs` (**new**) | Pure, testable screensaver logic: `ScreensaverMode` enum, `LaunchAction` enum, `parse_screensaver_mode(&[String])`, `resolve_launch_action(&ScreensaverMode, bool)`, and their `#[cfg(test)]` unit tests. No Tauri, no I/O, no OS-specific types. |
| `src-tauri/src/main.rs` (**modify**) | Declare `mod screensaver;`, delete the old inline `ScreensaverMode` enum + `parse_screensaver_args()`, and rewire `main()` to call the new pure functions and drive the existing frontend contract. |
| `scripts/make-scr.ps1` (**new**) | Robust post-build step that copies the real release binary to `Earth Screensaver.scr` with existence checks and clear errors. |
| `package.json` (**modify**) | Point the `build:scr` script at `scripts/make-scr.ps1` instead of the broken inline NSIS-folder command. |
| `docs/screensaver-install.md` (**new**) | User + developer documentation: how to build the `.scr`, how a user installs it on Windows, the `/p` preview limitation, and the Linux/macOS integration status. |

Task boundaries follow this structure: Task 1 builds and tests the pure module; Task 2 wires it into `main()` (with its own pure, tested mapping helper); Task 3 fixes packaging; Task 4 writes Windows install docs; Task 5 is the deferred real-`/p` follow-up. Tasks 6–7 cover Linux and macOS.

---

## Windows (Primary)

### Task 1: Pure, unit-tested screensaver arg parser

**Files:**
- Create: `src-tauri/src/screensaver.rs`
- Modify: `src-tauri/src/main.rs:1249-1278` (delete the old inline `ScreensaverMode` enum and `parse_screensaver_args()`), `src-tauri/src/main.rs:4-9` (add `mod screensaver;` near the other top-level items)
- Test: `src-tauri/src/screensaver.rs` (inline `#[cfg(test)] mod tests`)

**Interfaces:**
- Produces (relied on by Task 2):
  - `pub enum ScreensaverMode { Run, Config, Preview(u64), Install }` — derives `Debug, PartialEq, Eq`.
  - `pub fn parse_screensaver_mode(args: &[String]) -> ScreensaverMode` — `args` is the process argument list **with the program name already removed** (i.e. `std::env::args().skip(1)`).
- Mapping decisions encoded by the parser:
  - `/s`, `/S`, `-s` (any arg starting with the `s` flag) → `Run`
  - `/c`, `/C`, `-c`, and the colon form `/c:1234` → `Config` (the config-dialog HWND, if any, is not needed by our app and is discarded)
  - `/p`, `/P`, `-p` with the handle in the next arg (`/p 1234`), the colon form (`/p:1234`), or the concatenated form (`/p1234`) → `Preview(1234)`; if the handle is absent or unparseable → `Preview(0)`
  - empty `args` (no screensaver arg — double-click / installer / dev launch) → `Install`
  - any non-empty args with no recognized flag → `Install` (safe default: treated as config, never as a surprise fullscreen takeover)

- [ ] **Step 1: Write the failing tests**

Create `src-tauri/src/screensaver.rs` with only the test module and the type/function *signatures* referenced by the tests. Write the enum and stub bodies that intentionally return the wrong value so the tests fail meaningfully:

```rust
//! Pure, platform-agnostic screensaver command-line parsing.
//! No Tauri, no I/O, no OS-specific types — so it is fully unit-testable
//! and compiles identically on Windows, Linux, and macOS.

/// The screensaver invocation mode, parsed from the command line.
/// Window handles are plain `u64` (never the platform `HWND`) for portability.
#[derive(Debug, PartialEq, Eq)]
pub enum ScreensaverMode {
    /// `/s` — run the screensaver full-screen.
    Run,
    /// `/c` or `/c:<hwnd>` — show the configuration dialog.
    Config,
    /// `/p <hwnd>` — preview into the given parent window handle.
    Preview(u64),
    /// No recognized arg (double-click / install / dev launch).
    Install,
}

/// Parse Windows screensaver args. `args` must NOT include the program name.
pub fn parse_screensaver_mode(_args: &[String]) -> ScreensaverMode {
    // Intentionally wrong stub so the RED tests fail.
    ScreensaverMode::Run
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn slash_s_is_run() {
        assert_eq!(parse_screensaver_mode(&args(&["/s"])), ScreensaverMode::Run);
    }

    #[test]
    fn uppercase_slash_s_is_run() {
        assert_eq!(parse_screensaver_mode(&args(&["/S"])), ScreensaverMode::Run);
    }

    #[test]
    fn dash_s_is_run() {
        assert_eq!(parse_screensaver_mode(&args(&["-s"])), ScreensaverMode::Run);
    }

    #[test]
    fn slash_c_is_config() {
        assert_eq!(parse_screensaver_mode(&args(&["/c"])), ScreensaverMode::Config);
    }

    #[test]
    fn uppercase_slash_c_is_config() {
        assert_eq!(parse_screensaver_mode(&args(&["/C"])), ScreensaverMode::Config);
    }

    #[test]
    fn slash_c_with_colon_hwnd_is_config() {
        assert_eq!(parse_screensaver_mode(&args(&["/c:1234"])), ScreensaverMode::Config);
    }

    #[test]
    fn slash_p_with_space_hwnd_is_preview() {
        assert_eq!(parse_screensaver_mode(&args(&["/p", "1234"])), ScreensaverMode::Preview(1234));
    }

    #[test]
    fn slash_p_with_colon_hwnd_is_preview() {
        assert_eq!(parse_screensaver_mode(&args(&["/p:1234"])), ScreensaverMode::Preview(1234));
    }

    #[test]
    fn slash_p_concatenated_hwnd_is_preview() {
        assert_eq!(parse_screensaver_mode(&args(&["/p9999"])), ScreensaverMode::Preview(9999));
    }

    #[test]
    fn uppercase_slash_p_is_preview() {
        assert_eq!(parse_screensaver_mode(&args(&["/P", "42"])), ScreensaverMode::Preview(42));
    }

    #[test]
    fn slash_p_without_hwnd_is_preview_zero() {
        assert_eq!(parse_screensaver_mode(&args(&["/p"])), ScreensaverMode::Preview(0));
    }

    #[test]
    fn slash_p_with_garbage_hwnd_is_preview_zero() {
        assert_eq!(parse_screensaver_mode(&args(&["/p", "notanumber"])), ScreensaverMode::Preview(0));
    }

    #[test]
    fn empty_args_is_install() {
        assert_eq!(parse_screensaver_mode(&args(&[])), ScreensaverMode::Install);
    }

    #[test]
    fn unknown_flag_is_install() {
        assert_eq!(parse_screensaver_mode(&args(&["/x"])), ScreensaverMode::Install);
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd src-tauri && cargo test screensaver::`
Expected: FAIL — e.g. `slash_c_is_config` panics with `assertion \`left == right\` failed  left: Run  right: Config` (the stub always returns `Run`). Confirm the failures are assertion failures, not compile errors.

- [ ] **Step 3: Write the minimal implementation**

Replace the `parse_screensaver_mode` stub body in `src-tauri/src/screensaver.rs` with the real parser:

```rust
pub fn parse_screensaver_mode(args: &[String]) -> ScreensaverMode {
    let mut i = 0;
    while i < args.len() {
        let raw = &args[i];
        // Accept both `/` and `-` prefixes; ignore anything else.
        let stripped = raw
            .strip_prefix('/')
            .or_else(|| raw.strip_prefix('-'));
        let flag = match stripped {
            Some(s) if !s.is_empty() => s,
            _ => {
                i += 1;
                continue;
            }
        };

        let lower = flag.to_lowercase();
        let first = lower.as_bytes()[0];

        match first {
            b's' => return ScreensaverMode::Run,
            b'c' => return ScreensaverMode::Config,
            b'p' => {
                // Handle may be attached (`/p:1234` or `/p1234`) or in the next arg (`/p 1234`).
                let attached = &lower[1..]; // everything after the `p`
                let attached = attached.trim_start_matches(':');
                let hwnd = if !attached.is_empty() {
                    attached.parse::<u64>().unwrap_or(0)
                } else if i + 1 < args.len() {
                    args[i + 1].parse::<u64>().unwrap_or(0)
                } else {
                    0
                };
                return ScreensaverMode::Preview(hwnd);
            }
            _ => {
                i += 1;
                continue;
            }
        }
    }
    ScreensaverMode::Install
}
```

Then in `src-tauri/src/main.rs`: delete the old inline `ScreensaverMode` enum and `parse_screensaver_args()` (currently at `main.rs:1249-1278`), and add the module declaration near the top with the other top-level items (around `main.rs:4`, alongside `use std::fs;`):

```rust
mod screensaver;
use screensaver::{parse_screensaver_mode, ScreensaverMode};
```

(The `main()` body still references the removed items; it is fully rewired in Task 2. To keep this task's tree compiling, temporarily leave the existing `main()` calling the old names — see note below. If you prefer one clean commit, do Task 1 + Task 2 together; they are split only so the parser can be reviewed on its own.)

> **Compile note:** deleting `parse_screensaver_args()` will break `main()`, which calls it. To keep Task 1 independently green at the `cargo test` level, you may keep `main()` untouched for this task by NOT deleting the old parser yet, only *adding* the new module — then delete the old parser in Task 2. Choose one: (a) add-only in Task 1, delete-and-rewire in Task 2 (recommended, keeps each commit compiling), or (b) merge Tasks 1–2. Do not leave a non-compiling tree between commits.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd src-tauri && cargo test screensaver::`
Expected: PASS — all 14 tests green, no warnings from the new module.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/screensaver.rs src-tauri/src/main.rs
git commit -m "feat: add pure, unit-tested Windows screensaver arg parser"
```

---

### Task 2: Wire ScreensaverMode into main() via a tested launch-action mapper

**Files:**
- Modify: `src-tauri/src/screensaver.rs` (add `LaunchAction` + `resolve_launch_action` + tests)
- Modify: `src-tauri/src/main.rs:1280-1337` (rewire `main()`; delete the old parser here if not already deleted in Task 1)
- Test: `src-tauri/src/screensaver.rs` (inline `#[cfg(test)] mod tests`)

**Interfaces:**
- Consumes: `ScreensaverMode`, `parse_screensaver_mode` from Task 1.
- Produces:
  - `pub enum LaunchAction { RunGlobe, ShowConfig, PreviewExit }` — derives `Debug, PartialEq, Eq`.
  - `pub fn resolve_launch_action(mode: &ScreensaverMode, debug_build: bool) -> LaunchAction` — maps a parsed mode plus the build profile to what `main()` should actually do.
- Mapping rules (this is the resolution of the "no-args" open question — see Open Questions):
  - `Run` → `RunGlobe`
  - `Config` → `ShowConfig`
  - `Preview(_)` → `PreviewExit` (phase-1 graceful no-op; Task 5 replaces this)
  - `Install` → `RunGlobe` when `debug_build == true` (so `npm run dev`, which passes no args, still shows the globe), else `ShowConfig` (Windows double-click / right-click Install convention shows configuration)

- [ ] **Step 1: Write the failing tests**

Add to the `tests` module in `src-tauri/src/screensaver.rs`:

```rust
    #[test]
    fn run_mode_runs_globe() {
        assert_eq!(resolve_launch_action(&ScreensaverMode::Run, false), LaunchAction::RunGlobe);
    }

    #[test]
    fn config_mode_shows_config() {
        assert_eq!(resolve_launch_action(&ScreensaverMode::Config, false), LaunchAction::ShowConfig);
    }

    #[test]
    fn preview_mode_exits() {
        assert_eq!(resolve_launch_action(&ScreensaverMode::Preview(123), false), LaunchAction::PreviewExit);
    }

    #[test]
    fn install_in_release_shows_config() {
        assert_eq!(resolve_launch_action(&ScreensaverMode::Install, false), LaunchAction::ShowConfig);
    }

    #[test]
    fn install_in_debug_runs_globe() {
        assert_eq!(resolve_launch_action(&ScreensaverMode::Install, true), LaunchAction::RunGlobe);
    }
```

And add the type + stub above the `tests` module so it compiles but fails:

```rust
/// What `main()` should actually do, after accounting for the build profile.
#[derive(Debug, PartialEq, Eq)]
pub enum LaunchAction {
    RunGlobe,
    ShowConfig,
    PreviewExit,
}

pub fn resolve_launch_action(_mode: &ScreensaverMode, _debug_build: bool) -> LaunchAction {
    // Intentionally wrong stub so the RED tests fail.
    LaunchAction::PreviewExit
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd src-tauri && cargo test screensaver::`
Expected: FAIL — e.g. `run_mode_runs_globe` fails with `left: PreviewExit  right: RunGlobe`. The Task 1 parser tests still pass.

- [ ] **Step 3: Write the minimal implementation**

Replace the `resolve_launch_action` stub in `src-tauri/src/screensaver.rs`:

```rust
pub fn resolve_launch_action(mode: &ScreensaverMode, debug_build: bool) -> LaunchAction {
    match mode {
        ScreensaverMode::Run => LaunchAction::RunGlobe,
        ScreensaverMode::Config => LaunchAction::ShowConfig,
        ScreensaverMode::Preview(_) => LaunchAction::PreviewExit,
        ScreensaverMode::Install => {
            if debug_build {
                LaunchAction::RunGlobe
            } else {
                LaunchAction::ShowConfig
            }
        }
    }
}
```

Then rewire `main()` in `src-tauri/src/main.rs`. Ensure the top of the file has (from Task 1):

```rust
mod screensaver;
use screensaver::{parse_screensaver_mode, resolve_launch_action, LaunchAction};
```

Replace the current `main()` prologue (`main.rs:1280-1313`, the part before `tauri::Builder::default()`) with:

```rust
fn main() {
    // Program name is arg 0; the parser expects it removed.
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = parse_screensaver_mode(&args);
    let action = resolve_launch_action(&mode, cfg!(debug_assertions));

    // /p preview: Windows embeds the screensaver into a tiny preview pane.
    // Rendering a Tauri window into an arbitrary parent HWND is non-trivial;
    // for phase 1 we exit cleanly so Windows shows a blank preview instead of
    // launching a full-screen window over the Settings dialog.
    // (See Task 5 in the screensaver plan for the real implementation.)
    if action == LaunchAction::PreviewExit {
        return;
    }

    let configure_flag = action == LaunchAction::ShowConfig;
    let screensaver_run_flag = action == LaunchAction::RunGlobe
        && matches!(mode, ScreensaverMode::Run);

    tauri::Builder::default()
        .setup(move |app| {
            if let Some(window) = app.get_window("main") {
                if configure_flag {
                    let _ = window.eval("window.__SCREENSAVER_CONFIGURE__ = true; window.dispatchEvent(new Event('screensaver-configure'));");
                }
                if screensaver_run_flag {
                    let _ = window.eval("window.__SCREENSAVER_RUN__ = true;");
                }
            }
            Ok(())
        })
        // ...existing .invoke_handler([...]).run(...) unchanged...
```

Notes:
- `screensaver_run_flag` is intentionally gated on `ScreensaverMode::Run` so that the debug-mode `Install → RunGlobe` case (plain `npm run dev`) shows the globe **without** enabling the "any keypress exits" behavior — matching today's dev experience.
- Do not modify the `.invoke_handler!` list or `.run()` call; only the prologue and `.setup` closure change.
- Delete the old `ScreensaverMode` enum and `parse_screensaver_args()` now if Task 1 left them in place.

- [ ] **Step 4: Run the tests and build to verify they pass**

Run: `cd src-tauri && cargo test screensaver::`
Expected: PASS — all 19 tests (14 parser + 5 launch-action) green.

Run: `cd src-tauri && cargo build`
Expected: compiles with no errors and no unused-import / dead-code warnings for the screensaver module.

- [ ] **Step 5: Manual smoke check (documented observable outcome)**

Because `main()` glue itself is not unit-tested, verify the three real invocations by observation:

Run: `cd src-tauri && cargo run -- /s`
Expected: full-screen globe appears; pressing any key closes it.

Run: `cd src-tauri && cargo run -- /c`
Expected: app launches and the Settings modal is open immediately (config mode).

Run: `cd src-tauri && cargo run -- /p 1234`
Expected: process exits immediately with no window (phase-1 preview no-op).

Run (dev default): `cd src-tauri && cargo run`
Expected: full-screen globe appears; keypress does **not** close it (dev convenience).

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/screensaver.rs src-tauri/src/main.rs
git commit -m "feat: drive main() from tested screensaver launch-action mapper"
```

---

### Task 3: Fix and harden the `.scr` packaging step

**Files:**
- Create: `scripts/make-scr.ps1`
- Modify: `package.json:10` (the `build:scr` script)

**Interfaces:**
- Consumes: the release binary produced by `tauri build` at `src-tauri/target/release/earth-screensaver.exe`.
- Produces: `src-tauri/target/release/Earth Screensaver.scr` (a copy of the app binary, ready for Windows screensaver installation).

**Why this changes:** the current `build:scr` (`package.json:10`) renames files in `src-tauri/target/release/bundle/nsis/*.exe` — those are the **NSIS installer** executables, not the app binary. A Windows `.scr` must be the actual application executable that understands `/s /c /p`. Renaming the installer produces a `.scr` that runs the installer wizard when Windows tries to preview it. The fix copies the real release binary instead.

- [ ] **Step 1: Write the failing verification**

There is no unit-testable logic here; the "test" is a build-artifact assertion. First establish the RED state by proving the target does not yet exist via the *new* path:

Run: `pwsh -NoProfile -Command "Test-Path 'src-tauri/target/release/Earth Screensaver.scr'"`
Expected: `False` (the correct `.scr` has never been produced by the current broken script).

- [ ] **Step 2: Write the script**

Create `scripts/make-scr.ps1`:

```powershell
# Copies the built Earth Screensaver app binary to a Windows .scr file.
# Run AFTER `tauri build`. A .scr must be the real app executable (which
# handles /s /c /p), NOT the NSIS installer.
$ErrorActionPreference = 'Stop'

$exe = Join-Path $PSScriptRoot '..\src-tauri\target\release\earth-screensaver.exe'
if (-not (Test-Path -LiteralPath $exe)) {
    Write-Error "App binary not found at '$exe'. Run 'tauri build' (or 'npm run build') first."
    exit 1
}

$scr = Join-Path $PSScriptRoot '..\src-tauri\target\release\Earth Screensaver.scr'
Copy-Item -LiteralPath $exe -Destination $scr -Force
Write-Host "Created screensaver: $scr"
```

Update `package.json` — replace the `build:scr` line:

```json
    "build:scr": "tauri build && pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/make-scr.ps1",
```

(If the target machine only has Windows PowerShell 5.x, use `powershell` instead of `pwsh`; the script body is compatible with both.)

- [ ] **Step 3: Run the packaging step to verify it succeeds**

Run: `npm run build:scr`
Expected: `tauri build` completes, then the script prints `Created screensaver: ...Earth Screensaver.scr`.

- [ ] **Step 4: Verify the artifact exists and is the app binary, not the installer**

Run: `pwsh -NoProfile -Command "Test-Path 'src-tauri/target/release/Earth Screensaver.scr'"`
Expected: `True`.

Run: `pwsh -NoProfile -Command "(Get-Item 'src-tauri/target/release/Earth Screensaver.scr').Length -eq (Get-Item 'src-tauri/target/release/earth-screensaver.exe').Length"`
Expected: `True` (the `.scr` is a byte-for-byte copy of the app binary, confirming we did not copy the NSIS installer).

- [ ] **Step 5: Commit**

```bash
git add scripts/make-scr.ps1 package.json
git commit -m "fix: build:scr copies the app binary, not the NSIS installer"
```

---

### Task 4: Windows install & usage documentation

**Files:**
- Create: `docs/screensaver-install.md`

**Interfaces:**
- Consumes: the `.scr` produced by Task 3.
- Produces: reference documentation (no code).

- [ ] **Step 1: Write the documentation**

Create `docs/screensaver-install.md` covering, at minimum, these sections (fill each with concrete content, no placeholders):

```markdown
# Installing Earth Screensaver as a Windows Screensaver

## Build the .scr
1. `npm run build:scr`
2. The screensaver is at `src-tauri/target/release/Earth Screensaver.scr`.

## Install it (per-user, no admin)
1. Right-click `Earth Screensaver.scr` → **Install**.
   This opens the Windows Screen Saver Settings with "Earth Screensaver" selected.
2. Optionally copy the `.scr` into `C:\Windows\System32\` (requires admin) to make
   it appear permanently in the Screen Saver dropdown for all users.

## Command-line contract (what Windows sends the .scr)
| Args              | Meaning                                  | Our behavior (phase 1)                     |
|-------------------|------------------------------------------|--------------------------------------------|
| `/s`              | Run full-screen                          | Full-screen globe; any key exits           |
| `/c` or `/c:HWND` | Show configuration dialog                | Launches with the Settings modal open      |
| `/p HWND`         | Preview in the little monitor thumbnail  | **No-op / exits immediately** (see below)  |
| (no args)         | Double-click / Install / dev launch      | Release: shows config. Dev: runs the globe |

## Preview limitation
`/p <hwnd>` requires the app to render into a parent window handle owned by the
Windows Display Settings dialog. Rendering a Tauri webview into an arbitrary HWND
is non-trivial and is deferred (see the screensaver plan, Task 5). Until then the
preview pane stays blank — this does not affect Run or Config.

## Testing without installing
- Run mode:    `"Earth Screensaver.scr" /s`
- Config mode: `"Earth Screensaver.scr" /c`
```

Also add a "Linux" and "macOS" status subsection stub that will be completed by Tasks 6 and 7 (one paragraph each pointing to those tasks).

- [ ] **Step 2: Verify the doc exists and covers the contract**

Run: `pwsh -NoProfile -Command "Select-String -Path docs/screensaver-install.md -Pattern '/s','/c','/p' -SimpleMatch | Measure-Object | Select-Object -ExpandProperty Count"`
Expected: a number `>= 3` (all three arg forms are documented).

- [ ] **Step 3: Commit**

```bash
git add docs/screensaver-install.md
git commit -m "docs: Windows screensaver install and command-line contract"
```

---

### Task 5: [FOLLOW-UP / DEFERRED] Real `/p` preview rendering into the parent HWND

> **This task is intentionally NOT broken into bite-sized TDD steps.** `/p` preview is hard: it requires embedding the Tauri/WebView2 window as a child of a `HWND` owned by the Windows Screen Saver Settings dialog, tracking that parent's size, and tearing down cleanly when the dialog closes. It cannot be unit-tested and is out of scope for phase 1. Schedule it as its own spec + plan.

**Acceptance criteria (for the future plan):**
- Add the `windows` crate (Win32 `SetParent`, `GetClientRect`, `SetWindowLongPtr` with `WS_CHILD`) behind `#[cfg(windows)]` only.
- When `parse_screensaver_mode` returns `Preview(hwnd)` with `hwnd != 0`, create the Tauri window as a borderless child of `hwnd`, sized to the parent's client rect, with globe rotation running but all interaction disabled.
- Poll or hook the parent window; exit the process when the parent is destroyed.
- **Verify (manual):** open Windows Screen Saver Settings, select "Earth Screensaver" — the little monitor thumbnail shows the spinning globe, and closing the dialog terminates the preview process (check Task Manager shows no leaked `earth-screensaver.exe`).
- Until this ships, `resolve_launch_action` keeps returning `PreviewExit` and the pane stays blank (no crash, no full-screen takeover).

---

## Linux (Second)

### Task 6: Linux fullscreen run mode + DE integration documentation

**Files:**
- Modify: `docs/screensaver-install.md` (complete the Linux subsection)

**Interfaces:**
- Consumes: the existing fullscreen Tauri window (`src-tauri/tauri.conf.json` — `fullscreen: true`, `decorations: false`) and the platform-agnostic parser from Task 1 (which already compiles and is tested on Linux).

**Design decision (locked for this plan):** On Linux there is **no** single screensaver standard. Phase 1 ships Earth Screensaver as a **normal fullscreen application** that a user or their desktop environment launches on idle. We do **not** build an xscreensaver module or a GNOME extension in phase 1 — those are documented as out-of-scope integration paths. The `/s` arg already resolves to `RunGlobe` on Linux via the same tested parser, so `earth-screensaver /s` works identically to double-clicking.

- [ ] **Step 1: Verify the fullscreen run path works on Linux (observable)**

On a Linux box (or CI with a display / `xvfb-run`):

Run: `cd src-tauri && cargo run -- /s`
Expected: a borderless fullscreen globe window appears; any key exits (the `__SCREENSAVER_RUN__` path fires identically to Windows). If running headless, substitute `xvfb-run -a cargo run -- /s` and confirm the process starts and exits cleanly with no panic.

- [ ] **Step 2: Write the Linux documentation section**

Complete the Linux subsection in `docs/screensaver-install.md` with concrete, copy-pasteable guidance:

```markdown
## Linux

Earth Screensaver runs as a normal fullscreen app on Linux. There is no single
Linux screensaver standard, so phase 1 provides the fullscreen "run" binary plus
these integration recipes (choose the one matching your desktop):

### xscreensaver (X11)
Add to `~/.xscreensaver` under `programs:`:
```
"Earth Screensaver" earth-screensaver -s \n\
```
Then select it in `xscreensaver-demo`. Note: xscreensaver normally expects the
program to draw into a window it provides via `$XSCREENSAVER_WINDOW`; honoring
that env var is **out of scope for phase 1** (we open our own fullscreen window).

### Wayland / GNOME / KDE (idle-inhibit era)
Wayland has no classic screensaver hook. Bind an idle trigger with a tool such as
`swayidle` (Sway) or a systemd `xdg` idle service:
```
swayidle -w timeout 300 'earth-screensaver -s'
```
KDE/GNOME users can add a custom autostart-on-idle rule pointing at
`earth-screensaver -s`.

### Out of scope for phase 1
- A native xscreensaver module that draws into `$XSCREENSAVER_WINDOW`.
- DPMS / real lock-screen integration.
These require a follow-up plan.
```

- [ ] **Step 3: Verify the section is present**

Run: `pwsh -NoProfile -Command "Select-String -Path docs/screensaver-install.md -Pattern 'xscreensaver','swayidle' -SimpleMatch | Measure-Object | Select-Object -ExpandProperty Count"`
(Or on Linux: `grep -c -E 'xscreensaver|swayidle' docs/screensaver-install.md`.)
Expected: `>= 2`.

- [ ] **Step 4: Commit**

```bash
git add docs/screensaver-install.md
git commit -m "docs: Linux fullscreen run mode and DE integration paths"
```

---

## macOS (Third)

### Task 7: macOS fullscreen idle app + honest `.saver` limitation

**Files:**
- Modify: `docs/screensaver-install.md` (complete the macOS subsection)

**Interfaces:**
- Consumes: the existing fullscreen Tauri window and the tested parser (compiles on macOS).

**Design decision (locked, and stated honestly):** A Tauri app **cannot** be a native macOS `.saver` bundle. Native screensavers are `.saver` bundles containing an Obj-C/Swift `ScreenSaverView` subclass linked against `ScreenSaver.framework`, loaded in-process by the `legacyScreenSaver` host. Tauri produces a standalone `.app`, not a `ScreenSaverView`. Phase 1's macOS deliverable is therefore the **regular fullscreen idle app** (`earth-screensaver -s` runs fullscreen via the same tested parser). A real `.saver` is described below as a clearly-marked stretch follow-up; do **not** pretend Tauri can emit a `.saver`.

- [ ] **Step 1: Verify the fullscreen run path works on macOS (observable)**

On a macOS box:

Run: `cd src-tauri && cargo run -- /s`
Expected: fullscreen globe window; any key exits. (macOS gets the same `-s → RunGlobe` path; the parser already accepts `-s`.)

- [ ] **Step 2: Write the macOS documentation section**

Complete the macOS subsection in `docs/screensaver-install.md`:

```markdown
## macOS

**Important honesty note:** Earth Screensaver cannot ship as a native macOS
`.saver` bundle. Native screensavers require an Obj-C/Swift `ScreenSaverView`
subclass built against `ScreenSaver.framework` and loaded in-process by macOS's
`legacyScreenSaver` host. Tauri produces a standalone `.app`, which macOS will not
load as a screensaver.

### What phase 1 provides
A regular fullscreen app. Run it on idle:
- Manually: `earth-screensaver -s`
- On idle: bind it with a tool like Amphetamine, or a `launchd` agent triggered by
  an idle-detection script, launching `earth-screensaver -s`.

### Stretch / follow-up (separate plan): native .saver shim
A native `.saver` bundle whose `ScreenSaverView` hosts our web content — e.g. a thin
`WKWebView` loading the same built frontend, OR an `NSView` embedding the Tauri
window. This is a **native macOS project**, not a Tauri build target, and is out of
scope for phase 1. It would need: Xcode `.saver` target, `ScreenSaverView` subclass,
`principalClass` in Info.plist, code signing/notarization, and packaging the built
`dist/` assets into the bundle.
```

- [ ] **Step 3: Verify the section is present and honest**

Run: `pwsh -NoProfile -Command "Select-String -Path docs/screensaver-install.md -Pattern 'ScreenSaverView','cannot ship' -SimpleMatch | Measure-Object | Select-Object -ExpandProperty Count"`
Expected: `>= 2` (the limitation and the native class are both documented).

- [ ] **Step 4: Commit**

```bash
git add docs/screensaver-install.md
git commit -m "docs: macOS fullscreen run mode and honest .saver limitation"
```

---

## Open Questions (need user decision)

1. **No-args behavior.** This plan maps no-args → `Install` → `ShowConfig` in release builds (Windows double-click / right-click Install convention) and → `RunGlobe` in debug builds (so `npm run dev` still shows the globe). Confirm this is desired, or specify no-args should always Run.
2. **`/c` config UI.** This plan reuses the existing Settings modal (opened via the `screensaver-configure` event) rather than building a dedicated small config window. Confirm the full app window opening with the modal is acceptable for the Windows "Settings" button, or specify a minimal dedicated config window instead.
3. **`/p` preview scope.** This plan treats `/p` as a graceful no-op (blank preview pane) in phase 1 and defers real HWND rendering to Task 5. Confirm `/p` is out of phase 1, or promote Task 5 into scope.
4. **PowerShell flavor for `build:scr`.** The plan calls `pwsh` (PowerShell 7+). Confirm target build machines have `pwsh`, or switch the `package.json` script to `powershell` (Windows PowerShell 5.x).

---

## Self-Review

**1. Spec coverage.**
- Windows `/s`,`/S`,`-s` → Run: Task 1 (tests `slash_s_is_run`, `uppercase_slash_s_is_run`, `dash_s_is_run`). ✅
- `/c`, `/c:<hwnd>`, case-insensitive → Config: Task 1 (`slash_c_is_config`, `uppercase_slash_c_is_config`, `slash_c_with_colon_hwnd_is_config`). ✅
- `/p <hwnd>` incl. colon/concatenated/missing forms → Preview: Task 1 (five `*_preview*` tests). ✅
- No-args default: Task 1 (`empty_args_is_install`) + Task 2 mapping + Open Question 1. ✅
- `/p` as phase-1 no-op with explicit follow-up: Task 2 (`PreviewExit`) + Task 5. ✅ (explicitly stated, not silently skipped)
- Enum `ScreensaverMode { Run, Config, Preview(HWND), Install }`: delivered as `Preview(u64)` per the portability Global Constraint (HWND type is not cross-platform), with rationale. ✅
- Post-build `.exe` → `.scr`, hardened, install docs: Task 3 + Task 4. ✅ (found and fixed the real bug: current script targets the NSIS installer, not the app binary)
- Linux fullscreen run + xscreensaver/Wayland notes, DE integration out of scope: Task 6. ✅
- macOS fullscreen run + honest `.saver` impossibility + stretch shim: Task 7. ✅
- Rust `#[cfg(test)]` unit tests for the parser: Task 1 (14 tests) + Task 2 (5 tests). ✅
- Manual/build verify for non-unit-testable platform integration: Task 2 Step 5, Task 3 Step 4, Task 5 acceptance, Task 6 Step 1, Task 7 Step 1. ✅

**2. Placeholder scan.** No "TBD"/"handle edge cases"/"similar to Task N" left; every code and test step contains full code. Documentation tasks specify exact required sections and content. ✅

**3. Type consistency.** `ScreensaverMode` (variants `Run`/`Config`/`Preview(u64)`/`Install`), `parse_screensaver_mode(&[String]) -> ScreensaverMode`, `LaunchAction` (variants `RunGlobe`/`ShowConfig`/`PreviewExit`), and `resolve_launch_action(&ScreensaverMode, bool) -> LaunchAction` are named identically everywhere they appear (Tasks 1, 2, and `main()`). The frontend globals `window.__SCREENSAVER_RUN__` / `window.__SCREENSAVER_CONFIGURE__` and the `screensaver-configure` event match the existing `src/main.ts:170-183` contract. ✅
