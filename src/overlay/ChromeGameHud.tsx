import React, { useEffect, useMemo, useState } from 'react';
import { normalizeChromeColor } from './chromeTheme';
import { computeLeagueGeometry, type LeagueGeometry } from './leagueGeometry';
import { gameHudSkinPieces, gameHudSkinRects } from './gameHudSkin';
import { HudSkinOrnaments, useHudSkinChrome } from './hudSkinOrnaments';
import './game-hud-skin.css';

/**
 * League anchors the bottom HUD cluster (spells/items/portrait) to bottom-center
 * and the minimap to bottom-right inside the *game* viewport.
 *
 * Critical: when game.cfg Width/Height ≠ the overlay display (letterbox / pillarbox),
 * frames must be positioned inside the rendered game rect — not the raw window.
 *
 * GlobalScale ~0–1 → hudScale 0–100.
 * MinimapScale 0–3 → mapScale 0–100 (see league-settings.ts).
 */
function useLeagueGeometry(
  hudScale: number,
  mapScale: number,
  gameWidth?: number,
  gameHeight?: number
) {
  const [vh, setVh] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 1080));
  const [vw, setVw] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1920));

  useEffect(() => {
    const onResize = () => {
      setVh(window.innerHeight);
      setVw(window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return useMemo(
    () => computeLeagueGeometry({ vw, vh, hudScale, mapScale, gameWidth, gameHeight }),
    [vh, vw, hudScale, mapScale, gameWidth, gameHeight]
  );
}

function ThornTip({ style }: { style?: React.CSSProperties }) {
  return <span className="chrome-thorn-tip" style={style} aria-hidden />;
}

function CornerBrackets({
  color,
  armLength = 18,
}: {
  color: string;
  armLength?: number;
}) {
  const corners: Array<{ key: string; style: React.CSSProperties; tip: React.CSSProperties }> = [
    {
      key: 'tl',
      style: { top: 0, left: 0, borderTop: '2px solid', borderLeft: '2px solid' },
      tip: { top: -3, left: -3 },
    },
    {
      key: 'tr',
      style: { top: 0, right: 0, borderTop: '2px solid', borderRight: '2px solid' },
      tip: { top: -3, right: -3 },
    },
    {
      key: 'bl',
      style: { bottom: 0, left: 0, borderBottom: '2px solid', borderLeft: '2px solid' },
      tip: { bottom: -3, left: -3 },
    },
    {
      key: 'br',
      style: { bottom: 0, right: 0, borderBottom: '2px solid', borderRight: '2px solid' },
      tip: { bottom: -3, right: -3 },
    },
  ];

  return (
    <>
      {corners.map((c) => (
        <span
          key={c.key}
          className="chrome-corner-bracket"
          style={{ width: armLength, height: armLength, borderColor: color, ...c.style }}
        >
          <ThornTip style={{ ...c.tip, background: color }} />
        </span>
      ))}
    </>
  );
}

/** Mid-edge ticks so the frame reads as a calibrated HUD mark, not a bare box. */
function EdgeTicks({ color }: { color: string }) {
  return (
    <>
      <span className="chrome-edge-tick chrome-edge-tick--top" style={{ background: color }} />
      <span className="chrome-edge-tick chrome-edge-tick--bottom" style={{ background: color }} />
      <span className="chrome-edge-tick chrome-edge-tick--left" style={{ background: color }} />
      <span className="chrome-edge-tick chrome-edge-tick--right" style={{ background: color }} />
    </>
  );
}

/**
 * The skin around League's bottom-centre cluster: a static perimeter in the
 * active skin language. Pieces come from the pure `gameHudSkin` layout and sit
 * only in the padding gutter, so the native bars, numbers and icons are never
 * covered. No measuring, no observers, no animation.
 */
function GameHudSkin({ geo, calibration }: { geo: LeagueGeometry; calibration?: OverlayCalibration }) {
  const { skin, ornaments } = useHudSkinChrome();
  const { rects, pieces } = useMemo(() => {
    const r = gameHudSkinRects({ geo, calibration });
    return { rects: r, pieces: gameHudSkinPieces(r, geo.s) };
  }, [geo, calibration]);
  const o = rects.surround;
  if (o.width <= 0 || o.height <= 0) return null;
  return (
    <div
      className="game-hud-skin"
      data-ov-skin={skin}
      aria-hidden
      style={{
        left: o.left,
        top: o.top,
        width: o.width,
        height: o.height,
        ['--ghs-s' as string]: String(geo.s),
      }}
    >
      <span className="ghs-frame" />
      {pieces.map((p) => (
        <span
          key={p.kind}
          className={`ghs-piece ghs-${p.kind}`}
          style={{ left: p.rect.left, top: p.rect.top, width: p.rect.width, height: p.rect.height }}
        />
      ))}
      <HudSkinOrnaments skin={skin} ornaments={ornaments} />
    </div>
  );
}

export const ChromeGameHud: React.FC<{
  hudScale?: number;
  mapScale?: number;
  enabled?: boolean;
  chromeColor?: string;
  calibration?: OverlayCalibration;
  showGuides?: boolean;
  gameWidth?: number;
  gameHeight?: number;
}> = ({
  hudScale = 20,
  mapScale = 33,
  enabled = true,
  chromeColor = '#d4d8de',
  calibration,
  showGuides = false,
  gameWidth,
  gameHeight,
}) => {
  const geo = useLeagueGeometry(hudScale, mapScale, gameWidth, gameHeight);
  const color = normalizeChromeColor(chromeColor);

  if (!enabled) return null;

  const { ability, minimap } = gameHudSkinRects({ geo, calibration });

  return (
    <div className="chrome-game-hud" aria-hidden style={{ ['--chrome-frame-color' as string]: color }}>
      {/* Soft game-viewport outline in align mode so letterboxing is obvious */}
      {showGuides && (
        <div
          className="chrome-game-viewport"
          style={{
            left: geo.offsetX,
            top: geo.offsetY,
            width: geo.gameViewW,
            height: geo.gameViewH,
          }}
        />
      )}

      <div
        className={`chrome-frame-box chrome-frame-ability ${showGuides ? 'chrome-frame-guide' : 'chrome-frame-skinned'}`}
        style={ability}
      >
        {/* Live: the skin below replaces the calibration marks; this box stays
            as the transparent anchor the handoff check measures. */}
        {showGuides && (
          <>
            <div className="chrome-frame-inner" />
            <CornerBrackets color={color} armLength={Math.max(14, Math.round(16 * geo.s))} />
            <EdgeTicks color={color} />
          </>
        )}
        {showGuides && (
          <span className="chrome-frame-label">
            Ability HUD
            <br />
            {ability.width}×{ability.height} · HUD {geo.safeHud}
          </span>
        )}
      </div>

      {!showGuides && <GameHudSkin geo={geo} calibration={calibration} />}

      <div
        className={`chrome-frame-box chrome-frame-map ${showGuides ? 'chrome-frame-guide chrome-frame-guide-map' : 'chrome-frame-live'}`}
        style={minimap}
      >
        <div className="chrome-frame-inner chrome-frame-inner--map" />
        <CornerBrackets color={color} armLength={Math.max(16, Math.round(20 * geo.s))} />
        <EdgeTicks color={color} />
        {showGuides && (
          <span className="chrome-frame-label">
            Minimap
            <br />
            {minimap.width}×{minimap.height} · Map {geo.safeMap}
          </span>
        )}
      </div>

    </div>
  );
};
