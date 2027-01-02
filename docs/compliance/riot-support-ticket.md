# Riot Developer Relations support ticket — prepared, NOT submitted

**Status: prepared, not submitted.** Owner decision (2027-01-02, option b)
accepts this draft with the registration audit record as the documented
submission record for now. Owner follow-up (2027-01-02): receipts are
unavailable and the agent cannot sign in as the owner; this draft remains
pending for owner submission. Release may be prepared with the pending caveat;
do not claim a ticket was submitted or Riot approval. If the owner
later signs in with their own `developer.riotgames.com` account, submit the text
below at https://support-developer.riotgames.com/hc/en-us/requests/new
(alternative: Developer Portal product message once the product is registered)
and record the ticket ID/response in `riot-developer-portal-record.md`. Attach
or link `docs/compliance/riot-developer-portal-record.md` and the public site.

Owner follow-up decision (2027-01-02): this ticket remains **PREPARED — NOT
SUBMITTED**; no receipts exist. For arammayhem.com `/mcp`, the owner chose
option (a): keep the on-demand pre-game guide for public release (manual
champion selection only, no bundling/disk cache, in-memory five-minute cache,
win-rate fields discarded at the projection boundary, visible attribution and
third-party/limited-sample caveats). `/mcp` payloads are **not CC BY 4.0**; only
`/data/v1` is. See the registration record for details.

---

**Subject:** One Trick (Windows League companion) — ARAM: Mayhem augment scope, pick-rate/editorial fit rankings, static pre-game overlay, and LCU endpoint disclosure

**Body:**

Hello Riot DevRel,

I am the developer of **One Trick** (https://github.com/developer-az/One-Trick-Client,
site https://one-trick-client-eta.vercel.app/), a free, open-source Windows
desktop companion for League of Legends. I am registering the product in the
Developer Portal even though the installed app bundles no Riot API key, and I
want written guidance on four policy questions before a public (non-beta)
release.

**What One Trick does**

- Champion select: reads the local League Client (LCU) to show matchup notes,
  runes, and item builds, and lets the player export a rune page, item set, and
  summoner spells into their own client. It also shows ranked tier, mastery, and
  recent-form summaries for players in the visible champion-select roster.
- In-game: optional click-through HUD built from the official Live Client Data
  API (static HUD frames, enemy summoner spell timers from Live Client/kill
  events/manual key toggles, gank/vision hints, held-item gold comparison,
  next-buy rail using Data Dragon or OP.GG pick-rate builds). No game-memory
  reading, injection, input automation, packet manipulation, or hidden enemy
  position/cooldown tracking. A keyboard-only helper observes PageUp/PageDown
  hotkeys without swallowing input.
- ARAM: Mayhem (current beta 11): an opt-in module uses Windows screen capture +
  Windows.Media.Ocr to read visible augment card names during a match and show
  the offer/owned names in the overlay. We are migrating Mayhem to a static
  pre-game guide (manually selected champion, build options, skill order,
  editorial combos, site tiers/ranks by rarity, and arammayhem.com pick-rate
  popularity, patch/date/credit labels, no augment win rates, no win-rate
  scores, no PICK/SKIP, no live offer/owned state). We plan to remove/disable
  the live OCR offer ranking before public launch. The existing beta builds
  still contain it, so please tell us if existing beta downloads must be
  delisted or updated immediately.

**Sources:** Riot Data Dragon/CommunityDragon for static data; arammayhem.com
`/data/v1/latest/augments.json` and `combos.json` (CC BY 4.0, pick rates and
editorial combos only, no win rates); separate arammayhem.com `/mcp` calls
for manually selected champions (build win rates discarded before display
and caching); OP.GG public MCP for pick-rate/game-count
builds (win-rate fields are excluded from the request). No Riot Web API call is
made by default; a user may optionally paste their own personal key for their
own level/rank/recent matches (stored with Windows DPAPI).

**Questions**

1. **Mayhem augment scope.** The Game Policy says products cannot display win
   rates for Augments or Arena Mode items across all websites, applications,
   and overlays. Does that include ARAM: Mayhem augments (which reuse Arena
   augments)? We assume yes and will not display augment win rates. For Mayhem
   statistics, official match-v5 returns 403 for queue 2400. Is the public
   arammayhem.com CC BY 4.0 pick-rate/pick-rank/editorial-combo dataset
   acceptable to use in a desktop guide, or is there a Riot-supported Mayhem
   statistics source you prefer? We will not bundle or display the win-rate
   fields from arammayhem's MCP/build pages.

2. **Pick-rate and editorial "fit" rankings.** Under "Products should not
   remove game decisions, but may highlight decisions that are important and
   give multiple choices" and the unapproved "Apps that dictate player
   decisions": for a static pre-game Mayhem guide, may we show (a) augment
   appearance rates on a selected champion or global popularity (separately
   labeled, limited sample), (b) multiple editorial "examples by
   playstyle" that pair an item core with one augment and explain the synergy,
   and/or (c) third-party tiers and ranks by rarity from arammayhem.com?
   Our intended surface shows multiple neutral examples and no
   PICK/SKIP or single forced answer. What presentation/labels are acceptable,
   and should ordered rankings be avoided altogether?

3. **Static pre-game overlay boundaries.** Is a pre-game desktop guide with a
   manually selected champion (no game-state input) clearly within "game
   overlays that provide static data that is available prior to the game"? For
   the in-game HUD, if it auto-selects static champion data from the current
   champion/Live Client state, does that remain "static pre-game data", or must
   every displayed value be fixed before the match? Please also confirm whether
   reading the on-screen augment offer with OCR and showing current-offer
   rankings during selection falls under "game-session-specific information
   that would be previously unknown to the player" / "drawing conclusions
   during gameplay" and must be removed (not just disabled by default).

4. **LCU endpoints, Live Client modules, and Korea restriction.** Please confirm
   the following LCU endpoints are approved for public use, or tell us which to
   remove:
   - Read: `/lol-gameflow/v1/gameflow-phase`, `/lol-gameflow/v1/session`,
     `/lol-champ-select/v1/session`, `/lol-summoner/v1/current-summoner`,
     `/riotclient/region-locale`, `/lol-perks/v1/pages`,
     `/lol-item-sets/v1/item-sets/{summonerId}/sets`,
     `/lol-ranked/v1/ranked-stats/{summonerId}`,
     `/lol-collections/v1/inventories/{summonerId}/champion-mastery/{championId}`,
     `/lol-match-history/v1/products/lol/current-summoner/matches`,
     `/lol-match-history/v1/products/lol/{puuid}/matches`,
     `/lol-match-history/v1/games/{gameId}`; WAMP subscriptions
     `OnJsonApiEvent_lol-gameflow_v1_gameflow-phase`,
     `OnJsonApiEvent_lol-champ-select_v1_session`,
     `OnJsonApiEvent_lol-summoner_v1_current-summoner`.
   - Write: `POST /lol-perks/v1/pages`, `PUT /lol-perks/v1/pages/{id}`,
     `PUT /lol-perks/v1/currentpage`,
     `PUT`/fallback `POST /lol-item-sets/v1/item-sets/{summonerId}/sets`,
     `PATCH /lol-champ-select/v1/session/my-selection`.
   Also confirm: (a) does the 2019 LCU policy's Korea restriction and approved
   endpoint list still apply (our app does not yet block KR and we will gate LCU
   features if required)? (b) are the champion-select LCU scouting lookups and
   Live Client HUD modules (enemy summoner timers, item-gold comparison, live
   OP.GG pick-rate build rail) acceptable, or do any violate the prohibition on
   game-session-specific information/dictating decisions?

We are not requesting an API key or rate limit increase; just registration
confirmation and policy guidance so the public release is compliant. Thank you.

Az040 (developer-az)
One Trick — https://github.com/developer-az/One-Trick-Client
