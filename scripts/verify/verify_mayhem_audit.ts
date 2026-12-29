/**
 * verify:mayhem-audit - edge cases of a whole ARAM / Mayhem match through the REAL game monitor
 * on a fake clock (same edges as verify_mayhem_full_match.ts: Live Client, client phase and LCU
 * session answer from a scripted world; the screen is what the capture script would print).
 *
 * Run on Linux with: npx tsx scripts/run-as-win32.mjs verify_mayhem_audit.ts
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

let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};

const ROLLS = [
  ['Soul Eater', 'Pursuit of Haste', 'Transmute: Prismatic'],
  ['Goliath', 'Eureka', 'Goredrink'],
  ['Firebrand', 'Mad Scientist', 'Archmage'],
  ['Infernal Soul', 'Giant Slayer', 'Double Tap'],
  ['Deft', 'Twin Fire', 'Recursion'],
];

function scan(): string {
  const s = world.screen;
  const line = (text: string, cx: number, cy: number, h: number) => ({ text, rect: { x: (cx - 0.04 - 0.08) / 0.84, y: (cy - h / 2 - 0.18) / 0.62, w: 0.08 / 0.84, h: h / 0.62 } });
  const lines = Array.isArray(s)
    ? s.flatMap((t, i) => [line(t, [0.307, 0.5, 0.693][i], 0.408, 0.0157), line('Utility', [0.307, 0.5, 0.693][i], 0.433, 0.0102)])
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
    await run(4, () => { if (shown() !== idsOf(names)) steady = false; });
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
  const pickLevels = [[1, 7], [2, 11], [3, 15]] as const;
  /** Rolls 2-4 the ordinary way; returns how many were read and closed. */
  const laterRolls = async (label: string, from = 1): Promise<void> => {
    for (const [i, level] of pickLevels) {
      if (i < from) continue;
      await toDeath(level);
      const r = await roll(ROLLS[i]);
      ok(r.showed >= 0 && r.steady && r.closed >= 0, `${label}: roll ${i + 1} read (${r.showed.toFixed(1)} s), steady, closes (${r.closed.toFixed(1)} s)`);
      await rest();
    }
  };

  monitor.startGameMonitor();
  await settle();

  console.log('--- A. classic ARAM (queue 450 from the client): the panel never shows ---');
  await start({ gameMode: 'ARAM', queue: 450, lcuUp: true });
  {
    let up = false;
    const watch = (): void => { if (shown() !== '') up = true; };
    for (const level of [3, 7, 11, 15]) { world.level = level; world.dead = true; await run(40, watch); world.dead = false; await run(40, watch); }
    ok(!up, 'A1: classic ARAM through four levels and deaths never opens the panel');
    ok(state.getMayhemPicksTaken() === 0, `A1: no pick is counted (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- A2. classic ARAM, the client never names a queue (Live Client says ARAM only) ---');
  await start({ gameMode: 'ARAM' });
  {
    let up = false;
    const watch = (): void => { if (shown() !== '') up = true; };
    for (const level of [3, 7, 11, 15]) { world.level = level; world.dead = true; await run(40, watch); world.dead = false; await run(40, watch); }
    ok(!up, 'A2: classic ARAM with no queue and no cards on screen never opens the panel');
    await stop();
  }
  console.log('--- B. Mayhem the Live Client calls ARAM, queue 2400 from the client ---');
  await start({ gameMode: 'ARAM', queue: 2400, lcuUp: true });
  {
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0 && r.closed >= 0, `B1: first roll read (${r.showed.toFixed(1)} s) and closes`);
    await rest();
    await laterRolls('B1');
    ok(state.getMayhemPicksTaken() === 4, `B1: 4 picks (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- B2. Mayhem called ARAM, no queue at all (mayhem-likely) ---');
  await start({ gameMode: 'ARAM' });
  {
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0 && r.closed >= 0, `B2: first roll read (${r.showed.toFixed(1)} s) and closes`);
    await rest();
    await laterRolls('B2');
    ok(state.getMayhemPicksTaken() === 4, `B2: 4 picks (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- B3. the queue arrives late and says Mayhem while a roll is up ---');
  await start({ gameMode: 'ARAM' });
  {
    world.screen = ROLLS[0];
    await run(2);
    world.queue = 2400; world.lcuUp = true;
    await run(4);
    ok(shown() === idsOf(ROLLS[0]), 'B3: the roll stays up when the queue answers Mayhem');
    world.screen = 'plain';
    await until(10, () => shown() === '');
    await stop();
  }

  console.log('--- C. red side ---');
  await start({ team: 'CHAOS' });
  {
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0 && r.closed >= 0, `C1: red side first roll read (${r.showed.toFixed(1)} s) and closes`);
    await rest();
    await laterRolls('C1');
    ok(state.getMayhemPicksTaken() === 4, `C1: 4 picks (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- D. /activeplayer never answers ---');
  await start({ activeOk: false });
  {
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0 && r.closed >= 0, `D1: first roll read without /activeplayer (${r.showed.toFixed(1)} s)`);
    await rest();
    await laterRolls('D1');
    ok(state.getMayhemPicksTaken() === 4, `D1: 4 picks (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- E. offer at the very start, level 1, alive ---');
  await start({ level: 1, time: 4 });
  {
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0 && r.closed >= 0, `E1: the spawn roll at level 1 is read (${r.showed.toFixed(1)} s) and closes`);
    ok(state.getMayhemPicksTaken() === 1, `E1: one pick (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- F. death during an open roll ---');
  await start();
  {
    await roll(ROLLS[0]);
    await rest();
    await toDeath(7);
    world.dead = false;
    await run(2);
    world.screen = ROLLS[1];
    await until(8, () => shown() === idsOf(ROLLS[1]));
    world.dead = true; // killed while choosing (shop stays up after the respawn)
    await run(3);
    ok(shown() === idsOf(ROLLS[1]), 'F1: dying while the roll is open keeps it up');
    world.dead = false;
    await run(3);
    world.screen = 'plain';
    const t = await until(10, () => shown() === '');
    ok(t >= 0, 'F1: it closes after the pick');
    ok(state.getMayhemPicksTaken() === 2, `F1: two picks, not three (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- G. queued rolls: the next roll replaces the cards with no empty gap ---');
  await start();
  {
    world.screen = ROLLS[0];
    await until(8, () => shown() === idsOf(ROLLS[0]));
    await run(3);
    world.screen = ROLLS[1];
    await run(1);
    const t = await until(8, () => shown() === idsOf(ROLLS[1]));
    ok(t >= 0, 'G1: the second roll shows straight after the first');
    await run(3);
    world.screen = 'plain';
    await until(10, () => shown() === '');
    ok(state.getMayhemPicksTaken() === 2, `G1: both picks counted (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- H. OCR misreads: a card read wrong for a while, then right ---');
  await start();
  {
    world.screen = [ROLLS[0][0], 'Qzxv Plmn', ROLLS[0][2]];
    await run(6);
    const partial = shown();
    ok(partial === '' || partial.split(',').length >= 2, `H1: a half-read roll shows two cards or none (${partial || 'none'})`);
    world.screen = ROLLS[0];
    const t = await until(8, () => shown() === idsOf(ROLLS[0]));
    ok(t >= 0, 'H1: the full roll shows once the third card reads');
    world.screen = 'plain';
    await until(10, () => shown() === '');
    ok(state.getMayhemPicksTaken() === 1, `H1: one pick (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- I. PageUp on roll 2, roll 3 still opens ---');
  await start();
  {
    await roll(ROLLS[0]);
    await rest();
    await toDeath(7);
    world.screen = ROLLS[1];
    await until(8, () => shown() === idsOf(ROLLS[1]));
    monitor.dismissMayhemAugmentPanelFromHotkey();
    await run(3);
    world.screen = 'plain';
    await rest();
    await toDeath(11);
    const r = await roll(ROLLS[2]);
    ok(r.showed >= 0 && r.closed >= 0, `I1: roll 3 opens after a dismissed roll 2 (${r.showed.toFixed(1)} s)`);
    await stop();
  }
  console.log('--- J. the game ends unconfirmed, then carries on (resume) ---');
  await start();
  {
    await roll(ROLLS[0]);
    await rest();
    await laterRolls('J1', 1);
    world.live = false;
    await run(25);
    world.live = true;
    world.time += 25;
    await run(8);
    ok(monitor.isCurrentlyInGame(), 'J1: the resumed match is seen');
    ok(state.getMayhemPicksTaken() === 4, `J1: the picks survive the gap (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- K. timeout auto-pick: the cards vanish with the cursor off the cards ---');
  await start();
  {
    world.cursor = { x: 0.97, y: 0.45 };
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0 && r.closed >= 0 && r.closed <= 4, `K1: roll closes after the timeout (${r.closed.toFixed(1)} s)`);
    ok(state.getMayhemPicksTaken() === 1, `K1: counted once (${state.getMayhemPicksTaken()})`);
    ok(state.getOwnedMayhemAugmentIds().length === 0, 'K1: no augment is invented for an unknown pick');
    world.cursor = { x: 0.5, y: 0.45 };
    await stop();
  }
  console.log('--- L. a fifth screen after the four (headliner) ---');
  await start();
  {
    await roll(ROLLS[0]);
    await rest();
    await laterRolls('L1', 1);
    await run(40);
    world.dead = true;
    await run(1.5);
    const r = await roll(ROLLS[4]);
    ok(r.showed >= 0 && r.closed >= 0, `L1: the fifth roll is read (${r.showed.toFixed(1)} s) and closes`);
    ok(state.getMayhemPicksTaken() === 4, `L1: the counter stays capped at 4 (${state.getMayhemPicksTaken()})`);
    await stop();
  }
  console.log('--- M. a stale roll, owned list and count left on disk by the previous match ---');
  state.setMayhemRollIds(idsOf(ROLLS[3]).split(','));
  state.setOwnedMayhemAugmentIds(['deft', 'recursion', 'goliath']);
  state.setMayhemPicksTaken(3);
  await start();
  {
    ok(shown() === '', `M1: nothing from the old match shows at start (${shown() || 'none'})`);
    ok(state.getMayhemPicksTaken() === 0, `M1: the count restarts (${state.getMayhemPicksTaken()})`);
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0 && r.closed >= 0, `M1: the new first roll is read (${r.showed.toFixed(1)} s)`);
    await stop();
  }

  monitor.stopGameMonitor();
  mock.timers.reset();
  if (failures) console.error(`verify:mayhem-audit FAILED (${failures} check(s))`);
  else console.log('verify:mayhem-audit ok');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
