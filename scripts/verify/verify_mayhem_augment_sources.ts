/**
 * verify:mayhem-augment-sources - the augment list is Riot's, not only the stats site's.
 * 1.8.0-beta.4 lacked 19 augments from Riot's main Mayhem pool and 52 from the second.
 */
import bundle from '../../src/data/mayhem/bundle.json';
import { addRiotAugments, KNOWN_MISSING_AUGMENTS, slimMayhemFromApi, withShippedAugments } from '../../src/logic/mayhem/remote';
import { fuzzyNameScore } from '../../src/logic/mayhem/match';
import type { MayhemBundle } from '../../src/logic/mayhem/types';

let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};

const P = 'Maps/ModeSpecificData/Augments/';
const lists = [
  { modeName: 'CHERRY', augmentList: [P + 'ArenaOnly'] },
  { modeName: 'KIWI', augmentList: [P + 'ARAM_Flashy', P + 'Goliath', P + 'Steel', P + 'Blank', P + 'Huh'] },
  { modeName: 'KIWI_JADE', augmentList: [P + 'Jade'] },
];
const riot = [
  { augmentNameId: 'ArenaOnly', nameTRA: 'Arena Only', rarity: 'kGold' },
  { augmentNameId: 'ARAM_Flashy', nameTRA: 'Flashy', rarity: 'kGold' },
  { augmentNameId: 'Goliath', nameTRA: 'Goliath', rarity: 'kPrismatic' },
  { augmentNameId: 'Steel', nameTRA: 'Steel Your Heart', rarity: 'kGold' },
  { augmentNameId: 'Blank', nameTRA: '   ', rarity: 'kGold' },
  { augmentNameId: 'Huh', nameTRA: '???', rarity: 'kPrismatic' },
  { augmentNameId: 'Jade', nameTRA: 'Jade Thing', rarity: 'kSilver' },
];
const row = (augmentId: string, en: string) => ({ augmentId, slug: augmentId, name: { en }, rarity: 'gold', pickRate: 5, pickRateRank: 3 });
const aug = { meta: { patch: '26.23' }, rows: [row('goliath', 'Goliath'), row('quest_steel', 'Quest: Steel Your Heart')] };
const combos = { rows: [{ championId: 'Pyke', augmentIds: ['flashy'], types: ['god'] }] };
const full = slimMayhemFromApi(aug, combos, lists, riot);
const names = full.augments.map((a) => a.name).join(' | ');

ok(names.includes('Flashy'), `the main Mayhem pool is added (${names})`);
ok(names.includes('Jade Thing'), 'the second Mayhem pool is added');
ok(!names.includes('Arena Only'), 'Arena-only augments are not');
const sourced = full.augments.filter((a) => !KNOWN_MISSING_AUGMENTS.some((k) => k.id === a.id));
ok(sourced.length === 4, 'nothing is added twice, and a quest with and without its prefix is one augment');
ok(full.augments.length === 4 + KNOWN_MISSING_AUGMENTS.length, 'augments both sources miss are added once (Surge Field)');
ok(!full.augments.some((a) => !a.name.trim() || a.name.includes('?')), "Riot's untitled rows are skipped");
const flashy = full.augments.find((a) => a.name === 'Flashy');
ok(flashy?.rarity === 'gold' && flashy.pickRate === 0 && flashy.pickRateRank === 999, 'an added augment has its rarity and no invented pick rate');
ok(full.augments.find((a) => a.id === 'goliath')?.pickRateRank === 3, 'stats stay where the stats site has them');
ok(full.combos.length === 1, 'combos that use an added augment are kept');
for (const bad of [null, {}, 'x', [{ modeName: 'KIWI' }]]) ok(addRiotAugments(full, bad, riot).augments.length === full.augments.length, `a reshaped Riot list adds nothing (${JSON.stringify(bad)})`);
const old = { ...full, augments: full.augments.slice(0, 1) };
ok(withShippedAugments(old, full).augments.length === full.augments.length, 'an older cache is completed from the shipped list');
ok(withShippedAugments(full, null) === full, 'no shipped file: the cache is used as it is');

const real = (bundle as MayhemBundle).augments;
ok(real.length >= 280, `the shipped list is complete (${real.length})`);
ok(new Set(real.map((a) => a.id)).size === real.length, 'ids are unique');
for (const n of ['Flashy', 'One Hit Wonder', 'RISE', 'Rejuvenation', 'Earthwake', 'Upgrade Sundered Sky', 'Dropkick', 'Poro Blaster']) ok(real.some((a) => a.name === n), `ships ${n}`);
// Two titles closer than the match threshold could be read as each other.
const key = (s: string): string => s.replace(/^Quest: /, '');
const close: string[] = [];
real.forEach((a, i) => real.slice(i + 1).forEach((b) => { if (fuzzyNameScore(key(a.name), key(b.name)) >= 0.9) close.push(`${a.name} / ${b.name}`); }));
ok(close.length <= 6, `few titles are near-identical (${close.length}: ${close.join('; ')})`);

if (failures) {
  console.error(`verify:mayhem-augment-sources FAILED (${failures} check(s))`);
  process.exit(1);
}
console.log('verify:mayhem-augment-sources ok');
