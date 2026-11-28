# Goals: ranked HUD renders, ARAM Mayhem works end to end (2026-11-28)

Baseline: `fix/overlay-aram-identity` @ a1532a2 (1.7.1-test.37), same as origin. `verify:release` green.

User report: in ranked the overlay shows only the side components; there is no
bottom-centre HUD visual. ARAM Mayhem "doesn't work in a functional manner".

## Findings that set the goals (before any change)

1. **The bottom-centre HUD never renders in a live match.** `OverlayApp` draws
   `ChromeGameHud` only when `slotHasModule('frames')`. In locked mode (every
   real match) the slot's `moduleIds` come from `widgetsFromSettings()`, which
   skips `frames` by design, so the check is always false. The test.32 skin was
   only ever seen in harnesses that hand-wrote a slot containing `frames`
   (`verify-overlay-handoff.mjs`, `game-hud-skin-shots.mjs`), a slot production
   never sends.
2. **It is also off by default.** `DEFAULT_HUD_MODULES.frames = false` and the
   layouts' `frames` element is `visible: false`. The renderer derives modules
   from the layout when one is stored, so both must agree.
3. ARAM-family matches turn off sums/gank/action, so between augment rolls the
   ARAM screen relies on the same missing bottom HUD.

## Goals and acceptance tests

| # | Goal | Acceptance test (automated unless marked) |
|---|------|------------------------------------------|
| R1 | In a live locked match the bottom-centre HUD skin and minimap frame render, with the slot production actually sends. | `verify:live-hud` mounts the real `OverlayApp` with the slot built by the same pure function the main process uses, default settings, a ranked payload: `.game-hud-skin` and the minimap frame are present, painted and effectively visible; the side rails render too; the window reports content. Fails on a1532a2. |
| R2 | Frames are on for fresh installs and for existing installs that never chose; a later "off" sticks. | `verify:live-hud` migration checks: unmarked store gets `frames: true` (module map and layout) plus a marker; a marked store with `frames: false` stays off; fresh defaults are on. |
| R3 | The skin stays static and cheap. | Existing `verify:game-hud-skin` (no animation/filter/shadow in the CSS) and `verify:perf-budget` stay green. |
| M1 | In ARAM Mayhem the bottom HUD and the augment panel render in the live window. | `verify:live-hud` Mayhem case: KIWI / Map12 payload with an offered roll → augment panel with the ranked augment names, plus the bottom skin; ranked-only rails (sums/gank) absent. |
| M2 | The real app reads a Mayhem roll from the screen with no key press and pushes it to the overlay. | `smoke:mayhem-e2e` (Windows, manual run): mock Live Client in a KIWI match, a fullscreen augment-selection screen, the built app; the overlay page shows the panel with the expected augment names within 15 s. |
| M3 | After the pick (cards gone) the panel clears. | Same smoke: the fullscreen roll is closed, the panel is gone within 10 s. |
| G1 | No regressions. | `npm run verify:release` exits 0; `tsc` and lint clean. |
| G2 | Real game (manual, League PC). | One ranked game and one Mayhem game on the test build: bottom HUD visible all game; Mayhem panel appears on each roll. |
| M4 | A roll left on disk by a killed/crashed process never shows in the next match. | Same smoke seeds `mayhem-owned.json` with a stale roll: no augment panel before a roll is on screen. |

## Results (2026-11-28, this PC)

- R1/R2/M1: `verify:live-hud` 48 checks pass. With the old `OverlayApp.tsx` restored it fails exactly the
  three "skin is mounted" checks (ranked, fresh, mayhem): the slot gate was the cause.
- M2: first smoke run, packaged 1.7.1-test.38: match detected in 6.2 s, bottom skin drawn, the roll
  (Recursion / Eureka / Goliath) shown in the panel 2.6 s after it appeared, no key press.
- M3: not proven yet. In that run the fake game never owned the foreground (`owner=false`), and by
  design an untrusted frame never clears the panel. The fake window now takes the foreground, but by
  then this PC's display had turned off and every capture was black, so the rerun could not read
  anything. Re-run `node scripts/smoke-mayhem-e2e.mjs` with the screen on.
- M4: found by the second smoke run (the panel showed the killed run's roll for ~7 s of the new match);
  fixed in `beginMatch`; the third run shows no stale panel.
