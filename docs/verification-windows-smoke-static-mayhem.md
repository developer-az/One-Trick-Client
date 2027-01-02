# Verification report: static-only Mayhem and Windows packaged smoke

Date: 2027-01-02 (UTC)
Package version: 1.8.0 (uncommitted working tree on `b1f1530`)
Scope: `windows-smoke-static-mayhem` verifier

## Verdict

**Windows packaged smoke: UNVERIFIED — not run.**

The required Windows run of `node scripts/smoke-mayhem-e2e.mjs` against a packaged build has not
been executed. This is an environment limitation, not a pass and not an observed product failure.
This worker ran on macOS arm64 (`Darwin ... arm64`); there is no Windows host, Windows VM, SSH target,
or packaged Windows build of the current tree available here. The script itself hard-skips outside
Windows:

```text
$ node scripts/smoke-mayhem-e2e.mjs
smoke:e2e skipped (Windows only)
exit=0
```

Per the owner's decision on 2027-01-02, the unavailable platform check is waived for this release:
static/build/policy checks and the independent visual recheck are accepted, and the owner will run
the packaged Windows smoke on their laptop and report. The Windows smoke is recorded here and in
the release caveat (`CHANGELOG.md` 1.8.0, `scripts/package-test-build.ps1` notes) and remains
**UNVERIFIED** until that run is recorded. The packaged build is left for the owner.

## What is statically verified here

Snapshot: 2027-01-02T09:43Z, working tree with the static-only Mayhem guide, live-OCR gate and the
26.24 arammayhem.com bundle refresh (`patch 26.24`, `statsDate 2027-01-01`). The tree also contains
concurrent in-progress edits from other squad workers; re-run these checks on the final tree before
release.

Smoke script and fixtures (read-only):

- `node --check scripts/smoke-mayhem-e2e.mjs` — syntax ok.
- Roll fixture ids resolve in the current bundle:
  `soul_eater` → `Soul Eater`, `pursuit_of_haste` → `Pursuit of Haste`,
  `transmute_prismatic` → `Transmute: Prismatic`.
- Fixtures and helpers exist: `test-fixtures/mayhem-ocr/real-layout-roll.png`,
  `test-fixtures/mayhem-ocr/labelled/negative-no-geometry.png`,
  `scripts/smoke/fake-league-window.cs`, `scripts/perf/mock-live-client.mjs`.
- The mock's `--mode mayhem` reports `KIWI`/`Map12` and the default local champion is Pyke, matching
  the smoke's `Pyke|Mid|aram` OP.GG rail check; ranked uses `Ezreal|Bot|ranked`.
- The current smoke script checks G1 (no stale/live augment panel), G2 (roll image does not open a
  panel or put augment names in the HUD), G3 (zero `ocr-target|mayhem-frame|mayhem-augment-pick|mayhem-cards-gone|ocr-poll-error`
  log lines), plus the ranked R1/skin/map/summoner-rail/OP.GG checks.

Live-OCR gate and static guide:

- `npm run verify:mayhem-live-ocr-gate` — `verify:mayhem-live-ocr-gate ok`
- `npm run verify:mayhem-prep` — `Mayhem prep: 173 champions and pre-game rendering verified`
- `npm run verify:no-winrate-claims` — `verify:no-winrate-claims ok`
- `npm run verify:mayhem` — bundle (286 augments / 416 combos) and ranking checks ok
- `npm run verify:mayhem-match` — ok
- `npm run verify:mayhem-visibility` — ok
- `npm run verify:mayhem-live` — ok (Windows-only Windows.Media.Ocr fixtures skip cleanly on non-Windows)
- `npm run verify:mayhem-bundle-wiring` — PASS
- `npm run verify:mayhem-audit` — ok (legacy isolated harness)
- `npm run verify:mayhem-four-cards` — ok (legacy isolated harness)
- `npm run verify:mayhem-fixtures` — ok (Windows OCR fixture skip on non-Windows)
- `npm run verify:mayhem-augment-sources` — ok
- `npm run verify:release-pipeline` — `all checks passed`
- `npm run verify:packaging` — ok (pattern check only; no release directory)
- `npm run verify:electron-paths` — ok

Build and type checks on the same snapshot:

- `npm run lint` — pass
- `npx tsc --noEmit` — pass
- `npm run electron:build` — pass
- `npm run build` — pass (Vite production bundle built)

Source evidence for the gate (static, not runtime):

- `src/logic/mayhem/liveOcrGate.ts` is disabled by `disableMayhemLiveOcr()` in `electron/main.ts`
  before the game monitor starts.
- `electron/game-monitor.ts` omits live offer/owned/verification/OCR payload fields, returns early
  from automatic OCR and stops the live poll; hotkey routes log `routed: 'disabled'`.
- Five live Mayhem IPC handlers return `Mayhem live tracking is disabled`; the overlay settings
  toggle is removed.
- `scripts/smoke-mayhem-e2e.mjs` is Windows-only and still requires a Windows run to prove the
  packaged app's runtime behavior.

Checks blocked by the macOS environment (baseline, not caused by this change):

- `npm run verify:mayhem-self-capture`, `npm run verify:mayhem-capture-gating` and
  `npm run verify:mayhem-defaults` fail before running because the Electron binary is not installed
  (`node_modules/electron` reports `Electron failed to install correctly`). They remain for a
  Windows/Electron environment.
- The verification snapshot was taken while another squad task was still editing score-related
  files; re-run `lint`, typechecks, builds and the gate/prep checks on the final tree before
  releasing if further edits land.

## Required Windows test (owner)

Repository rule (`docs/ai/HANDOFF.md`): **run `npm run smoke:e2e` with the screen on against the
packaged build before publishing any beta.** The build must be packaged from the current tree
(`powershell -ExecutionPolicy Bypass -File scripts/package-test-build.ps1 ...` or the beta release
workflow).

Steps on a Windows machine with an unlocked display and network access for OP.GG:

1. Kill any running `OneTrick.exe`.
2. Package the build (or use the owner's packaged `release/win-unpacked/OneTrick.exe`).
3. From the repo root, run:

   ```powershell
   node scripts/smoke-mayhem-e2e.mjs --exe release/win-unpacked/OneTrick.exe
   ```

   Add `--only ranked` or `--only mayhem` to isolate a section; add `--shots <dir>` to choose the
   evidence directory. The script takes the foreground for about two minutes and compiles a
   stand-in `League of Legends.exe` with `csc.exe`; it needs the screen on and unlocked.
4. Pass criteria: the output ends with `smoke:e2e ok`, with no `FAIL` lines:
   - ranked: mock match enters, HUD skin/minimap/summoner rail appear, OP.GG fetch for
     `Ezreal|Bot|ranked` and rail core items, non-black screenshot;
   - Mayhem: mock match enters, no stale/live augment panel (G1), the displayed roll fixture
     does not open a panel or name cards (G2), zero live OCR/pick log lines (G3), OP.GG fetch for
     `Pyke|Mid|aram` and rail items, non-black screenshots.
5. Record evidence: full stdout/exit code, `docs/ai/screenshots/e2e/2-mayhem-before-roll.png`,
   `3-mayhem-roll-static-only.png` (and their `.windows.png` raw captures), the ranked screenshot,
   and the matching `overlay.log` excerpt. Replace this report's UNVERIFIED verdict with the
   Windows run result and date once available.

Until step 5 is recorded, the Windows packaged smoke is **unverified** and the release caveat must
remain.
