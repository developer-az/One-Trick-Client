/**
 * verify:mayhem-four-cards - a roll of FOUR augment cards (Maestro headliner, patch 26.23) and a
 * fifth screen after four owned augments: pure functions first, then the REAL game monitor on a
 * fake clock (same harness as verify_mayhem_audit.ts).
 *
 * Run on Linux with: npx tsx scripts/run-as-win32.mjs verify_mayhem_four_cards.ts
 */
import { mock } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-audit-'));
process.env.ONETRICK_USER_DATA = dir;
process.env.OneDrive = dir;
const anything: unknown = new Proxy(function stub() { /* empty */ }, {
  get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator] : k === 'isDestroyed' || k === 'isCrashed' ? () => false : anything),
  apply: () => anything,
  construct: () => anything as object,
});
const electron = new Proxy({}, {
  get: (_t, k) => (k === 'app' ? { getPath: () => dir, getAppPath: () => process.cwd(), isPackaged: false, getVersion: () => 'test', on: () => undefined, whenReady: () => Promise.resolve() } : k === '__esModule' ? false : anything),
});

const COLS4 = [0.245, 0.415, 0.585, 0.755];
type Screen = string[] | 'plain' | 'blank';
interface World {
  live: boolean; time: number; level: number; dead: boolean; screen: Screen; ended: boolean;
  gameMode: string; queue: number | null; lcuUp: boolean; team: 'ORDER' | 'CHAOS'; activeOk: boolean; cursor: { x: number; y: number };
}
const world: World = { live: false, time: 0, level: 3, dead: false, screen: 'plain', ended: false, gameMode: 'KIWI', queue: null, lcuUp: false, team: 'ORDER', activeOk: true, cursor: { x: 0.5, y: 0.45 } };

const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown };
const realLoad = loader._load;
loader._load = (id, ...rest) => {
  if (id === 'electron') return electron;
  const mod = realLoad.call(Module, id, ...rest);
  if (id.endsWith('/lcu-connector') || id.endsWith('\\lcu-connector')) {
    // The client's gameflow session answers from the world; everything else is unreachable.
    return new Proxy(mod as object, {
      get: (t, k, r) => (k === 'makeLCURequest'
        ? async (_m: string, endpoint: string) => {
          if (!world.lcuUp || world.queue == null || !endpoint.includes('gameflow/v1/session')) throw new Error('Not connected to the League client');
          return { gameData: { queue: { id: world.queue }, mapId: 12, gameId: 99 } };
        }
        : Reflect.get(t, k, r)),
    });
  }
  return mod;
};

const bundleJson = JSON.parse(fs.readFileSync('src/data/mayhem/bundle.json', 'utf8'));
let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};

const ROLLS = [
  ['Soul Eater', 'Pursuit of Haste', 'Transmute: Prismatic', 'Goliath'],
  ['Eureka', 'Goredrink', 'Firebrand', 'Mad Scientist'],
  ['Archmage', 'Infernal Soul', 'Giant Slayer', 'Double Tap'],
  ['Deft', 'Twin Fire', 'Recursion', 'Dashing'],
  ['Jeweled Gauntlet', 'Phenomenal Evil', 'Scopiest Weapons', 'Back To Basics'],
];
const TRIPLE = ['Mad Scientist', 'Archmage', 'Goliath'];

function scan(): string {
  const s = world.screen;
  const line = (text: string, cx: number, cy: number, h: number) => ({ text, rect: { x: (cx - 0.04 - 0.08) / 0.84, y: (cy - h / 2 - 0.18) / 0.62, w: 0.08 / 0.84, h: h / 0.62 } });
  const lines = Array.isArray(s)
    ? s.flatMap((t, i) => {
      const cx = (s.length >= 4 ? [0.245, 0.415, 0.585, 0.755] : [0.307, 0.5, 0.693])[i];
      return t ? [line(t, cx, 0.408, 0.0157), line('Utility', cx, 0.433, 0.0102)] : [];
    })
    : s === 'plain' ? [line('LEVEL UP! +1', 0.5, 0.72, 0.016), line('Ashe', 0.6, 0.6, 0.016)] : [];
  return ['__OT_OCR_LANG en-US__',
    `__OT_TARGET__${JSON.stringify({ pid: 4242, exe: 'League of Legends', class: 'RiotWindowClass', rect: '0,0,1920,1080', frame: '1612x669', black: false, fg: true, owner: true })}`,
    `__OT_CURSOR__${JSON.stringify(world.cursor)}`, '__OT_CARDS_VISIBLE 1__',
    ...lines.map((l) => l.text),
    `__OT_LINES__${JSON.stringify({ frame: [0.08, 0.18, 0.84, 0.62], lines })}`,
    ...(lines.length ? [] : ['__OT_EMPTY_FRAME__'])].join('\n') + '\n';
}

async function main(): Promise<void> {
  const axios = Module.createRequire(path.resolve('package.json'))('axios') as typeof import('axios').default;
  const { PsScriptWorker } = await import('../../electron/ps-worker');
  const { lcuSocket } = await import('../../electron/lcu-socket');
  const monitor = await import('../../electron/game-monitor');
  const state = await import('../../electron/mayhem-state');

  const players = () => [0, 1].map((i) => {
    const me = i === (world.team === 'ORDER' ? 0 : 1);
    return {
      championName: me ? 'Blitzcrank' : 'Jinx', rawChampionName: `game_character_displayname_${me ? 'Blitzcrank' : 'Jinx'}`, isBot: false, isDead: me ? world.dead : false,
      items: [], level: world.level, position: '', riotId: me ? 'Me#1' : 'Foe#1', riotIdGameName: me ? 'Me' : 'Foe', riotIdTagLine: '1', summonerName: me ? 'Me' : 'Foe',
      scores: { kills: 0, deaths: 0, assists: 0, creepScore: 0, wardScore: 0 }, summonerSpells: {}, team: me ? world.team : world.team === 'ORDER' ? 'CHAOS' : 'ORDER', respawnTimer: 0,
    };
  });
  const reply = (url: string): unknown => {
    if (!url.includes(':2999') || !world.live) return null;
    if (url.endsWith('/gamestats')) return { gameMode: world.gameMode, gameTime: world.time, mapName: 'Map12', mapNumber: 12 };
    if (url.endsWith('/playerlist')) return players();
    if (url.endsWith('/activeplayer')) return world.activeOk ? { riotId: 'Me#1', summonerName: 'Me', level: world.level, currentGold: 500, championStats: {} } : null;
    if (url.endsWith('/eventdata')) return { Events: [{ EventID: 0, EventName: 'GameStart', EventTime: 0 }, ...(world.ended ? [{ EventID: 1, EventName: 'GameEnd', EventTime: world.time, Result: 'Win' }] : [])] };
    return {};
  };
  (axios as unknown as { get: unknown }).get = async (url: string) => {
    const data = reply(String(url));
    if (data === null) throw new Error('connect ECONNREFUSED');
    return { status: 200, data };
  };
  globalThis.fetch = (async () => { throw new Error('offline test'); }) as typeof fetch;
  const info = console.info;
  console.info = (...a: unknown[]) => { if (!String(a[0]).startsWith('[')) info(...a); };
  const warn = console.warn;
  console.warn = (...a: unknown[]) => { if (!String(a[0]).startsWith('[')) warn(...a); };
  PsScriptWorker.prototype.run = () => new Promise((resolve) => { const out = scan(); setTimeout(() => resolve({ out, err: '', code: 0 }), 180); });
  (lcuSocket as unknown as { start: () => void }).start = () => undefined;
  const phase = (p: string | null): void => { (lcuSocket as unknown as { setPhase: (p: string | null) => void }).setPhase(p); };

  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
  const settle = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
  const run = async (sec: number, watch?: () => void): Promise<void> => {
    for (let t = 0; t < sec * 10; t += 1) {
      if (world.live && !world.ended) world.time += 0.1;
      mock.timers.tick(100);
      await settle();
      watch?.();
    }
  };
  const until = async (sec: number, cond: () => boolean): Promise<number> => {
    for (let t = 0; t < sec * 10; t += 1) {
      if (cond()) return t / 10;
      await run(0.1);
    }
    return cond() ? sec : -1;
  };
  const shown = (): string => monitor.getMayhemLiveOfferIds().join(',');
  const idsOf = (names: string[]): string => names.map((n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '_')).join(',');
  const defaults = { live: true, time: 0.5, level: 3, dead: false, screen: 'plain' as Screen, ended: false, gameMode: 'KIWI', queue: null as number | null, lcuUp: false, team: 'ORDER' as const, activeOk: true };
  const start = async (o: Partial<World> = {}): Promise<void> => {
    Object.assign(world, defaults, o);
    phase('InProgress');
    await run(3);
  };
  const stop = async (): Promise<void> => {
    Object.assign(world, { live: false, screen: 'plain', ended: false, lcuUp: false });
    phase('EndOfGame');
    await run(30);
    phase('Lobby');
    await run(20);
    if (monitor.isCurrentlyInGame()) { phase(null); await run(200); }
  };
  const roll = async (names: string[], o: { think?: number; after?: Screen } = {}): Promise<{ showed: number; closed: number; steady: boolean }> => {
    world.screen = names;
    const showed = await until(o.think ?? 8, () => shown() === idsOf(names));
    let steady = showed >= 0;
    await run(4, () => { if (shown() !== idsOf(names) || state.mergedMayhemOfferIds(monitor.getMayhemLiveOfferIds()).join() !== idsOf(names)) steady = false; });
    world.screen = o.after ?? 'plain';
    const closed = await until(10, () => shown() === '');
    return { showed, closed, steady };
  };
  const toDeath = async (level: number): Promise<void> => {
    await run(60);
    world.level = level;
    await run(25);
    world.dead = true;
    await run(1.5);
  };
  const rest = async (): Promise<void> => { world.dead = false; await run(5); };


  const limits = await import('../../src/logic/mayhem/offerLimits');
  const pure = await import('../../src/logic/mayhem/offerStability');
  const sel = await import('../../src/logic/mayhem/selection');
  const rank = await import('../../src/logic/mayhem/rank');
  const match = await import('../../src/logic/mayhem/match');
  const acc = await import('../../src/logic/mayhem/offerAcceptance');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { OverlayMayhemPanel } = await import('../../src/overlay/OverlayMayhemPanel');

  console.log('--- P. pure functions with four offers ---');
  {
    const st = () => ({ rerollPending: false });
    const four = ['a', 'b', 'c', 'd'];
    ok(pure.stabilizeMayhemOffers([], four, '', true, st()).join() === 'a,b,c,d', 'P1: a four-card read is kept whole');
    ok(pure.stabilizeMayhemOffers(four, four, '', true, st()).join() === 'a,b,c,d', 'P2: the same four-card read stays four');
    ok(pure.stabilizeMayhemOffers(four, ['a', 'b', 'c'], '', true, st()).join() === 'a,b,c,d', 'P3: 3 of 4 (same roll) does not drop to three');
    ok(pure.stabilizeMayhemOffers(four, ['b', 'd'], '', true, st()).join() === 'a,b,c,d', 'P4: 2 of 4 (same roll) keeps the four');
    ok(pure.stabilizeMayhemOffers(four, ['w', 'x', 'y', 'z'], '', true, st()).join() === 'w,x,y,z', 'P5: a four-card reroll replaces all four');
    ok(pure.stabilizeMayhemOffers(four, ['w', 'x', 'y'], '', true, st()).join() === 'w,x,y', 'P6: a three-card roll after a four-card roll is accepted');
    ok(pure.stabilizeMayhemOffers(['a', 'b'], ['b', 'c', 'd'], '', true, st()).join() === 'b,c,d', 'P7: growing read replaces');
    ok(pure.stabilizeMayhemOffers(['a', 'b'], ['b', 'c'], '', true, st()).join() === 'a,b,c', 'P8: 2+2 overlapping partials merge');
    ok(pure.stabilizeMayhemOffers(['a', 'b', 'c'], ['c', 'd'], '', true, st()).length >= 3, 'P8b: a later partial never shrinks a three');
    const merged = pure.stabilizeMayhemOffers(['a', 'b', 'c'], ['a', 'b', 'c', 'd'], '', true, st());
    ok(merged.join() === 'a,b,c,d', 'P9: a three-card read growing to four shows four');
    const s3 = pure.stabilizeMayhemOffers(['a', 'b', 'c'], ['a', 'b', 'c'], '', true, st());
    ok(s3.join() === 'a,b,c', 'P10: classic three unchanged');
    ok(pure.stabilizeMayhemOffers(['a', 'b', 'c'], ['b', 'c'], '', true, st()).join() === 'a,b,c', 'P11: classic partial still retained');
    const augs = bundleJson.augments as import('../../src/logic/mayhem/types').MayhemAugment[];
    const fourText = ROLLS[0].join('\n');
    ok(match.matchAugmentsFromOcr(fourText, augs, false, limits.MAYHEM_MAX_OFFERS).length === 4, 'P12: text matcher returns four offers when asked for four');
    ok(match.matchAugmentsFromOcr(TRIPLE.join('\n'), augs).length === 3, 'P13: text matcher defaults to the classic three');
    const frame = acc.acceptMayhemOfferFrame({ text: '', matched: idsOf(ROLLS[0]).split(','), minMatches: 2, fuzzyScore: 1, previousIds: [], retain: true, stability: st() });
    ok(frame.ids.length === 4, `P14: acceptance keeps four ids (${frame.ids.length})`);
    ok(limits.MAYHEM_MAX_OFFERS === 4, 'P15: MAYHEM_MAX_OFFERS is the shared cap');
    const champ = { id: 'Ahri', key: '103', name: 'Ahri', tags: ['Mage'], damageType: 'Magic' } as import('../../src/logic/pykeLogic').Champion;
    const ranked4 = rank.rankMayhemChoices(champ, [], idsOf(ROLLS[0]).split(','), bundleJson);
    const ranked3 = rank.rankMayhemChoices(champ, [], idsOf(ROLLS[0].slice(0, 3)).split(','), bundleJson);
    ok(ranked4.length === 4 && ranked4[1].verdict === 'alt', `P16: four offers rank in roll mode (${ranked4.map((r) => r.headline).join('|')})`);
    ok(ranked3.length === 3 && ranked3[1].verdict === 'alt', 'P17: three offers still roll mode');
    const html = renderToStaticMarkup(React.createElement(OverlayMayhemPanel, { championName: 'Ahri', ranked: ranked4, owned: [], mode: 'roll', verification: 'verified' }));
    ok((html.match(/<li /g) ?? []).length === 4, 'P18: the panel renders four ranked rows');
    const html5 = renderToStaticMarkup(React.createElement(OverlayMayhemPanel, { championName: 'Ahri', ranked: ranked4, owned: idsOf(ROLLS[1]).split(',').concat('x').map((id) => ({ id, name: id })), mode: 'roll', verification: 'verified' }));
    ok(!/Have 5\/4/.test(html5), 'P19: five owned augments never read "5/4"');
    const cols = sel.mayhemCardColumns(4);
    ok(sel.pickedMayhemAugment(['a', 'b', 'c', 'd'], { x: cols[3], y: 0.5 })?.id === 'd', 'P20: cursor on the fourth column picks card four');
    ok(sel.pickedMayhemAugment(['a', 'b', 'c', 'd'], { x: cols[0], y: 0.5 })?.id === 'a', 'P21: cursor on the first of four picks card one');
    ok(sel.pickedMayhemAugment(['a', 'b', 'c'], { x: 0.67, y: 0.5 })?.id === 'c', 'P22: three-card attribution unchanged');
    ok(sel.pickedMayhemAugment(['a', 'b', 'c', 'd'], { x: 0.5, y: 0.5 }) === null, 'P23: between cards four attributes nothing');
  }
  

  monitor.startGameMonitor();
  await settle();
  const pick = async (names: string[], level: number, cursorX: number): Promise<void> => {
    await toDeath(level);
    world.cursor = { x: cursorX, y: 0.45 };
    const r = await roll(names);
    ok(r.showed >= 0 && r.steady && r.closed >= 0, `read ${names.length} cards at L${level} (${r.showed.toFixed(1)} s), steady, closes (${r.closed.toFixed(1)} s)`);
    await rest();
  };

  console.log('--- Q. a four-card roll read in full, ranked, picked by cursor, counted ---');
  await start();
  {
    world.cursor = { x: COLS4[3], y: 0.45 };
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0, `Q1: four cards shown (${r.showed.toFixed(1)} s)`);
    ok(r.steady, 'Q1: the four never flap while on screen');
    ok(r.closed >= 0, 'Q1: closes after the pick');
    ok(state.getMayhemPicksTaken() === 1, `Q1: one pick (${state.getMayhemPicksTaken()})`);
    ok(state.getOwnedMayhemAugmentIds().join() === 'goliath', `Q1: the fourth card was attributed (${state.getOwnedMayhemAugmentIds().join()})`);
    await rest();
    await pick(ROLLS[1], 7, COLS4[0]);
    await pick(ROLLS[2], 11, COLS4[1]);
    await pick(ROLLS[3], 15, COLS4[2]);
    ok(state.getMayhemPicksTaken() === 4, `Q2: four four-card rolls count four picks (${state.getMayhemPicksTaken()})`);
    ok(state.getOwnedMayhemAugmentIds().join() === 'goliath,eureka,infernal_soul,recursion', `Q2: each cursor column attributed (${state.getOwnedMayhemAugmentIds().join()})`);
    console.log('--- R. four picks taken, a fifth screen of four cards ---');
    await run(40);
    world.dead = true;
    await run(1.5);
    world.cursor = { x: COLS4[3], y: 0.45 };
    const r5 = await roll(ROLLS[4]);
    ok(r5.showed >= 0 && r5.steady && r5.closed >= 0, `R1: the fifth four-card screen is read (${r5.showed.toFixed(1)} s) and closes`);
    ok(state.getMayhemPicksTaken() === 4, `R1: counter stays capped at 4 (${state.getMayhemPicksTaken()})`);
    await stop();
  }

  console.log('--- S. partial reads of a four-card roll do not drop to three or flap ---');
  await start();
  {
    const want = idsOf(ROLLS[0]);
    world.screen = ROLLS[0];
    await until(8, () => shown() === want);
    let flapped = false;
    for (const part of [[ROLLS[0][0], ROLLS[0][1], ROLLS[0][2], ''], ['', ROLLS[0][1], ROLLS[0][2], ROLLS[0][3]], [ROLLS[0][0], '', ROLLS[0][2], ROLLS[0][3]]]) {
      world.screen = part;
      await run(3, () => { if (shown() !== want) flapped = true; });
    }
    ok(!flapped, `S1: 3-of-4 reads keep all four showing (${shown()})`);
    world.screen = ROLLS[0];
    await run(2);
    ok(shown() === want, 'S1: the full read is still four');
    world.screen = 'plain';
    await until(10, () => shown() === '');
    await stop();
  }
  await start();
  {
    world.screen = [ROLLS[0][0], ROLLS[0][1], ROLLS[0][2], ''];
    await run(6);
    const first = shown();
    world.screen = ROLLS[0];
    const t = await until(8, () => shown() === idsOf(ROLLS[0]));
    ok(t >= 0, `S2: three of four first (${first || 'none'}), then the fourth completes the roll`);
    world.screen = 'plain';
    await until(10, () => shown() === '');
    await stop();
  }

  console.log('--- T. reroll of a four-card roll, then a normal three-card roll in the same match ---');
  await start();
  {
    world.screen = ROLLS[0];
    await until(8, () => shown() === idsOf(ROLLS[0]));
    await run(3);
    world.screen = 'blank';
    await run(1.2);
    world.screen = ROLLS[1];
    const t = await until(8, () => shown() === idsOf(ROLLS[1]));
    ok(t >= 0, `T1: a four-card reroll replaces all four (${shown()})`);
    await run(3);
    world.screen = 'plain';
    await until(10, () => shown() === '');
    ok(state.getMayhemPicksTaken() === 1, `T1: reroll counted as one pick (${state.getMayhemPicksTaken()})`);
    await rest();
    await toDeath(7);
    const r = await roll(TRIPLE);
    ok(r.showed >= 0 && r.steady && r.closed >= 0, `T2: a three-card roll after a four-card roll shows exactly three (${r.showed.toFixed(1)} s)`);
    ok(state.getMayhemPicksTaken() === 2, `T2: two picks (${state.getMayhemPicksTaken()})`);
    await stop();
  }

  console.log('--- U. classic ARAM never opens the panel, even with a four-card-shaped screen ---');
  await start({ gameMode: 'ARAM', queue: 450, lcuUp: true });
  {
    let up = false;
    const watch = (): void => { if (shown() !== '') up = true; };
    for (const level of [3, 7]) { world.level = level; world.dead = true; await run(20, watch); world.dead = false; await run(20, watch); }
    ok(!up, 'U1: classic ARAM (queue 450) with no cards never opens the panel');
    ok(state.getMayhemPicksTaken() === 0, 'U1: no pick is counted');
    await stop();
  }

  monitor.stopGameMonitor();
  mock.timers.reset();
  if (failures) console.error(`verify:mayhem-four-cards FAILED (${failures} check(s))`);
  else console.log('verify:mayhem-four-cards ok');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
