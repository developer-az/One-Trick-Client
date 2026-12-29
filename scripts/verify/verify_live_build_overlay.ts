/**
 * verify:live-build-overlay — the in-game items rail uses OP.GG's popular build
 * for the live champion (ranked by lane, ARAM by mode), not the catalog's
 * tag-scored guess. Before 2026-11-29 the OP.GG build only reached the
 * dashboard; every non-authored champion's rail was the generic catalog build.
 */
import fs from 'node:fs';
import { applyLiveBuild, liveBuildRequestFor, type LiveBuild } from '../../src/logic/liveBuild';

let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};

console.log('--- request: champion id, lane, mode ---');
ok(
  JSON.stringify(liveBuildRequestFor({ championName: 'Wukong', rawChampionName: 'game_character_displayname_MonkeyKing', position: 'TOP', aram: false })) ===
    JSON.stringify({ champion: 'MonkeyKing', role: 'Top', mode: 'ranked' }),
  'Wukong asks OP.GG for the Data Dragon id MonkeyKing, top lane, ranked'
);
ok(liveBuildRequestFor({ championName: "Kai'Sa", position: 'BOTTOM', aram: false })?.champion === 'KaiSa', "without rawChampionName, Kai'Sa becomes KaiSa");
ok(liveBuildRequestFor({ championName: 'Ahri', position: 'UTILITY', aram: false })?.role === 'Support', 'UTILITY maps to Support');
ok(liveBuildRequestFor({ championName: 'Ahri', position: 'MIDDLE', aram: true })?.mode === 'aram', 'ARAM (and Mayhem) asks for the ARAM build');
ok(liveBuildRequestFor({ championName: 'Ahri', position: '', aram: true }) !== null, 'ARAM needs no lane');
ok(liveBuildRequestFor({ championName: 'Ahri', position: '', aram: false }) === null, 'ranked with no lane asks nothing (catalog fallback)');
ok(liveBuildRequestFor({ championName: '', aram: false }) === null, 'no champion asks nothing');

console.log('--- apply: OP.GG items replace the catalog guess ---');
const item = (id: string, name: string) => ({ id, name, icon: name });
const base = {
  starter: [item('1056', "Doran's Ring")],
  core: [item('3089', "Rabadon's Deathcap"), item('3135', 'Void Staff')],
  situational: [item('3157', "Zhonya's Hourglass"), item('6655', "Luden's Companion")],
  boots: item('1001', 'Boots'),
  buildPath: [],
  spells: ['Flash', 'Ignite'],
};
const live: LiveBuild = {
  source: 'OP.GG',
  patch: '16.23',
  champion: 'Ahri',
  role: 'Mid',
  mode: 'ranked',
  fetchedAt: 0,
  core: { ids: [6655, 4645, 3089], names: ["Luden's Companion", 'Shadowflame', "Rabadon's Deathcap"], pickRate: 0.3, games: 1000 },
  boots: { ids: [3020], names: "Sorcerer's Shoes".split('|'), pickRate: 0.8, games: 1000 },
  starter: { ids: [1056, 2003], names: ["Doran's Ring", 'Health Potion'], pickRate: 0.6, games: 1000 },
  runes: null,
  skillOrder: [],
};
const applied = applyLiveBuild(base, live);
ok(applied.core.map((i) => i.id).join(',') === '6655,4645,3089', `core is OP.GG's core in order (${applied.core.map((i) => i.id)})`);
ok(applied.core[1].name === 'Shadowflame', 'item names come from OP.GG');
ok(applied.boots.id === '3020', 'boots are OP.GG boots');
ok(applied.starter.map((i) => i.id).join(',') === '1056,2003', 'starter is OP.GG starter');
ok(!applied.situational.some((i) => i.id === '6655'), 'a situational item OP.GG already put in core is not listed twice');
ok(applied.situational.some((i) => i.id === '3157'), 'other situational answers stay');
ok(
  applied.buildPath.map((i) => i.id).join(',') === '1056,2003,3020,6655,4645,3089',
  `the numbered path is starter, boots, then core in order (${applied.buildPath.map((i) => i.id)})`
);
ok(/OP\.GG popular ranked build, patch 16\.23/.test(applied.core[0].reason || ''), 'each item says where it came from');
ok(applyLiveBuild(base, { ...live, core: null }) === base, 'no OP.GG core: the catalog build stays (fallback)');

console.log('--- wiring ---');
const monitor = fs.readFileSync('electron/game-monitor.ts', 'utf8');
ok(/liveBuild: liveBuildForMatch \?\? undefined/.test(monitor), 'the live payload carries the OP.GG build');
ok(/requestLiveBuild\(\s*liveBuildRequestFor\(/.test(monitor), 'the monitor asks OP.GG for the live champion');
ok(/payload\.liveBuild \?/.test(monitor), 'the overlay fingerprint changes when the build arrives');
const app = fs.readFileSync('src/overlay/OverlayApp.tsx', 'utf8');
ok(app.includes('applyLiveBuild(calculated, state.liveBuild)'), 'the overlay applies the OP.GG build');
ok(app.includes('(inAram || !isAuthoredProfileId(profile.id))'), 'authored ranked doctrine keeps its own build; ARAM always uses OP.GG ARAM');
ok(app.includes('() => buyOrderPlanForState(state, build, prices),'), 'ARAM and Mayhem get the same BUY NEXT plan as ranked');

if (failures) {
  console.error(`verify:live-build-overlay FAILED (${failures} check(s))`);
  process.exit(1);
}
console.log('verify:live-build-overlay ok');
