# Changelog

## 1.8.0

- **ARAM: Mayhem pre-game guide.** Select a champion between matches to see observed item options, six-item sets, Riot skill order, augment appearance rates by rarity, and editorial combos. The guide sends the selected champion ID to arammayhem.com on demand and caches results in memory for five minutes; those on-demand results are third-party data, not part of the CC BY 4.0 snapshot, and cover a limited sample. Dates flag older item groups. Offline, the bundled global popularity snapshot (CC BY 4.0) and role examples remain available. The guide shows no augment win rates, no win-rate-derived scores, no PICK/SKIP calls, and no live offer or owned state.
- **Live Mayhem screen reading is disabled in public builds.** The legacy live OCR/current-roll augment reader is gated off at startup, its overlay settings toggle and live state IPC changes are removed, and overlay payloads carry no live augment offers or owned list. The in-game panel no longer reads the current roll.
- **Riot registration caveat (pending):** The Riot Developer Portal registration/audit record is prepared but not submitted; see `docs/compliance/riot-developer-portal-record.md` and `docs/compliance/riot-support-ticket.md`. Riot's written guidance on ARAM: Mayhem augment scope, pick-rate/editorial fit labels, static pre-game overlay boundaries and LCU endpoints is still pending. Riot's policy pages were re-checked on 2027-01-02: General Policies (last updated 2025-05-29), Game Specific (2026-08-21), API Terms (2013-12-09) and the December 2026 DevRel update announcing a future revamp; no refreshed policy text had been published yet. The pending registration/ticket status and non-approval are also shown in Profile → About, the Mayhem guide, the website About page and footer, and README. Do not treat this build or the project as Riot-approved. Existing published beta.11 builds are unchanged.
- **Windows verification pending (unverified):** the packaged Windows smoke (`node scripts/smoke-mayhem-e2e.mjs`) was not run for this build and must pass on Windows with the screen on before publishing; it must show no stale/live augment panel, no augment names read into the HUD, and no OCR/pick log lines when the roll fixture is displayed, alongside the ranked section. Manual check: open Mayhem between matches, confirm the guide is pre-game only, confirm Overlay settings has no ARAM Mayhem live-reader toggle, and confirm PageUp/PageDown do not open an augment panel in a Mayhem match. Details and owner steps: `docs/verification-windows-smoke-static-mayhem.md`.

## 1.8.0-beta.11

- **Lock overlay:** Fixed a window switch that could bring the alignment window back over the game and duplicate tips. The native presenter now repaints the full frame on relock.
- **HUD fit:** Auto uses League’s layout anchors and the measured game window, falling back to the display if measurement fails. The toolbar and dashboard share calibration. Manual percentages and nudges carry over, except that Beta 10’s 200% with no nudges is indistinguishable from its default and switches to Auto. You can select 200% again.
- All seven skins have new artwork around the HUD and minimap. This build also includes Beta 10’s Mayhem capture changes, queue detection and searchable augment lists.

### Windows test

1. In a match, open **Align frames**. Try HUD 100% and map 150%, then click **Lock overlay** directly. **Done aligning** returns to the movable panel.
2. Check that the frames stay against the bottom edge and each tip appears once. Alt-tab back, reopen Align and check the saved sizes. Try Auto separately.
3. If a frame shifts, include before/after screenshots, Windows display scaling, League resolution and display mode. Live Windows and mixed-DPI behavior still need confirmation. Non-default minimap scaling is approximate; use **Sync LoL** after moving or resizing the game window.

## 1.8.0-beta.10

- Untouched HUD and minimap frames now start at 200%. The HUD fits beside the map. Existing custom sizes and manual adjustments carry over. In Overlay, use **Refresh overlay** to reread League settings, or **Align frames** during a match to adjust the fit.
- The Mayhem tab now includes searchable CommunityDragon augment lists for ARAM: Mayhem, Classic-ish and Arena. The in-game panel shows detected cards in screen order with rarity and tags.
- Mode detection uses the queue first. Loading stats now recognize Mayhem variants, and rotating modes such as Arena, Swarm and URF no longer show standard Rift advice.
- The backup screen reader keeps card coordinates and masks only the offer area. A backup screenshot cannot confirm a pick.
- **For testing:** check frame alignment after a resolution change and try Page Down on a visible three- or four-card Mayhem roll. Live Windows capture and mixed-DPI alignment still need in-game testing.

## 1.8.0-beta.9

- The overlay no longer falls back to the window that disappears about 10 minutes into a match. One Trick saved whichever overlay engine was running into your settings, so a single fallback (or one run of a build without the native setting) made every later beta start on the Chromium overlay, the one that drops out mid-game. The setting is now only saved when you choose an engine yourself, a fallback lasts for that match only (at most twice per session), and Performance shows which engine is drawing the overlay.
- ARAM Mayhem reads the cards where they really are. The card pixel check and the mouse position were measured in the capture crop but compared against full-screen positions, so the check could never confirm a card on the real layout and clicks on the outer half of the left or right card picked nothing. Everything now uses one layout measured from real screenshots, and a reroll or hide click is never counted as a pick.
- Four-card rolls (Maestro) are read when the fourth card is the same size as the others. Before, such a roll was read as two cards and never shown.
- Augments from headliner extra screens (Pentakill, K/DA, Superfans) are kept: the owned list holds up to 8 instead of 5.
- Surge Field (Prismatic) is recognised; it was missing from both augment data sources.
- The in-game augment panel no longer prints each augment's name twice: the second line now says why (champion fit, pick rate or the verdict).
- Clearer Mayhem page wording.

## 1.8.0-beta.8

- ARAM Mayhem now works with four augment cards on screen (the Maestro headliner lets you choose from 4). Every part of the pipeline used to cut a roll to three: the HUD payload, the offer stabiliser, ranking and the Mayhem page. A four-card roll is now shown whole, ranked as a roll, and a partial read of it no longer flaps down to three. Three-card rolls behave exactly as before.
- The overlay window is repainted every 2 seconds and again the moment League is activated or the display mode changes. Windows can drop a layered window's surface without any message while the window stays "visible", which looks like the overlay vanishing until something redraws it. A window that gets hidden by something else is shown again and logged.
- The overlay no longer stops lifting itself above League when Windows reports a D3D full-screen game. League in full-screen with optimizations reports that state while still being composited over, so the old guard could leave the overlay permanently behind the game. Repeated fights over the top spot are still rate limited.

## 1.8.0-beta.7

- The overlay stays above League. The native presenter re-asserts its z-order every 50 ms, so when League takes the top spot the overlay is back in 37-50 ms instead of about 880 ms.
- The presenter heals itself: if it dies or wedges, One Trick restarts it without waiting for the next match. Its health pings now account for One Trick's own stalls, so a busy app is no longer mistaken for a hung presenter.
- Red-side games: One Trick now identifies you by your account identity instead of by team slot, so the overlay no longer treats a red-side player as someone else.
- No more false match ends. The Live Client port is the witness: a match is only over when the game itself stops answering, not when a single poll fails. If One Trick restarts mid-game it resumes the match and keeps your Mayhem picks.
- Shop prices and skin names are no longer read as augments, so they cannot open the Mayhem panel.
- Every beta now ships One.Trick.Setup.<version>.exe next to the zip. Run it to upgrade the installed copy in place (same folder and shortcuts, no administrator, it closes a running One Trick for you), so your shortcuts launch the beta you just installed.
- The overlay is no longer subject to Chromium's occlusion throttling, so it keeps painting at full rate while League covers it.
- The dashboard no longer steals focus from League during a match.
- The fallback overlay (non-native backend) re-covers the display after a resolution or DPI change.
- Mayhem: a roll that is queued behind another one no longer loses a pick, and a roll is read within about 0.6 s of a death once you have four picks.
- Overlay text is easier to read mid-fight: larger buy tags, step badges and Mayhem verdicts, a bolder best-pick row, and a roomier loading card.
- Dashboard: the client-closed Home says "Waiting for League", secondary text meets WCAG AA contrast on every theme, and the pet and licence strip no longer overlap scrolled content.

## 1.7.0

- New visual pass for the companion app: refined theme, bracketed card markers, tactile button states, and smoother view changes using View Transitions. No added bundle size or overlay cost.
- HUD Studio canvas: the module scale slider now drives the layout and the exported JSON, pins on the right rail stay inside the stage and keep their grab offset while dragging, arrow keys nudge the focused pin, and the stage pans on small screens. It uses the real Summoner's Rift map and the correct Yone keystone icon.
- Website: live client preview in the hero, interactive doctrine card (Pyke, Pantheon, Yone), summoner-timer demo, comparison table, self-hosted fonts (no Google Fonts requests), lighter header without backdrop blur, and readable download buttons.

## 1.6.5

- Performance lists the newest saved clips first. The clip folder is sorted by modification time before the 200-file cap, and the 4 second refresh reads the folder without blocking the app.
- Windows builds now carry the GPL-3.0 notice for the bundled FFmpeg 6.1.1 binary in INSTALL.txt, the about screen, and THIRD_PARTY_NOTICES.txt.
- The key-injection test script stays out of the packaged app. The packaging check fails the build if it is included.
- Pull request commits are rejected when they carry Cursor or Claude attribution trailers.

## 1.6.4

- The Windows build bundles FFmpeg so Auto-clip can save videos without a separate install.
- Performance lists match clips. Empty overlay windows and full event rescans no longer hitch League.
