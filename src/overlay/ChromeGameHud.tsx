import React from 'react';
import { normalizeChromeColor } from './chromeTheme';
import type { LeagueGeometry } from './leagueGeometry';
import type { GameHudSkinRects } from './gameHudSkin';
import { useHudSkinChrome } from './hudSkinOrnaments';
import type { HudSkin } from './hudSkins';
import './game-hud-skin.css';

// Silhouette, enamel inlay and engraved highlights. Each shoulder faces inward.
const cuts: Record<HudSkin, [string, string, string]> = {
  gothic: [
    'M1 2Q20 18 34 14L41 4L48 15Q62 23 108 24L49 27L41 31L31 26L13 23Z',
    'M6 8Q23 21 34 18L27 23L15 20ZM41 9L46 20L41 28L36 20Z',
    'M13 15Q26 24 32 20M41 13V24M48 20L55 24L83 25M29 13L25 8L34 12',
  ],
  bloodmoon: [
    'M1 1L40 18L30 5L53 19L108 25L42 29L7 18L23 19Z',
    'M3 3L39 20L24 18ZM46 3A13 13 0 1 0 61 20A11 11 0 0 1 46 3',
    'M12 19L39 26M53 11L53 16M51 14H55M61 23L98 25',
  ],
  arcane: [
    'M2 20L22 12L31 17L43 2L56 17L108 24L57 27L43 31L24 24Z',
    'M43 6L52 18L43 28L34 18ZM12 19L22 15L28 19L22 22Z',
    'M42 12L47 18L42 23L39 18ZM26 8Q53 4 65 21Q48 29 24 19Q21 15 26 8ZM68 22L93 24',
  ],
  ironclad: [
    'M1 6H22L32 15H41L47 9H60L72 21H98L108 27H25Z',
    'M8 9H20L36 24H25ZM30 8H36L52 24H46ZM54 12H59L70 24H65Z',
    'M13 11H18L29 21M48 12H52M74 24H96M37 19H41',
  ],
  warden: [
    'M1 4Q29 1 37 20Q34 8 44 2Q57 9 51 21Q70 13 108 25Q62 24 48 29Q10 32 1 4Z',
    'M4 6Q24 4 33 20Q16 22 4 6ZM44 5Q53 13 45 24Q35 15 44 5ZM53 23Q65 14 80 21Z',
    'M10 9Q31 27 46 26Q60 19 91 24M44 10L45 25M25 17L19 17M59 13Q64 7 70 11Q65 16 59 13Z',
  ],
  hunter: [
    'M1 26L22 7L38 10L47 2L55 13L108 25L56 23L44 31L35 20Z',
    'M9 21L23 10L33 12L25 16ZM46 7L51 15L44 26L40 16ZM57 16L82 22L59 20Z',
    'M12 25L27 20M24 25L31 22M45 12L44 20M40 16H51M61 11L67 15',
  ],
  vanguard: [
    'M1 3L31 12L45 5L60 13L108 25L65 24L52 27L45 31L30 23L13 21Z',
    'M5 6L28 14L31 19L15 16ZM34 14L45 9L56 14L53 22L45 28L37 22ZM61 16L91 23L63 21Z',
    'M45 11V25M38 16L45 21L52 16M13 18L27 21M65 12L78 17',
  ],
};

export function Sigil({ skin }: { skin: HudSkin }) {
  const [outline, enamel, engraving] = cuts[skin];
  return <svg className="hud-sigil" viewBox="0 0 110 32" aria-hidden strokeLinejoin="round">
    <path d={outline} fill="#101421" stroke="#080b13" strokeWidth="2.6" />
    <path d={outline} fill="none" stroke="var(--metal)" />
    <path d={enamel} fill="var(--enamel)" stroke="var(--metal)" strokeWidth=".7" />
    <path d={engraving} stroke="#fff6df" strokeWidth="1.1" fill="none" />
  </svg>;
}

export function GameHudSkin({ frames, skin, ornaments }: {
  frames: GameHudSkinRects; skin: HudSkin; ornaments: boolean;
}) {
  return <div className="game-hud-skin" data-ov-skin={skin} aria-hidden style={frames.ability}>
    {['l', 'r'].map(side => <span key={side} className={`ghs-frame ghs-${side}`}>
      <span className="ghs-piece ghs-edge" />
      <span className="ghs-piece ghs-shoulder">{ornaments && <Sigil skin={skin} />}</span>
    </span>)}
  </div>;
}

export const ChromeGameHud: React.FC<{
  geo: LeagueGeometry;
  frames: GameHudSkinRects;
  enabled: boolean;
  chromeColor?: string;
  showGuides?: boolean;
}> = ({ geo, frames, enabled, chromeColor, showGuides }) => {
  const { skin, ornaments } = useHudSkinChrome();
  if (!enabled) return null;
  const { ability, minimap } = frames;
  return (
    <div className="chrome-game-hud" aria-hidden style={{ ['--chrome-frame-color' as string]: normalizeChromeColor(chromeColor) }}>
      {showGuides && <div className="chrome-game-viewport"
        style={{ left: geo.offsetX, top: geo.offsetY, width: geo.gameViewW, height: geo.gameViewH }} />}
      <div className={`chrome-frame-box chrome-frame-ability ${showGuides ? 'chrome-frame-guide' : ''}`} style={ability}>
        {showGuides && <span className="chrome-frame-label">Ability HUD<br />{ability.width}×{ability.height} · HUD {geo.safeHud}</span>}
      </div>
      {!showGuides && <GameHudSkin frames={frames} skin={skin} ornaments={ornaments} />}
      <div className={`chrome-frame-box chrome-frame-map ${showGuides ? 'chrome-frame-guide chrome-frame-guide-map' : 'ghs-map'}`}
        data-ov-skin={skin} style={minimap}>
        {showGuides ? <span className="chrome-frame-label">Minimap<br />{minimap.width}×{minimap.height} · Map {geo.safeMap}</span>
          : ornaments && <Sigil skin={skin} />}
      </div>
    </div>
  );
};
