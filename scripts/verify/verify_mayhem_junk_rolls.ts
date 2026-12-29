/**
 * Phantom Mayhem rolls read off the item shop and the loading screen.
 *
 * Real logs (1.8.0-beta.5, overlay.log, 2026-11-30) showed the augment panel
 * opened on rows that were never augment cards:
 *   roll=unknown:2900,unknown:3000,unknown:1200                (shop prices)
 *   roll=unknown:2900,unknown:3000,unknown:105 ability power 40 magic resist
 *   roll=unknown:infernal velkoz,unknown:battle academia ezreal,unknown:victorious draven
 *                                                             (loading-screen skins)
 * The all-unknown branch accepted any three aligned text boxes once the frame
 * also had "gold" in it (the shop always does) or card-like pixels (loading
 * portraits are framed cards). An augment title never carries a price or stat
 * number and never names a champion, so those rows are now refused, while a
 * genuine patch-day roll of unfamiliar titles still displays.
 */
import bundle from '../../src/data/mayhem/bundle.json';
import type { MayhemCardSlot } from '../../src/logic/mayhem/ocrOutput';
import {
  classifyMayhemFrame,
  createMayhemPipelineState,
  isJunkPlaceholderTitle,
  type MayhemFrameLine,
} from '../../src/logic/mayhem/pipeline';
import type { MayhemBundle } from '../../src/logic/mayhem/types';

const augments = (bundle as MayhemBundle).augments;

function ok(cond: boolean, msg: string): void {
  if (cond) console.log(`ok ${msg}`);
  else {
    console.error(`FAIL ${msg}`);
    process.exitCode = 1;
  }
}

function line(text: string, cx: number, cy = 0.405): MayhemFrameLine {
  return { text, rect: { x: cx - 0.05, y: cy - 0.012, w: 0.1, h: 0.024 } };
}

const cardSlots: MayhemCardSlot[] = [
  { x: 0.33, body: 9, rim: 0, gap: 0, bodyR: 40, bodyG: 42, bodyB: 41 },
  { x: 0.5, body: 9, rim: 0, gap: 0, bodyR: 33, bodyG: 35, bodyB: 35 },
  { x: 0.67, body: 9, rim: 0, gap: 0, bodyR: 46, bodyG: 47, bodyB: 47 },
];

function run(lines: MayhemFrameLine[], withPixels: boolean) {
  return classifyMayhemFrame({
    lines,
    augments,
    mode: 'mayhem',
    state: createMayhemPipelineState(),
    now: 1000,
    cardsVisible: withPixels,
    cardSlots: withPixels ? cardSlots : undefined,
  });
}

const row = (a: string, b: string, c: string, extra: MayhemFrameLine[] = []) => [
  line(a, 0.33),
  line(b, 0.5),
  line(c, 0.67),
  ...extra,
];
// The item shop always shows the word Gold, which SHOP_EVIDENCE accepts.
const goldChrome = [line('Gold', 0.9, 0.9)];

// --- predicate ---
for (const junk of ['2900', '3000', '1200', '105 Ability Power 40 Magic Resist', 'Infernal Velkoz',
  "Infernal Vel'Koz", 'Battle Academia Ezreal', 'Victorious Draven', 'Arcade Miss Fortune']) {
  ok(isJunkPlaceholderTitle(junk), `"${junk}" is never an augment title`);
}
for (const title of ['Zorbletron Prime', 'Quixel Vortex', 'Mumblecrest Ward', 'Flash 2', 'Flashy', 'Chrono Surge']) {
  ok(!isJunkPlaceholderTitle(title), `"${title}" may be a new augment title`);
}
// No bundled augment would be refused by the rule (it only judges unmatched rows,
// but a title that looks like one must never be called junk).
const refused = augments.filter((a) => isJunkPlaceholderTitle(a.name)).map((a) => a.name);
ok(refused.length === 0, `no bundled augment name is called junk (${refused.join(', ') || 'none'})`);

// --- the logged phantom rolls ---
const prices = run(row('2900', '3000', '1200', goldChrome), false);
ok(prices.decision !== 'accept' && prices.ids.length === 0, `shop prices + Gold are not a roll (${prices.decision} ${prices.reasons})`);
const pricesPixels = run(row('2900', '3000', '1200'), true);
ok(pricesPixels.decision !== 'accept' && pricesPixels.ids.length === 0, `shop prices + card pixels are not a roll (${pricesPixels.decision} ${pricesPixels.reasons})`);
const stats = run(row('2900', '3000', '105 Ability Power 40 Magic Resist', goldChrome), false);
ok(stats.decision !== 'accept' && stats.ids.length === 0, `prices + item stats are not a roll (${stats.decision} ${stats.reasons})`);
const skins = run(row('Infernal Velkoz', 'Battle Academia Ezreal', 'Victorious Draven'), true);
ok(skins.decision !== 'accept' && skins.ids.length === 0, `loading-screen skin names are not a roll (${skins.decision} ${skins.reasons})`);
const skinsGold = run(row('Infernal Velkoz', 'Battle Academia Ezreal', 'Victorious Draven', goldChrome), false);
ok(skinsGold.decision !== 'accept' && skinsGold.ids.length === 0, `skin names + Gold are not a roll (${skinsGold.decision} ${skinsGold.reasons})`);

// --- known cards beside a junk row ---
const known = augments.filter((a) => a.name.length >= 6 && !/\d/.test(a.name));
const k1 = known[0];
const k2 = known[1];
const oneJunk = run(row(k1.name, k2.name, '2900'), true);
ok(oneJunk.ids.every((id) => !id.startsWith('unknown:2900')), `a price never becomes the third card (${oneJunk.ids.join(',')})`);
const twoJunk = run(row(k1.name, '3000', 'Victorious Draven'), true);
ok(twoJunk.decision !== 'accept', `one known card beside a price and a skin is not a roll (${twoJunk.decision} ${twoJunk.reasons})`);

// --- genuine patch-day rolls still display ---
const patchDay = run(row('Zorbletron Prime', 'Quixel Vortex', 'Mumblecrest Ward'), true);
ok(patchDay.decision === 'accept' && patchDay.placeholderIds.length === 3, `unfamiliar titles on card pixels still display (${patchDay.decision} ${patchDay.reasons})`);
const patchDayShop = run(row('Zorbletron Prime', 'Quixel Vortex', 'Mumblecrest Ward', [line('Reroll', 0.5, 0.85)]), false);
ok(patchDayShop.decision === 'accept', `unfamiliar titles with the reroll button still display (${patchDayShop.decision} ${patchDayShop.reasons})`);
const oneNew = run(row(k1.name, k2.name, 'Chrono Surge'), true);
ok(oneNew.decision === 'accept' && oneNew.ids.includes('unknown:chrono surge'), `two known + one new title still displays (${oneNew.ids.join(',')})`);
const fullKnown = run(row(known[2].name, known[3].name, known[4].name), false);
ok(fullKnown.decision === 'accept' && fullKnown.knownIds.length === 3, `a fully known roll is unchanged (${fullKnown.reasons})`);
