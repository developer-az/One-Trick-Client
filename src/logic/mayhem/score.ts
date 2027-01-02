import type { Champion } from '../pykeLogic';
import { isLiveMayhemAugment } from './bundleSanitize';
import { augmentTagLabel, championAffinityTags, effectiveAugmentTags } from './synergy';
import type { MayhemAugment, MayhemBundle, MayhemRarity } from './types';

/** Versioned, editor-authored kit-fit table. Never inferred from pick rates. */
export const KIT_FIT_VERSION = '2027-01-02.v1';

export const DEFAULT_SCORE_WEIGHTS = { observed: 0.55, fit: 0.45 } as const;
/** Product policy floor (% of champion games); not a significance test. */
export const SUPPORT_FLOOR = 0.5;
/** Raw lift is capped through log2(lift)/2: 2x = 0.5, >=4x = 1. */
export const LIFT_CAP = 4;

export interface MayhemScoreWeights {
  observed: number;
  fit: number;
}

/** Optional champion-specific observation. Not bundled without a confirmed license. */
export interface MayhemChampionObservation {
  championId: string;
  augmentId: string;
  /** % of this champion's games; null/absent means no champion data. */
  pickRate: number | null;
  tier?: string | null;
  overallTier?: string | null;
  rarity?: MayhemRarity;
  /** Optional precomputed within-rarity uptake percentile; else derived from the rows given. */
  withinRarityPercentile?: number;
  noDataOnThisChampion?: boolean;
}

export interface MayhemScoreOptions {
  observations?: MayhemChampionObservation[];
  weights?: Partial<MayhemScoreWeights>;
  supportFloor?: number;
}

export type MayhemScoreState = 'observed' | 'low-support' | 'tier-null' | 'noDataOnThisChampion';

export interface MayhemAugmentScore {
  augmentId: string;
  name: string;
  rarity: MayhemRarity;
  /** Global augment pick rate G from CC BY /data/v1. */
  globalPickRate: number;
  /** Per-player-game baseline b = G / 10. */
  baseline: number;
  /** Champion-specific pick rate p, or null when unavailable. */
  championPickRate: number | null;
  /** Raw selection lift p / b, or null. */
  lift: number | null;
  /** Within-champion/rarity uptake percentile U in [0,1], or null. */
  withinRarityPercentile: number | null;
  /** Capped log-lift score Ls in [0,1]. */
  liftScore: number | null;
  /** Observed uptake component O = 100 * (0.5*U + 0.5*Ls). */
  observedScore: number | null;
  /** Support weight s in [0,1]. */
  supportWeight: number;
  /** Curated kit fit F in [0,100]. */
  fit: number;
  fitRationale: string;
  antiSynergies: string[];
  fitTableVersion: string;
  /** Bounded final Score in [0,100]. */
  score: number;
  rawScore: number;
  state: MayhemScoreState;
  fitOnly: boolean;
  lowSupport: boolean;
  fragileLift: boolean;
  /** Unranked live augment (no global uptake row / rank 999). */
  unrankedLive: boolean;
  noGlobalData: boolean;
}

interface CuratedFit {
  fit: number;
  rationale: string;
  antiSynergies: string[];
}

const clipped = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/** Worked champion rows from src-stats scoring_demo.csv; values are editor-curated, not measured outcomes. */
const CURATED_FIT: Record<string, Record<string, CuratedFit>> = {
  ashe: {
    ultimate_recursion: {
      fit: 85,
      rationale: '50 ultimate haste lets Crystal Arrow come up more often for long-range engage.',
      antiSynergies: ['Diminishing returns if the team cannot follow up on arrows.'],
    },
    shrink_engine: {
      fit: 65,
      rationale: 'Takedown haste fits a long-range utility marksman, but ability haste is secondary to attack damage.',
      antiSynergies: ['Low raw damage for a six-item carry build.'],
    },
    deft: {
      fit: 88,
      rationale: 'Attack speed directly supports Ashe’s sustained auto-attack damage and Q uptime.',
      antiSynergies: ['Needs critical-strike items to convert the extra attacks.'],
    },
    zealot: {
      fit: 82,
      rationale: 'Critical-strike scaling matches a marksman auto-attack build.',
      antiSynergies: ['Wasted if the build pivots to caster/ability-power items.'],
    },
    spell_split: {
      fit: 45,
      rationale: 'Extra spellcast is situational on a low-frequency utility caster kit.',
      antiSynergies: ['Long ultimate cooldown and low AP ratios limit value.'],
    },
    flow_of_spirit: {
      fit: 80,
      rationale: 'Movement speed helps a short-range, immobile marksman kite and reposition.',
      antiSynergies: ['No direct damage increase; lower value when already protected.'],
    },
    archmage: {
      fit: 25,
      rationale: 'AP caster refund is fringe on a physical marksman kit.',
      antiSynergies: ['Ashe builds attack damage and attack speed, not ability power.'],
    },
    purist___caster: {
      fit: 30,
      rationale: 'Caster-focused conversion conflicts with a marksman auto-attack plan.',
      antiSynergies: ['Gives up the attack-speed/crit direction Ashe naturally wants.'],
    },
    eureka: {
      fit: 25,
      rationale: 'Haste from ability power is a weak fit despite healthy global uptake.',
      antiSynergies: ['Needs AP items that Ashe does not buy.'],
    },
    jeweled_gauntlet: {
      fit: 30,
      rationale: 'Conditional spell critical strike needs AP and crit investment Ashe cannot efficiently combine.',
      antiSynergies: ['Crit without AP scaling and AP without crit scaling.'],
    },
  },
  brand: {
    infernal_conduit: {
      fit: 98,
      rationale: 'Stacking burn and spell-spam damage is a direct match for Brand’s DoT kit.',
      antiSynergies: ['Low value in short fights where the burn cannot stack.'],
    },
    tripleshot: {
      fit: 85,
      rationale: 'Extra targets on abilities fits Brand’s broad AoE damage pattern.',
      antiSynergies: ['Single-target duels get less from extra projectiles.'],
    },
    phenomenal_evil: {
      fit: 92,
      rationale: 'Stacking ability-power growth rewards repeated spell hits from Brand’s multi-spell rotation.',
      antiSynergies: ['Needs time and spell connects to ramp.'],
    },
    warlock_juicebox: {
      fit: 82,
      rationale: 'Spell-focused stats and sustain suit a battle-mage DoT playstyle.',
      antiSynergies: ['Does not fix Brand’s short range or lack of mobility.'],
    },
    magic_missile: {
      fit: 88,
      rationale: 'Extra spell hits fit repeated ability casts and DoT pressure.',
      antiSynergies: ['Less reliable when abilities are dodged at range.'],
    },
    ice_cold: {
      fit: 70,
      rationale: 'Needs slows to shine; Rylai’s Crystal Scepter is common in Brand’s observed items.',
      antiSynergies: ['Weak without a slow item; item-context dependent.'],
    },
    eureka: {
      fit: 70,
      rationale: 'Ability-power scaling into haste supports frequent spell rotations.',
      antiSynergies: ['Haste has diminishing value past a comfortable cooldown.'],
    },
    shrink_engine: {
      fit: 60,
      rationale: 'Takedown haste helps reset pressure in multi-kill fights.',
      antiSynergies: ['Brand has no dashes or escapes to leverage extra casts defensively.'],
    },
    archmage: {
      fit: 70,
      rationale: 'AP caster refund rewards repeated spell casts.',
      antiSynergies: ['Overlaps with mana/ability-haste item stats.'],
    },
    jeweled_gauntlet: {
      fit: 55,
      rationale: 'Spell critical strikes can work with AP crit items, but it is build-dependent.',
      antiSynergies: ['Requires dedicated crit-AP itemization Brand does not default to.'],
    },
  },
  tahmkench: {
    tank_engine: {
      fit: 98,
      rationale: 'Infinite maximum health and size on takedowns directly reward a tank’s durability.',
      antiSynergies: ['Needs takedowns; slower to stack when behind.'],
    },
    goliath: {
      fit: 95,
      rationale: 'Bonus health plus adaptive force scales with Tahm Kench’s health-stacking tank kit.',
      antiSynergies: ['Percentage-health enemies blunt pure health stacking.'],
    },
    heavy_hitter: {
      fit: 88,
      rationale: 'Basic-attack damage as a share of maximum health turns Tahm’s health pool into damage.',
      antiSynergies: ['Less effective if enemies kite out of melee range.'],
    },
    lich_brain: {
      fit: 88,
      rationale: 'Ability haste and health-oriented utility fit a short-range spell-spamming tank.',
      antiSynergies: ['No armor or magic resistance in the effect itself.'],
    },
    celestial_body: {
      fit: 90,
      rationale: 'Permanent health growth is a direct tank scaling match.',
      antiSynergies: ['Slow to pay off in very short games.'],
    },
    ethereal_weapon: {
      fit: 78,
      rationale: 'On-hit/stat conversion can supplement melee trades, though it is secondary to tank stats.',
      antiSynergies: ['Diverts value away from pure durability.'],
    },
    mad_scientist: {
      fit: 85,
      rationale: 'Repeated spell hits and melee skirmishing give good uptime for stacking effects.',
      antiSynergies: ['Can be interrupted by crowd control.'],
    },
    back_to_basics: {
      fit: 65,
      rationale: 'Stat-focused durability can be fine on a tank, but the restriction costs augment flexibility.',
      antiSynergies: ['Gives up other augment effects; questionable in long games.'],
    },
    jeweled_gauntlet: {
      fit: 20,
      rationale: 'Crit-AP conversion is a mismatch with Tahm Kench’s tank scaling.',
      antiSynergies: ['Tahm builds durability, not crit or AP carry items.'],
    },
    archmage: {
      fit: 12,
      rationale: 'AP caster refund provides little to a tank kit.',
      antiSynergies: ['Low AP ratios and no standard AP item path.'],
    },
  },
  yasuo: {
    upgrade_infinity_edge: {
      fit: 98,
      rationale: 'Upgrades Yasuo’s core critical-strike item, directly boosting his primary damage.',
      antiSynergies: ['Needs Infinity Edge purchased; item-dependent upgrade.'],
    },
    soul_siphon: {
      fit: 95,
      rationale: 'Critical-strike healing plus crit chance directly supports Yasuo’s crit-scaled melee kit.',
      antiSynergies: ['Reduced value if the build skips crit items.'],
    },
    mystic_punch: {
      fit: 88,
      rationale: 'On-hit cooldown reduction rewards Yasuo’s attack-speed melee pattern.',
      antiSynergies: ['Needs consistent basic-attack uptime in range.'],
    },
    still_here: {
      fit: 88,
      rationale: 'Durability and sustain let a short-range melee carry stay in fights longer.',
      antiSynergies: ['Defensive value drops when Yasuo is focused out before attacking.'],
    },
    the_boom_and_the_bass: {
      fit: 85,
      rationale: 'Attack speed and rotational damage suit Yasuo’s skirmish-heavy melee style.',
      antiSynergies: ['Can leave him vulnerable during forced animations.'],
    },
    critical_rhythm: {
      fit: 90,
      rationale: 'Critical-strike payoff matches his doubled crit chance and melee crit pattern.',
      antiSynergies: ['Requires committing to crit itemization.'],
    },
    tank_it_or_leave_it: {
      fit: 75,
      rationale: 'Fighter durability helps Yasuo survive dives, though it is secondary to crit/attack speed.',
      antiSynergies: ['Defensive stats do not fix being kited.'],
    },
    deft: {
      fit: 90,
      rationale: 'Attack speed is core to Yasuo’s Q cooldown and DPS uptime.',
      antiSynergies: ['Must stay in melee range to use the speed.'],
    },
    outlaws_grit: {
      fit: 88,
      rationale: 'Duelist sustain and grit fit Yasuo’s extended melee skirmishes.',
      antiSynergies: ['Weak when focused by burst before he can heal.'],
    },
    goliath: {
      fit: 55,
      rationale: 'Health and adaptive force are usable on a fighter, but less focused than crit/attack speed.',
      antiSynergies: ['Delays Yasuo’s damage spikes.'],
    },
    jeweled_gauntlet: {
      fit: 45,
      rationale: 'Spell crit is fringe because Yasuo already crits on basic attacks and builds AD.',
      antiSynergies: ['Requires AP crit items that conflict with his normal build.'],
    },
    shrink_engine: {
      fit: 30,
      rationale: 'Takedown haste is much less valuable than attack speed and crit for Yasuo.',
      antiSynergies: ['Does not improve his core Q or auto-attack DPS.'],
    },
  },
  sona: {
    enchanting_butterflies: {
      fit: 98,
      rationale: 'Heal/shield enchanter signature directly amplifies Sona’s auras and sustain.',
      antiSynergies: ['Outgoing healing reductions blunt raw healing checks.'],
    },
    first_aid_kit: {
      fit: 96,
      rationale: 'Stronger heals and shields complement Sona’s team-wide sustain aura.',
      antiSynergies: ['Low value if allies are burst before heals land.'],
    },
    sonata: {
      fit: 95,
      rationale: 'Automatically alternates Sona’s heals and haste, matching her enchanter rhythm.',
      antiSynergies: ['No effect if the team is out of range of auras.'],
    },
    spirit_bomb: {
      fit: 92,
      rationale: 'Support-oriented damage/utility adds to Sona’s frequent ability casts.',
      antiSynergies: ['Sona remains fragile if caught out of position.'],
    },
    sonic_boom: {
      fit: 90,
      rationale: 'Ability/aura effectiveness fits Sona’s short-cooldown teamfighting pattern.',
      antiSynergies: ['Less valuable while retreating from range.'],
    },
    protein_shake: {
      fit: 88,
      rationale: 'Durability and sustain help a low-health enchanter survive dives.',
      antiSynergies: ['Delays enchanter item spikes.'],
    },
    empowered_by_the_faithful: {
      fit: 90,
      rationale: 'Support empowerment rewards Sona’s frequent ally-targeted auras and heals.',
      antiSynergies: ['Requires nearby allies to receive value.'],
    },
    all_for_you: {
      fit: 94,
      rationale: 'Team-focused healing/shield support is the core of Sona’s enchanter identity.',
      antiSynergies: ['Selfish or split-push situations reduce value.'],
    },
    mercys_strike: {
      fit: 45,
      rationale: 'Huge uplift is on a low global base, but the effect is a generic next-attack modifier.',
      antiSynergies: ['Sona rarely wants to attack in melee; heal/shield scaling is better.'],
    },
    shrink_engine: {
      fit: 65,
      rationale: 'Takedown haste helps repeat heals/shields in extended fights.',
      antiSynergies: ['Requires takedowns and lands off Sona’s enchanter scaling.'],
    },
    purist___caster: {
      fit: 60,
      rationale: 'Caster-focused stats suit frequent spells, but it is less direct than heal/shield power.',
      antiSynergies: ['May push away from the enchanter build.'],
    },
    archmage: {
      fit: 65,
      rationale: 'AP caster refund supports frequent spell casts.',
      antiSynergies: ['Sona’s primary payoff is heal/shield power, not raw AP.'],
    },
    jeweled_gauntlet: {
      fit: 20,
      rationale: 'Crit-AP conversion conflicts with Sona’s enchanter role.',
      antiSynergies: ['Wastes gold on crit items she does not want.'],
    },
  },
};

function fallbackFit(champion: Champion, augment: MayhemAugment): CuratedFit {
  const tags = effectiveAugmentTags(augment);
  const affinity = new Set(championAffinityTags(champion));
  if (affinity.size === 0) {
    return {
      fit: 50,
      rationale: 'Neutral fit: no curated rule for this champion/augment pair.',
      antiSynergies: ['Depends on build and team context.'],
    };
  }
  const hasAd = tags.includes('ad');
  const hasAp = tags.includes('ap');
  if (hasAd && !affinity.has('ad')) {
    return {
      fit: 22,
      rationale: 'AD-scaling augment does not match this kit’s primary scaling.',
      antiSynergies: ['AP-focused champions get little from attack damage.'],
    };
  }
  if (hasAp && !affinity.has('ap')) {
    return {
      fit: 30,
      rationale: 'AP caster payoff is fringe on a non-AP kit.',
      antiSynergies: ['Low value without ability-power ratios or purchases.'],
    };
  }
  const hits = tags.filter((t) => affinity.has(t));
  if (hits.length > 0) {
    return {
      fit: Math.min(92, 68 + 12 * hits.length),
      rationale: `Matches champion affinities: ${hits.map(augmentTagLabel).join(', ')}.`,
      antiSynergies: [
        hits.some((t) => t === 'crit' || t === 'attack_speed')
          ? 'Needs crit/attack-speed item investment to pay off.'
          : 'Situational: depends on build and team context.',
      ],
    };
  }
  if (tags.length > 0) {
    return {
      fit: 55,
      rationale: 'Generic effect with no strong curated kit match; treat as situational.',
      antiSynergies: ['No specific kit hook in the curated table.'],
    };
  }
  return {
    fit: 50,
    rationale: 'Neutral fit: no specific hook in the curated table; treat as situational.',
    antiSynergies: ['May depend on items, team composition, or player preference.'],
  };
}

export function editorialFit(champion: Champion, augment: MayhemAugment) {
  return CURATED_FIT[idKey(champion.id)]?.[augment.id];
}

export function kitFitFor(
  champion: Champion,
  augment: MayhemAugment
): CuratedFit & { version: string } {
  const curated = editorialFit(champion, augment);
  const entry = curated ?? fallbackFit(champion, augment);
  return {
    fit: clipped(Math.round(entry.fit), 0, 100),
    rationale: entry.rationale,
    antiSynergies: entry.antiSynergies,
    version: KIT_FIT_VERSION,
  };
}

const idKey = (id: string | undefined | null): string =>
  String(id ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const normalizeId = (id: string | undefined | null): string => idKey(id);

const tierMissing = (obs: MayhemChampionObservation): boolean => {
  if (obs.tier === null || obs.tier === undefined || String(obs.tier).trim() === '') return true;
  if ('overallTier' in obs && (obs.overallTier === null || String(obs.overallTier).trim() === '')) {
    return true;
  }
  return false;
};

function buildPercentileLookup(
  observations: MayhemChampionObservation[],
  augmentMap: Map<string, MayhemAugment>
): Map<string, number> {
  const groups = new Map<string, Array<{ augmentId: string; pickRate: number }>>();
  const unique = new Map<string, MayhemChampionObservation>();
  for (const obs of observations) {
    if (!obs || obs.noDataOnThisChampion) continue;
    if (obs.pickRate == null || !Number.isFinite(obs.pickRate) || obs.pickRate < 0) continue;
    const key = `${normalizeId(obs.championId)}:${obs.augmentId}`;
    unique.set(key, obs);
  }
  for (const obs of unique.values()) {
    const rarity = obs.rarity ?? augmentMap.get(obs.augmentId)?.rarity;
    if (!rarity) continue;
    const groupKey = `${normalizeId(obs.championId)}:${rarity}`;
    const list = groups.get(groupKey) ?? [];
    list.push({ augmentId: obs.augmentId, pickRate: obs.pickRate as number });
    groups.set(groupKey, list);
  }
  const out = new Map<string, number>();
  for (const [groupKey, rows] of groups) {
    const championKey = groupKey.split(':')[0];
    rows.sort((a, b) => a.pickRate - b.pickRate || a.augmentId.localeCompare(b.augmentId));
    rows.forEach((row, index) => {
      // (k_asc - 0.5) / n matches src-stats U_returned when n=30 per rarity.
      out.set(`${championKey}:${row.augmentId}`, (index + 0.5) / rows.length);
    });
  }
  return out;
}

export function scoreMayhemAugments(
  champion: Champion,
  bundle: MayhemBundle,
  options: MayhemScoreOptions = {}
): MayhemAugmentScore[] {
  const observations = options.observations ?? [];
  const weights: MayhemScoreWeights = {
    observed:
      Number.isFinite(options.weights?.observed) && (options.weights?.observed as number) >= 0
        ? (options.weights?.observed as number)
        : DEFAULT_SCORE_WEIGHTS.observed,
    fit:
      Number.isFinite(options.weights?.fit) && (options.weights?.fit as number) >= 0
        ? (options.weights?.fit as number)
        : DEFAULT_SCORE_WEIGHTS.fit,
  };
  if (weights.observed + weights.fit <= 0) {
    weights.observed = DEFAULT_SCORE_WEIGHTS.observed;
    weights.fit = DEFAULT_SCORE_WEIGHTS.fit;
  }
  const supportFloor =
    Number.isFinite(options.supportFloor) && (options.supportFloor as number) > 0
      ? (options.supportFloor as number)
      : SUPPORT_FLOOR;

  const augmentMap = new Map(bundle.augments.map((a) => [a.id, a]));
  const championKey = normalizeId(champion.id);
  const obsByAugment = new Map<string, MayhemChampionObservation>();
  for (const obs of observations) {
    if (normalizeId(obs.championId) !== championKey) continue;
    obsByAugment.set(obs.augmentId, obs);
  }
  const percentiles = buildPercentileLookup(observations, augmentMap);

  return bundle.augments
    .filter(isLiveMayhemAugment)
    .map((aug) => {
      const fit = kitFitFor(champion, aug);
      const globalPickRate = Number.isFinite(aug.pickRate) ? aug.pickRate : 0;
      const baseline = globalPickRate / 10;
      const unrankedLive = aug.pickRateRank >= 999 || globalPickRate <= 0;
      const noGlobalData = globalPickRate <= 0 || baseline <= 0;
      const obs = obsByAugment.get(aug.id);
      const missingChampionData =
        !obs || obs.noDataOnThisChampion === true || obs.pickRate == null || !Number.isFinite(obs.pickRate);
      const fragileBase = baseline > 0 && baseline < 1;

      if (missingChampionData) {
        return {
          augmentId: aug.id,
          name: aug.name,
          rarity: aug.rarity,
          globalPickRate,
          baseline,
          championPickRate: null,
          lift: null,
          withinRarityPercentile: null,
          liftScore: null,
          observedScore: null,
          supportWeight: 0,
          fit: fit.fit,
          fitRationale: fit.rationale,
          antiSynergies: fit.antiSynergies,
          fitTableVersion: fit.version,
          score: fit.fit,
          rawScore: fit.fit,
          state: 'noDataOnThisChampion' as const,
          fitOnly: true,
          lowSupport: false,
          fragileLift: false,
          unrankedLive,
          noGlobalData,
        };
      }

      const p = Math.max(0, obs.pickRate as number);
      const tierNull = tierMissing(obs);
      const lift = !noGlobalData ? p / baseline : null;
      const liftScore =
        lift != null && lift > 0 ? clipped(Math.log2(lift) / 2, 0, 1) : 0;
      const explicitPercentile =
        obs.withinRarityPercentile != null && Number.isFinite(obs.withinRarityPercentile)
          ? clipped(obs.withinRarityPercentile, 0, 1)
          : null;
      const computedPercentile =
        explicitPercentile ??
        percentiles.get(`${championKey}:${aug.id}`) ??
        (p > 0 ? 0 : 0);
      const withinRarityPercentile = clipped(computedPercentile, 0, 1);
      const supportWeight = tierNull ? 0 : clipped(p / supportFloor, 0, 1);
      const observedScore = 100 * (0.5 * withinRarityPercentile + 0.5 * liftScore);
      const rawScore =
        supportWeight <= 0
          ? fit.fit
          : (weights.observed * supportWeight * observedScore + weights.fit * fit.fit) /
            (weights.observed * supportWeight + weights.fit);
      const score = clipped(Math.round(rawScore * 10) / 10, 0, 100);
      const state: MayhemScoreState = tierNull
        ? 'tier-null'
        : supportWeight <= 0
          ? 'low-support'
          : p < supportFloor
            ? 'low-support'
            : 'observed';
      const fitOnly = tierNull || supportWeight <= 0;
      return {
        augmentId: aug.id,
        name: aug.name,
        rarity: aug.rarity,
        globalPickRate,
        baseline,
        championPickRate: p,
        lift,
        withinRarityPercentile,
        liftScore,
        observedScore,
        supportWeight,
        fit: fit.fit,
        fitRationale: fit.rationale,
        antiSynergies: fit.antiSynergies,
        fitTableVersion: fit.version,
        score: fitOnly ? fit.fit : score,
        rawScore: fitOnly ? fit.fit : rawScore,
        state,
        fitOnly,
        lowSupport: p < supportFloor,
        fragileLift: Boolean(lift != null && (lift > LIFT_CAP || (fragileBase && lift >= 4))),
        unrankedLive,
        noGlobalData,
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.globalPickRate) - Number(a.globalPickRate) ||
        a.name.localeCompare(b.name)
    );
}
