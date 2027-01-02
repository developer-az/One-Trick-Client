# Riot Developer Portal registration & audit record

**Status: PREPARED — NOT SUBMITTED (documented registration/submission record).**
Both the Riot Developer Portal product registration and the Developer Relations
support ticket require sign-in with the owner's Riot Games account. This worker
has no authenticated Riot session and must not ask for or use the owner's Riot
credentials (Riot General Policies: "Don't share your Riot Games account
information with anyone").

Owner decision (2027-01-02, option b): these two prepared files are accepted as
the documented registration/submission record for now. Do not sign in with the
user's Riot credentials and do not claim a ticket was submitted. Keep the
pending-registration caveat in release notes (`CHANGELOG.md` `## 1.8.0` and
the manual packaging notes).

Owner follow-up (2027-01-02): receipts are not available and the agent cannot
sign in as the owner. Keep this record and the prepared ticket marked pending,
not submitted; do not invent receipts or claim Riot approval. Release
verification and preparation may continue with the pending-registration caveat
clearly stated in release notes and in-app provenance. The owner will complete
Developer Portal registration and submit the prepared ticket under their own
Riot account as a follow-up.

Owner confirmation (2027-01-02): keep this record and the prepared support
ticket **PREPARED — NOT SUBMITTED** for now. Receipts cannot be provided by this
worker, and no release material may claim registration submission or Riot
approval. Retain both prepared files for the owner to submit later under their
own Riot account.

Owner follow-up decision (2027-01-02): (1) Riot registration and the support
ticket remain **PREPARED — NOT SUBMITTED**; no receipts exist. Keep the
pending-registration caveat in all notices and release notes. (2) **Option (a)**
for arammayhem.com `/mcp`: keep the on-demand `/mcp` guide for the public release
under the owner's existing instruction to use online APIs for this feature. Do
not bundle data or cache to disk; keep the in-memory five-minute cache, fetch
only for a manually selected champion in the pre-game guide, discard all
win-rate fields at the projection boundary, keep visible attribution/source
links, limited-sample/third-party caveats, and no live in-game/LCV/OCR
recommendations. This is an owner-directed acceptance with the explicit caveat
that `/mcp` payloads are **not CC BY 4.0**; only `/data/v1` is. Proceed to final
release gates without holding for written permission from arammayhem.com.

- Audited: 2027-01-02
- Product: **One Trick** (`One-Trick-Client`), planned version `1.8.0` with
  in-progress ARAM: Mayhem compliance changes on `fix/hud-client-anchors-and-art`
- Repository: https://github.com/developer-az/One-Trick-Client
- Public site: https://one-trick-client-eta.vercel.app/
- Owner / developer: Az040 (`developer-az`), independent open-source developer
- Policy pages checked: 2027-01-02

## Submission status

| Item | State | Evidence |
|---|---|---|
| Developer Portal product registration | **Blocked on owner Riot sign-in** | https://developer.riotgames.com/docs/portal requires Riot login; https://developer.riotgames.com/app-type is behind the same login. |
| DevRel support ticket | **Blocked on owner Riot sign-in** | https://support-developer.riotgames.com/hc/en-us/requests/new displays "Please sign in with your developer.riotgames.com account to submit a request". |
| Prepared answers for the portal | Ready | This document, "Registration form answers" |
| Prepared support ticket | Ready | [`riot-support-ticket.md`](./riot-support-ticket.md) |
| Riot written response | **None yet** | Must be recorded here with ticket/portal message IDs and dates when received. |
| Owner decision on record | **Accepted as documented record for now** | Option (b), 2027-01-02: prepared docs are sufficient for now; do not submit using user credentials; include pending-registration caveat in release notes. |
| Owner follow-up | **Pending owner submission** | 2027-01-02: receipts unavailable; agent cannot sign in as owner. Release may be prepared with the pending caveat; no approval claimed. Owner will register and submit the ticket under their own Riot account. Owner confirmed keeping the record PREPARED — NOT SUBMITTED until they submit it. |
| arammayhem.com `/mcp` reuse/license | **Owner-directed acceptance, option (a)** | 2027-01-02: keep the on-demand `/mcp` guide for public release. `/mcp` payloads are **not CC BY 4.0**; only `/data/v1` is. Preconditions recorded from owner: no bundling or disk cache, in-memory five-minute cache only, fetch only for a manually selected champion in the pre-game guide, discard win-rate fields at the projection boundary, keep visible attribution/source links and limited-sample/third-party caveats, and no live in-game/LCV/OCR recommendations. Proceed without holding for written permission. |
| Release-gate follow-up | **Decision recorded; receipts still pending** | 2027-01-02 follow-up: this worker cannot sign in under owner credentials and has no portal/ticket receipts; submission fields remain explicitly pending. Release notes reference `CHANGELOG.md` `## 1.8.0` (previously stale `## Unreleased`). |

### Owner actions before public launch

1. Sign in at https://developer.riotgames.com/ with the owner's Riot account.
2. Register One Trick as a product serving players (https://developer.riotgames.com/app-type)
   and disclose the League Client API / Live Client API / screen-capture usage
   below. No production API key is being requested; the shipped app bundles no
   Riot API key.
3. Submit the support ticket text in [`riot-support-ticket.md`](./riot-support-ticket.md)
   (Developer Portal app message is an alternative once the product exists).
4. Record the portal product URL/status, ticket ID, and Riot's response in the
   "Submission receipts" section at the bottom. Until then, **do not claim Riot
   approval**; release notes, in-app provenance and the public site must state
   that registration and the support ticket are prepared but not submitted. The
   owner will complete this follow-up under their own Riot account.

## Why registration is mandatory

Riot's **General Policies** (last updated 2025-05-29), Product Registration:
"All products must be registered in, and audited by Riot Games through the
Developer Portal"; "Any new features or changes to a product must be audited
through the product's page in the Developer Portal"; and for the League Client
API: "Read the League Client documentation; Register your product through the
Developer Portal."

Riot's **League of Legends Developer API Policy** (checked 2027-01-02):
"If your product serves players, you must register it with us regardless of
whether or not your product uses official documented APIs. You must make sure
its description and metadata are kept up to date with the current version of
your product."

The **League Client API** docs (https://developer.riotgames.com/docs/lol#league-client-api):
the LCU "is not officially supported for use with third party applications";
no guarantees of documentation, uptime, or change communication; "Whether
you're combining the Riot Games API and League Client API, or doing something by
only using the League Client endpoints, we need to know about it... We need to
know which endpoints you're using and how you're using them."

The 2019 DevRel LCU policy post
(https://www.riotgames.com/en/DevRel/changes-to-the-lcu-api-policy) adds two
conditions that the current pages do not repeat or rescind:

- "Before you release an application (or an update to your existing application)
  that uses the League Client API in any region, you must contact us and let us
  know."
- "For the time being we will no longer allow players in Korea to use
  applications leveraging the League Client API."
- "Only endpoints on our approved list are allowed for use by developers."

The current product does **not** block LCU use in the Korea region. This must be
confirmed with DevRel; if the restriction still applies, gate LCU features on
`/riotclient/region-locale` (region `KR`) before public launch.

Riot's December 2026 DevRel update
(https://developer.riotgames.com/devrel-update-december-2026.html) says the
developer policies are being comprehensively revised. Re-check the policy pages
and the Portal/Support response immediately before launch.

### Policy refresh re-check (2027-01-02)

- [General Policies](https://developer.riotgames.com/policies/general): last
  updated 2025-05-29; Product Registration, mandatory legal boilerplate, and
  "Don't share your Riot Games account information with anyone" are unchanged.
- [Game Specific](https://developer.riotgames.com/policies/game-specific): last
  updated 2026-08-21; points to the League of Legends Game Policy, which still
  requires served-player product registration and still lists no augment/Arena
  item win rates, no game-session-specific information previously unknown to the
  player, and no apps that dictate player decisions as unapproved uses.
- [API Terms](https://developer.riotgames.com/terms): last updated 2013-12-09.
- [League of Legends docs](https://developer.riotgames.com/docs/lol): the Game
  Policy, LCU disclosure requirement ("we need to know about it"), and Live
  Client Data API reference match the disclosure in this record. No refreshed
  policy text or newer announcement had been published as of 2027-01-02; the
  December 2026 DevRel post still announces the revamp as future work.
- Portal/support auth check: https://developer.riotgames.com/ opens signed out,
  https://developer.riotgames.com/app-type redirects to Riot Sign-in, and
  https://support-developer.riotgames.com/hc/en-us/requests/new says "Please
  sign in with your developer.riotgames.com account to submit a request".
  No product page, ticket, or Riot response exists to record yet.

## Product summary (registration copy)

One Trick is a free, open-source (MIT) Windows 10+ desktop companion for League
of Legends built with Electron. It is an unofficial fan tool and is not
endorsed by Riot Games. It has no accounts, no ads, no purchases, and no
telemetry; settings, logs, cached metadata, and optional clips stay on the
user's PC. It uses Riot's Data Dragon and public CommunityDragon metadata for
static champion/item/rune assets, plus public third-party ARAM: Mayhem data
(arammayhem.com `/data/v1`, CC BY 4.0, plus separate on-demand `/mcp` requests) and
OP.GG's public MCP endpoint for popular builds (pick rate/game count only, no
win-rate fields requested or stored). The installed app makes no Riot Web API
calls unless the user separately pastes an optional personal API key for their
own profile stats; no key is distributed.

Current public feature set to disclose:

1. **Champion-select loadout and export (LCU):** reads the local League Client
   session/draft, builds a champion/item/rune recommendation, and can write a
   rune page, item set, and summoner spell pair through the LCU.
2. **Champion-select scouting (LCU):** looks up ranked tier, champion mastery,
   and recent-form summaries for players listed in the champion-select session
   and shows them in the draft view.
3. **In-game click-through HUD (Live Client Data API):** a native Win32
   layered window (or Electron fallback) rendering HUD frames/skins, enemy
   summoner spell timers (Live Client + kill events + manual PageUp/PageDown
   toggles), gank/vision hints, item-gold comparison from held items, next-buy
   rail (catalog or OP.GG pick-rate build), and a keyboard-only global hook
   that *observes* PageUp/PageDown/Numpad 9/Numpad 3/Tab without swallowing
   input. The overlay is click-through and paints no game world or enemy
   positions; it does not read game memory, inject code, or send input to
   League.
4. **Optional personal Riot API key:** the user may paste a personal key; it is
   stored with Windows DPAPI and calls account-v1, summoner-v4, league-v4, and
   match-v5 only for the user's own identity/rank/recent matches. Mayhem
   match-v5 is not available (403) and is not used for any Mayhem statistics.
5. **Optional auto-clip:** off by default; when enabled, records the desktop
   with a bundled FFmpeg 6.1.1 (separate GPL-3.0 binary) and saves clips locally.
6. **ARAM: Mayhem (published beta.11 only, live OCR feature):** opt-in
   overlay module (`src/overlay/OverlayMayhemPanel.tsx`, `electron/mayhem-ocr.ts`,
   `electron/scripts/mayhem-ocr.ps1`) captures the screen with Windows GDI and
   uses Windows.Media.Ocr to read visible augment card names during a match,
   maps the cursor click to an owned augment, and shows card names/rarity in
   the overlay. It is disclosed here because it is in the already-published
   beta.11 builds (which stay as-is). The policy analysis treats live OCR
   ranking/readout of the current augment offer as high-risk under "game-
   session-specific information previously unknown" and "drawing conclusions
   during gameplay".
7. **Public/latest build gate for live OCR (owner decision 2027-01-02):**
   remove/gate the beta-11 live OCR/current-roll augment ranking before any
   public/latest release. Implemented in this worktree:
   `src/logic/mayhem/liveOcrGate.ts` is disabled at `electron/main.ts` startup
   before the monitor starts; `electron/game-monitor.ts` refuses automatic and
   hotkey scans, emits no live Mayhem offer/owned/verification/OCR fields in
   overlay payloads, and disables live state sync; the live offer/owned IPC
   handlers return disabled; the overlay settings UI no longer lists an ARAM
   Mayhem live-reader toggle. Existing published beta.11 installers stay
   unchanged.
8. **ARAM: Mayhem pre-game guide (new static surface in this worktree):** the
   Mayhem dashboard view is a pre-game, manually-selected champion guide
   (`src/app/views/MayhemView.tsx`, `src/app/mayhem/prep.ts`,
   `src/app/mayhem/ChampionGuide.tsx`), hidden while in-game. It shows dated
   build options, Riot skill order, augment appearance rates, site tiers/ranks
   by rarity, and editorial combos. Offline it shows global popularity with
   CC BY attribution and role examples. The guide
   contains no augment win rates, no outcome-derived numeric scores, no
   PICK/SKIP directives, no current-roll or owned-augment state, no
   OCR/Live Client/LCU input, and no in-match overlay advice.

## External data sources and attribution

| Source | Data used | License / notes |
|---|---|---|
| Riot Data Dragon 16.24.1 | champions, items, runes, spell icons, static assets | Riot-approved static data; no API key |
| CommunityDragon (`raw.communitydragon.org/latest/...`) | client static metadata, augment lists (`augment-lists.json`), `cherry-augments.json`, `augments/en_us.json` | public mirror of game static data; used for names/rarity and missing-augment merge (no rates) |
| arammayhem.com `/data/v1/latest/{augments,combos}.json` | pick rates, pick-rate ranks/presence, editorial combo types; bundled snapshot refreshed to patch 26.24, stats date 2027-01-01 | CC BY 4.0; visible credit required: "Data: arammayhem.com" linking to https://arammayhem.com/data/; dataset contains no win rates/tiers. MCP/build payloads with win rates are not bundled or displayed. |
| arammayhem.com `/mcp` | Selected champion ID only; `get_champion_build`, `get_champion_augments`, `get_top_combos` between matches. All win-rate fields discarded at the projection boundary. | Separate from CC BY dataset; `/mcp` payloads are **not CC BY 4.0** (only `/data/v1` is). Owner-directed acceptance, option (a), 2027-01-02: keep on-demand pre-game guide; no bundling/disk cache, five-minute in-memory cache of display fields only, visible source links and limited-sample/third-party caveats, no live in-game/LCV/OCR recommendations. |
| OP.GG public MCP (`https://mcp-api.op.gg/mcp`) | `lol_get_champion_analysis` pick rates/game counts/build/runes/skill order for live build rail | closed field set excludes win rates; cached per patch; source/patch labeled |
| GitHub Releases API | update/latest release metadata on the website/app | public release feed |
| `developer-az.github.io/One-Trick-Client/api/v1` | static catalog mirror | project-owned fallback mirror |

No backend/API server is operated by the project; no user data is transmitted
to these sources (requests are plain metadata GETs). Website and app must show
the exact Riot legal notice and arammayhem CC BY attribution at launch
(`riot-disclosures` task; existing website/About/README wording is not exact
boilerplate).

## LCU endpoints and use (disclosure to Riot)

Local LCU only via lockfile credentials on `https://127.0.0.1:<client port>`
and WAMP WebSocket on the same port; self-signed cert accepted locally. No
API-key rate-limit bypass; no memory reads.

### Reads

| Endpoint / event | Purpose |
|---|---|
| `GET /lol-gameflow/v1/gameflow-phase` | detect lobby/champ-select/in-game/end phase |
| `GET /lol-gameflow/v1/session` | detect current queue/map (e.g. Mayhem queue 2400) and champion identity |
| `GET /lol-champ-select/v1/session` + WAMP `OnJsonApiEvent_lol-champ-select_v1_session` | read draft picks, local player cell, team rosters, spell selection |
| `GET /lol-summoner/v1/current-summoner` + WAMP `OnJsonApiEvent_lol-summoner_v1_current-summoner` | local player identity (`summonerId`, `puuid`, Riot ID) |
| `GET /riotclient/region-locale` | region for Riot API routing / future KR gating |
| `GET /lol-perks/v1/pages` | read existing rune pages before export (never deletes user pages) |
| `GET /lol-item-sets/v1/item-sets/{summonerId}/sets` | read existing item sets before export (preserves other sets) |
| `GET /lol-ranked/v1/ranked-stats/{summonerId}` | champion-select scouting: visible players' ranked tier/division |
| `GET /lol-collections/v1/inventories/{summonerId}/champion-mastery/{championId}` | champion-select scouting: champion mastery level |
| `GET /lol-match-history/v1/products/lol/current-summoner/matches` and `/products/lol/{puuid}/matches` (paged, up to 60) | local match history dashboard / recent-form scouting |
| `GET /lol-match-history/v1/games/{gameId}` (bounded detail cache) | local match history enemy/ally details |
| WAMP `OnJsonApiEvent_lol-gameflow_v1_gameflow-phase` | push phase changes |

### Writes (only after user presses Export / locks spells)

| Endpoint | Purpose |
|---|---|
| `POST /lol-perks/v1/pages`, `PUT /lol-perks/v1/pages/{id}`, `PUT /lol-perks/v1/currentpage` | create/update and select One Trick's own rune page (reuses same-name page; refuses when full) |
| `PUT /lol-item-sets/v1/item-sets/{summonerId}/sets` (fallback `POST`) | write One Trick's own item set into the collection; reads/preserves all other sets |
| `PATCH /lol-champ-select/v1/session/my-selection` | set the two chosen summoner spells in champion select |

No other LCU endpoints are called by production code. A generic `lcu-request`
IPC bridge exists in `electron/main.ts` but has no production renderer callers
(only a test/demo stub); it should be removed or locked down before public
launch to keep the declared surface exact.

## Live Client Data API endpoints (disclosure)

Read-only `GET` to `https://127.0.0.1:2999/liveclientdata/` (self-signed local
TLS):

- `/gamestats` — game clock, game mode, map (liveness and mode detection)
- `/eventdata` — game events (kills, turrets, objectives, game start/end)
- `/activeplayer` — local player level, gold, champion stats
- `/activeplayerabilities` — local ability ranks (refetched on level change)
- `/playerlist` — all 10 visible players' champion, items, level, death state,
  scores, spells, teams
- `/allgamedata` — one-shot dashboard inspection only; never polled

The State Service polls granular endpoints (not `/allgamedata`); overlay reads
are local and not sent anywhere. This is used for live HUD modules, not for the
new Mayhem pre-game guide.

## Screen capture / input / anti-cheat disclosure

- Mayhem OCR (beta 11) uses Windows GDI `CopyFromScreen` of the League window
  (or primary screen fallback) plus Windows.Media.Ocr; captures are local and
  never uploaded. The overlay excludes itself from capture.
- Auto-clip (opt-in) uses desktop capture via bundled FFmpeg; clips stay local.
- `onetrick-keys.exe` installs a keyboard-only low-level Windows hook for
  PageUp/PageDown/Numpad9/Numpad3/Tab; it observes and never swallows keys, has
  no mouse hook, and writes only key events to the app.
- No game memory reading/writing, no process injection, no DLL loading into
  League, no input automation/macros, no packet manipulation, no screen
  reading of enemy positions or cooldowns.

## Registration form answers (copy into Developer Portal)

**Product name:** One Trick

**Developer / owner:** Az040 (`developer-az`), independent developer. Public
contact: GitHub Issues at https://github.com/developer-az/One-Trick-Client/issues
(replace with owner's support email if the portal requires one).

**Product type:** Public product serving players (free, open source, Windows
desktop companion). No production API key or rate-limit increase requested;
users can optionally supply their own personal key for their own profile stats.

**Website:** https://one-trick-client-eta.vercel.app/

**Source:** https://github.com/developer-az/One-Trick-Client

**Platforms:** Windows 10/11 x64 (Electron 39). No macOS/Linux build.

**Regions:** Global (English interface). Korea LCU restriction to be enforced
if DevRel confirms the 2019 policy still applies.

**Monetization:** None. Free, MIT-licensed, no ads, no purchases, no data
sales.

**Description:** One Trick is a free Windows desktop companion for League of
Legends. In champion select it reads the local League Client session to show
matchup notes, rune pages, and item builds, and lets the player explicitly
export a rune page, item set, and summoner spells into their own client. During
a match it renders an optional click-through HUD from Riot's Live Client Data
API (static HUD frames, enemy summoner timers, gank/vision hints, next-buy and
item-gold display) and never reads game memory, injects code, or sends input.
It also offers an optional pre-game ARAM: Mayhem guide with champion-specific
build options, skill order, augment appearance rates, source tiers/ranks and
editorial combos, offline global popularity, no live offer tracking, and
no automated decisions. The shipped app uses no Riot Web API key; an optional
user-supplied personal key can display that user's own level/rank/recent
matches.

**Data / APIs used:** Data Dragon, CommunityDragon, League Client API (list
above), Live Client Data API (list above), arammayhem.com `/data/v1` (CC BY
4.0) and separate `/mcp`, OP.GG public MCP (pick rate/game count only), GitHub Releases API.

**Game Integrity answers:** No game-memory access; no injection; no input
automation; no MMR/ELO calculations; no player de-anonymization; no hidden
player analysis; no historical Riot ID display; no ads in Riot clients; no
gambling/crypto; no Riot logos/trademarks used in marketing; exact Riot legal
notice and arammayhem attribution displayed.

**Changes/new features needing audit:** ARAM: Mayhem pre-game guide with
champion-specific build options, augment appearance rates, site tiers/ranks
and editorial combos; removal of beta-11 live screen-OCR augment offer ranking before
public launch; LCU scouting and Live Client HUD modules already in beta. Any
future augment win-rate or live offer feature must be submitted for audit
first.

## Open ambiguities submitted to Riot DevRel

1. **ARAM: Mayhem augment scope:** Does "Products cannot display win rates for
   Augments or Arena Mode items. This applies to all websites, applications and
   overlays" include ARAM: Mayhem augments (Arena-origin)? We assume yes and
   display no augment win rates. Confirm whether `arammayhem.com`'s CC BY 4.0
   public dataset (pick rates, pick-rank, presence, editorial combo tags; no
   win rates) is acceptable for a bundled/desktop guide, and whether Riot has a
   supported source for Mayhem stats given match-v5 returns 403 for queue 2400.
2. **Pick-rate/editorial "fit" rankings:** Under "Apps that dictate player
   decisions" and "may highlight decisions that are important and give multiple
   choices", may a static pre-game guide show (a) augment pick-rate
   popularity/rank, (b) champion-specific editorial "examples by playstyle"
   pairing an item core with an augment, or (c) third-party site tiers and
   ranks by rarity from arammayhem.com MCP?
   Our current intended surface uses multiple options and labeled
   pick-rate popularity, never PICK/SKIP or a single forced answer. Confirm
   what terminology/presentation is acceptable and whether ordered rankings are
   allowed.
3. **Static pre-game overlay boundary:** The Mayhem guide is in the pre-game
   desktop dashboard, champion selected manually, no game-state input. Is that
   clearly a "game overlay providing static data available prior to the game"
   / pre-game guide? For the in-game HUD, can it auto-select static champion
   pages from the current loop/Live Client champion, or must all data be fixed
   before the match starts? We plan to remove live OCR augment-offer ranking;
   confirm whether reading visible augment cards with OCR and showing current-
   offer advice during selection is prohibited as game-session-specific
   information/drawing conclusions during play.
4. **LCU endpoints and Live Client use:** Confirm approval of the exact LCU
   read/write endpoints and WAMP subscriptions listed above (especially
   `/lol-match-history/...`, `/lol-ranked/v1/ranked-stats`, champion mastery,
   and write endpoints for runes/item sets/summoner spells), confirm whether the
   2019 Korea LCU prohibition and "approved list" still apply, and confirm
   whether the Live Client HUD modules (enemy summoner timers, item-gold, live
   OP.GG pick-rate build rail, gank/vision hints) and champion-select LCU
   scouting are acceptable or should be removed before public launch.

## Submission receipts

- Owner decision (2027-01-02): option (b) — the prepared record and support
  ticket are accepted as the documented registration/submission record for now.
  No portal registration or support ticket was submitted by this worker.
- Owner follow-up (2027-01-02): receipts unavailable; agent cannot sign in as
  owner. Status remains pending/not submitted for owner follow-up. No receipts
  or Riot approval are claimed; release verification continues with the caveat
  in release notes and in-app provenance.
- Owner confirmation (2027-01-02): keep the record and prepared support ticket
  PREPARED — NOT SUBMITTED; no registration submission or Riot approval may be
  claimed in any release. Prepared files stay in `docs/compliance/` for the
  owner to submit later.
- Owner decision (2027-01-02, release-gate follow-up): (1) registration and
  ticket remain PREPARED — NOT SUBMITTED with no receipts; pending caveat stays
  in all notices and release notes. (2) Option (a): keep the on-demand
  arammayhem.com `/mcp` guide for public release as owner-directed acceptance
  with the caveat that `/mcp` payloads are not CC BY 4.0 (only `/data/v1` is),
  no bundling/disk cache, in-memory five-minute cache only, manual pre-game
  champion selection only, win-rate fields discarded at the projection
  boundary, visible attribution/source links and limited-sample/third-party
  caveats, and no live in-game/LCV/OCR recommendations. Proceed without holding
  for written permission.
- Portal registration submitted at (UTC): _not submitted (pending owner Riot sign-in)_
- Portal product page/status: _not created_
- Support ticket ID/URL: _not submitted (pending owner Riot sign-in)_
- Riot response date/author: _pending_
- Riot response summary and required changes: _pending_
- Release-notes caveat: added to `CHANGELOG.md` `## 1.8.0` and
  `scripts/package-test-build.ps1` default notes; verifier
  `scripts/verify/verify_mayhem_live_ocr_gate.ts` checks it.
- In-app/site provenance caveat: `RiotRegistrationNotice` shows the pending
  registration/ticket status and non-approval in Profile → About, the Mayhem
  guide, and the website About page/footer; `README.md` carries the same
  statement.
- 2027 policy refresh re-check (2027-01-02): no newer policy text published;
  launch caveat remains in force and is updated in `CHANGELOG.md`.
