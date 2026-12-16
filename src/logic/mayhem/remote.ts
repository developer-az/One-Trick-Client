import { sanitizeMayhemBundle } from './bundleSanitize';
import { normalizeName } from './match';
import { inferAugmentTags } from './synergy';
import type { MayhemAugment, MayhemBundle, MayhemRarity } from './types';

type AugRow = Record<string, unknown> & {
  augmentId?: string;
  slug?: string;
  name?: { en?: string };
  rarity?: string;
  pickRate?: number;
  pickRateRank?: number;
  retiredPatch?: string | null;
};

function rowToAugment(r: AugRow, legacy: boolean): MayhemAugment {
  const nameObj = r.name as { en?: string } | undefined;
  const name = nameObj?.en || String(r.augmentId);
  const id = String(r.augmentId);
  const slug = String(r.slug || id);
  return {
    id,
    slug,
    name,
    rarity: String(r.rarity || 'silver') as MayhemRarity,
    pickRate: legacy ? 0 : Number(r.pickRate) || 0,
    pickRateRank: legacy ? 9999 : Number(r.pickRateRank) || 999,
    tags: inferAugmentTags(id, slug, name),
    legacy: legacy || undefined,
  };
}

export function slimMayhemFromApi(
  augDoc: unknown,
  comboDoc: unknown,
  riotLists?: unknown,
  riotAugments?: unknown
): MayhemBundle {
  const augMeta = (augDoc as { meta?: { patch?: string; statsDate?: string } }).meta || {};
  const allRows = ((augDoc as { rows?: AugRow[] }).rows || []) as AugRow[];
  const comboRows =
    (comboDoc as { rows: Array<{ championId: string; augmentIds: string[]; types: string[] }> }).rows ||
    [];

  const referencedInCombos = new Set<string>();
  for (const row of comboRows) {
    for (const id of row.augmentIds || []) referencedInCombos.add(id);
  }

  const augments: MayhemAugment[] = [];
  const seen = new Set<string>();

  for (const r of allRows) {
    if (r.retiredPatch) continue;
    const aug = rowToAugment(r, false);
    if (seen.has(aug.id)) continue;
    seen.add(aug.id);
    augments.push(aug);
  }

  for (const r of allRows) {
    if (!r.retiredPatch) continue;
    const id = String(r.augmentId);
    if (seen.has(id) || !referencedInCombos.has(id)) continue;
    seen.add(id);
    augments.push(rowToAugment(r, true));
  }

  const raw: MayhemBundle = {
    meta: {
      patch: augMeta.patch || 'unknown',
      statsDate: augMeta.statsDate || '',
      attribution: 'Data: arammayhem.com',
      source: 'https://arammayhem.com/data/',
      syncedAt: new Date().toISOString(),
    },
    augments,
    combos: comboRows.map((r) => ({
      championId: r.championId,
      augmentIds: r.augmentIds,
      types: r.types || [],
    })),
  };

  // Before sanitizing: it drops combos that name an augment the bundle lacks.
  return sanitizeMayhemBundle(addKnownAugments(addRiotAugments(raw, riotLists, riotAugments)));
}

/**
 * Live augments that neither open data source listed when last checked, so a
 * card showing one would read as an unknown placeholder. Each entry names its
 * evidence. Added only when no augment of that name exists; rank 999 keeps it
 * readable but never recommended (no pick data).
 */
export const KNOWN_MISSING_AUGMENTS: ReadonlyArray<Pick<MayhemAugment, 'id' | 'slug' | 'name' | 'rarity'>> = [
  // arammayhem.com/augments/surge-field (Prismatic, tracked since 26.12) and the
  // 26.24 patch notes (reworked into a summoner-spell zone); absent from the
  // stats JSON and Riot's KIWI list in the 26.23 sync (2026-11-29).
  { id: 'surge_field', slug: 'surge-field', name: 'Surge Field', rarity: 'prismatic' },
];

export function addKnownAugments(bundle: MayhemBundle): MayhemBundle {
  const seen = new Set(bundle.augments.map((a) => augmentKey(a.name)));
  const ids = new Set(bundle.augments.map((a) => a.id));
  const added = KNOWN_MISSING_AUGMENTS.filter((a) => !seen.has(augmentKey(a.name)) && !ids.has(a.id)).map(
    (a): MayhemAugment => ({ ...a, pickRate: 0, pickRateRank: 999, tags: inferAugmentTags(a.id, a.slug, a.name) })
  );
  return added.length ? { ...bundle, augments: [...bundle.augments, ...added] } : bundle;
}

/** Riot's own data (CommunityDragon): which augments each mode can deal, and their names. */
export const RIOT_AUGMENT_LISTS_URL =
  'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/augment-lists.json';
export const RIOT_AUGMENTS_URL =
  'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/cherry-augments.json';
/** Both Mayhem pools; CHERRY is Arena. */
const RIOT_MAYHEM_MODES = new Set(['KIWI', 'KIWI_JADE']);
const RIOT_RARITY: Record<string, MayhemRarity> = { kSilver: 'silver', kGold: 'gold', kPrismatic: 'prismatic' };

/** "Quest: Steel Your Heart" and "Steel Your Heart" are one augment. */
const augmentKey = (name: string): string => normalizeName(name).replace(/^quest /, '');

/**
 * Add the augments Riot deals in Mayhem that the stats site does not list. They
 * carry no pick data (rank 999), so they can be read and named but not recommended.
 * A missing or reshaped Riot document adds nothing.
 */
export function addRiotAugments(bundle: MayhemBundle, listsDoc: unknown, augmentsDoc: unknown): MayhemBundle {
  if (!Array.isArray(listsDoc) || !Array.isArray(augmentsDoc)) return bundle;
  const wanted = new Set<string>();
  for (const list of listsDoc as Array<{ modeName?: string; augmentList?: unknown }>) {
    if (!RIOT_MAYHEM_MODES.has(String(list?.modeName)) || !Array.isArray(list.augmentList)) continue;
    for (const p of list.augmentList) wanted.add(String(p).split('/').pop()!.toLowerCase());
  }
  const seen = new Set(bundle.augments.map((a) => augmentKey(a.name)));
  const ids = new Set(bundle.augments.map((a) => a.id));
  const added: MayhemAugment[] = [];
  for (const row of augmentsDoc as Array<{ augmentNameId?: string; nameTRA?: string; rarity?: string }>) {
    const nameId = String(row?.augmentNameId ?? '').toLowerCase();
    const name = String(row?.nameTRA ?? '').trim();
    const rarity = RIOT_RARITY[String(row?.rarity)];
    const key = augmentKey(name);
    // Riot ships a blank and a "???" row: no readable title, nothing to match.
    if (!wanted.has(nameId) || !rarity || !key || seen.has(key)) continue;
    const plainId = key.replace(/ /g, '_');
    const id = ids.has(plainId) ? `riot_${nameId}` : plainId;
    seen.add(key);
    ids.add(id);
    const slug = id.replace(/_/g, '-');
    added.push({ id, slug, name, rarity, pickRate: 0, pickRateRank: 999, tags: inferAugmentTags(id, slug, name) });
  }
  return { ...bundle, augments: [...bundle.augments, ...added] };
}

/** Keep every augment this build ships, so an older cache or a failed Riot fetch never loses one. */
export function withShippedAugments<T extends { augments: Array<{ name: string; id: string }> }>(
  bundle: T,
  shipped: T | null
): T {
  if (!shipped) return bundle;
  const seen = new Set(bundle.augments.map((a) => augmentKey(a.name)));
  const ids = new Set(bundle.augments.map((a) => a.id));
  const missing = shipped.augments.filter((a) => !seen.has(augmentKey(a.name)) && !ids.has(a.id));
  return missing.length ? { ...bundle, augments: [...bundle.augments, ...missing] } : bundle;
}

/** Refresh the bundle at least this often, even when the patch is unchanged. */
export const MAYHEM_BUNDLE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type MayhemRefreshReason = 'missing-cache' | 'patch-mismatch' | 'stale' | 'fresh';

export interface MayhemRefreshDecision {
  refresh: boolean;
  reason: MayhemRefreshReason;
}

export interface MayhemBundleMetaLike {
  patch?: string;
  syncedAt?: string;
}

/**
 * The patch identity shared by the two naming schemes.
 *
 * arammayhem labels a patch by season-year (`26.22`) while Data Dragon / the
 * client version use the season counter (`16.23.1`); both advance their minor
 * in lock-step, so the minor is what identifies a patch across the two. A
 * patch without a dot is compared as-is.
 */
function patchKey(patch: string | undefined | null): string {
  const match = /(\d+)\.(\d+)/.exec(String(patch ?? ''));
  return match ? match[2] : String(patch ?? '').trim().toLowerCase();
}

/**
 * When the cached Mayhem data must be re-fetched.
 *
 * Follow the live patch: a cache from another patch is stale by definition
 * (new augments are exactly what a patch changes). The 24 h age keeps
 * pick-rate numbers moving even when the patch did not. No cache at all always
 * refreshes once.
 */
export function shouldRefreshMayhemBundle(input: {
  cached: MayhemBundleMetaLike | null;
  /** Current game patch, e.g. from the Data Dragon version list. */
  currentPatch: string | null;
  nowMs: number;
  maxAgeMs?: number;
}): MayhemRefreshDecision {
  const { cached, currentPatch, nowMs } = input;
  const maxAgeMs = input.maxAgeMs ?? MAYHEM_BUNDLE_MAX_AGE_MS;
  if (!cached) return { refresh: true, reason: 'missing-cache' };

  if (currentPatch) {
    if (patchKey(cached.patch) !== patchKey(currentPatch)) {
      return { refresh: true, reason: 'patch-mismatch' };
    }
  }

  const syncedAt = Date.parse(String(cached.syncedAt ?? ''));
  if (!Number.isFinite(syncedAt)) return { refresh: true, reason: 'stale' };
  if (nowMs - syncedAt > maxAgeMs) return { refresh: true, reason: 'stale' };
  return { refresh: false, reason: 'fresh' };
}

export interface MayhemRefreshRunResult<T> {
  decision: MayhemRefreshDecision;
  /** The data the app should run on: fresh when fetched, existing otherwise. */
  bundle: T | null;
  refreshed: boolean;
  /** Present only when a refresh was attempted and failed. */
  error?: string;
}

/**
 * Apply the freshness policy with an injected fetch, so the failure path is
 * provable without the network: a failed refresh is silent and keeps whatever
 * cached/bundled data the app already had.
 */
export async function refreshMayhemBundleIfStale<T>(input: {
  cached: MayhemBundleMetaLike | null;
  currentPatch: string | null;
  existing: T | null;
  nowMs: number;
  maxAgeMs?: number;
  fetchBundle: () => Promise<T>;
}): Promise<MayhemRefreshRunResult<T>> {
  const decision = shouldRefreshMayhemBundle(input);
  if (!decision.refresh) {
    return { decision, bundle: input.existing, refreshed: false };
  }
  try {
    const bundle = await input.fetchBundle();
    return { decision, bundle, refreshed: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { decision, bundle: input.existing, refreshed: false, error: message };
  }
}
