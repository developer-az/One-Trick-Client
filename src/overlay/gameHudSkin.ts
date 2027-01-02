import { frameFit, type LeagueGeometry } from './leagueGeometry';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface GameHudSkinRects {
  ability: Rect;
  minimap: Rect;
  hudLimited: boolean;
  mapLimited: boolean;
}

type Cal = { dx: number; dy: number; dw: number; dh: number; fit?: number };
const ZERO: Cal = { dx: 0, dy: 0, dw: 0, dh: 0 };

/** Align, locked paint and Studio all consume these same bottom-anchored boxes. */
export function gameHudSkinRects({ geo, calibration }: {
  geo: LeagueGeometry;
  calibration?: { ability?: Cal; minimap?: Cal };
}): GameHudSkinRects {
  const cal = calibration?.ability ?? ZERO;
  const map = calibration?.minimap ?? ZERO;
  const right = geo.offsetX + geo.gameViewW;
  const bottom = geo.offsetY + geo.gameViewH;
  const gap = Math.max(4, Math.round(12 * geo.s));

  // Numeric presets keep Beta 10's rounding before the multiplier. In
  // particular, 150% at 864 logical pixels high is round(170 × 1.5) = 255.
  const mapFit = frameFit(map);
  const mapRequest = mapFit ? Math.round(Math.round((140 + 2.2 * geo.safeMap) * geo.s) * mapFit / 100) : geo.mapSize;
  const mapLimit = Math.floor(geo.gameViewW * 0.4 - gap);
  const mapSize = Math.min(mapRequest, mapLimit);
  const mapW = Math.max(40, mapSize + map.dw);
  const mapH = Math.max(40, (mapFit ? mapSize : Math.round(geo.mapHeight * mapSize / Math.max(1, geo.mapSize))) + map.dh);
  const minimap = { left: right - mapW + map.dx, top: bottom - mapH - map.dy, width: mapW, height: mapH };

  const preset = frameFit(cal);
  const baseW = preset ? Math.round((540 + 460 * geo.g) * geo.s) : geo.abilityW;
  const baseH = preset ? Math.round((88 + 62 * geo.g) * geo.s) : geo.abilityH;
  const requested = (preset || 100) / 100;
  const centre = geo.offsetX + geo.gameViewW / 2 + (preset ? 0 : geo.abilityOffset) + cal.dx;
  const available = 2 * (Math.min(centre - geo.offsetX, minimap.left - centre) - gap);
  const fit = Math.min(requested, (available - cal.dw) / Math.max(1, baseW));
  const width = Math.max(40, Math.round(baseW * fit) + cal.dw);
  const height = Math.max(24, Math.round(baseH * fit) + cal.dh);
  const ability = { left: centre - width / 2, top: bottom - height - cal.dy, width, height };
  return { ability, minimap, hudLimited: width < Math.round(baseW * requested) + cal.dw, mapLimited: mapSize < mapRequest };
}
