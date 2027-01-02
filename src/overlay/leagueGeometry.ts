export const DEFAULT_FRAME_FIT = 0; // Auto; numeric presets retain the Beta 10 scale.
export const FRAME_FIT_PERCENTAGES = [DEFAULT_FRAME_FIT, 50, 75, 100, 125, 150, 175, 200];

/** A missing fit with nonzero nudges predates the percentage selector. */
export function frameFit(cal?: { fit?: number; dx: number; dy: number; dw: number; dh: number }): number {
  if (cal?.fit === DEFAULT_FRAME_FIT) return DEFAULT_FRAME_FIT;
  if (cal && typeof cal.fit === 'number' && Number.isFinite(cal.fit)) return Math.max(50, Math.min(200, cal.fit));
  return cal && (cal.dx || cal.dy || cal.dw || cal.dh) ? 100 : DEFAULT_FRAME_FIT;
}

export type GameViewport = { x: number; y: number; width: number; height: number };

/** Beta 10 persisted its 200% default even when the user never opened Align. */
export function migrateFrameFit(cal: Parameters<typeof frameFit>[0], mapped: boolean): number {
  if (!mapped && cal?.fit === 200 && !(cal.dx || cal.dy || cal.dw || cal.dh)) return DEFAULT_FRAME_FIT;
  return frameFit(cal);
}

export interface LeagueGeometry {
  abilityW: number;
  abilityH: number;
  abilityOffset: number;
  mapSize: number;
  mapHeight: number;
  displayBottomInset: number;
  displayRightInset: number;
  offsetX: number;
  offsetY: number;
  gameViewW: number;
  gameViewH: number;
  safeHud: number;
  safeMap: number;
  g: number;
  m: number;
  vh: number;
  vw: number;
  s: number;
  refH: number;
  refW: number;
}

/**
 * Client and overlay are both in DIPs. game.cfg is a render resolution, not
 * evidence of black bars; a borderless client can stretch to another aspect.
 */
export function computeLeagueGeometry(opts: {
  vw: number;
  vh: number;
  hudScale?: number;
  mapScale?: number;
  gameWidth?: number;
  gameHeight?: number;
  client?: GameViewport | null;
}): LeagueGeometry {
  const vw = Math.max(1, opts.vw);
  const vh = Math.max(1, opts.vh);
  const safeHud = Number.isFinite(opts.hudScale) ? Math.max(0, Math.min(100, opts.hudScale as number)) : 20;
  const safeMap = Number.isFinite(opts.mapScale) ? Math.max(0, Math.min(100, opts.mapScale as number)) : 33;
  const refH = opts.gameHeight && opts.gameHeight > 0 ? opts.gameHeight : 1080;
  const refW = opts.gameWidth && opts.gameWidth > 0 ? opts.gameWidth : 1920;

  const { x: offsetX, y: offsetY, width: gameViewW, height: gameViewH } =
    opts.client ?? { x: 0, y: 0, width: vw, height: vh };

  const s = gameViewH / 1080;
  const g = safeHud / 100;
  const m = safeMap * 0.03;

  // CommunityDragon PlayerFrame + PlayerInventory/UIBase (1600×1200);
  // LeagueToolkit ui-data-layout §11. Both extend 8 units below the clip.
  const k = gameViewH / 1200;
  const hud = k * (0.66 + 0.34 * g);
  const left = Math.round((415 - 800) * hud);
  const abilityW = Math.round((973 + 258 - 800) * hud) - left;
  const abilityOffset = left + abilityW / 2;
  const abilityH = Math.round((1200 - 1022) * hud);
  // LoLMinimap/MinimapFrame ignores GlobalScale. shortcut: retain the old
  // slider slope away from 33 until measured at other MinimapScale settings.
  const mapK = k * (1 + (safeMap - 33) * 2.2 / 279);
  const mapSize = Math.round(310 * mapK);
  const mapHeight = Math.round(311 * mapK);
  const displayBottomInset = Math.max(0, Math.round(vh - offsetY - gameViewH));
  const displayRightInset = Math.max(0, Math.round(vw - offsetX - gameViewW));

  return {
    abilityW,
    abilityH,
    abilityOffset,
    mapSize,
    mapHeight,
    displayBottomInset,
    displayRightInset,
    offsetX: Math.round(offsetX),
    offsetY: Math.round(offsetY),
    gameViewW: Math.round(gameViewW),
    gameViewH: Math.round(gameViewH),
    safeHud,
    safeMap,
    g,
    m,
    vh,
    vw,
    s,
    refH,
    refW,
  };
}
