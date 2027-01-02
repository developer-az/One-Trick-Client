# One Trick

<div align="center">

**Windows League overlay + web HUD studio — authored Pyke / Pantheon / Yone, live catalog for every champion**

[![Version](https://img.shields.io/github/v/release/developer-az/One-Trick-Client?label=version)](https://github.com/developer-az/One-Trick-Client/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19.2-blue)](https://react.dev/)
[![Electron](https://img.shields.io/badge/Electron-39-blue)](https://www.electronjs.org/)

[Download](https://github.com/developer-az/One-Trick-Client/releases) · [HUD Studio](https://one-trick-client-eta.vercel.app/studio/) · [Site](https://one-trick-client-eta.vercel.app/) · [Issues](https://github.com/developer-az/One-Trick-Client/issues)

</div>

---

## Demo

<p align="center">
  <a href="docs/demo/one-trick-demo.mp4">
    <img src="docs/demo/one-trick-demo.gif" alt="One Trick demo: add enemy picks in champion select and the matchup read, build and runes fill in" width="860">
  </a>
</p>

<p align="center"><a href="docs/demo/one-trick-demo.mp4">Watch the full demo (27s)</a></p>

---

## Overview

**One Trick** connects to the League Client, fills enemy picks in champion select, recommends items and runes for your profile, exports loadouts into the client, and keeps a click-through HUD alive while you play.

Authored doctrine: **Pyke Support**, **Pantheon Support**, **Yone Mid**. Every other champion gets a generic profile from the live Data Dragon / Community Dragon catalog API.

---

## Features

### Matchup & loadout

- **Enemy composition analysis** by role
- **One-trick guidance** — how to win on your champion, the habits that earn LP, the leaks that cost it, and how the enemy beats you (derived from kit and role, never a fabricated win rate)
- **Profile builds** — core path first, then boots, then situational (boots are not forced to the front of the checklist)
- **Rune pages** adapted to poke, CC, and lane shape
- **Dominance gauge** for how favorable the setup is
- **Loading-screen plan** — matchup notes stay in champ select; the overlay does not lecture mid-fight
- **Ally context** — ADC / Mid / Jungle when the draft asks

### League Client integration

- Auto-connects when the League Client is running
- Fills enemies as champ select locks in
- **Export runes** and **item sets** with one action
- Clears cleanly after the match for the next lobby

### In-game overlay

- **HUD studio** — pin modules and chrome stickers on a League HUD / minimap map (companion + [web studio](https://one-trick-client-eta.vercel.app/studio/)); overlay uses the saved layout
- HUD modules you can toggle: enemy summoners, gank square, vision, next-buy icons, one time-critical action line
- **Overlay text size** — scales overlay type 85–160% without moving panels (for 1440p and above)
- **Gank probability square** — yellow = fog / low-vision risk; red = brief high window from per-jungler pathing
- **Vision** — short location + pink/sweep hint (detail in tooltip)
- **Ability / minimap frames** are off by default — turn on Frames if you want them
- Transparent click-through HUD; **Sync LoL** reads Interface scales from `game.cfg`
- Stays visible mid-match — click-through healed, soft LCU flaps do not tear it down

### Summoner timers

- Tracks enemy bot (ADC + Support) or mid Flash / combat sums from Live Client + kill events
- **PageUp / PageDown** toggle Flash (press again to clear) via a **Windows low-level keyboard hook** so keys work while League has focus
- Numpad **9** / **3** fallbacks
- Mid: PageUp = Mid Flash, PageDown = Ignite / TP / Flash fallback

---

## Install (Windows)

### From a release (recommended)

1. Open the [**latest release**](https://github.com/developer-az/One-Trick-Client/releases)
2. Download the **zip** (`One.Trick.*.zip`)
3. Extract it and keep the folder somewhere permanent, such as Documents
4. Run **`OneTrick.exe`** with the League Client open (or start League afterward — it reconnects)

Windows may show “Windows protected your PC” the first time you open a new build. Choose **More info**, then **Run anyway**. The app is open source and is not published in the Microsoft Store, so a new file has no store reputation yet. You do not need to approve an administrator install.

`One.Trick.Setup` is optional. It installs for the current user, adds a Start menu shortcut, and does not request administrator.

A paid code-signing certificate is not required. [ReplayBook](https://www.fraxiinus.dev/ReplayBook/getting-started/download/) ships the same way: a zip, extract, run the exe. SmartScreen can still warn once on a brand-new file, because reputation follows that file, not the project name. The warning to avoid is an installer from an unknown publisher asking to change the PC. The zip never does that.

### From source

```bash
git clone https://github.com/developer-az/One-Trick-Client.git
cd One-Trick-Client
npm install
npm run dist
```

Builds land in `release/`.

---

## Quick start

1. Start **League of Legends**, then open **One Trick**
2. Lock in — authored Pyke / Pantheon / Yone stay deep; any other champ uses the live catalog
3. Review **items** and **runes**, then **Export**
4. Overlay HUD appears when the match starts (Borderless display mode)

Manual enemy picks still work when LCU is unavailable (Demo mode).

---

## Overlay controls

| Action | Shortcut / control |
|--------|--------------------|
| Toggle primary Flash (ADC or Mid) | **PageUp** or **Numpad 9** |
| Toggle Support Flash / Mid Ignite·TP | **PageDown** or **Numpad 3** |
| Show / hide overlay | **Ctrl+Shift+H** |
| Lock (click-through) / unlock panel | **Ctrl+Shift+U** |
| HUD modules (sums, gank, vision, buy, action, frames) | Companion **HUD** row |
| Align HUD / minimap frames | Unlock → **Align** (enable **Frames** first) |
| Match League scales | **Sync LoL** or HUD / Map sliders |

### Game impact (FPS)

One Trick is built to cost League nothing while you play:

- **No mouse hook.** PageUp / PageDown come from `onetrick-keys.exe`, a ~20 KB helper with a keyboard-only hook on its own thread.
- **No client polling.** League Client state (phase, champ select) arrives over the client's WebSocket. In a match the only regular work is one Live Client read every 2.5 s (8 s when the overlay is hidden).
- **Overlay on demand.** Overlay windows stay hidden until they have something to show, and **Performance → In-game overlay** turns them off entirely.
- **GPU left to League.** One Trick renders on the CPU by default. **Performance → Use GPU for One Trick** turns hardware acceleration back on (restart needed).
- **Dashboard parks in the tray** during matches so it never draws.

The **Performance** tab shows One Trick's live CPU and memory per process, the overlay window count, the hotkey mode and the polling rate.

Set League **Video → Display Mode** to **Borderless**. Exclusive Fullscreen forces expensive recomposition under an always-on-top overlay.

### Hotkeys while League has focus

PageUp / PageDown use `onetrick-keys.exe` (`native/keyhook/keyhook.c`), a keyboard-only low-level hook in its own process. It never sees the mouse. Build it with `npm run build:keyhook` (needs MinGW-w64; CI builds it for releases).

If keys still do nothing: **run One Trick as Administrator** whenever League is elevated — Windows UIPI blocks hooks across that privilege gap.

---

## Usage notes

- **LCU** — Client must be running for champ-select fill and export
- **Live Client** — Overlay and summoner heuristics need an active match
- **Data** — Champions / items / runes from Riot Data Dragon

---

## Development

### Prerequisites

- Node.js 18+
- npm
- Windows (Electron, LCU, overlay, keyboard hook)

### Commands

```bash
npm run dev                 # Web UI only
npm run dev:electron:win    # Desktop + Vite
npm run build               # Web production build
npm run dist                # zip + per-user setup → release/
npm run website:dev         # Marketing site
npm run website:build
npm run lint
npm run verify:cues
npm run verify:icons
npm run verify:catalog
npm run verify:layout
npm run catalog:generate      # website/public/api/v1
```

## Release readiness (Windows)

Use this gate before tagging any `v*` release.

### Acceptance criteria

- `npm run dist` succeeds and generates both the zip and the per-user setup
- App startup works and LCU connect/export works in client
- Overlay + hotkeys work in live match:
  - `PageUp` / `PageDown`
  - `Numpad 9` / `Numpad 3` fallback
- No regressions in supported profiles: **Pyke Support**, **Pantheon Support**, **Yone Mid**

### Mandatory quality gates (must pass before tag)

```bash
npm run lint
npm run verify:cues
npm run verify:icons
npm run verify:catalog
npm run verify:layout
npm run electron:build
npm run build
npx tsc --noEmit
```

> The release workflow now enforces these checks before Windows packaging/publish.

### Pre-release regression checklist

- Zip extract-and-run, and the per-user setup, both launch on Windows
- Overlay show/hide, click-through, align mode, and **Sync LoL** all work
- In-game FPS impact checked with overlay **on** and **off**
- Admin/elevation hotkey behavior verified (UIPI edge case)
- Match start/end transitions keep overlay persistence correct
- Packaging metadata still valid (targets/icons/signing flags) and release artifacts exist
- Smoke test on single monitor + multi-monitor + varied Windows DPI/scale setups

### Performance validation

- Compare League FPS with One Trick closed, open with defaults, and with each **Performance** switch
- In a match, the **Performance** tab should show: game data reads every 2.5 s, hotkeys "Keyboard-only hook active", rendering on CPU
- `ONETRICK_DEBUG=1` logs overlay window visibility and polling every 5 s

### Layout

```
One-Trick-Client/
├── electron/           # Main process, LCU, live client, overlay, key hook
├── src/
│   ├── components/     # Main window UI
│   ├── catalog/        # Live DDragon/CDragon catalog + generic recs
│   ├── logic/          # Builds, matchups, jungle, vision
│   └── overlay/        # In-game overlay + HUD studio canvas
├── website/            # Landing + /studio + static /api/v1 catalog
└── release/            # electron-builder output
```

### Stack

React 19 · TypeScript 5.9 · Vite 7 · Electron 39 · Tailwind CSS 3.4 · Data Dragon · LCU · Live Client API · LCU WebSocket · native keyboard hook helper

---

## Contributing

1. Fork and branch
2. Keep TypeScript / ESLint clean
3. Test LCU export, overlay persistence, and PageUp/PageDown on Windows when you touch those paths
4. Open a PR with a short description

---

## License

MIT — see [LICENSE](LICENSE).

---

## Support

- **Issues**: [GitHub Issues](https://github.com/developer-az/One-Trick-Client/issues)
- **Releases**: [GitHub Releases](https://github.com/developer-az/One-Trick-Client/releases)
- **Site**: [one-trick-client-eta.vercel.app](https://one-trick-client-eta.vercel.app/)
- **Repository**: [developer-az/One-Trick-Client](https://github.com/developer-az/One-Trick-Client)

---

<div align="center">

**Built for one-tricks**

[Data: arammayhem.com](https://arammayhem.com/data/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for the bundled global snapshot. Between matches, selecting a champion sends its ID to [arammayhem.com](https://arammayhem.com/) for builds, skill order, augment stats and editorial combos. Those separate on-demand results are third-party data, are not part of the CC BY 4.0 dataset, cover a limited sample, and are cached in memory for five minutes.

Riot Developer Portal registration and support ticket are prepared but not submitted. One Trick has not been reviewed or approved by Riot Games.

One Trick isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

One Trick is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc

One Trick was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.

</div>
