import type { Build, MatchupAnalysis } from '../logic/pykeLogic';
import { profileIdFromChampion, isSupportStyleProfile, profileFocusLane, type ProfileId } from '../logic/profiles';
import { roleFromLivePosition } from '../catalog/roles';
import { resolveChampionRef } from '../data/championCatalog';
import { formatCd } from '../logic/summonerSpells';
import { formatCannonEta, nextCannon, shouldShowCannonCue } from '../logic/waveLogic';
import { assessJungleThreat } from '../logic/jungleLogic';
import { buildWardStatus, type WardStatus } from '../logic/visionLogic';
import {
  trackBuildProgress,
  inventoryHasName,
  supportBootSlotAdvice,
  type BuildItemRef,
} from '../logic/buildProgress';
import { activeThreatsByName } from '../logic/counters';
import { crossMapCue, type CrossMapQuality } from '../logic/crossMap';
import { rankOverlayCues, type DangerFusionContext } from '../logic/cueRank';
import { schemeHoverCues } from '../logic/mapScheme';
import { inferSituation, type ProfileSituation } from '../logic/situation';
import { buildAramInGameCues, getAramGankStatus, getAramWardStatus, shouldUseAramOverlay } from '../logic/aramOverlay';
import { isAramOrMayhem } from '../logic/mayhem/mode';
import {
  planBuyOrder,
  planNextPurchase,
  type BuyOrderPlan,
  type PriceLookup,
} from '../logic/purchasePlan';
import type { ObjectiveTimers } from '../logic/gameState';
import type { PetSettings } from '../app/pixelPetLogic';
import type { LoadingStats } from './loadingStats';
import type { LoadingSlot } from './loadingScreenGeometry';

export interface OverlayEnemy {
  championName: string;
  level?: number;
  position?: string;
  isDead?: boolean;
  items?: string[];
  /** Item gold (full shop prices, consumables excluded), from the Live Client. */
  itemGold?: number;
  respawnTimer?: number;
  scores?: {
    assists: number;
    creepScore: number;
    deaths: number;
    kills: number;
    wardScore: number;
  };
  summonerSpells?: {
    summonerSpellOne?: { displayName: string };
    summonerSpellTwo?: { displayName: string };
  };
}

export interface EnemyRespawnRow {
  championName: string;
  position?: string;
  remainingSec: number;
}

/**
 * Countdown rows for dead enemies, derived locally from the payload clock.
 * Only dead enemies with a live respawn timer are returned; elapsed wall time
 * since the payload was built is subtracted so the list keeps ticking without
 * new IPC sends. Never throws on malformed rows.
 */
export function enemyRespawns(
  enemies: OverlayEnemy[] | undefined,
  payloadTimestampMs: number | undefined,
  nowMs: number
): EnemyRespawnRow[] {
  const list = Array.isArray(enemies) ? enemies : [];
  const timestampValid =
    typeof payloadTimestampMs === 'number' && Number.isFinite(payloadTimestampMs);
  const elapsedSec = timestampValid
    ? Math.max(0, nowMs - (payloadTimestampMs as number)) / 1000
    : 0;
  const rows: EnemyRespawnRow[] = [];
  for (const enemy of list) {
    if (!enemy || enemy.isDead !== true) continue;
    const timer = enemy.respawnTimer;
    if (typeof timer !== 'number' || !Number.isFinite(timer) || timer <= 0) continue;
    const remaining = Math.ceil(timer - elapsedSec);
    if (remaining <= 0) continue;
    rows.push({
      championName: typeof enemy.championName === 'string' ? enemy.championName : '',
      position: enemy.position,
      remainingSec: remaining,
    });
  }
  rows.sort((a, b) => {
    if (a.remainingSec !== b.remainingSec) return a.remainingSec - b.remainingSec;
    return a.championName.localeCompare(b.championName);
  });
  return rows.slice(0, 5);
}

/** "0:07" / "0:42" / "1:05"; zero or negative prints "0:00". */
export function formatRespawn(sec: number): string {
  const safe = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export interface OverlayBotSummoner {
  role: 'Bot' | 'Support' | 'Mid';
  championName: string;
  championId?: number;
  spells: Array<{
    name: string;
    short: string;
    baseCd: number;
    remaining: number;
    ready: boolean;
    readyAt?: number;
    source?: string;
  }>;
}

export interface OverlayLocalPlayer {
  championName: string;
  level: number;
  isDead: boolean;
  items: Array<{
    itemID: number;
    displayName: string;
    count: number;
    slot: number;
    price?: number;
    consumable?: boolean;
  }>;
  /** Item gold of the local player's inventory. */
  itemGold?: number;
  scores?: OverlayEnemy['scores'];
  position?: string;
  currentGold: number | null;
  summonerSpells?: {
    summonerSpellOne?: { displayName: string };
    summonerSpellTwo?: { displayName: string };
  };
}

export interface OverlayState {
  inGame: boolean;
  /** Loading screen only — pet overlay, no HUD rails. */
  loading?: boolean;
  /** Champion you are loading in as (numeric LCU key + display name). */
  championId?: number | null;
  championName?: string | null;
  /** Recent form on that champion, fetched once per load (see loadingStats.ts). */
  loadingStats?: LoadingStats | null;
  /** Your loading-screen slot (side + index among your team), when known. */
  loadingSlot?: LoadingSlot | null;
  /** Queue id + map id, captured at load entry and kept for the whole match. */
  queueId?: number | null;
  mapId?: number | null;
  objectiveTimers?: ObjectiveTimers | null;
  pet?: PetSettings;
  trustedGameTime?: number;
  gameflowPhase?: string | null;
  gameMode?: string | null;
  gameTime?: number;
  mapName?: string | null;
  localPlayer?: OverlayLocalPlayer | null;
  isPyke?: boolean;
  isYone?: boolean;
  profileHint?: ProfileId | null;
  enemies?: OverlayEnemy[];
  allies?: Array<{
    championName: string;
    level: number;
    position?: string;
    isDead?: boolean;
    /** Item gold of this ally, for the team item-gold lead. */
    itemGold?: number;
  }>;
  cachedChampSelectEnemies?: Array<{ championId: number; championName?: string; position?: string }>;
  enemyBotSummoners?: OverlayBotSummoner[];
  /** OP.GG popular build for this champion/lane/mode (main process, per patch). */
  liveBuild?: import('../logic/liveBuild').LiveBuild;
  activePlayerLevel?: number;
  championStats?: Record<string, number> | null;
  timestamp?: number;
  /** Live blunder/brilliant lines from main process (moment-* ids). */
  momentCues?: Array<Pick<OverlayCue, 'id' | 'label' | 'detail' | 'urgency' | 'maxAgeSec'>>;
  /** ARAM Mayhem augment roll detected via screen OCR (augment ids). */
  mayhemOfferIds?: string[];
  mayhemOwnedIds?: string[];
  /** True when OCR matched augment card names on screen (not “you might be picking”). */
  mayhemAugmentWindow?: boolean;
  mayhemPickHint?: string;
  mayhemWaitingForDeath?: boolean;
  /** Set when user hits Page Up to close a stuck augment HUD. */
  mayhemAugmentDismissedAt?: number;
  /** One-time OCR notice (e.g. "Use borderless for augment detection"). */
  mayhemOcrHint?: string;
}

export interface OverlayCue {
  id: string;
  label: string;
  detail: string;
  rationale?: string;
  /** Deterministic 0-100 confidence score for next-move ranking. */
  confidence?: number;
  urgency: 'info' | 'warn' | 'spike';
  /**
   * Wall-clock seconds this cue may stay once first shown.
   * Roam / tempo lines should be short (≤25s); fight spikes can linger longer.
   */
  maxAgeSec?: number;
}

export type BuildProgressSnapshot = ReturnType<typeof trackBuildProgress>;

export interface BuyRailLine {
  action: 'buy-full' | 'buy-component' | 'save' | 'no-slot';
  buyId: string | null;
  text: string;
  title: string;
}

function formatRailGold(value: number): string {
  return `${value.toLocaleString('en-US')}g`;
}

/** One-line "what to buy now" for the HUD buy rail, or null when there is nothing to say. */
export function buyRailLine(
  state: OverlayState,
  progress: BuildProgressSnapshot,
  prices: PriceLookup | null
): BuyRailLine | null {
  if (!prices || !progress.next) return null;
  const player = state.localPlayer;
  if (!player) return null;
  const currentGold = player.currentGold;
  if (typeof currentGold !== 'number' || !Number.isFinite(currentGold)) return null;
  // Live gold is fractional (e.g. 566.546). Plan with whole gold so the rail
  // never prints decimals.
  const wholeGold = Math.floor(currentGold);

  const plan = planNextPurchase({
    target: progress.next,
    inventory: player.items,
    currentGold: wholeGold,
    prices,
  });
  if (!plan || plan.action === 'unknown') return null;

  const buyId = plan.buy?.id ?? null;
  const cost = plan.buy?.cost ?? plan.remainingCost ?? 0;
  let text: string;
  switch (plan.action) {
    case 'buy-full':
      text = `Buy now · ${formatRailGold(cost)}`;
      break;
    case 'buy-component':
      text = `Part · ${formatRailGold(cost)}`;
      break;
    case 'save':
      text = `Need ${formatRailGold(plan.needGold ?? 0)}`;
      break;
    case 'no-slot':
      text = 'No free slot';
      break;
    default:
      return null;
  }

  return { action: plan.action, buyId, text, title: plan.cue };
}

export interface BuyRailDetail {
  name: string;
  itemId: string;
  cost: number;
  goldShort: number | null;
  kind: 'buy-full' | 'buy-component' | 'save';
  partOf: string | null;
}

/**
 * Structured companion to buyRailLine: same guards and planning inputs,
 * exposing the item to buy now, its price and how much gold is still missing.
 * Returns null wherever buyRailLine returns null or has no purchasable item.
 */
export function buyRailDetail(
  state: OverlayState,
  progress: BuildProgressSnapshot,
  prices: PriceLookup | null
): BuyRailDetail | null {
  if (!prices || !progress.next) return null;
  const player = state.localPlayer;
  if (!player) return null;
  const currentGold = player.currentGold;
  if (typeof currentGold !== 'number' || !Number.isFinite(currentGold)) return null;
  const wholeGold = Math.floor(currentGold);

  const plan = planNextPurchase({
    target: progress.next,
    inventory: player.items,
    currentGold: wholeGold,
    prices,
  });
  if (!plan || plan.action === 'unknown' || plan.action === 'no-slot') return null;

  const rawCost = plan.buy?.cost ?? plan.remainingCost ?? 0;
  const cost = Math.round(rawCost);
  const goldShort = Math.max(0, cost - wholeGold);

  return {
    name: plan.buy?.name ?? plan.targetName,
    itemId: plan.buy?.id ?? plan.targetId,
    cost,
    goldShort,
    kind: plan.action,
    partOf: plan.action === 'buy-component' ? plan.targetName : null,
  };
}

/**
 * The ordered buy plan for one live state: one BUY NEXT + the numbered queue.
 * The sell-boots cue and the rail decision share one verdict: when
 * supportBootSlotAdvice says "sell", the plan is re-run with the boots' slot
 * freed, so the rail shows the actionable purchase — never a contradictory
 * "no free slot" next to a "sell boots" cue. Null only when the build or a
 * player read is missing (gold unknown keeps the plan itself honest).
 */
export function buyOrderPlanForState(
  state: OverlayState,
  build: OverlayCueContext['build'],
  prices: PriceLookup | null
): BuyOrderPlan | null {
  if (!build) return null;
  const player = state.localPlayer;
  if (!player || !Array.isArray(player.items)) return null;
  const currentGold = player.currentGold;
  if (typeof currentGold !== 'number' || !Number.isFinite(currentGold)) return null;
  const progress = trackBuildProgress(player.items, build);
  const behind = situationFromState(state).state === 'behind';
  const advice = supportBootSlotAdvice(player.items, progress, state.gameTime ?? 0, { behind });
  return planBuyOrder({
    build,
    inventory: player.items,
    currentGold: Math.floor(currentGold),
    prices,
    freeSlot: advice?.action === 'sell',
  });
}

export interface OverlayCueContext {
  analysis?: MatchupAnalysis | null;
  build?: Build | null;
  /** When set, profile cue builders reuse one inventory pass per frame. */
  buildProgress?: BuildProgressSnapshot | null;
  profileId?: ProfileId;
  situation?: ProfileSituation | null;
}

/** Resolve the active profile for a live state (live champion wins over stored). */
export function resolveProfileId(state: OverlayState, fallback?: ProfileId): ProfileId {
  const liveName = state.localPlayer?.championName;
  if (liveName) {
    const aramStyle = isAramOrMayhem(state.gameMode, state.mapName, {
      queueId: state.queueId,
      mapId: state.mapId,
    });
    const liveRole = aramStyle ? null : roleFromLivePosition(state.localPlayer?.position);
    return profileIdFromChampion(liveName, liveRole);
  }
  if (state.profileHint) return state.profileHint;
  if (state.isYone) return 'yone-mid';
  return fallback || 'pyke-support';
}

/**
 * The live champion's own profile, or null when it cannot be resolved. Used by
 * ARAM-family HUDs so an unknown champion never renders another champion's
 * build (and the buy rail can hide instead of inventing a support path).
 */
export function resolveChampionProfileId(state: OverlayState): ProfileId | null {
  const liveName = (state.localPlayer?.championName || '').trim();
  if (!liveName) return null;
  // An unreadable/unknown name must not become "another champion's" build.
  if (!resolveChampionRef({ name: liveName })) return null;
  const aramStyle = isAramOrMayhem(state.gameMode, state.mapName, {
    queueId: state.queueId,
    mapId: state.mapId,
  });
  const role = aramStyle ? null : roleFromLivePosition(state.localPlayer?.position);
  const id = profileIdFromChampion(liveName, role);
  if (id === 'pyke-support') {
    // profileIdFromChampion falls back to Pyke for an unknown champion; only a
    // real Pyke may keep that profile.
    const compact = liveName.toLowerCase().replace(/[^a-z]/g, '');
    if (compact !== 'pyke') return null;
  }
  return id;
}

/** Behind / even / ahead read straight off the live payload. */
export function situationFromState(state: OverlayState): ProfileSituation {
  return inferSituation({
    level: state.localPlayer?.level ?? state.activePlayerLevel,
    enemyLevels: (state.enemies || []).map((e) => e.level || 0),
    scores: state.localPlayer?.scores,
    enemyScores: (state.enemies || []).map((e) => e.scores || {}),
    gameTime: state.gameTime,
  });
}

/** Vision read for the standalone ward indicator (never in the cue stack). */
export function getWardStatus(state: OverlayState, profileId: ProfileId): WardStatus | null {
  if (shouldUseAramOverlay(state)) return getAramWardStatus(state);
  const gameTime = state.gameTime ?? 0;
  const focusLane = profileFocusLane(profileId);
  const jg = assessJungleThreat(gameTime, state.enemies || [], focusLane);
  const items = state.localPlayer?.items || [];
  const owned = new Set(items.map((i) => i.itemID));
  const controlWardCount = items
    .filter((i) => i.itemID === 2055)
    .reduce((n, i) => n + (i.count || 1), 0);
  return buildWardStatus(gameTime, profileId, jg, state.localPlayer?.scores?.wardScore, {
    hasUmbral: owned.has(3179),
    hasOracle: owned.has(3364),
    controlWardCount,
  });
}

/** Gank probability square — yellow = fog risk, red = brief high window. */
export function getGankStatus(
  state: OverlayState,
  profileId: ProfileId
): import('../logic/jungleLogic').JungleThreat | null {
  if (shouldUseAramOverlay(state)) return getAramGankStatus();
  const gameTime = state.gameTime ?? 0;
  if (gameTime <= 0) return null;
  return assessJungleThreat(gameTime, state.enemies || [], profileFocusLane(profileId));
}

/** Remaining recommended items — anything already owned by item ID is dropped. */
export function remainingBuildItems(state: OverlayState, build: Build | null | undefined): BuildItemRef[] {
  return trackBuildProgress(state.localPlayer?.items, build).remaining;
}

function buildDangerFusionContext(
  state: OverlayState,
  profileId: ProfileId,
  ctx: OverlayCueContext
): DangerFusionContext {
  const gameTime = state.gameTime ?? 0;
  const focusLane = profileFocusLane(profileId);
  const flashDown = (state.enemyBotSummoners || []).flatMap((lane) =>
    lane.spells.filter((spell) => spell.short === 'Flash' && !spell.ready && spell.remaining > 0)
  );
  return {
    profileId,
    situation: ctx.situation || situationFromState(state),
    jungleThreat: gameTime > 0 ? assessJungleThreat(gameTime, state.enemies || [], focusLane) : null,
    botFlashRemainingSec: flashDown[0]?.remaining ?? null,
    objectiveTimers: state.objectiveTimers,
    gameTimeSec: gameTime,
    buildProgress: ctx.buildProgress ?? null,
    build: ctx.build ?? null,
  };
}

function hudCompactCues(cues: OverlayCue[]): OverlayCue[] {
  return cues.map((cue) => ({
    ...cue,
    label: compactCueLabel(cue.label),
    rationale: (cue.detail || cue.rationale || '').replace(/\s+/g, ' ').trim().slice(0, 68),
    detail: '',
    maxAgeSec:
      cue.maxAgeSec ??
      (cue.id.includes('roam') || cue.id.includes('cannon') || cue.id === 'flash-up'
        ? 16
        : cue.urgency === 'info'
          ? 14
          : 28),
  }));
}

function mergeMomentCues(
  base: OverlayCue[],
  state: OverlayState,
  profileId: ProfileId,
  ctx: OverlayCueContext
): OverlayCue[] {
  const moments = (state.momentCues || []) as OverlayCue[];
  const seen = new Set<string>();
  const merged = [...moments, ...base].filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });
  const fusion = buildDangerFusionContext(state, profileId, ctx);
  const ranked = rankOverlayCues(merged, fusion, profileFocusLane(profileId));
  return hudCompactCues(ranked.slice(0, 4));
}

/** Practical cues from Live Client + matchup analysis — levels, items, clock, mid/bot route. */
export function buildInGameCues(state: OverlayState, ctx: OverlayCueContext = {}): OverlayCue[] {
  const cues: OverlayCue[] = [];
  if (!state.inGame) return cues;

  const profileId = ctx.profileId || resolveProfileId(state);
  const cueCtx: OverlayCueContext =
    ctx.buildProgress !== undefined || !ctx.build
      ? ctx
      : {
          ...ctx,
          buildProgress: trackBuildProgress(state.localPlayer?.items, ctx.build),
        };

  if (
    isAramOrMayhem(state.gameMode, state.mapName, { queueId: state.queueId, mapId: state.mapId })
  ) {
    const aram = buildAramInGameCues(state);
    return mergeMomentCues(
      finalizeCues(aram as OverlayCue[], state, profileId, cueCtx, { skipLaneMacro: true }),
      state,
      profileId,
      cueCtx
    );
  }
  if (profileId === 'yone-mid') {
    return mergeMomentCues(finalizeCues(buildYoneCues(state, cueCtx), state, profileId, cueCtx), state, profileId, cueCtx);
  }
  if (profileId === 'pantheon-support') {
    return mergeMomentCues(finalizeCues(buildPantheonCues(state, cueCtx), state, profileId, cueCtx), state, profileId, cueCtx);
  }
  if (profileId === 'pyke-support') {
    return mergeMomentCues(finalizeCues(buildPykeCues(state, cueCtx), state, profileId, cueCtx), state, profileId, cueCtx);
  }
  return mergeMomentCues(finalizeCues(buildGenericCues(state), state, profileId, cueCtx), state, profileId, cueCtx);
}

/** Shared jungle / vision / wave / threat helpers — no authored-doctrine spam. */
function buildGenericCues(state: OverlayState): OverlayCue[] {
  const cues: OverlayCue[] = [];
  const level = state.localPlayer?.level ?? state.activePlayerLevel ?? 1;
  const flashDown = (state.enemyBotSummoners || []).flatMap((lane) =>
    lane.spells.filter((spell) => spell.short === 'Flash' && !spell.ready && spell.remaining > 0)
  );
  if (flashDown.length > 0) {
    cues.push(actionCue('flash-up', `Flash ${formatCd(flashDown[0].remaining)}`, 'warn', 16));
  }
  if (level === 6) {
    cues.push(actionCue('ult-online', 'R online', 'spike', 24));
  }
  return cues;
}

/** Coach / essay cues — kept in champ-select drawers, never on the live HUD. */
const COACH_CUE_ID = /^(matchup-doctrine|pro-tip-|jg-threat-|buy-|yone-jg-sync|yone-early|yone-e-trades|yone-side|yone-boots)/;

function appendSupportBootSlotCue(
  cues: OverlayCue[],
  state: OverlayState,
  progress: ReturnType<typeof trackBuildProgress>,
  behind: boolean,
  build: OverlayCueContext['build']
): void {
  const advice = supportBootSlotAdvice(state.localPlayer?.items, progress, state.gameTime ?? 0, {
    behind,
    build,
  });
  if (!advice) return;
  cues.push({
    id: `boot-slot-${advice.action}`,
    label: advice.label,
    detail: advice.detail,
    urgency: advice.action === 'sell' ? 'spike' : 'warn',
    maxAgeSec: advice.action === 'sell' ? 45 : 35,
  });
}

export function isCoachCueId(id: string): boolean {
  return COACH_CUE_ID.test(id);
}

export function compactCueLabel(label: string): string {
  const t = label.replace(/\s+/g, ' ').trim();
  if (t.length <= 18) return t;
  const space = t.lastIndexOf(' ', 17);
  if (space > 0) {
    return t.slice(0, space).replace(/[\s.,;:!?-]+$/, '');
  }
  return `${t.slice(0, 17)}\u2026`;
}

function actionCue(
  id: string,
  label: string,
  urgency: OverlayCue['urgency'],
  maxAgeSec?: number
): OverlayCue {
  return { id, label: compactCueLabel(label), detail: '', urgency, maxAgeSec };
}

/** Time-critical HUD lines only — gank square / buy icons / doctrine live elsewhere. */
function finalizeCues(
  base: OverlayCue[],
  state: OverlayState,
  profileId: ProfileId,
  ctx: OverlayCueContext,
  opts: { skipLaneMacro?: boolean } = {}
): OverlayCue[] {
  const gameTime = state.gameTime ?? 0;
  const level = state.localPlayer?.level ?? state.activePlayerLevel ?? 1;
  const shared: OverlayCue[] = [];

  // Named enemy threats (Naafiri) — short name once ult is online.
  const threats = activeThreatsByName((state.enemies || []).map((e) => e.championName));
  for (const threat of threats) {
    const enemy = (state.enemies || []).find(
      (e) => e.championName.toLowerCase().replace(/[^a-z]/g, '') === threat.id.toLowerCase()
    );
    if (enemy?.isDead) continue;
    const online = (enemy?.level ?? 1) >= 6;
    shared.push(actionCue(`threat-${threat.id}`, threat.cue.label, online ? 'spike' : 'warn'));
  }

  if (!opts.skipLaneMacro && isSupportStyleProfile(profileId) && shouldShowCannonCue(gameTime)) {
    const cannon = nextCannon(gameTime)!;
    shared.push(
      actionCue(
        'cannon-shove',
        cannon.eta > 0 ? `Cannon ${formatCannonEta(cannon.eta)}` : 'Cannon now',
        'spike',
        18
      )
    );
  }

  const fusion = buildDangerFusionContext(state, profileId, ctx);
  const scheme = schemeHoverCues({
    profileId,
    gameTimeSec: gameTime,
    jungleThreat: fusion.jungleThreat,
    objectiveTimers: state.objectiveTimers,
    level,
  });
  for (const s of scheme) {
    shared.push({
      id: s.id,
      label: s.label,
      detail: s.detail,
      urgency: s.urgency,
      maxAgeSec: s.maxAgeSec,
    });
  }

  const seen = new Set<string>();
  return [...base, ...shared].filter((cue) => {
    if (isCoachCueId(cue.id)) return false;
    if (seen.has(cue.id)) return false;
    seen.add(cue.id);
    return true;
  });
}

function buildPantheonCues(state: OverlayState, ctx: OverlayCueContext): OverlayCue[] {
  const cues: OverlayCue[] = [];
  const { analysis, build } = ctx;
  const level = state.localPlayer?.level ?? state.activePlayerLevel ?? 1;
  const gameTime = state.gameTime ?? 0;
  const minutes = gameTime / 60;
  const progress = ctx.buildProgress ?? trackBuildProgress(state.localPlayer?.items, build);
  const situation = ctx.situation || situationFromState(state);
  const behind = situation.state === 'behind';
  const ahead = situation.state === 'ahead';
  const hasOracle = progress.ownedIds.has('3364');

  if (analysis?.preyFocus && level >= 2) {
    cues.push({
      id: 'prey-focus',
      label: `Prey ${analysis.primaryTargets[0] || ''}`.trim(),
      detail: analysis.preyFocus,
      urgency: 'spike',
      maxAgeSec: 40,
    });
  }

  if (behind) {
    cues.push({
      id: 'pan-behind',
      label: 'Behind — utility',
      detail: 'E-block ADC, W diver, R only into winning fights.',
      urgency: 'spike',
      maxAgeSec: 35,
    });
  } else if (ahead && minutes >= 3 && minutes <= 10) {
    cues.push({
      id: 'pan-ahead',
      label: 'Ahead — spend map',
      detail: 'Crash → mid/jg. Your curve only goes down.',
      urgency: 'spike',
      maxAgeSec: 25,
    });
  }

  if (level === 1) {
    cues.push({
      id: 'pan-lvl2',
      label: 'L2 race',
      detail: 'Q poke → Q+W at 2 is your biggest spike.',
      urgency: 'spike',
      maxAgeSec: 40,
    });
  } else if (level === 6) {
    cues.push({
      id: 'pan-ult',
      label: 'R online',
      detail: behind
        ? 'R only into fights you already lead.'
        : 'R the lane that is already fighting.',
      urgency: 'spike',
      maxAgeSec: 28,
    });
  }

  if (!behind && minutes >= 3 && minutes <= 8 && level >= 6 && shouldShowCannonCue(gameTime)) {
    const jg = assessJungleThreat(gameTime, state.enemies || [], 'bot');
    const jgHot = (jg?.gankRisk === 'high' || jg?.gankRisk === 'medium') && jg?.sideBias === 'bot';
    const cannon = nextCannon(gameTime);
    const clock = cannon && cannon.eta > 0 ? formatCannonEta(cannon.eta) : 'now';
    const quality: CrossMapQuality = analysis?.preyFocus ? 'strong' : 'conditional';
    const cross = crossMapCue({ quality, jgHot, junglerName: jg?.junglerName, cannonClock: clock });
    cues.push({
      id: 'cross-map-roam',
      label: cross.label,
      detail: cross.detail,
      urgency: jgHot ? 'warn' : 'spike',
      maxAgeSec: 20,
    });
  }

  if (!hasOracle && minutes >= 8.5 && minutes <= 11) {
    cues.push({
      id: 'swap-oracle',
      label: 'Sweeper',
      detail: 'Oracle Lens — clear before you W in.',
      urgency: 'spike',
      maxAgeSec: 30,
    });
  }

  if (progress.next) {
    cues.push({
      id: `buy-${progress.next.id}`,
      label: `Next: ${progress.next.name}`,
      detail: (progress.next.reason || 'Stay on the path.').slice(0, 120),
      urgency: behind ? 'spike' : 'warn',
    });
  }
  appendSupportBootSlotCue(cues, state, progress, behind, build);

  const flashDown = (state.enemyBotSummoners || []).flatMap((l) =>
    l.spells.filter((s) => s.short === 'Flash' && !s.ready && s.remaining > 0)
  );
  if (flashDown.length > 0 && !behind) {
    cues.push({
      id: 'sum-flash',
      label: `Flash ${formatCd(flashDown[0].remaining)}`,
      detail: `Enemy bot Flash ~${formatCd(flashDown[0].remaining)} — W is unavoidable in that window.`,
      urgency: 'spike',
    });
  }

  return cues;
}

function buildYoneCues(state: OverlayState, ctx: OverlayCueContext): OverlayCue[] {
  const cues: OverlayCue[] = [];
  const { analysis, build } = ctx;
  const level = state.localPlayer?.level ?? state.activePlayerLevel ?? 1;
  const gameTime = state.gameTime ?? 0;
  const minutes = Math.floor(gameTime / 60);
  const progress = ctx.buildProgress ?? trackBuildProgress(state.localPlayer?.items, build);
  const hasBerserkers =
    progress.ownedIds.has('3006') ||
    progress.ownedIds.has('3172') ||
    inventoryHasName(state.localPlayer?.items, ['berserker', 'greaves', 'gunmetal']);
  const lowAggro = analysis?.aggressionLevel === 'LOW';

  // Ally jungler sync (Yone is mid — partner lane is jg, not another mid)
  const jgTip = analysis?.roamAdvice || analysis?.tips?.find((t) => /jungl|gank|path|dive|clear/i.test(t));
  if (jgTip && minutes >= 2 && minutes <= 6 && level < 9) {
    cues.push({
      id: 'yone-jg-sync',
      label: 'Jg sync',
      detail: jgTip.slice(0, 140),
      urgency: lowAggro ? 'spike' : 'warn',
    });
  }

  if (level <= 2) {
    cues.push({
      id: 'yone-early',
      label: 'Farm range Q',
      detail: lowAggro
        ? 'Let them push. Preserve HP — E trades start at 3.'
        : 'Thin with Q. Level 3 E is the first real window.',
      urgency: 'warn',
    });
  } else if (level >= 3 && level < 6) {
    cues.push({
      id: 'yone-e-trades',
      label: `L${level} E trades`,
      detail: 'Q3 ready → short E>Q>W → snap back. Do not open E into their full combo.',
      urgency: 'spike',
    });
  } else if (level >= 6 && level < 9) {
    cues.push({
      id: 'yone-ult',
      label: 'R online',
      detail: 'E → Q3 → R → W → autos → snap. Miss R = leave.',
      urgency: 'spike',
    });
  } else if (level >= 11) {
    cues.push({
      id: 'yone-side',
      label: 'Side lane',
      detail: analysis?.roamAdvice?.slice(0, 120) || 'Push side, deny camps, TP to fights — long-lane duelist.',
      urgency: 'warn',
    });
  }

  if (progress.next) {
    cues.push({
      id: `buy-${progress.next.id}`,
      label: `Next: ${progress.next.name}`,
      detail: (progress.next.reason || 'Stay on build path.').slice(0, 110),
      urgency: progress.completedCount === 0 ? 'spike' : 'warn',
    });
  } else if (minutes >= 2 && minutes <= 5 && !hasBerserkers) {
    cues.push({
      id: 'yone-boots',
      label: "Rush Berserker's",
      detail: 'AS boots cut Q CD — real first spike before legendaries.',
      urgency: 'spike',
    });
  }

  // Free R only when ult is available
  const flashDown = (state.enemyBotSummoners || []).flatMap((l) =>
    l.spells.filter((s) => s.short === 'Flash' && !s.ready && s.remaining > 0)
  );
  if (level >= 6 && flashDown.length > 0) {
    cues.push({
      id: 'sum-flash',
      label: `Flash ${formatCd(flashDown[0].remaining)}`,
      detail: `Enemy bot Flash ~${formatCd(flashDown[0].remaining)} — look for R picks.`,
      urgency: 'spike',
    });
  }

  return cues;
}

function buildPykeCues(state: OverlayState, ctx: OverlayCueContext): OverlayCue[] {
  const cues: OverlayCue[] = [];
  const { analysis, build } = ctx;
  const level = state.localPlayer?.level ?? state.activePlayerLevel ?? 1;
  const gameTime = state.gameTime ?? 0;
  const minutes = gameTime / 60;
  const progress = ctx.buildProgress ?? trackBuildProgress(state.localPlayer?.items, build);
  const hasUmbral =
    progress.ownedIds.has('3179') || inventoryHasName(state.localPlayer?.items, ['umbral']);
  const hasOracle = progress.ownedIds.has('3364');

  const laneDiff = analysis?.botLaneMatchup?.matchupDifficulty;
  const hardLane = laneDiff === 'HARD' || laneDiff === 'VERY_HARD';
  const unfavorable2v2 = analysis?.botLaneMatchup?.damageComparison?.advantage === 'UNFAVORABLE';
  const lowAggro = analysis?.aggressionLevel === 'LOW';

  const enemyBotLevels = (state.enemies || [])
    .filter((e) => {
      const p = (e.position || '').toUpperCase();
      return p === 'BOTTOM' || p === 'UTILITY' || p === 'SUPPORT';
    })
    .map((e) => e.level || 1);
  const enemyBotAvg =
    enemyBotLevels.length > 0
      ? enemyBotLevels.reduce((a, b) => a + b, 0) / enemyBotLevels.length
      : level;
  const xpBehind = level < 6 && level + 0.4 < enemyBotAvg;

  // Prey focus — always high value once we know who dies first
  if (analysis?.preyFocus && level >= 2) {
    cues.push({
      id: 'prey-focus',
      label: `Prey ${analysis.primaryTargets[0] || ''}`.trim(),
      detail: analysis.preyFocus,
      urgency: 'spike',
      maxAgeSec: 40,
    });
  }

  if (level === 1) {
    cues.push({
      id: 'lvl2',
      label: 'L2 race',
      detail: hardLane
        ? 'Contest XP — all-in only if their key spell is down.'
        : 'Contest XP — Q+E window opens at 2.',
      urgency: 'spike',
      maxAgeSec: 45,
    });
  } else if ((level === 2 || level === 3) && (hardLane || unfavorable2v2 || !analysis?.preyFocus)) {
    cues.push({
      id: 'early-window',
      label: `L${level}`,
      detail: hardLane || unfavorable2v2
        ? 'Thin trades on spent CDs. Crash → leave — skip extended 2v2.'
        : 'Bush Q → E. Trade with grey health up.',
      urgency: hardLane ? 'warn' : 'spike',
      maxAgeSec: 30,
    });
  } else if (level >= 4 && level < 6 && xpBehind) {
    cues.push({
      id: 'xp-hold',
      label: 'Hold for XP',
      detail: 'Soak cannon/XP — skip long mid roams until 6.',
      urgency: 'spike',
      maxAgeSec: 25,
    });
  } else if (level === 6) {
    // Only the moment you hit 6 — not a sticky banner for two levels
    cues.push({
      id: 'ult-online',
      label: 'R online',
      detail: 'Crash → convert. R finishes fights.',
      urgency: 'spike',
      maxAgeSec: 28,
    });
  }

  // Roam: only during the live cannon action window, short TTL
  if (minutes >= 3 && minutes <= 8 && level >= 6 && shouldShowCannonCue(gameTime)) {
    const jg = assessJungleThreat(gameTime, state.enemies || [], 'bot');
    const jgHot = (jg?.gankRisk === 'high' || jg?.gankRisk === 'medium') && jg?.sideBias === 'bot';
    const cannon = nextCannon(gameTime);
    const clock = cannon && cannon.eta > 0 ? formatCannonEta(cannon.eta) : 'now';
    const quality: CrossMapQuality =
      hardLane || lowAggro || unfavorable2v2 ? 'avoid' : analysis?.preyFocus ? 'strong' : 'conditional';
    const cross = crossMapCue({ quality, jgHot, junglerName: jg?.junglerName, cannonClock: clock });
    cues.push({
      id: 'cross-map-roam',
      label: cross.label,
      detail: cross.detail,
      urgency: jgHot ? 'warn' : 'spike',
      maxAgeSec: 20,
    });
  }

  // Vision shop beats filler clock advice
  if (!hasOracle && minutes >= 8.5 && minutes <= 11) {
    cues.push({
      id: 'swap-oracle',
      label: 'Sweeper',
      detail: 'Oracle Lens now — clear before the next fight.',
      urgency: 'spike',
      maxAgeSec: 30,
    });
  }

  // Buy cue follows progress.next (core first, then boots) — never spike boots
  // before first core because trackBuildProgress keeps core ahead of boots.
  if (progress.next) {
    const nextIsBoot =
      !progress.hasFinishedBoots &&
      /boot|swift|lucid|merc|steel|greave|ionian|treads/i.test(progress.next.name);
    if (nextIsBoot) {
      cues.push({
        id: `buy-${progress.next.id}`,
        label: `Buy ${progress.next.name}`,
        detail: (progress.next.reason || 'Finish mid-tier boots — upgrade optional.').slice(0, 100),
        urgency: 'spike',
        maxAgeSec: 40,
      });
    } else if (!hasUmbral || progress.next.id !== '3179') {
      cues.push({
        id: `buy-${progress.next.id}`,
        label: `Next: ${progress.next.name}`,
        detail: (progress.next.reason || 'Stay on spike path.').slice(0, 100),
        urgency: 'warn',
        maxAgeSec: 35,
      });
    }
  }

  const situation = ctx.situation || situationFromState(state);
  appendSupportBootSlotCue(cues, state, progress, situation.state === 'behind', build);

  const flashDown = (state.enemyBotSummoners || []).flatMap((l) =>
    l.spells.filter((s) => s.short === 'Flash' && !s.ready && s.remaining > 0)
  );
  if (level >= 6 && flashDown.length > 0 && flashDown[0].remaining < 90) {
    cues.push({
      id: 'sum-flash',
      label: `Flash ${formatCd(flashDown[0].remaining)}`,
      detail: `~${formatCd(flashDown[0].remaining)} — free R angles.`,
      urgency: 'spike',
      maxAgeSec: 25,
    });
  }

  return cues;
}

/** 1 Hz overlay clock gate — never tick while the HUD page is hidden. */
export function shouldRunOverlayClock(input: {
  inGame: boolean;
  gameTime: number | null | undefined;
  locked: boolean;
  moduleIds: readonly string[];
  pageVisible: boolean;
}): boolean {
  return (
    input.pageVisible &&
    input.inGame &&
    (input.gameTime ?? 0) > 0 &&
    (!input.locked || input.moduleIds.includes('sums'))
  );
}

/** How long a PageUp dismissal keeps the augment panel hidden (unchanged). */
export const MAYHEM_DISMISS_MS = 120_000;

/**
 * Is the Mayhem augment panel still hidden by a PageUp dismissal?
 *
 * Purely wall-clock: expiry is `now >= dismissedAt + MAYHEM_DISMISS_MS` and
 * never depends on the HUD page being visible. The old renderer read a
 * clock-store value that only advanced while the page was visible, so once the
 * panel hid itself (empty frame past the overlay window's hide grace) the
 * dismissal could never expire and the panel stayed hidden for the match — in
 * ARAM that was the window's only content.
 */
export function isMayhemDismissedRecently(input: {
  inMayhem: boolean;
  dismissedAt: number | null | undefined;
  nowMs: number;
}): boolean {
  if (!input.inMayhem) return false;
  const dismissedAt = input.dismissedAt;
  if (typeof dismissedAt !== 'number' || !Number.isFinite(dismissedAt)) return false;
  const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : 0;
  return nowMs < dismissedAt + MAYHEM_DISMISS_MS;
}

/**
 * Mayhem dismiss-window tick gate.
 *
 * Visibility deliberately no longer gates this 1 Hz tick: the tick exists to
 * expire the dismissal, and a hidden page is exactly when it used to freeze.
 * A hidden overlay keeps ticking (it is cheap), so the panel can re-evaluate
 * the wall-clock expiry as soon as it is shown again.
 */
export function shouldRunMayhemDismissTick(input: {
  inMayhem: boolean;
  dismissedAt: number | null | undefined;
}): boolean {
  return input.inMayhem && input.dismissedAt != null;
}

export function formatGameTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Resolve allied ADC from live client allies (BOTTOM, else Marksman via catalog). */
export function resolveAllyAdcName(
  allies: OverlayState['allies'],
  champions: Array<{ name: string; id: string; tags: string[] }>
): string | null {
  if (!allies?.length) return null;
  const bottom = allies.find((a) => (a.position || '').toUpperCase() === 'BOTTOM');
  if (bottom) return bottom.championName;
  for (const ally of allies) {
    const champ = champions.find(
      (c) => c.name.toLowerCase() === ally.championName.toLowerCase() || c.id.toLowerCase() === ally.championName.toLowerCase()
    );
    if (champ?.tags.includes('Marksman')) return ally.championName;
  }
  return null;
}

/** Resolve allied mid from live client allies (Pyke support partner). */
export function resolveAllyMidName(
  allies: OverlayState['allies'],
  champions: Array<{ name: string; id: string; tags: string[] }>
): string | null {
  if (!allies?.length) return null;
  const mid = allies.find((a) => {
    const p = (a.position || '').toUpperCase();
    return p === 'MIDDLE' || p === 'MID';
  });
  if (mid) return mid.championName;
  for (const ally of allies) {
    const champ = champions.find(
      (c) => c.name.toLowerCase() === ally.championName.toLowerCase() || c.id.toLowerCase() === ally.championName.toLowerCase()
    );
    if (champ && (champ.tags.includes('Mage') || champ.tags.includes('Assassin')) && !champ.tags.includes('Marksman')) {
      return ally.championName;
    }
  }
  return null;
}

/** Resolve allied jungler (Yone mid partner — Yone is already mid). */
export function resolveAllyJungleName(
  allies: OverlayState['allies'],
  champions: Array<{ name: string; id: string; tags: string[] }>
): string | null {
  if (!allies?.length) return null;
  const jg = allies.find((a) => {
    const p = (a.position || '').toUpperCase();
    return p === 'JUNGLE' || p === 'JNG';
  });
  if (jg) return jg.championName;

  // Smite isn't on ally payload here — fall back to common jg tags if unique
  const jgTagged = allies.filter((ally) => {
    const champ = champions.find(
      (c) =>
        c.name.toLowerCase() === ally.championName.toLowerCase() ||
        c.id.toLowerCase() === ally.championName.toLowerCase()
    );
    if (!champ) return false;
    // Classic jg: Fighter/Tank without Marksman/Support primary
    return (
      (champ.tags.includes('Fighter') || champ.tags.includes('Tank')) &&
      !champ.tags.includes('Marksman') &&
      !champ.tags.includes('Support')
    );
  });
  if (jgTagged.length === 1) return jgTagged[0].championName;
  return null;
}
