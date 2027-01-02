/** The queue the game API's KIWI mode implies when the client names none. */
export const MAYHEM_KIWI_QUEUE_ID = 2400;

/**
 * ARAM Mayhem queues (2400 and variants, plus Classic Mayhem 2450/3280), per
 * hexsight's queue model. Kept in one place so the classifier changes need no
 * call-site edits.
 */
export const MAYHEM_QUEUE_IDS: readonly number[] = [
    MAYHEM_KIWI_QUEUE_ID,
    2401,
    2403,
    2405,
    2410,
    2450,
    3240,
    3270,
    3280,
];

/**
 * Infer the Mayhem queue from the game API mode. Only call this in-game with no
 * client-provided queue: a named queue always wins.
 */
export function inferMayhemQueueFromMode(gameMode: string | null | undefined): number | null {
    const mode = (gameMode || '').trim().toUpperCase();
    if (mode === 'KIWI_JADE') return 2450;
    return ['KIWI', 'MAYHEM', 'ARAM_MAYHEM', 'ARAM: MAYHEM'].includes(mode) ? MAYHEM_KIWI_QUEUE_ID : null;
}

// Riot queues.json + CommunityDragon v1/queues.json. These share the map
// with Mayhem, but a duel, Clash or custom lobby must not start augment OCR.
export const ARAM_SPECIAL_QUEUE_IDS: readonly number[] = [
  62, 63, 64, 65, 67, 72, 73, 78, 300, 451, 452, 720, 721, 860, 861, 920, 930, 931,
  3200, 3210, 3220, 3230, 3250,
];
export const ARAM_QUEUE_IDS: readonly number[] = [450, 100, ...ARAM_SPECIAL_QUEUE_IDS];

export function mayhemVariant(queueId?: number | null): 'Classic-ish' | 'Tournament' | undefined {
  if (queueId === 2450 || queueId === 3280) return 'Classic-ish';
  if (queueId === 2410) return 'Tournament';
  return undefined;
}

/** Howling Abyss is map 12 in the Live Client (`mapName: "Map12"`). */
export const HOWLING_ABYSS_MAP_ID = 12;

/**
 * `mayhem-likely` is an unknown-queue Howling Abyss game: it gets every Mayhem
 * feature (the Live Client reports generic `ARAM`/`Map12` for real Mayhem), but
 * a known classic queue still wins.
 */
export type MayhemMode = 'mayhem' | 'mayhem-likely' | 'aram' | 'other';

export interface MayhemModeSignals {
  gameMode?: string | null;
  mapName?: string | null;
  /** From the loading payload / gameflow session, kept for the whole match. */
  queueId?: number | null;
  mapId?: number | null;
  /**
   * At least two augment cards were matched on screen. Only used as a fallback
   * when the queue is unknown — a classic ARAM queue id always wins.
   */
  augmentOffersDetected?: boolean;
}

/**
 * Howling Abyss by map name (`Howling Abyss` / `Map12`) or map id.
 * The Live Client sends "Map12" for both classic ARAM and Mayhem.
 */
export function isAramMap(mapName?: string | null, mapId?: number | null): boolean {
  if (mapId === HOWLING_ABYSS_MAP_ID) return true;
  const map = (mapName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return map.includes('howling') || map === 'map12' || map === 'butchersbridge' ||
    map === 'bridgeofprogress' || map === 'koeshincrossing';
}

// Queue IDs: https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/queues.json
export const MODE_QUEUES = {
  KIWI: MAYHEM_QUEUE_IDS.filter(id => mayhemVariant(id) !== 'Classic-ish'),
  KIWI_JADE: [2450, 3280],
  ARAM: ARAM_QUEUE_IDS,
  JADE: [4300, 4310, 4320, 3260, 3262],
  CHERRY: [1700, 1710, 1740, 1750],
  BRAWL: [2300],
  STRAWBERRY: [1810, 1820, 1830, 1840],
  URF: [900, 1900],
  ONEFORALL: [1020],
  NEXUSBLITZ: [1300],
  ULTBOOK: [1400],
  CLASSIC: [400, 420, 430, 440, 480, 490],
};
export type LeagueMode = keyof typeof MODE_QUEUES;
const modes = Object.keys(MODE_QUEUES) as LeagueMode[];

export function leagueMode({ queueId, gameMode }: MayhemModeSignals): LeagueMode | undefined {
  const queue = modes.find(mode => MODE_QUEUES[mode].includes(queueId ?? -1));
  if (queue) return queue;
  const mode = gameMode?.trim().toUpperCase();
  if (mode === 'KIWI_JADE') return mode;
  if (inferMayhemQueueFromMode(mode)) return 'KIWI';
  return modes.find(key => key === mode);
}

/**
 * Classify a game into Mayhem / Mayhem-likely / classic ARAM / anything else.
 *
 * The Live Client reports `gameMode: "ARAM"` on `Map12` for real Mayhem and
 * its queue id is often unknown, so Howling Abyss with no known classic queue
 * is `mayhem-likely`: every Mayhem feature is enabled without claiming the
 * match is definitely Mayhem.
 *
 * Precedence: a known queue wins, then the Live Client mode; a known
 * classic ARAM queue is `aram` even when OCR saw augments; an unknown
 * queue on Howling Abyss is `mayhem-likely`.
 */
export function detectMayhemMode(signals: MayhemModeSignals): MayhemMode {
  const mode = leagueMode(signals);
  const howling = isAramMap(signals.mapName, signals.mapId);

  if (mode === 'KIWI' || mode === 'KIWI_JADE') return 'mayhem';
  if (mode && mode !== 'ARAM') return 'other';
  if (ARAM_QUEUE_IDS.includes(signals.queueId ?? -1)) return 'aram';

  if (howling) {
    if (signals.augmentOffersDetected) return 'mayhem';
    return 'mayhem-likely';
  }

  if (mode === 'ARAM') {
    if (signals.augmentOffersDetected) return 'mayhem';
    return 'aram';
  }
  return 'other';
}

/** Mayhem or its Howling-Abyss fallback: every Mayhem feature applies. */
export function isMayhemMode(mode: MayhemMode | null | undefined): boolean {
  return mode === 'mayhem' || mode === 'mayhem-likely';
}

/** ARAM: Mayhem — Live Client often reports generic ARAM on Howling Abyss. */
export function isMayhemGame(
  gameMode: string | null | undefined,
  mapName?: string | null,
  signals?: Omit<MayhemModeSignals, 'gameMode' | 'mapName'>
): boolean {
  return isMayhemMode(detectMayhemMode({ ...signals, gameMode, mapName }));
}

/** Howling Abyss — classic ARAM and Mayhem. */
export function isAramOrMayhem(
  gameMode?: string | null,
  mapName?: string | null,
  signals?: Omit<MayhemModeSignals, 'gameMode' | 'mapName'>
): boolean {
  return detectMayhemMode({ ...signals, gameMode, mapName }) !== 'other';
}
