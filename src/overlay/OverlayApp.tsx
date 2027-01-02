import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  type Champion,
  type Build,
  type MatchupAnalysis,
} from '../logic/pykeLogic';
import {
  getProfile,
  isAuthoredProfileId,
  isProfileId,
  loadStoredProfileId,
  type ChampionProfile,
  type ProfileId,
} from '../logic/profiles';
import type { JungleThreat } from '../logic/jungleLogic';
import type { WardStatus } from '../logic/visionLogic';
import { trackBuildProgress } from '../logic/buildProgress';
import { catalogPriceLookup, type OrderedBuyStep, type PriceLookup } from '../logic/purchasePlan';
import {
  buildInGameCues,
  buyOrderPlanForState,
  enemyRespawns,
  formatGameTime,
  getGankStatus,
  getWardStatus,
  isMayhemDismissedRecently,
  resolveAllyAdcName,
  resolveAllyMidName,
  resolveAllyJungleName,
  resolveProfileId,
  resolveChampionProfileId,
  shouldRunMayhemDismissTick,
  shouldRunOverlayClock,
  situationFromState,
  type OverlayCue,
  type OverlayEnemy,
  type OverlayState,
} from './overlayLogic';
import { SummonerTimers } from '../components/SummonerTimers';
import { EnemyRespawns } from '../components/EnemyRespawns';
import { ChampionIcon, ItemIcon } from '../components/GameIcons';
import { ChromeGameHud } from './ChromeGameHud';
import { ChromeMark } from './ChromeMark';
import { WardIndicator } from './WardIndicator';
import { GankSquare } from './GankSquare';
import { catalogItemsById, getCatalog, subscribeCatalog, warmCatalog } from '../catalog/client';
import { warmDdragonVersion } from '../data/ddragonAssets';
import { ingestChampionCatalog } from '../data/championCatalog';
import { DEFAULT_HUD_MODULES, normalizeHudModules, type HudModules } from './hudModules';
import {
  DEFAULT_HUD_SKIN_SETTINGS,
  hudSkinVars,
  normalizeHudSkinSettings,
  resolveHudSkin,
  type HudSkinSettings,
} from './hudSkins';
import { HudSkinChromeProvider, HudSkinOrnaments, useHudSkinChrome } from './hudSkinOrnaments';
import './hud-skins.css';
import { OverlayStickers } from './OverlayStickers';
import {
  dualRailLayout,
  layoutElement,
  layoutStyle,
  layoutToHudModules,
  normalizeHudLayout,
  type HudLayout,
} from './hudLayout';
import { computeLeagueGeometry, FRAME_FIT_PERCENTAGES, frameFit, type GameViewport } from './leagueGeometry';
import { gameHudSkinRects } from './gameHudSkin';
import bundledMayhem from '../data/mayhem/bundle.json';
import {
  adjustBuildForMayhem,
  championForMayhem,
  isMayhemGame,
  isAramOrMayhem,
  mayhemVariant,
  leagueMode,
  unknownMayhemAugmentLabel,
} from '../logic/mayhem';
import type { MayhemBundle } from '../logic/mayhem/types';
import { validateMayhemBundle } from '../logic/mayhem/bundleSanitize';
import { formatGoldLead, formatItemGold, teamItemGoldLead } from '../logic/goldDiff';
import {
  isMayhemManualScanHint,
  OverlayMayhemPanel,
  shouldActivateMayhemSlot,
} from './OverlayMayhemPanel';
import { OverlayPet } from './OverlayPet';
import { LoadingCard } from './LoadingCard';
import { cardRect } from './loadingScreenGeometry';
import { mergeLoadingPayload, type LoadingStats } from './loadingStats';
import { DEFAULT_ACCENT, accentCacheKey, accentSoft, accentTransition, resolveChampionAccent } from './champAccent';
import { resolveChampionRef } from '../data/championCatalog';
import { applyLiveBuild } from '../logic/liveBuild';
import { PET_DEFAULTS, normalizePet, type PetSettings } from '../app/pixelPetLogic';

/** Build-time data is the last resort; a fetched or pushed bundle replaces it. */
const FALLBACK_MAYHEM_BUNDLE = bundledMayhem as MayhemBundle;

function isUsableMayhemBundle(value: unknown): value is MayhemBundle {
  if (!value || typeof value !== 'object') return false;
  const bundle = value as Partial<MayhemBundle>;
  if (!Array.isArray(bundle.augments) || !Array.isArray(bundle.combos)) return false;
  return validateMayhemBundle(bundle as MayhemBundle).length === 0;
}

/** OverlayState plus the verification bit main sends but overlayLogic doesn't own yet. */
type OverlayMayhemState = OverlayState & { mayhemVerification?: MayhemVerification };

function damageTypeFromTags(tags: string[]): Champion['damageType'] {
  return tags.includes('Mage') || tags.includes('Support') ? 'Magic' : 'Physical';
}

/* ------------------------------------------------------------------ *
 * Isolated 1 Hz overlay clock
 * ------------------------------------------------------------------ *
 * The HUD used to own the 1 Hz tick as component state, so every second the
 * whole overlay tree re-rendered. The tick now lives in a tiny external
 * store: OverlayApp only decides *whether* the clock should run and feeds it
 * the base game time; leaf countdown components consume the value through
 * useOverlayClock() (a useSyncExternalStore subscription) and re-render on
 * their own. DOM output is identical — the same fields tick at the same
 * cadence — but the rest of the HUD no longer renders every second.
 */

interface OverlayClockSnapshot {
  /** Running game-time seconds (base + wall-clock elapsed); 0 before any tick. */
  sec: number;
  /** Wall-clock ms of the most recent tick, for expiry math (mayhem dismiss). */
  nowMs: number;
}

const CLOCK_IDLE: OverlayClockSnapshot = { sec: 0, nowMs: 0 };

let clockSnapshot: OverlayClockSnapshot = { sec: 0, nowMs: Date.now() };
const clockListeners = new Set<() => void>();

function publishClock(next: OverlayClockSnapshot): void {
  clockSnapshot = next;
  clockListeners.forEach((listener) => listener());
}

function subscribeOverlayClock(listener: () => void): () => void {
  clockListeners.add(listener);
  return () => {
    clockListeners.delete(listener);
  };
}

function getOverlayClock(): OverlayClockSnapshot {
  return clockSnapshot;
}

/**
 * Leaf hook for 1 Hz data (running game-time label, mayhem dismiss expiry).
 * Only components that call this re-render on the tick.
 * Exported for leaf components outside this file; the fast-refresh rule
 * cannot see that a use* hook is component-safe, so it is opted out here.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useOverlayClock(): OverlayClockSnapshot {
  return useSyncExternalStore(
    subscribeOverlayClock,
    getOverlayClock,
    () => ({ ...CLOCK_IDLE })
  );
}

/** "12:34" while the clock runs, "Live" before the first tick. */
function OverlayClockLabel(): React.ReactNode {
  const { sec } = useOverlayClock();
  return sec > 0 ? formatGameTime(sec) : 'Live';
}

/** " · 12:34" when the clock runs, nothing before it (compact panel meta). */
function OverlayClockMeta(): React.ReactNode {
  const { sec } = useOverlayClock();
  return sec > 0 ? ` · ${formatGameTime(sec)}` : '';
}

/* ------------------------------------------------------------------ *
 * Right-rail panels — React.memo with stable props so a render of the
 * overlay app (alignment toggle, profile switch, a state payload that does
 * not touch a given panel) skips the untouched panels entirely.
 * ------------------------------------------------------------------ */

const RAIL_PANEL_SIZE = {
  width: '220px',
  maxWidth: 'calc(100vw - 24px)',
} as const;

const DEFAULT_GANK_ANCHOR = { x: 0.835, y: 0.078, scale: 1, opacity: 1, anchor: 'tr' as const };
const DEFAULT_VISION_ANCHOR = { x: 0.835, y: 0.26, scale: 1, opacity: 1, anchor: 'tr' as const };
const DEFAULT_ACTION_ANCHOR = { x: 0.835, y: 0.54, scale: 1, opacity: 1, anchor: 'tr' as const };
const STACKED_BUY_STYLE = { ...RAIL_PANEL_SIZE, marginTop: 6, marginLeft: 'auto' } as const;
const DEFAULT_BUY_ANCHOR = { x: 0.835, y: 0.42, scale: 1, opacity: 1, anchor: 'tr' as const };

const GankRailPanel = React.memo(function GankRailPanel({
  status,
  style,
}: {
  status: JungleThreat | null;
  style: React.CSSProperties;
}) {
  return (
    <div className="hud-overlay-scale hud-overlay-scale--right" style={style}>
      <OverlayChromePanel>
        <div className="relative z-10 px-2 py-1.5">
          <GankSquare threat={status} compact />
        </div>
      </OverlayChromePanel>
    </div>
  );
});

const VisionRailPanel = React.memo(function VisionRailPanel({
  status,
}: {
  status: WardStatus | null;
}) {
  return (
    <OverlayChromePanel>
      <div className="relative z-10 px-2 py-1.5">
        <WardIndicator status={status} compact />
      </div>
    </OverlayChromePanel>
  );
});

const ActionRailPanel = React.memo(function ActionRailPanel({
  line,
  style,
}: {
  line: React.ReactNode;
  style: React.CSSProperties;
}) {
  return (
    <div className="hud-overlay-scale hud-overlay-scale--right" style={style}>
      <OverlayChromePanel>
        <div className="relative z-10 px-2 py-1.5">{line}</div>
      </OverlayChromePanel>
    </div>
  );
});

const BuyRailPanel = React.memo(function BuyRailPanel({
  row,
  style,
  stacked = false,
}: {
  row: React.ReactNode;
  style: React.CSSProperties;
  /** Inside an already-scaled column (under the augment panel): no second scale. */
  stacked?: boolean;
}) {
  return (
    <div className={stacked ? undefined : 'hud-overlay-scale hud-overlay-scale--right'} style={style}>
      <OverlayChromePanel>
        <div className="relative z-10 px-2 py-1.5 min-w-0">{row}</div>
      </OverlayChromePanel>
    </div>
  );
});

const SwitchProfileRailPanel = React.memo(function SwitchProfileRailPanel({
  profile,
  liveChampionName,
  version,
  onCollapse,
}: {
  profile: ChampionProfile;
  liveChampionName?: string;
  version?: string;
  onCollapse: () => void;
}) {
  return (
    <div className="hud-overlay-scale hud-overlay-scale--right absolute top-14 right-3" style={RAIL_PANEL_SIZE}>
      <OverlayChromePanel>
        <div className="hud-chrome-header !py-1 !px-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <ChampionIcon
              championId={profile.championId}
              championName={liveChampionName}
              size={16}
              className="hud-champ-icon shrink-0"
            />
            <div className="min-w-0">
              <div className="hud-chrome-title truncate min-w-0 text-[11px]">One Trick{version ? ` v${version}` : ''}</div>
              <div className="hud-chrome-meta !text-[11px]">{profile.shortLabel}</div>
            </div>
          </div>
          <button type="button" onClick={onCollapse} className="hud-btn shrink-0" title="Collapse rails">
            –
          </button>
        </div>
        <div className="relative z-10 px-2 py-1.5">
          <div className="hud-chrome-cue hud-chrome-cue--warn !text-[12px] !py-1">
            Switch profile → {liveChampionName || '?'}
          </div>
        </div>
      </OverlayChromePanel>
    </div>
  );
});

function OverlayChromePanel({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const skin = useHudSkinChrome();
  return (
    <div className={`hud-overlay-panel ov-panel ov-panel-accent hud-overlay-panel--rail overflow-hidden ${className}`}>
      <HudSkinOrnaments skin={skin.skin} ornaments={skin.ornaments} />
      <span className="hud-corner hud-corner-tl" aria-hidden />
      <span className="hud-corner hud-corner-br" aria-hidden />
      <span className="hud-rail hud-rail-top" aria-hidden />
      {children}
    </div>
  );
}

function emptyCalibration(): FrameCalibration {
  return { dx: 0, dy: 0, dw: 0, dh: 0 };
}

function NudgeGroup({
  label,
  fit,
  onNudge,
}: {
  label: string;
  fit: number;
  onNudge: (field: keyof FrameCalibration, delta: number) => void;
}) {
  return (
    <div className="hud-nudge-group" title={`Nudge ${label} alignment`}>
      <span className="text-[11px] uppercase tracking-wider opacity-70 mr-1">{label}</span>
      <select className="bg-zinc-900 text-xs text-white" aria-label={`${label} frame size`} value={fit}
        onChange={(event) => onNudge('fit', Number(event.target.value))}>
        {FRAME_FIT_PERCENTAGES.map((size) => <option key={size} value={size}>{size ? `${size}%` : 'Auto'}</option>)}
      </select>
      <button type="button" className="hud-nudge-btn" onClick={() => onNudge('dx', -2)}>←</button>
      <button type="button" className="hud-nudge-btn" onClick={() => onNudge('dx', 2)}>→</button>
      <button type="button" className="hud-nudge-btn" onClick={() => onNudge('dy', 2)}>↑</button>
      <button type="button" className="hud-nudge-btn" onClick={() => onNudge('dy', -2)}>↓</button>
      <button type="button" className="hud-nudge-btn" onClick={() => onNudge('dw', -4)}>W-</button>
      <button type="button" className="hud-nudge-btn" onClick={() => onNudge('dw', 4)}>W+</button>
      <button type="button" className="hud-nudge-btn" onClick={() => onNudge('dh', -4)}>H-</button>
      <button type="button" className="hud-nudge-btn" onClick={() => onNudge('dh', 4)}>H+</button>
    </div>
  );
}

/** How often the overlay page tells the main process it is still drawing. Keep in step with OVERLAY_BEAT_EVERY_MS. */
const OVERLAY_HEARTBEAT_EVERY_MS = 5000;
/** How long one heartbeat waits for an animation frame before reporting that none came. */
const OVERLAY_HEARTBEAT_FRAME_WAIT_MS = 2000;

/** Tracks document visibility so HUD timers stop while the overlay window is hidden. */
function usePageVisible(): boolean {
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState === 'visible'
  );

  useEffect(() => {
    const update = (): void => setPageVisible(document.visibilityState === 'visible');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  return pageVisible;
}

/* ------------------------------------------------------------------ *
 * Coarse state keys for the expensive HUD derivations.
 * ------------------------------------------------------------------ *
 * The cue builders and ward/gank reads used to memoize on the `state` object
 * identity, so every payload forced a full recompute. These keys cover the
 * fields each derivation actually reads (game time at the same 10 s bucket
 * the main-process fingerprint uses), so a payload that does not touch a
 * derivation keeps its previous result — and its memoized output object stays
 * referentially stable for the memoized rail panels.
 */

/**
 * Every enemy field the gank/ward derivations read — assessJungleThreat()
 * keys on champion name, position, level, creep score, both summoner spell
 * names (Smite detection) and death state, so a memo key that omits CS or
 * spells would keep a stale gank/ward read after those change.
 */
function enemyThreatKey(e: OverlayEnemy): string {
  return [
    e.championName,
    e.level ?? 0,
    e.position || '',
    e.scores?.creepScore ?? 0,
    e.summonerSpells?.summonerSpellOne?.displayName || '',
    e.summonerSpells?.summonerSpellTwo?.displayName || '',
    e.isDead ? 1 : 0,
  ].join(':');
}

/** Key of every field buildInGameCues() reads. */
function cueStateKey(state: OverlayState): string {
  const lp = state.localPlayer;
  return [
    state.inGame ? 1 : 0,
    state.gameflowPhase || '',
    state.gameMode || '',
    state.mapName || '',
    Math.floor((state.gameTime ?? 0) / 10),
    (state.momentCues || []).map((c) => `${c.id}:${c.label}:${c.detail}:${c.urgency}`).join(','),
    lp?.championName || '',
    lp?.level ?? 0,
    lp?.isDead ? 1 : 0,
    (lp?.items || []).map((i) => `${i.itemID}:${i.count}`).join(','),
    lp?.scores
      ? `${lp.scores.kills ?? 0}:${lp.scores.deaths ?? 0}:${lp.scores.assists ?? 0}:${lp.scores.wardScore ?? 0}`
      : '',
    Math.floor((lp?.currentGold ?? 0) / 100),
    (state.enemies || [])
      .map((e) => `${e.championName}:${e.level ?? 0}:${e.position || ''}:${e.isDead ? 1 : 0}`)
      .join('|'),
    (state.enemyBotSummoners || [])
      .map((l) => `${l.role}:${l.championName}:${l.spells.map((s) => `${s.short}:${s.remaining}:${s.ready ? 1 : 0}`).join(',')}`)
      .join('|'),
    state.mayhemOfferIds?.join(',') || '',
    state.mayhemOwnedIds?.join(',') || '',
    state.mayhemAugmentWindow ? 1 : 0,
    state.mayhemAugmentDismissedAt ?? 0,
  ].join('~');
}

/** Key of every field getWardStatus() reads. */
function wardStatusKey(state: OverlayState): string {
  const lp = state.localPlayer;
  return [
    state.gameMode || '',
    state.mapName || '',
    Math.floor((state.gameTime ?? 0) / 10),
    (lp?.items || [])
      .filter((i) => i.itemID === 2055 || i.itemID === 3179 || i.itemID === 3364)
      .map((i) => `${i.itemID}:${i.count}`)
      .join(','),
    lp?.scores?.wardScore ?? 0,
    (state.enemies || []).map(enemyThreatKey).join('|'),
  ].join('~');
}

/** Key of every field getGankStatus() reads. */
function gankStatusKey(state: OverlayState): string {
  return [
    state.gameMode || '',
    state.mapName || '',
    Math.floor((state.gameTime ?? 0) / 10),
    (state.enemies || []).map(enemyThreatKey).join('|'),
  ].join('~');
}


export const OverlayApp: React.FC = () => {
  const [state, setState] = useState<OverlayMayhemState>({ inGame: false });
  const [mayhemBundle, setMayhemBundle] = useState<MayhemBundle>(FALLBACK_MAYHEM_BUNDLE);
  const pageVisible = usePageVisible();
  const [champions, setChampions] = useState<Champion[]>([]);
  const [clickThrough, setClickThrough] = useState(true);
  const [alignMode, setAlignMode] = useState(false);
  const [hudScale, setHudScale] = useState(20);
  const [mapScale, setMapScale] = useState(33);
  const [chromeColor, setChromeColor] = useState('#e8b84a');
  const [overlayTextScale, setOverlayTextScale] = useState(1);
  const [collapsed, setCollapsed] = useState(false);
  const [gameWidth, setGameWidth] = useState(1920);
  const [gameHeight, setGameHeight] = useState(1080);
  const [hudModules, setHudModules] = useState<HudModules>(DEFAULT_HUD_MODULES);
  const [hudLayout, setHudLayout] = useState<HudLayout>(() => dualRailLayout());
  const [hudSkin, setHudSkin] = useState<HudSkinSettings>(DEFAULT_HUD_SKIN_SETTINGS);
  const [viewport, setViewport] = useState(() => ({
    vw: typeof window !== 'undefined' ? window.innerWidth : 1920,
    vh: typeof window !== 'undefined' ? window.innerHeight : 1080,
  }));
  const [gameClient, setGameClient] = useState<GameViewport | null>(null);
  const [slot, setSlot] = useState<{
    id: string;
    originX: number;
    originY: number;
    moduleIds: string[];
    stickerIds: string[];
    mode: 'locked' | 'compact' | 'align';
  } | null>(null);
  const [calibration, setCalibration] = useState<OverlayCalibration>({ ability: emptyCalibration(), minimap: emptyCalibration() });
  const [petPreference, setPetPreference] = useState<PetSettings>(PET_DEFAULTS);
  const [appVersion, setAppVersion] = useState('');
  const compactPanel = !clickThrough && !alignMode;
  const mode = leagueMode(state);
  const variant = mayhemVariant(state.queueId) ?? (mode === 'KIWI_JADE' ? 'Classic-ish' : undefined);
  const specialMode = mode && !['CLASSIC', 'ARAM', 'KIWI', 'KIWI_JADE'].includes(mode);
  const [profileId, setProfileId] = useState<ProfileId>(() =>
    typeof window !== 'undefined' ? loadStoredProfileId() : 'pyke-support'
  );
  const inMayhem = isMayhemGame(state.gameMode, state.mapName, {
    queueId: state.queueId,
    mapId: state.mapId,
    augmentOffersDetected: (state.mayhemOfferIds?.length ?? 0) >= 2,
  });
  const inAram = isAramOrMayhem(state.gameMode, state.mapName, {
    queueId: state.queueId,
    mapId: state.mapId,
    augmentOffersDetected: (state.mayhemOfferIds?.length ?? 0) >= 2,
  });
  const resolvedProfileId = useMemo(() => resolveProfileId(state), [state]);
  /** In an ARAM-family game the live champion must own the profile. */
  const aramProfileId = useMemo(
    () => (inAram ? resolveChampionProfileId(state) : null),
    [inAram, state]
  );
  const profile = useMemo(
    () => getProfile(aramProfileId ?? resolvedProfileId),
    [aramProfileId, resolvedProfileId]
  );
  /** Unknown champion in ARAM: never draw another champion's build/buy rail. */
  const championProfileKnown = !inAram || aramProfileId !== null;

  // 1 Hz clock: the gating decision stays here, but the tick writes to the
  // external clock store instead of component state — only useOverlayClock()
  // leaves re-render, not the whole HUD. The game-time base is refreshed
  // whenever the gating inputs change, exactly like the old setClockSec effect.
  useEffect(() => {
    const base = state.gameTime ?? 0;
    const at = state.timestamp ?? Date.now();
    const locked = slot?.mode === 'locked';
    const wantsClock = shouldRunOverlayClock({
      inGame: state.inGame,
      gameTime: state.gameTime,
      locked,
      moduleIds: slot?.moduleIds ?? [],
      pageVisible,
    });
    if (!wantsClock) return;
    const tick = (): void => {
      publishClock({
        sec: base + Math.max(0, (Date.now() - at) / 1000),
        nowMs: Date.now(),
      });
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [state.inGame, state.gameTime, state.timestamp, slot, pageVisible]);

  useEffect(() => {
    const onResize = () => setViewport({ vw: window.innerWidth, vh: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    void warmCatalog({
      electronGet: async () => {
        const res = await window.electronAPI?.getCatalog?.();
        return (res?.catalog as import('../catalog/types').CatalogBundle) || null;
      },
      // The cached/static catalog is what first paint draws; only the live
      // DDragon/CDragon refresh is deferred (see client.ts deferRefresh).
      deferRefresh: true,
    })
      .then((bundle) => {
        if (bundle?.champions?.length) {
          const list = bundle.champions.map((c) => ({
            id: c.id,
            key: c.key,
            name: c.name,
            tags: c.tags,
            damageType: c.damageType || damageTypeFromTags(c.tags),
          }));
          ingestChampionCatalog(list);
          setChampions(list);
          return;
        }
        return warmDdragonVersion()
          .then((latest) => fetch(`https://ddragon.leagueoflegends.com/cdn/${latest}/data/en_US/champion.json`))
          .then((res) => res.json())
          .then((data) => {
            interface ChampionData {
              id: string;
              key: string;
              name: string;
              tags: string[];
            }
            const list = (Object.values(data.data) as ChampionData[]).map((c) => ({
              id: c.id,
              key: c.key,
              name: c.name,
              tags: c.tags,
              damageType: damageTypeFromTags(c.tags),
            }));
            ingestChampionCatalog(list);
            setChampions(list);
          });
      })
      .catch((err) => console.error('Overlay champion load failed:', err));
  }, []);

  useEffect(() => {
    let pushed = false;
    const accept = (value: unknown, fromPush: boolean): void => {
      if (!isUsableMayhemBundle(value)) return; // never replace a good bundle with null/short data
      if (fromPush) pushed = true;
      setMayhemBundle(value);
    };
    // Fetch first: a push that lands before the subscription is covered by the
    // fetch reading the same cache. A push that lands after the subscription
    // wins over the fetch so no older cached copy can overwrite it.
    try {
      window.electronAPI?.getMayhemBundle?.()
        .then((res) => {
          if (res?.success && !pushed) accept(res.bundle, false);
        })
        .catch(() => {
          // Keep the build-time bundle when the IPC read fails.
        });
    } catch {
      // Keep the build-time bundle when the bridge itself throws.
    }
    const unsubBundle = window.electronAPI?.onMayhemBundleUpdate?.((bundle) => accept(bundle, true));
    return () => { unsubBundle?.(); };
  }, []);

  useEffect(() => {
    if (!window.electronAPI?.onOverlayUpdate) return;

    const applyMeta = (payload: unknown) => {
      const meta = payload as {
        clickThrough?: boolean;
        alignMode?: boolean;
        hudScale?: number;
        mapScale?: number;
        chromeColor?: string;
        overlayTextScale?: number;
        calibration?: OverlayCalibration;
        gameWidth?: number;
        gameClient?: GameViewport | null;
        gameHeight?: number;
        hudModules?: unknown;
        hudLayout?: unknown;
        hudSkin?: unknown;
        displayWidth?: number;
        displayHeight?: number;
        slot?: {
          id: string;
          originX: number;
          originY: number;
          moduleIds: string[];
          stickerIds: string[];
          mode: 'locked' | 'compact' | 'align';
        };
        pet?: unknown;
        version?: string;
      };
      if (meta.pet) setPetPreference(normalizePet(meta.pet));
      if (typeof meta.version === 'string') setAppVersion(meta.version);
      if (meta.gameClient !== undefined) setGameClient(meta.gameClient);
      if (meta.slot) setSlot(meta.slot);
      if (typeof meta.clickThrough === 'boolean') setClickThrough(meta.slot?.mode === 'locked' || meta.clickThrough);
      if (typeof meta.alignMode === 'boolean') setAlignMode(meta.slot?.mode !== 'locked' && meta.alignMode);
      if (typeof meta.hudScale === 'number') setHudScale(meta.hudScale);
      if (typeof meta.mapScale === 'number') setMapScale(meta.mapScale);
      if (typeof meta.chromeColor === 'string') setChromeColor(meta.chromeColor);
      if (typeof meta.overlayTextScale === 'number') setOverlayTextScale(meta.overlayTextScale);
      if (typeof meta.gameWidth === 'number') setGameWidth(meta.gameWidth);
      if (typeof meta.gameHeight === 'number') setGameHeight(meta.gameHeight);
      if (meta.calibration) setCalibration(meta.calibration);
      if (meta.hudSkin) setHudSkin(normalizeHudSkinSettings(meta.hudSkin));
      if (meta.hudLayout) {
        const nextLayout = normalizeHudLayout(meta.hudLayout);
        setHudLayout(nextLayout);
        setHudModules(layoutToHudModules(nextLayout));
      } else if (meta.hudModules) {
        setHudModules(normalizeHudModules(meta.hudModules));
      }
    };

    const unsubUpdate = window.electronAPI.onOverlayUpdate((payload) => {
      const next = payload as OverlayMayhemState;
      setState((prev) => {
        if (
          prev.inGame &&
          next.inGame &&
          (prev.gameTime || 0) > 0 &&
          (next.gameTime || 0) <= 0 &&
          (!next.enemies || next.enemies.length === 0)
        ) {
          return prev;
        }
        // The card's champion and stats stay put for the whole load even when a
        // later payload omits them (payloads replace state wholesale).
        return mergeLoadingPayload(prev, next);
      });
      const resolved = resolveProfileId(next);
      if (isProfileId(resolved)) {
        setProfileId((prev) => (prev === resolved ? prev : resolved));
      }
    });

    let receivedMeta = false;
    const unsubMeta = window.electronAPI.onOverlayMeta?.((payload) => {
      receivedMeta = true;
      applyMeta(payload);
    });

    window.electronAPI.getOverlayStatus?.().then((res) => {
      if (!res?.success || receivedMeta) return;
      applyMeta(res);
    });

    return () => {
      unsubUpdate?.();
      unsubMeta?.();
    };
  }, []);

  const enemyKey =
    state.enemies && state.enemies.length > 0
      ? state.enemies.map((e) => e.championName).join('|')
      : (state.cachedChampSelectEnemies || []).map((e) => e.championName || `#${e.championId}`).join('|');
  const allyKey = (state.allies || []).map((a) => `${a.position || ''}:${a.championName}`).join('|');

  const enemyChampions: Champion[] = useMemo(() => {
    if (!champions.length || !enemyKey) return [];
    const findChampion = (token: string): Champion | null => {
      if (token.startsWith('#')) {
        return champions.find((c) => c.key === token.slice(1)) || null;
      }
      const lower = token.toLowerCase();
      return (
        champions.find((c) => c.name.toLowerCase() === lower || c.id.toLowerCase() === lower) || null
      );
    };
    return enemyKey
      .split('|')
      .map(findChampion)
      .filter((c): c is Champion => c !== null);
  }, [enemyKey, champions]);

  const allyChampions = useMemo(() => {
    if (!champions.length || !allyKey) {
      return { adc: null as Champion | null, mid: null as Champion | null, jungle: null as Champion | null };
    }
    const allies = allyKey.split('|').map((token) => {
      const [position, championName] = token.split(':');
      return { position, championName, level: 0 };
    });
    const byName = (name: string | null): Champion | null => {
      if (!name) return null;
      const lower = name.toLowerCase();
      return champions.find((c) => c.name.toLowerCase() === lower || c.id.toLowerCase() === lower) || null;
    };
    return {
      adc: byName(resolveAllyAdcName(allies, champions)),
      mid: byName(resolveAllyMidName(allies, champions)),
      jungle: byName(resolveAllyJungleName(allies, champions)),
    };
  }, [allyKey, champions]);

  const allyPartner = profile.focusAllies.includes('YourJungle') ? allyChampions.jungle : allyChampions.mid;
  const adcForProfile = profile.focusAllies.includes('YourADC') ? allyChampions.adc : null;

  const situationKey = `${state.localPlayer?.level ?? 0}:${state.localPlayer?.scores?.kills ?? 0}:${
    state.localPlayer?.scores?.deaths ?? 0
  }:${state.localPlayer?.scores?.assists ?? 0}:${Math.floor((state.gameTime ?? 0) / 60)}`;
  const situation = useMemo(
    () => situationFromState(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [situationKey, enemyKey]
  );

  // OP.GG's popular build replaces the catalog's tag-scored items for this
  // champion: always in ARAM (lane doctrine does not apply there), and in ranked
  // unless the champion has an authored one-trick doctrine.
  const liveBuildCompact = (state.liveBuild?.champion || '').toLowerCase();
  const liveBuildApplies =
    !!state.liveBuild &&
    liveBuildCompact === profile.championId.toLowerCase() &&
    (state.liveBuild.mode === 'aram') === inAram &&
    (inAram || !isAuthoredProfileId(profile.id));
  const build: Build | null = useMemo(() => {
    const calculated = profile.calculateBuild(enemyChampions, adcForProfile, allyPartner, situation);
    const base = calculated && liveBuildApplies && state.liveBuild ? applyLiveBuild(calculated, state.liveBuild) : calculated;
    if (inMayhem && base) {
      return adjustBuildForMayhem(base, state.mayhemOwnedIds || [], mayhemBundle);
    }
    return base;
  }, [
    enemyChampions,
    adcForProfile,
    allyPartner,
    profile,
    situation,
    inMayhem,
    state.mayhemOwnedIds,
    mayhemBundle,
    liveBuildApplies,
    state.liveBuild,
  ]);

  const analysis: MatchupAnalysis | null = useMemo(
    () =>
      enemyChampions.length > 0 && build
        ? profile.analyzeMatchup(enemyChampions, build, adcForProfile, allyPartner, situation)
        : null,
    [enemyChampions, build, adcForProfile, allyPartner, profile, situation]
  );

  const cueKey = useMemo(() => cueStateKey(state), [state]);
  const rawCues = useMemo(
    () => buildInGameCues(state, { analysis, build, profileId, situation }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cueKey, analysis, build, profileId, situation]
  );

  const cueFirstSeen = useRef<Map<string, number>>(new Map());
  const selectedCueRef = useRef<{ id: string; chosenAt: number } | null>(null);
  useEffect(() => {
    if (!state.inGame) {
      cueFirstSeen.current.clear();
      selectedCueRef.current = null;
    }
  }, [state.inGame]);

  const cues = useMemo(() => {
    const gameTime = state.gameTime ?? 0;
    const seen = cueFirstSeen.current;
    const activeIds = new Set(rawCues.map((c) => c.id));
    for (const id of [...seen.keys()]) {
      if (!activeIds.has(id)) seen.delete(id);
    }
    const alive: typeof rawCues = [];
    for (const cue of rawCues) {
      if (!seen.has(cue.id)) seen.set(cue.id, gameTime);
      const age = Math.max(0, gameTime - (seen.get(cue.id) || gameTime));
      const maxAge = cue.maxAgeSec ?? 30;
      if (age <= maxAge) {
        alive.push(cue);
        continue;
      }
      seen.delete(cue.id);
    }
    if (alive.length === 0) {
      selectedCueRef.current = null;
      return [] as OverlayCue[];
    }

    const top = alive[0];
    const selected = selectedCueRef.current;
    if (!selected) {
      selectedCueRef.current = { id: top.id, chosenAt: gameTime };
      return [top];
    }

    const current = alive.find((cue) => cue.id === selected.id);
    if (!current) {
      selectedCueRef.current = { id: top.id, chosenAt: gameTime };
      return [top];
    }

    const HOLD_SEC = 6;
    const SWITCH_MARGIN = 12;
    const held = gameTime - selected.chosenAt < HOLD_SEC;
    const currentScore = current.confidence ?? 0;
    const topScore = top.confidence ?? 0;

    if (top.id !== current.id && !held && topScore >= currentScore + SWITCH_MARGIN) {
      selectedCueRef.current = { id: top.id, chosenAt: gameTime };
      return [top];
    }

    return [current];
  }, [rawCues, state.gameTime]);

  const wardKey = useMemo(() => wardStatusKey(state), [state]);
  const wardStatus = useMemo(
    () => getWardStatus(state, profileId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wardKey, profileId]
  );
  const gankKey = useMemo(() => gankStatusKey(state), [state]);
  const gankStatus = useMemo(
    () => getGankStatus(state, profileId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gankKey, profileId]
  );

  const buildProgress = useMemo(
    () => trackBuildProgress(state.localPlayer?.items, build),
    [state.localPlayer?.items, build]
  );

  /**
   * Same passive read Blitz/Porofessor use: the Live Client reports every
   * player's held items and their shop prices, so item gold is a pure sum. It
   * is not total gold earned (unspent gold is invisible), but it is the gold
   * actually turned into power.
   */
  const itemGoldLead = useMemo(
    () =>
      teamItemGoldLead({
        local: state.localPlayer?.itemGold,
        allies: state.allies,
        enemies: state.enemies,
      }),
    [state.localPlayer?.itemGold, state.allies, state.enemies]
  );

  const catalog = useSyncExternalStore(subscribeCatalog, getCatalog);
  const prices = useMemo<PriceLookup | null>(() => {
    const byId = catalogItemsById(catalog);
    if (byId.size === 0) return null;
    return catalogPriceLookup([...byId.values()]);
  }, [catalog]);

  /**
   * One ordered buy plan — the same numbered queue as the Build & runes view.
   * The sell-boots cue and this plan share a verdict inside buyOrderPlanForState,
   * so a "sell boots" cue never sits next to a contradictory "no free slot".
   */
  const buyOrder = useMemo(
    // Same numbered BUY NEXT plan in every mode, so the markers mean the same thing in ARAM.
    () => buyOrderPlanForState(state, build, prices),
    [state, build, prices]
  );

  /** The numbered queue — live from the plan; ARAM and Mayhem keep icons up all match. */
  const buyQueue = useMemo((): OrderedBuyStep[] => {
    if (buyOrder?.steps.length) return buyOrder.steps;
    if (!build || !inAram) return [];
    const owned = new Set(buildProgress.ownedIds);
    const unowned = buildProgress.path.filter((i) => !owned.has(i.id));
    const tail = unowned.length > 0 ? unowned.slice(0, 3) : buildProgress.path.slice(-2);
    return tail.map((item, i) => ({
      rank: i + 1,
      id: item.id,
      name: item.name,
      segment: 'core' as const,
      owned: owned.has(item.id),
      cost: null,
      reason: item.reason,
    }));
  }, [buyOrder, build, buildProgress, inAram]);

  /** Pending respawn countdowns; keep in step with EnemyRespawns' own filter. */
  const showRespawns =
    enemyRespawns(state.enemies, state.timestamp, Date.now()).length > 0;

  const mayhemChampion = useMemo(
    () => championForMayhem(state.localPlayer?.championName, champions),
    [state.localPlayer?.championName, champions]
  );

  const [latchedMayhemOffers, setLatchedMayhemOffers] = useState<string[]>([]);

  useEffect(() => {
    if ((!inMayhem && !inAram) || !state.mayhemAugmentWindow || state.mayhemAugmentDismissedAt) {
      setLatchedMayhemOffers([]);
      return;
    }
    // The OCR engine already decides what the current roll is: it retains the
    // previous triple for a partial read of the same roll and accepts a
    // disjoint set as a reroll. The renderer only mirrors that decision — it
    // must not re-pin `prev` here, or a reroll's fresh 1-2 card read would be
    // overridden with the old roll (and ranked with its stale ids).
    const incoming = state.mayhemOfferIds ?? [];
    if (incoming.length > 0) setLatchedMayhemOffers(incoming.slice(0, 4));
  }, [inMayhem, inAram, state.mayhemOfferIds, state.mayhemAugmentWindow, state.mayhemAugmentDismissedAt]);

  const displayMayhemOfferIds = useMemo(() => {
    if (state.mayhemVerification === 'unverified') return [];
    if (!state.mayhemAugmentWindow) return [];
    const incoming = state.mayhemOfferIds ?? [];
    if (incoming.length > 0) return incoming.slice(0, 4);
    // Only a fully empty frame falls back to the latched roll (panel stays up
    // during the reroll animation); a shorter fresh read is the engine's answer.
    if (latchedMayhemOffers.length > 0) return latchedMayhemOffers;
    return [];
  }, [state.mayhemOfferIds, state.mayhemAugmentWindow, state.mayhemVerification, latchedMayhemOffers]);

  const mayhemCards = useMemo(() => displayMayhemOfferIds.map(augmentId => {
    const card = mayhemBundle.augments.find(aug => aug.id === augmentId);
    return {
      augmentId,
      name: card?.name ?? (unknownMayhemAugmentLabel(augmentId) || augmentId),
      rarity: card?.rarity,
      tags: card?.tags,
    };
  }), [displayMayhemOfferIds, mayhemBundle]);

  /** Named augments already taken this match, for the panel's "have" line. */
  const mayhemOwned = useMemo(() => {
    const ids = state.mayhemOwnedIds || [];
    return ids
      .map((id) => mayhemBundle.augments.find((aug) => aug.id === id))
      .filter((aug): aug is NonNullable<typeof aug> => !!aug)
      .map((aug) => ({ id: aug.id, name: aug.name }));
  }, [state.mayhemOwnedIds, mayhemBundle]);

  // Depend on a 1 Hz tick, not Date.now() at render time: without a ticking
  // value the dismiss window never expired until some unrelated update
  // re-rendered the overlay, so a dismissed augment panel could stay hidden
  // for the rest of the match. The tick lives in the isolated clock store;
  // this app only subscribes to the *derived* boolean, which flips at most
  // twice per dismissal (set, then expiry) instead of once per second.
  // The tick keeps running while the page is hidden on purpose: the dismissal
  // must expire by wall clock even when the panel already hid the window.
  const mayhemFamily = inMayhem || inAram;
  useEffect(() => {
    const shouldTick = shouldRunMayhemDismissTick({
      inMayhem: mayhemFamily,
      dismissedAt: state.mayhemAugmentDismissedAt,
    });
    if (!shouldTick) return;
    const tick = (): void => {
      publishClock({ ...clockSnapshot, nowMs: Date.now() });
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [mayhemFamily, state.mayhemAugmentDismissedAt]);

  const mayhemDismissedRecently = useSyncExternalStore(
    subscribeOverlayClock,
    () =>
      isMayhemDismissedRecently({
        inMayhem: mayhemFamily,
        dismissedAt: state.mayhemAugmentDismissedAt,
        // The store's `nowMs` freezes while the page is hidden; the wall clock
        // never does. Taking the later value means a visibility change or any
        // forced re-render recomputes the expiry instead of reusing a stale
        // `true` from the last visible tick.
        nowMs: Math.max(getOverlayClock().nowMs, Date.now()),
      }),
    () => false
  );

  // An unverified frame OR a live PageDown press activates the slot with ZERO
  // offer ids so the persistent retry/scanning panel can render — a verified
  // roll still needs ids.
  const mayhemUnverified = state.mayhemVerification === 'unverified';
  const mayhemPanelActive = shouldActivateMayhemSlot({
    mayhemFamily: inMayhem || inAram,
    moduleOn: hudModules.mayhem,
    dismissedRecently: mayhemDismissedRecently,
    unverified: mayhemUnverified,
    augmentWindow: !!state.mayhemAugmentWindow,
    offerCount: displayMayhemOfferIds.length,
    ocrHint: state.mayhemOcrHint,
  });
  const mayhemScanHintActive = (inMayhem || inAram) && isMayhemManualScanHint(state.mayhemOcrHint);

  const mayhemLayoutPos =
    layoutElement(hudLayout, 'mayhem') ||
    layoutElement(hudLayout, 'vision') || { x: 0.982, y: 0.26, scale: 1, opacity: 1, anchor: 'tr' as const };

  const handleHide = () => {
    void window.electronAPI?.toggleOverlay?.().catch((error) => {
      console.error('Unable to hide overlay:', error);
    });
  };

  /** Stable callback for the memoized switch-profile rail panel. */
  const handleCollapse = useCallback(() => setCollapsed(true), []);

  const handleToggleClicks = () => {
    void window.electronAPI?.toggleOverlayClickThrough?.()
      .then((res) => {
        if (res?.success && typeof res.clickThrough === 'boolean') {
          setClickThrough(res.clickThrough);
        }
        if (res?.success) setAlignMode(false);
      })
      .catch((error) => console.error('Unable to change overlay mode:', error));
  };

  const handleAlignMode = (enabled: boolean) => {
    void window.electronAPI?.setOverlayAlignMode?.(enabled)
      .then((res) => {
        if (res?.success) {
          if (typeof res.alignMode === 'boolean') setAlignMode(res.alignMode);
          if (typeof res.clickThrough === 'boolean') setClickThrough(res.clickThrough);
        }
      })
      .catch((error) => console.error('Unable to change align mode:', error));
  };

  const nudge = (target: 'ability' | 'minimap', field: keyof FrameCalibration, delta: number) => {
    void window.electronAPI?.adjustOverlayCalibration?.(target, field, delta)
      .then((res) => {
        if (res?.success && res.calibration) setCalibration(res.calibration);
      })
      .catch(() => {});
  };

  const handleResetCalibration = () => {
    void window.electronAPI?.resetOverlayCalibration?.()
      .then((res) => {
        if (res?.success && res.calibration) setCalibration(res.calibration);
      })
      .catch(() => {});
  };

  const hotkeyHint =
    profile.role === 'Mid' || profile.role === 'Top' || profile.role === 'Jungle'
      ? 'PgUp/Num9 Mid Flash · PgDn/Num3 Ignite/TP'
      : 'PgUp/Num9 ADC Flash · PgDn/Num3 Supp Flash';

  const gameGeo = useMemo(
    () =>
      computeLeagueGeometry({
        ...viewport,
        client: slot?.mode === 'compact' ? null : gameClient,
        hudScale,
        mapScale,
        gameWidth,
        gameHeight,
      }),
    [viewport, gameClient, slot, hudScale, mapScale, gameWidth, gameHeight]
  );
  const frames = useMemo(() => gameHudSkinRects({ geo: gameGeo, calibration }), [gameGeo, calibration]);

  const paintGeo = useMemo(() => {
    if (!slot || slot.mode !== 'locked') return gameGeo;
    return {
      ...gameGeo,
      offsetX: gameGeo.offsetX - slot.originX,
      offsetY: gameGeo.offsetY - slot.originY,
    };
  }, [gameGeo, slot]);

  // Until the main process says which slot this window is, draw nothing: with
  // no slot every window would paint every module (the doubled panels bug).
  const slotHasModule = (id: string): boolean => !!slot && (slot.mode !== 'locked' || slot.moduleIds.includes(id));
  const slotStickers =
    slot?.mode === 'locked'
      ? hudLayout.stickers.filter((sticker) => slot.stickerIds.includes(sticker.id))
      : hudLayout.stickers;

  // Locked mode: tell the main process whether this window has anything to
  // draw. Empty windows are hidden, so nothing sits over League's swap chain
  // until there is something worth showing.
  const lockedSlot = slot?.mode === 'locked';
  const slotHasContent = (() => {
    if (!state.inGame || !slot) return false;
    if (!lockedSlot) return true;
    if (slotStickers.length > 0) return true;
    if (specialMode) return hudModules.frames;
    const liveName = (state.localPlayer?.championName || '').toLowerCase().replace(/[^a-z]/g, '');
    const mismatch = !!liveName && liveName !== profile.championId.toLowerCase().replace(/[^a-z]/g, '');
    const sumsModuleOn =
      !inAram &&
      hudModules.sums &&
      slotHasModule('sums') &&
      layoutElement(hudLayout, 'sums')?.visible !== false;
    // Match what this window actually paints. A module that is toggled on but
    // draws nothing must not keep a transparent HWND over the game.
    const sumsHasRows = sumsModuleOn && (state.enemyBotSummoners?.length ?? 0) > 0;
    return (
      sumsHasRows ||
      hudModules.frames ||
      (!inAram && hudModules.gank && !!gankStatus && slotHasModule('gank')) ||
      (!inAram && mismatch && slotHasModule('gank')) ||
      (!inAram && !mayhemPanelActive && hudModules.vision && !!wardStatus && slotHasModule('vision')) ||
      (!inAram && hudModules.action && cues.length > 0 && slotHasModule('action')) ||
      (championProfileKnown &&
        hudModules.buy &&
        buyQueue.length > 0 &&
        slotHasModule('buy')) ||
      ((mayhemPanelActive || mayhemScanHintActive) &&
        (slotHasModule('mayhem') || slotHasModule('vision') || slot?.id === 'slot-center' || slot?.id === 'slot-0'))
    );
  })();

  const activePet = state.pet ? normalizePet(state.pet) : petPreference;

  // Paint heartbeat. The main process can see that this window is shown, but
  // only the page knows whether frames are still being produced. One
  // animation frame every few seconds is enough to tell, and costs nothing
  // measurable next to the 1 Hz clock.
  useEffect(() => {
    const report = window.electronAPI?.reportOverlayHeartbeat;
    if (!report) return;
    let frame = 0;
    let giveUp = 0;
    const beat = (): void => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(giveUp);
      let settled = false;
      const settle = (frames: boolean): void => {
        if (settled) return;
        settled = true;
        window.cancelAnimationFrame(frame);
        window.clearTimeout(giveUp);
        report({ frames, pageVisible: document.visibilityState === 'visible' });
      };
      frame = window.requestAnimationFrame(() => settle(true));
      giveUp = window.setTimeout(() => settle(false), OVERLAY_HEARTBEAT_FRAME_WAIT_MS);
    };
    beat();
    const id = window.setInterval(beat, OVERLAY_HEARTBEAT_EVERY_MS);
    return () => {
      window.clearInterval(id);
      window.cancelAnimationFrame(frame);
      window.clearTimeout(giveUp);
    };
  }, []);

  const showAction = hudModules.action && cues.length > 0 && !inAram;
  // The augment panel and the item/build rail are independent information:
  // opening the augment roll must not take the items overlay away.
  const showBuy =
    hudModules.buy &&
    championProfileKnown &&
    buyQueue.length > 0;

  const buyRow = useMemo(() => {
    if (!showBuy) return null;
    // ONE highlighted BUY NEXT: the exact item to buy now. Queue icons that
    // follow carry numbered step chips — save/no-slot stay explicit text.
    const decision = buyOrder?.decision;
    const actionable =
      !!decision && (decision.action === 'buy-full' || decision.action === 'buy-component');
    const buyNow = actionable && decision.buy ? { ...decision.buy } : null;
    const queueIcons = buyNow ? buyQueue.filter((s) => s.id !== buyNow.id) : buyQueue;
    const fmtG = (v: number | null | undefined) => (v ?? 0).toLocaleString('en-US');
    const detail = (() => {
      if (!decision) return null;
      if (decision.action === 'buy-full' && decision.buy) {
        return {
          name: decision.targetName ?? decision.buy.name,
          cost: decision.buy.cost,
          kind: 'buy-full',
          status: 'Affordable',
          title: decision.targetName ?? decision.buy.name,
        };
      }
      if (decision.action === 'buy-component' && decision.buy) {
        return {
          name: decision.buy.name,
          cost: decision.buy.cost,
          kind: 'buy-component',
          status: `Part of ${decision.targetName ?? ''}`.trim(),
          title: buyOrder?.bootsVsItem.reason || `Part of ${decision.targetName}.`,
        };
      }
      if (decision.action === 'save' || decision.action === 'no-slot') {
        const stepCost = buyQueue[0]?.cost ?? null;
        return {
          name: decision.targetName ?? buyQueue[0]?.name ?? '',
          cost: stepCost,
          kind: decision.action,
          status:
            decision.action === 'no-slot'
              ? 'No free slot'
              : `Need ${fmtG(decision.needGold)}g`,
          title: buyOrder?.bootsVsItem.reason || decision.targetName || '',
        };
      }
      return null;
    })();

    return (
      <div className="flex flex-wrap gap-0.5 items-center min-w-0">
        {itemGoldLead ? (
          <div
            className="hud-chrome-meta !text-[10px] w-full"
            title="Item gold: full shop price of every held item, consumables excluded (Live Client Data API)"
          >
            Items {itemGoldLead.complete ? '' : '~'}
            {formatItemGold(itemGoldLead.mine)} vs {itemGoldLead.complete ? '' : '~'}
            {formatItemGold(itemGoldLead.theirs)} · {formatGoldLead(itemGoldLead.diff)}
          </div>
        ) : null}
        {buyNow ? (
          <span
            className="hud-buy-next"
            data-buy-step={0}
            title={`${buyNow.name} (${fmtG(buyNow.cost)}g)`}
          >
            <ItemIcon
              itemId={buyNow.id}
              alt={buyNow.name}
              size={22}
              className="hud-buy-icon is-next"
            />
            <span className="hud-buy-next-tag">IN BUDGET</span>
          </span>
        ) : null}
        {queueIcons.map((step) => (
          <span
            key={`buy-${step.id}`}
            className={`hud-buy-step${step.owned ? ' is-owned' : ''}`}
            data-buy-step={step.rank}
            title={step.reason || step.name}
          >
            <ItemIcon
              itemId={step.id}
              alt={step.name}
              size={22}
              className="hud-buy-icon"
            />
            <span className="hud-buy-step-num">{step.rank}</span>
          </span>
        ))}
        {detail ? (
          <div className="hud-buy-detail w-full min-w-0" title={detail.title}>
            <div className="hud-buy-detail-row">
              <span className="hud-buy-detail-name truncate min-w-0">{detail.name}</span>
              <span className="hud-buy-detail-price shrink-0">{fmtG(detail.cost)}g</span>
            </div>
            <div className={`hud-buy-detail-status hud-buy-detail-status--${detail.kind}`}>
              {detail.status}
            </div>
          </div>
        ) : null}
      </div>
    );
  }, [showBuy, buyOrder, buyQueue, itemGoldLead]);

  const actionLine = useMemo(() => {
    if (!showAction) return null;
    return (
      <div className={`hud-chrome-cue hud-chrome-cue--${cues[0].urgency} !py-1 !px-1.5`}>
        <div>{cues[0].label}</div>
        {cues[0].rationale ? (
          <div className="text-[12px] opacity-[0.85] leading-snug line-clamp-2">
            {cues[0].rationale}
          </div>
        ) : null}
      </div>
    );
  }, [showAction, cues]);

  // Panel width is fixed; the transform (--overlay-scale) scales the whole box once, and it never exceeds the
  // viewport, so a scaled panel cannot be cut at the display's right edge.
  // Right-rail anchors/styles are memoized so the memoized rail panels receive
  // referentially-stable style props and skip re-render when nothing moved.
  const gankAnchor = useMemo(() => layoutElement(hudLayout, 'gank') || DEFAULT_GANK_ANCHOR, [hudLayout]);
  const visionAnchor = useMemo(() => layoutElement(hudLayout, 'vision') || DEFAULT_VISION_ANCHOR, [hudLayout]);
  const actionAnchor = useMemo(() => layoutElement(hudLayout, 'action') || DEFAULT_ACTION_ANCHOR, [hudLayout]);
  const buyAnchor = useMemo(() => layoutElement(hudLayout, 'buy') || DEFAULT_BUY_ANCHOR, [hudLayout]);
  const gankStyle = useMemo(() => ({ ...layoutStyle(gankAnchor, paintGeo), ...RAIL_PANEL_SIZE }), [gankAnchor, paintGeo]);
  const visionStackRef = useRef<HTMLDivElement | null>(null);
  const [visionStackHeight, setVisionStackHeight] = useState(0);
  // The saved Vision y is always its top edge. The vision/objectives stack can
  // grow when objectives appear or text wraps, so measure the painted (scaled)
  // height and lift only the part that would cross the bottom of the viewport.
  // Re-measure on resize/layout changes and on content changes; never switch
  // the stack to bottom-anchoring (that made the panel jump between anchors).
  // Measurement triggers only: the effect body re-attaches the observer when
  // geometry, visibility or rail content changes; the observer catches size
  // changes between renders.
  useLayoutEffect(() => {
    const node = visionStackRef.current;
    if (!node) {
      setVisionStackHeight((prev) => (prev === 0 ? prev : 0));
      return;
    }
    const measure = (): void => {
      const next = node.getBoundingClientRect().height;
      setVisionStackHeight((prev) => (Math.abs(prev - next) < 0.5 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [
    visionAnchor,
    paintGeo,
    hudModules,
    wardStatus,
    state.objectiveTimers,
    mayhemPanelActive,
    slot,
    state.inGame,
    state.loading,
  ]);
  const visionStackStyle = useMemo<React.CSSProperties>(() => {
    const base = { ...layoutStyle(visionAnchor, paintGeo), ...RAIL_PANEL_SIZE };
    const stack: React.CSSProperties = {
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      minWidth: 0,
    };
    const anchorTop = paintGeo.offsetY + visionAnchor.y * paintGeo.gameViewH;
    const bottomOverflow = Math.max(0, anchorTop + visionStackHeight - (paintGeo.offsetY + paintGeo.gameViewH));
    return {
      ...base,
      top: Math.max(paintGeo.offsetY, anchorTop - bottomOverflow),
      ...stack,
    };
  }, [visionAnchor, paintGeo, visionStackHeight]);
  const actionStyle = useMemo(() => ({ ...layoutStyle(actionAnchor, paintGeo), ...RAIL_PANEL_SIZE }), [actionAnchor, paintGeo]);
  const buyStyle = useMemo(() => ({ ...layoutStyle(buyAnchor, paintGeo), ...RAIL_PANEL_SIZE }), [buyAnchor, paintGeo]);

  // Champion accent: one vivid color from the champion's square art, resolved
  // once per match (cached by champion id in champAccent.ts) and applied to the
  // overlay root so every panel reads the same `--ov-champ`.
  const accentSource = useMemo(
    () => ({
      key: state.championId ?? null,
      name: state.localPlayer?.championName || state.championName || '',
    }),
    [state.championId, state.localPlayer?.championName, state.championName]
  );
  /** Invalidates a resolved accent that no longer belongs to the current pick. */
  const accentApplyToken = useRef(0);
  /** Source key currently on the root, so a change can reset first. */
  const accentPreviousKey = useRef<string | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const apply = (hex: string): void => {
      root.style.setProperty('--ov-champ', hex);
      root.style.setProperty('--ov-champ-soft', accentSoft(hex));
    };
    const key = accentCacheKey(accentSource);
    const transition = accentTransition(accentPreviousKey.current, key);
    accentPreviousKey.current = key;
    const token = accentApplyToken.current + 1;
    accentApplyToken.current = token;
    // A changed source must not keep the old champion's color while the new
    // one resolves: chrome first, then the resolved accent if still current.
    if (transition.reset) apply(DEFAULT_ACCENT);
    if (!transition.resolve) return;
    void resolveChampionAccent(accentSource).then((hex) => {
      if (accentApplyToken.current !== token) return;
      apply(hex);
    });
    return () => {
      if (accentApplyToken.current === token) accentApplyToken.current += 1;
    };
  }, [accentSource]);

  // HUD skin: `auto` maps the champion's primary Data Dragon tag to a skin
  // (hudSkins.ts), then the root carries `data-ov-skin` for the CSS block and
  // the three tweak variables. Panels read the resolved skin through context
  // so their corner ornaments re-render only when the skin itself changes.
  const hudSkinChampionTags = useMemo(() => {
    const name = (state.localPlayer?.championName || state.championName || '').toLowerCase();
    if (!name || !champions.length) return [] as string[];
    const hit = champions.find((c) => c.name.toLowerCase() === name || c.id.toLowerCase() === name);
    return hit?.tags || [];
  }, [champions, state.localPlayer?.championName, state.championName]);
  const activeHudSkin = useMemo(
    () => resolveHudSkin(hudSkin.hudSkin, hudSkinChampionTags),
    [hudSkin.hudSkin, hudSkinChampionTags]
  );
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-ov-skin', activeHudSkin);
    root.setAttribute('data-ov-skin-orn', hudSkin.hudSkinOrnaments ? 'on' : 'off');
    const vars = hudSkinVars(hudSkin);
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
  }, [activeHudSkin, hudSkin]);
  const hudSkinChromeValue = useMemo(
    () => ({ skin: activeHudSkin, ornaments: hudSkin.hudSkinOrnaments }),
    [activeHudSkin, hudSkin.hudSkinOrnaments]
  );

  // Loading-card champion name: payload name first, else resolve the numeric
  // key through the champion catalog the overlay already ingested.
  const loadingChampionName = useMemo(() => {
    const payloadName = (state.championName || '').trim();
    if (payloadName) return payloadName;
    if (state.championId == null) return '';
    return resolveChampionRef({ key: state.championId })?.name || '';
  }, [state.championName, state.championId]);

  /* ------------------------------------------------- loading → game handoff */
  /*
   * The load and the first in-game frame are two payloads a few ms apart. ONE
   * loading layer — the same element and the same pet/card children before and
   * during the handoff — is rendered as a SIBLING of the HUD, so the fade can
   * never hide both at once and the pet/card never remount into another
   * subtree. Reduced motion skips both transitions.
   */
  const HANDOFF_FADE_MS = 250;
  const HUD_FADE_MS = 200;
  const loadingSnapshotRef = useRef<{
    championName: string;
    stats: LoadingStats | null;
    slot: typeof state.loadingSlot;
    queueId: number | null;
    pet: PetSettings;
  } | null>(null);
  const handoffStartedRef = useRef(false);
  const [handoffPhase, setHandoffPhase] = useState<'idle' | 'mounted' | 'fading'>('idle');
  const reducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    []
  );

  // Snapshot the load; open the handoff once the first in-game frame carries a
  // slot. The dependency list deliberately leaves out the handoff state, so
  // this effect never cancels the transition it started.
  useEffect(() => {
    if (state.loading === true) {
      loadingSnapshotRef.current = {
        championName: loadingChampionName,
        stats: state.loadingStats ?? null,
        slot: state.loadingSlot ?? null,
        queueId: state.queueId ?? null,
        pet: activePet,
      };
      handoffStartedRef.current = false;
      setHandoffPhase('idle');
      return;
    }
    if (!state.inGame) {
      // Match ended: drop any pending handoff so the next game cannot replay
      // this one's loading layer.
      loadingSnapshotRef.current = null;
      handoffStartedRef.current = false;
      setHandoffPhase('idle');
      return;
    }
    if (!loadingSnapshotRef.current || !slot || handoffStartedRef.current) return;
    handoffStartedRef.current = true;
    setHandoffPhase('mounted');
  }, [
    state.loading,
    state.inGame,
    state.loadingStats,
    state.loadingSlot,
    state.queueId,
    state.championName,
    state.championId,
    loadingChampionName,
    activePet,
    slot,
  ]);

  // Transition setup, separated from every state-dependent cleanup: two frames
  // paint the opaque layer under the transparent HUD, then both fades start.
  useEffect(() => {
    if (handoffPhase !== 'mounted') return;
    let inner = 0;
    const outer = window.requestAnimationFrame(() => {
      inner = window.requestAnimationFrame(() => setHandoffPhase('fading'));
    });
    return () => {
      window.cancelAnimationFrame(outer);
      window.cancelAnimationFrame(inner);
    };
  }, [handoffPhase]);

  // Teardown after the fade; reduced motion unmounts immediately.
  useEffect(() => {
    if (handoffPhase !== 'fading') return;
    const id = window.setTimeout(() => {
      loadingSnapshotRef.current = null;
      setHandoffPhase('idle');
    }, reducedMotion ? 0 : HANDOFF_FADE_MS);
    return () => window.clearTimeout(id);
  }, [handoffPhase, reducedMotion]);

  const handoffActive = handoffPhase !== 'idle';
  // The layer keeps rendering from the snapshot after inGame flips false, so
  // presence must follow the mount, not the game flag.
  const loadingLayerMounted = state.loading || loadingSnapshotRef.current !== null;
  const hudHiddenForHandoff = loadingSnapshotRef.current !== null && handoffPhase !== 'fading';

  // The loading layer draws live values during the load and the frozen snapshot
  // through the handoff. Same element, same child components: no remount.
  const handoffSnapshot = loadingSnapshotRef.current;
  const handoffHome =
    handoffSnapshot &&
    handoffSnapshot.slot &&
    handoffSnapshot.slot.source === 'gameflow-session' &&
    handoffSnapshot.slot.side
      ? cardRect(
          handoffSnapshot.slot.side,
          handoffSnapshot.slot.index,
          handoffSnapshot.slot.teamSize,
          viewport.vw,
          viewport.vh
        )
      : null;

  const loadingLayer = handoffSnapshot ? (
    <div
      className="ov-handoff-loading"
      data-ov-loading-layer
      style={{
        opacity: handoffPhase === 'fading' ? 0 : 1,
        transition:
          handoffPhase === 'fading' && !reducedMotion
            ? `opacity ${HANDOFF_FADE_MS}ms ease-out`
            : undefined,
      }}
    >
      <OverlayPet preference={handoffSnapshot.pet} home={handoffHome} />
      <LoadingCard
        championName={handoffSnapshot.championName}
        stats={handoffSnapshot.stats}
        home={handoffHome}
        viewport={viewport}
        queueKnown={handoffSnapshot.queueId != null}
      />
    </div>
  ) : null;

  // Content stays reported through the handoff: the loading layer (or the load
  // itself) is still mounted, so the window must not hide before the HUD paints.
  const hasAnyContent = state.loading || loadingLayerMounted || slotHasContent;
  useEffect(() => {
    window.electronAPI?.reportOverlayContent?.(hasAnyContent);
  }, [hasAnyContent]);

  // Coarse summary of what this page draws, logged by the main process on each
  // change: a shown window with a blank HUD left no trace in overlay.log before.
  const hudReport = [
    `phase=${state.loading ? 'loading' : state.inGame ? 'live' : 'idle'}`,
    `slot=${slot ? `${slot.id}/${slot.mode}` : 'none'}`,
    `mode=${specialMode ? mode : inMayhem ? 'mayhem' : inAram ? 'aram' : 'rift'}`,
    `content=${slotHasContent ? 1 : 0}`,
    `handoffHidden=${hudHiddenForHandoff ? 1 : 0}`,
    `frames=${hudModules.frames ? 1 : 0}`,
    `sums=${(state.enemyBotSummoners?.length ?? 0) > 0 ? 1 : 0}`,
    `buy=${championProfileKnown && hudModules.buy && buyQueue.length > 0 ? 1 : 0}`,
    `mayhemPanel=${mayhemPanelActive ? 1 : 0}`,
  ].join(' ');
  useEffect(() => {
    window.electronAPI?.reportOverlayHud?.(hudReport);
  }, [hudReport]);

  if (state.loading) {
    // Your loading-screen portrait, only when the side AND the index came from
    // the gameflow session: a champ-select-only slot has no side, so the pet
    // stays in the bottom third and the card bottom-right. The card is present
    // for the whole load: numbers when this load's history has landed, a
    // pending/neutral line until then.
    const loadingSlot = state.loadingSlot ?? null;
    const loadingHome =
      loadingSlot && loadingSlot.source === 'gameflow-session' && loadingSlot.side
        ? cardRect(loadingSlot.side, loadingSlot.index, loadingSlot.teamSize, viewport.vw, viewport.vh)
        : null;
    return (
      <HudSkinChromeProvider value={hudSkinChromeValue}>
        <div className="w-screen h-screen pointer-events-none bg-transparent">
          <div className="ov-handoff-loading" data-ov-loading-layer style={{ opacity: 1 }}>
            <OverlayPet preference={activePet} home={loadingHome} />
            {state.loadingStats ? (
              <LoadingCard
                championName={loadingChampionName}
                stats={state.loadingStats}
                home={loadingHome}
                viewport={viewport}
                queueKnown={state.queueId != null}
              />
            ) : (
              <LoadingCard
                championName={loadingChampionName}
                stats={null}
                home={loadingHome}
                viewport={viewport}
                queueKnown={state.queueId != null}
              />
            )}
          </div>
        </div>
      </HudSkinChromeProvider>
    );
  }

  if (!state.inGame || !slot) {
    return (
      <HudSkinChromeProvider value={hudSkinChromeValue}>
        <div className="w-screen h-screen pointer-events-none bg-transparent">{loadingLayer}</div>
      </HudSkinChromeProvider>
    );
  }

  const liveCompact = (state.localPlayer?.championName || '').toLowerCase().replace(/[^a-z]/g, '');
  const profileCompact = profile.championId.toLowerCase().replace(/[^a-z]/g, '');
  const profileMatchesLocal = !liveCompact || liveCompact === profileCompact;

  const showFrames = alignMode || (hudModules.frames && !compactPanel);
  const sumsModuleOn =
    !inAram &&
    hudModules.sums &&
    slotHasModule('sums') &&
    layoutElement(hudLayout, 'sums')?.visible !== false;
  const showSumsRail = sumsModuleOn && (state.enemyBotSummoners?.length ?? 0) > 0;
  const showSums = showSumsRail;
  const showGank = hudModules.gank && !!gankStatus && !inAram;
  // Howling Abyss has no wards or trinket swaps: vision advice is Rift-only.
  const showVision = hudModules.vision && !!wardStatus && !mayhemPanelActive && !inAram;
  const objectiveTimers = state.objectiveTimers;
  const showObjectives =
    !inAram &&
    !!objectiveTimers &&
    (objectiveTimers.dragon || objectiveTimers.baron || objectiveTimers.herald);
  const mayhemOnThisWindow =
    !lockedSlot ||
    slotHasModule('mayhem') ||
    slotHasModule('vision') ||
    slot?.id === 'slot-center' ||
    slot?.id === 'slot-0';
  const showMayhem = mayhemPanelActive && mayhemOnThisWindow;
  const showRightRail =
    showGank || showVision || showAction || showBuy || showObjectives || !profileMatchesLocal;

  return (
    <HudSkinChromeProvider value={hudSkinChromeValue}>
      <div className="w-screen h-screen bg-transparent">
        {loadingLayer}
        <div
          data-ov-hud-root
          className={`w-screen h-screen bg-transparent overflow-hidden select-none${
            clickThrough && !alignMode ? ' pointer-events-none' : ''
          }`}
          style={{
            ['--overlay-scale' as string]: `${0.75 + hudScale / 200}`,
            ['--ov-text-scale' as string]: String(overlayTextScale),
            // During the handoff the in-game HUD fades in under the loading layer.
            opacity: hudHiddenForHandoff ? 0 : 1,
            transition:
              handoffActive && !reducedMotion ? `opacity ${HUD_FADE_MS}ms ease-out` : undefined,
          }}
        >
      <ChromeGameHud
        geo={gameGeo}
        frames={frames}
        // Not slot-gated: the locked slot never lists frames (lockedSlotIds), so
        // gating on it kept the game HUD frame off in every real match.
        enabled={showFrames}
        chromeColor={chromeColor}
        showGuides={alignMode}
      />

      {inMayhem && state.mayhemOcrHint && !showMayhem ? (
        <div className="hud-overlay-scale hud-overlay-scale--right absolute top-2 right-3 z-40 pointer-events-none">
          <div className="hud-overlay-panel !px-2 !py-1 text-[11px] text-[var(--ov-amber)]">
            {state.mayhemOcrHint}
          </div>
        </div>
      ) : null}

      {alignMode && (
      <div className="hud-overlay-controls absolute top-3 left-1/2 -translate-x-1/2 pointer-events-auto z-10">
        <ChromeMark className="hud-chrome-mark" size={11} />
        <button
          type="button"
          onClick={() => handleAlignMode(false)}
          className="hud-btn"
          title="Leave fullscreen guides — back to movable panel"
        >
          Done aligning
        </button>
        <button
          type="button"
          onClick={handleToggleClicks}
          className="hud-btn"
          title="Lock overlay and pass clicks to League (Ctrl+Shift+U)"
        >
          Lock overlay
        </button>
        <NudgeGroup label="Ability" fit={frameFit(calibration.ability)} onNudge={(field, delta) => nudge('ability', field, delta)} />
        <NudgeGroup label="Map" fit={frameFit(calibration.minimap)} onNudge={(field, delta) => nudge('minimap', field, delta)} />
        <button type="button" onClick={handleResetCalibration} className="hud-nudge-btn" title="Reset alignment marks to default">
          Reset fit
        </button>
        <button
          type="button"
          className="hud-btn"
          title="Re-read HUD/Minimap scales from League game.cfg"
          onClick={() => void window.electronAPI?.syncLeagueScales?.()}
        >
          Sync LoL
        </button>
        <span className="px-1 text-[11px] tracking-wider text-zinc-300">
          {gameClient ? 'Game' : 'Display'} {gameGeo.gameViewW}×{gameGeo.gameViewH} logical px · Config {gameGeo.refW}×{gameGeo.refH}
          {frames.hudLimited && ' · HUD reduced to clear the map'}
          {frames.mapLimited && ' · Map reduced to fit the viewport'}
        </span>
      </div>
      )}

      {!compactPanel && !collapsed && (
        <>
          <OverlayStickers stickers={slotStickers} geo={paintGeo} />
          {!specialMode && <>
          {showSumsRail && (
          <div
            className="hud-overlay-scale hud-overlay-scale--left"
            style={{ ...layoutStyle(layoutElement(hudLayout, 'sums') || { x: 0.018, y: 0.078, scale: 1, opacity: 1, anchor: 'tl' }, paintGeo), ...RAIL_PANEL_SIZE }}
          >
            <div className="hud-rail-stack" data-hud-rail="sums">
              <section className="hud-rail-card" data-hud-section="summoners">
                <HudSkinOrnaments skin={activeHudSkin} ornaments={hudSkin.hudSkinOrnaments} />
                <h3 className="hud-rail-label">
                  <span className="hud-rail-label-text">Summoners</span>
                  <span className="hud-rail-label-meta">
                    <OverlayClockLabel />
                  </span>
                </h3>
                <div className="hud-rail-body">
                  <SummonerTimers lanes={state.enemyBotSummoners || []} compact />
                </div>
              </section>
              {showRespawns && (
                <section className="hud-rail-card" data-hud-section="respawns">
                  <HudSkinOrnaments skin={activeHudSkin} ornaments={hudSkin.hudSkinOrnaments} />
                  <h3 className="hud-rail-label">
                    <span className="hud-rail-label-text">Respawns</span>
                  </h3>
                  <div className="hud-rail-body">
                    <EnemyRespawns enemies={state.enemies} timestamp={state.timestamp} />
                  </div>
                </section>
              )}
              <p className="hud-rail-hint">{hotkeyHint}</p>
            </div>
          </div>
          )}

          {showGank && slotHasModule('gank') && (
            <GankRailPanel status={gankStatus} style={gankStyle} />
          )}

          {(showVision || showObjectives) && slotHasModule('vision') && (
            <div
              ref={visionStackRef}
              className="hud-overlay-scale hud-overlay-scale--right flex flex-col gap-1.5 min-w-0"
              style={visionStackStyle}
            >
              {showVision && <VisionRailPanel status={wardStatus} />}
              {showObjectives && (
                <OverlayChromePanel className="ov-panel--short">
                  <div className="relative z-10 px-2 py-1.5 text-[11px] space-y-0.5">
                    {objectiveTimers?.dragon ? <div>Dragon {objectiveTimers.dragon.inSec}s</div> : null}
                    {objectiveTimers?.baron ? <div>Baron {objectiveTimers.baron.inSec}s</div> : null}
                    {objectiveTimers?.herald ? <div>Herald {objectiveTimers.herald.inSec}s</div> : null}
                  </div>
                </OverlayChromePanel>
              )}
            </div>
          )}

          {showAction && slotHasModule('action') && (
            <ActionRailPanel line={actionLine} style={actionStyle} />
          )}

          {showBuy && slotHasModule('buy') && !showMayhem && (
            <BuyRailPanel row={buyRow} style={buyStyle} />
          )}

          {showMayhem && (
          <div
            className="hud-overlay-scale hud-overlay-scale--right z-30"
            style={{
              ...layoutStyle(mayhemLayoutPos, paintGeo),
              width: 'min(380px, 92vw)',
              maxWidth: 'calc(100vw - 24px)',
            }}
          >
            <OverlayChromePanel>
              <div className="relative z-10 px-2 py-1.5">
                <OverlayMayhemPanel
                  pickHint={variant}
                  championName={mayhemChampion?.name || state.localPlayer?.championName || 'You'}
                  ranked={mayhemCards}
                  owned={mayhemOwned}
                  mode="roll"
                  verification={state.mayhemVerification}
                  ocrHint={state.mayhemOcrHint}
                />
              </div>
            </OverlayChromePanel>
            {/* The items rail stacks under the augment panel instead of sitting
                at its own anchor, where the taller panel covered it. */}
            {showBuy && slotHasModule('buy') && (
              <BuyRailPanel row={buyRow} style={STACKED_BUY_STYLE} stacked />
            )}
          </div>
          )}

          {showRightRail && !profileMatchesLocal && slotHasModule('gank') && (
            <SwitchProfileRailPanel
              profile={profile}
              liveChampionName={state.localPlayer?.championName}
              version={appVersion}
              onCollapse={handleCollapse}
            />
          )}
          </>}
        </>
      )}

      {!compactPanel && collapsed && (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="hud-overlay-scale hud-overlay-scale--right absolute top-14 right-3 hud-overlay-panel !px-2 !py-1 hud-btn"
          title="Expand dual rails"
        >
          One Trick +
        </button>
      )}

      {compactPanel && (
      <div className="hud-overlay-scale hud-overlay-scale--right absolute inset-1.5">
        <OverlayChromePanel className="h-full">
          <div
            className="hud-chrome-header !py-1 !px-2"
            style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <ChampionIcon
                championId={profile.championId}
                championName={state.localPlayer?.championName}
                size={16}
                className="hud-champ-icon shrink-0"
              />
              <div className="min-w-0">
                <div className="hud-chrome-title truncate min-w-0 text-[11px]">One Trick{appVersion ? ` v${appVersion}` : ''}</div>
                <div className="hud-chrome-meta !text-[11px]">
                  {profile.shortLabel}
                  <OverlayClockMeta />
                </div>
              </div>
            </div>
            <div
              className="flex gap-0.5 justify-end shrink-0"
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            >
              <button type="button" onClick={() => handleAlignMode(true)} className="hud-btn" title="Align HUD">
                Align
              </button>
              <button type="button" onClick={handleToggleClicks} className="hud-btn" title="Lock">
                Lock
              </button>
              <button type="button" onClick={handleHide} className="hud-btn" title="Hide">
                Hide
              </button>
              <button type="button" onClick={() => setCollapsed((c) => !c)} className="hud-btn">
                {collapsed ? '+' : '–'}
              </button>
            </div>
          </div>

          {!collapsed && !specialMode && (
            <div className="relative z-10 px-2 py-1.5 space-y-1 min-w-0">
              {!profileMatchesLocal ? (
                <div className="hud-chrome-cue hud-chrome-cue--warn !text-[12px] !py-1">
                  Switch profile → {state.localPlayer?.championName || '?'}
                </div>
              ) : null}
              {showMayhem ? (
                <OverlayMayhemPanel
                  pickHint={variant}
                  championName={mayhemChampion?.name || state.localPlayer?.championName || 'You'}
                  ranked={mayhemCards}
                  owned={mayhemOwned}
                  mode="roll"
                  verification={state.mayhemVerification}
                  ocrHint={state.mayhemOcrHint}
                />
              ) : null}
              {!inAram && showGank ? <GankSquare threat={gankStatus} compact /> : null}
              {showVision ? <WardIndicator status={wardStatus} compact /> : null}
              {!inAram ? actionLine : null}
              {showSums ? <SummonerTimers lanes={state.enemyBotSummoners || []} compact /> : null}
              {showSums ? <EnemyRespawns enemies={state.enemies} timestamp={state.timestamp} /> : null}
              {buyRow}
            </div>
          )}
        </OverlayChromePanel>
      </div>
      )}
      </div>
      </div>
    </HudSkinChromeProvider>
  );
};
