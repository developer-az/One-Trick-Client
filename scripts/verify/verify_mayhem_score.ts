import assert from 'node:assert/strict';
import bundle from '../../src/data/mayhem/bundle.json';
import buildBlocks from '../../src/data/mayhem/buildBlocks.json';
import {
  DEFAULT_SCORE_WEIGHTS,
  KIT_FIT_VERSION,
  scoreMayhemAugments,
  type MayhemChampionObservation,
} from '../../src/logic/mayhem/score';
import type { MayhemBundle } from '../../src/logic/mayhem/types';
import type { Champion } from '../../src/logic/pykeLogic';
import champions from '../../website/public/api/v1/champions.json';

const data = bundle as unknown as MayhemBundle;
const catalog = champions as Champion[];
const brand: Champion = catalog.find((c) => c.id === 'Brand')!;
const ashe: Champion = catalog.find((c) => c.id === 'Ashe')!;
const tahm: Champion = catalog.find((c) => c.id === 'TahmKench')!;
const yasuo: Champion = catalog.find((c) => c.id === 'Yasuo')!;
const sona: Champion = catalog.find((c) => c.id === 'Sona')!;

const augmentById = new Map(data.augments.map((a) => [a.id, a]));

// Worked examples from the src-stats scoring demo (patch 26.24, statsDate 2027-01-01).
const WORKED: Array<{
  champion: Champion;
  augmentId: string;
  p: number;
  G: number;
  tier: string | null;
  U: number;
  fit: number;
  expected: number;
}> = [
  { champion: ashe, augmentId: 'ultimate_recursion', p: 10.56, G: 41.13, tier: 'S', U: 0.9833, fit: 85, expected: 84.0 },
  { champion: ashe, augmentId: 'archmage', p: 9.1, G: 40.47, tier: 'S', U: 0.9833, fit: 25, expected: 54.4 },
  { champion: brand, augmentId: 'infernal_conduit', p: 19.2, G: 21.09, tier: 'S', U: 0.9833, fit: 98, expected: 98.6 },
  { champion: brand, augmentId: 'jeweled_gauntlet', p: 7.21, G: 60.44, tier: 'A', U: 0.8833, fit: 55, expected: 52.5 },
  { champion: tahm, augmentId: 'tank_engine', p: 23.0, G: 35.42, tier: 'S', U: 0.9833, fit: 98, expected: 98.6 },
  { champion: tahm, augmentId: 'archmage', p: 1.5, G: 40.47, tier: 'B', U: 0.4833, fit: 12, expected: 18.7 },
  { champion: yasuo, augmentId: 'upgrade_infinity_edge', p: 14.39, G: 31.55, tier: 'S', U: 0.8833, fit: 98, expected: 95.9 },
  { champion: yasuo, augmentId: 'shrink_engine', p: 1.38, G: 50.02, tier: 'B', U: 0.15, fit: 30, expected: 17.6 },
  { champion: sona, augmentId: 'enchanting_butterflies', p: 27.28, G: 8.74, tier: 'S', U: 0.9833, fit: 98, expected: 98.6 },
  { champion: sona, augmentId: 'mercys_strike', p: 12.57, G: 2.48, tier: 'S', U: 0.9167, fit: 45, expected: 73.0 },
  { champion: sona, augmentId: 'jeweled_gauntlet', p: 1.98, G: 60.44, tier: 'B', U: 0.55, fit: 20, expected: 24.1 },
];

function byId(champion: Champion, observations: MayhemChampionObservation[], weights?: { observed?: number; fit?: number }) {
  const rows = scoreMayhemAugments(champion, data, { observations, weights });
  return new Map(rows.map((row) => [row.augmentId, row]));
}

function expectedScore(p: number, G: number, U: number, F: number, weights = DEFAULT_SCORE_WEIGHTS) {
  const b = G / 10;
  const lift = p / b;
  const Ls = Math.max(0, Math.min(1, Math.log2(lift) / 2));
  const s = Math.min(1, p / 0.5);
  const O = 100 * (0.5 * U + 0.5 * Ls);
  const raw = (weights.observed * s * O + weights.fit * F) / (weights.observed * s + weights.fit);
  return { b, lift, Ls, s, O, raw };
}

// 1. Formula, bounds, and worked scores match src-stats.
for (const item of WORKED) {
  const obs: MayhemChampionObservation[] = [
    {
      championId: item.champion.id,
      augmentId: item.augmentId,
      pickRate: item.p,
      tier: item.tier,
      withinRarityPercentile: item.U,
    },
  ];
  const row = byId(item.champion, obs).get(item.augmentId)!;
  assert.ok(row, `${item.champion.id}/${item.augmentId} scored`);
  assert.equal(row.score >= 0 && row.score <= 100, true, 'score bounded');
  assert.ok(Math.abs(row.score - item.expected) <= 0.051, `${item.champion.id}/${item.augmentId} score ${row.score} ≈ ${item.expected}`);
  assert.equal(row.fit, item.fit, `${item.champion.id}/${item.augmentId} fit table`);
  const aug = augmentById.get(item.augmentId)!;
  assert.ok(Math.abs(aug.pickRate - item.G) < 1e-9, `bundle G ${aug.pickRate} = ${item.G}`);
  const expected = expectedScore(item.p, item.G, item.U, item.fit);
  assert.ok(Math.abs(row.lift! - expected.lift) < 1e-9, 'lift formula');
  assert.ok(Math.abs(row.liftScore! - expected.Ls) < 1e-9, 'Ls formula');
  assert.ok(Math.abs(row.observedScore! - expected.O) < 1e-6, 'O formula');
  assert.ok(Math.abs(row.rawScore - expected.raw) < 1e-6, 'raw score formula');
}

// 2. Weight sensitivity cases: 0.7/0.3, 0.55/0.45, 0.35/0.65 all use the same formula.
const brandObs: MayhemChampionObservation[] = [
  { championId: 'Brand', augmentId: 'infernal_conduit', pickRate: 19.2, tier: 'S', withinRarityPercentile: 0.9833 },
  { championId: 'Brand', augmentId: 'jeweled_gauntlet', pickRate: 7.21, tier: 'A', withinRarityPercentile: 0.8833 },
  { championId: 'Brand', augmentId: 'ice_cold', pickRate: 0.2, tier: 'C', withinRarityPercentile: 0.5 },
  { championId: 'Brand', augmentId: 'overextender', pickRate: 0.07, tier: null, withinRarityPercentile: 0.05 },
];
for (const weights of [
  { observed: 0.7, fit: 0.3 },
  { observed: 0.55, fit: 0.45 },
  { observed: 0.35, fit: 0.65 },
]) {
  const rows = scoreMayhemAugments(brand, data, { observations: brandObs, weights });
  for (const obs of brandObs) {
    const row = rows.find((r) => r.augmentId === obs.augmentId)!;
    const aug = augmentById.get(obs.augmentId)!;
    if (obs.tier == null) continue;
    const expected = expectedScore(obs.pickRate!, aug.pickRate, obs.withinRarityPercentile!, row.fit, weights);
    assert.ok(Math.abs(row.rawScore - expected.raw) < 1e-6, 'sensitivity raw score');
    assert.ok(Math.abs(row.score - Math.round(expected.raw * 10) / 10) <= 0.051, 'sensitivity rounded score');
  }
  assert.ok(rows[0].score >= 0 && rows[0].score <= 100, 'sensitivity bounded');
}

// Sensitivity ordering: fit-heavy and observed-heavy weights can flip two rows, matching the formula.
const sensObs: MayhemChampionObservation[] = [
  { championId: 'Brand', augmentId: 'infernal_conduit', pickRate: 0.5, tier: 'S', withinRarityPercentile: 0.1 },
  { championId: 'Brand', augmentId: 'jeweled_gauntlet', pickRate: 30, tier: 'S', withinRarityPercentile: 0.5 },
];
const fitHeavy = byId(brand, sensObs, { observed: 0.35, fit: 0.65 });
const obsHeavy = byId(brand, sensObs, { observed: 0.7, fit: 0.3 });
const fitRow = fitHeavy.get('infernal_conduit')!;
const obsRow = fitHeavy.get('jeweled_gauntlet')!;
const fitRowExp = expectedScore(0.5, 21.09, 0.1, 98, { observed: 0.35, fit: 0.65 });
const obsRowExp = expectedScore(30, 60.44, 0.5, 55, { observed: 0.35, fit: 0.65 });
assert.ok(Math.abs(fitRow.rawScore - fitRowExp.raw) < 1e-6);
assert.ok(Math.abs(obsRow.rawScore - obsRowExp.raw) < 1e-6);
assert.ok(fitRow.score > obsRow.score, 'fit-heavy favors high-fit row');
const obsRowHeavy = obsHeavy.get('jeweled_gauntlet')!;
const fitRowHeavy = obsHeavy.get('infernal_conduit')!;
assert.ok(obsRowHeavy.score > fitRowHeavy.score, 'observed-heavy favors capped-lift row');

// 3. Missing-data states: low-support blends; tier-null and missing are fit-only.
const brandRows = byId(brand, brandObs);
const lowSupport = brandRows.get('ice_cold')!;
assert.equal(lowSupport.state, 'low-support');
assert.equal(lowSupport.lowSupport, true);
assert.equal(lowSupport.fitOnly, false);
assert.ok(Math.abs(lowSupport.supportWeight - 0.4) < 1e-9, 'p 0.2% gives s = 0.4');
const tierNull = brandRows.get('overextender')!;
assert.equal(tierNull.state, 'tier-null');
assert.equal(tierNull.fitOnly, true);
assert.equal(tierNull.supportWeight, 0);
assert.equal(tierNull.score, tierNull.fit);
const missing = brandRows.get('eureka')!;
assert.equal(missing.state, 'noDataOnThisChampion');
assert.equal(missing.fitOnly, true);
assert.equal(missing.championPickRate, null);
assert.equal(missing.lift, null);
assert.equal(missing.score, missing.fit);
const fragile = brandRows.get('infernal_conduit')!;
assert.equal(fragile.fragileLift, true, '9.1x lift flagged fragile/capped');
assert.ok(fragile.liftScore! <= 1 && fragile.liftScore! >= 0, 'lift score capped');

// Computed percentile U from returned rows matches the (k-0.5)/n rule.
const percentileRows = scoreMayhemAugments(
  ashe,
  data,
  {
    observations: [
      { championId: 'Ashe', augmentId: 'deft', pickRate: 1, tier: 'C' },
      { championId: 'Ashe', augmentId: 'zealot', pickRate: 2, tier: 'B' },
      { championId: 'Ashe', augmentId: 'ultimate_recursion', pickRate: 3, tier: 'S' },
    ],
  }
);
const computed = new Map(percentileRows.map((r) => [r.augmentId, r]));
assert.ok(Math.abs(computed.get('deft')!.withinRarityPercentile! - 0.5 / 3) < 1e-9);
assert.ok(Math.abs(computed.get('ultimate_recursion')!.withinRarityPercentile! - 2.5 / 3) < 1e-9);

// 4. Every catalog champion x live augment stays bounded; default is fit-only.
let checked = 0;
for (const champion of catalog) {
  const rows = scoreMayhemAugments(champion, data);
  for (const row of rows) {
    checked += 1;
    assert.ok(Number.isFinite(row.score) && row.score >= 0 && row.score <= 100, `bounded ${champion.id}/${row.augmentId}`);
    assert.ok(row.fit >= 0 && row.fit <= 100, 'fit bounded');
    assert.ok(row.supportWeight >= 0 && row.supportWeight <= 1, 'support bounded');
    assert.equal(row.fitOnly, true, 'no observations => fit-only');
    assert.equal(row.score, row.fit, 'fit-only score equals F');
  }
  const none = scoreMayhemAugments(champion, data, {
    observations: [{ championId: champion.id, augmentId: 'jeweled_gauntlet', pickRate: 100, tier: 'S', withinRarityPercentile: 9 }],
  });
  for (const row of none) assert.ok(row.score >= 0 && row.score <= 100, 'extreme input bounded');
}
assert.ok(checked > 170 * 200, `checked ${checked} champion/augment rows`);

// The experimental scoring model is tested independently of the guide UI.
assert.equal(KIT_FIT_VERSION, '2027-01-02.v1');

// 6. No outcome-rate fields or unlicensed champion rates are bundled.
const forbiddenKey = /^(win|winrate|winRate|pickRate|outcomes?)$/i;
function scanKeys(value: unknown, path: string): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => scanKeys(item, `${path}[${i}]`));
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    assert.ok(!forbiddenKey.test(key), `forbidden key ${path}.${key}`);
    scanKeys(child, `${path}.${key}`);
  }
}
// Augment global pickRate is the CC BY safe base; build blocks and score results have no rate fields at all.
for (const aug of data.augments) {
  for (const key of Object.keys(aug)) assert.ok(!/^win/i.test(key), `augment ${aug.id} has no outcome field (${key})`);
}
scanKeys(buildBlocks, 'buildBlocks');
for (const row of brandRows.values()) {
  for (const key of Object.keys(row)) assert.ok(!/^(win|winRate)$/i.test(key), `score row has no outcome field (${key})`);
}
assert.ok(buildBlocks.meta.note.includes('omitted'), 'build blocks omit rates');
assert.equal(buildBlocks.champions.Brand.unchangedSince.core, '2026-08-30');
assert.equal(buildBlocks.champions.Ashe.unchangedSince.core, '2026-09-12');
assert.equal(buildBlocks.champions.Sona.unchangedSince.core, '2026-08-30');

console.log(`Mayhem score: ${checked} bounded rows, ${WORKED.length} worked scores, missing-data states and bundle fields verified`);
