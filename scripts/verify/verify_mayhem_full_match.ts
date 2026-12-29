/**
 * verify:mayhem-full-match - whole matches through the REAL game monitor (tick, poll
 * chain, OCR parse, pick counter, match lifecycle) on a fake clock. Only the edges are
 * scripted: the Live Client, the client phase, and what the screen shows.
 *
 * User report (2026-11-30): the first roll read, no later roll did, and the app did not
 * notice the game ending. Earlier tests never ran past one roll or through an end.
 * Level and death timing follow Riot's rules: later rolls open on a death at 7 / 11 / 15.
 */
import { mock } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-match-'));
process.env.ONETRICK_USER_DATA = dir;
process.env.OneDrive = dir; // The match log copy must never land in a real OneDrive.
// Every Electron object answers with itself; only the few values code reads are real.
const anything: unknown = new Proxy(function stub() { /* empty */ }, {
  get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator] : k === 'isDestroyed' || k === 'isCrashed' ? () => false : anything),
  apply: () => anything,
  construct: () => anything as object,
});
const electron = new Proxy({}, {
  get: (_t, k) => (k === 'app' ? { getPath: () => dir, getAppPath: () => process.cwd(), isPackaged: false, getVersion: () => 'test', on: () => undefined, whenReady: () => Promise.resolve() } : k === '__esModule' ? false : anything),
});
const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown };
const realLoad = loader._load;
loader._load = (id, ...rest) => (id === 'electron' ? electron : realLoad.call(Module, id, ...rest));

type Screen = string[] | 'plain' | 'blank';
interface World { live: boolean; time: number; level: number; dead: boolean; screen: Screen; ended: boolean; phase: string | null }
const world: World = { live: false, time: 0, level: 3, dead: false, screen: 'plain', ended: false, phase: null };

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
];

/** What the capture script prints for this screen: real cards (title + tag), gameplay text, or nothing. */
function scan(): string {
  const s = world.screen;
  const line = (text: string, cx: number, cy: number, h: number) => ({ text, rect: { x: (cx - 0.04 - 0.08) / 0.84, y: (cy - h / 2 - 0.18) / 0.62, w: 0.08 / 0.84, h: h / 0.62 } });
  const lines = Array.isArray(s)
    ? s.flatMap((t, i) => [line(t, [0.307, 0.5, 0.693][i], 0.408, 0.0157), line('Utility', [0.307, 0.5, 0.693][i], 0.433, 0.0102)])
    : s === 'plain' ? [line('LEVEL UP! +1', 0.5, 0.72, 0.016), line('Ashe', 0.6, 0.6, 0.016)] : [];
  // The gate says "cards" whatever is on screen: that is what it does on dark and busy maps.
  return ['__OT_OCR_LANG en-US__',
    `__OT_TARGET__${JSON.stringify({ pid: 4242, exe: 'League of Legends', class: 'RiotWindowClass', rect: '0,0,1920,1080', frame: '1612x669', black: false, fg: true, owner: true })}`,
    '__OT_CURSOR__{"x":0.5,"y":0.45}', '__OT_CARDS_VISIBLE 1__',
    ...lines.map((l) => l.text),
    `__OT_LINES__${JSON.stringify({ frame: [0.08, 0.18, 0.84, 0.62], lines })}`,
    ...(lines.length ? [] : ['__OT_EMPTY_FRAME__'])].join('\n') + '\n';
}

async function main(): Promise<void> {
  // The app loads axios through require: import() would stub a different copy.
  const axios = Module.createRequire(path.resolve('package.json'))('axios') as typeof import('axios').default;
  const { PsScriptWorker } = await import('../../electron/ps-worker');
  const { lcuSocket } = await import('../../electron/lcu-socket');
  const monitor = await import('../../electron/game-monitor');
  const { getOwnedMayhemAugmentIds, getMayhemPicksTaken, setMayhemPicksTaken } = await import('../../electron/mayhem-state');

  const players = () => [0, 1].map((i) => ({
    championName: i ? 'Jinx' : 'Blitzcrank', rawChampionName: `game_character_displayname_${i ? 'Jinx' : 'Blitzcrank'}`, isBot: false, isDead: i ? false : world.dead,
    items: [], level: world.level, position: '', riotId: i ? 'Foe#1' : 'Me#1', riotIdGameName: i ? 'Foe' : 'Me', riotIdTagLine: '1', summonerName: i ? 'Foe' : 'Me',
    scores: { kills: 0, deaths: 0, assists: 0, creepScore: 0, wardScore: 0 }, summonerSpells: {}, team: i ? 'CHAOS' : 'ORDER', respawnTimer: 0,
  }));
  const reply = (url: string): unknown => {
    if (!url.includes(':2999') || !world.live) return null;
    if (url.endsWith('/gamestats')) return { gameMode: 'KIWI', gameTime: world.time, mapName: 'Map12', mapNumber: 12 };
    if (url.endsWith('/playerlist')) return players();
    if (url.endsWith('/activeplayer')) return { riotId: 'Me#1', summonerName: 'Me', level: world.level, currentGold: 500, championStats: {} };
    if (url.endsWith('/eventdata')) return { Events: [{ EventID: 0, EventName: 'GameStart', EventTime: 0 }, ...(world.ended ? [{ EventID: 1, EventName: 'GameEnd', EventTime: world.time, Result: 'Win' }] : [])] };
    return {};
  };
  (axios as unknown as { get: unknown }).get = async (url: string) => {
    const data = reply(String(url));
    if (data === null) throw new Error('connect ECONNREFUSED');
    return { status: 200, data };
  };
  globalThis.fetch = (async () => { throw new Error('offline test'); }) as typeof fetch;
  let scans = 0;
  // Starts are counted at the source: one that ends again in the same tick is still a start.
  let starts = 0;
  const info = console.info;
  console.info = (...a: unknown[]) => { if (a[0] === '[match] started') starts += 1; else if (!String(a[0]).startsWith('[')) info(...a); };
  let scanMs = 180;
  PsScriptWorker.prototype.run = () => new Promise((resolve) => { scans += 1; const out = scan(); setTimeout(() => resolve({ out, err: '', code: 0 }), scanMs); });
  (lcuSocket as unknown as { start: () => void }).start = () => undefined;
  const phase = (p: string | null): void => { world.phase = p; (lcuSocket as unknown as { setPhase: (p: string | null) => void }).setPhase(p); };

  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
  const settle = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
  /** Advance the match clock; the world keeps answering while it does. */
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
  const start = async (): Promise<void> => {
    Object.assign(world, { live: true, time: 0.5, level: 3, dead: false, screen: 'plain', ended: false });
    phase('InProgress');
    await run(3);
  };
  const stop = async (): Promise<void> => {
    Object.assign(world, { live: false, screen: 'plain', ended: false });
    phase('EndOfGame');
    await run(30);
    phase('Lobby');
    await run(20);
    if (monitor.isCurrentlyInGame()) { phase(null); await run(200); }
  };
  /** Cards come up, the player thinks, picks, cards go. Reports when the panel showed and closed. */
  const roll = async (names: string[], o: { think?: number; respawnEarly?: boolean } = {}): Promise<{ showed: number; closed: number; steady: boolean }> => {
    world.screen = names;
    const showed = await until(o.think ?? 8, () => shown() === idsOf(names));
    if (o.respawnEarly) world.dead = false;
    let steady = showed >= 0;
    await run(4, () => { if (shown() !== idsOf(names)) steady = false; });
    world.screen = 'plain';
    const closed = await until(10, () => shown() === '');
    return { showed, closed, steady };
  };
  const toDeath = async (level: number): Promise<void> => {
    await run(60);
    world.level = level;
    await run(25); // Alive at the new level for a while: the roll opens on the next death.
    world.dead = true;
    await run(1.5);
  };
  const rest = async (): Promise<void> => { world.dead = false; await run(5); };

  monitor.startGameMonitor();
  await settle();

  /** All four rolls, with `first` describing what happens around the first one. */
  const match = async (label: string, first: () => Promise<void>, opt: { respawnEarly?: boolean; alive?: boolean; started?: boolean; unseenFirst?: boolean; hide?: boolean; countAhead?: boolean; slow?: boolean } = {}): Promise<void> => {
    if (!opt.started) await start();
    ok(monitor.isCurrentlyInGame(), `${label}: the match is seen`);
    await first();
    await rest();
    for (const [i, level] of [[1, 7], [2, 11], [3, 15]] as const) {
      await toDeath(level);
      if (opt.alive) { world.dead = false; await run(2); }
      if (opt.hide) { world.screen = ROLLS[i]; await run(5); world.screen = 'plain'; await run(12); }
      const r = await roll(ROLLS[i], { respawnEarly: opt.respawnEarly });
      ok(r.showed >= 0 && r.showed <= (label === 'ordinary' ? 2.4 : 4), `${label}: roll ${i + 1} (level ${level}) is read (${r.showed < 0 ? 'NEVER' : `${r.showed.toFixed(1)} s`})`);
      ok(r.steady, `${label}: roll ${i + 1} stays up while the cards are`);
      ok(r.closed >= 0 && r.closed <= (opt.slow ? 10 : 3), `${label}: roll ${i + 1} closes after the pick (${r.closed < 0 ? 'NEVER' : `${r.closed.toFixed(1)} s`})`);
      await rest();
    }
    const owned = getOwnedMayhemAugmentIds();
    const want = opt.unseenFirst ? 3 : 4;
    ok(owned.length === want, `${label}: ${want} augments are recorded (${owned.length}: ${owned.join(',')})`);
    if (!opt.countAhead) ok(getMayhemPicksTaken() === want, `${label}: ${want} picks are counted (${getMayhemPicksTaken()})`);
    await stop();
    ok(!monitor.isCurrentlyInGame(), `${label}: the match is over afterwards`);
  };
  const plainFirst = async (): Promise<void> => {
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0 && r.closed >= 0, `  roll 1 is read (${r.showed.toFixed(1)} s) and closes (${r.closed.toFixed(1)} s)`);
  };

  console.log('--- rolls: an ordinary match ---');
  await match('ordinary', plainFirst);
  console.log('--- rolls: the player respawns before choosing ---');
  await match('respawned', plainFirst, { respawnEarly: true });
  console.log('--- rolls: the cards were hidden with the blue button, then shown again ---');
  await match('hidden', async () => {
    world.screen = ROLLS[0];
    await run(5);
    world.screen = 'plain';
    await run(7);
    const r = await roll(ROLLS[0]);
    ok(r.showed >= 0, `  roll 1 comes back when the cards do (${r.showed.toFixed(1)} s)`);
  });
  console.log('--- rolls: a reroll with a slow animation ---');
  await match('rerolled', async () => {
    world.screen = ROLLS[0];
    await run(5);
    world.screen = 'blank';
    await run(4);
    await roll(['Deft', 'Twin Fire', 'Recursion']);
  });
  console.log('--- rolls: the reader misses four scans in a row mid-roll ---');
  await match('missed scans', async () => {
    world.screen = ROLLS[0];
    await run(4);
    world.screen = 'plain';
    await run(5.2);
    await roll(ROLLS[0]);
  });
  console.log('--- rolls: the first roll is never seen at all ---');
  await match('first unseen', async () => { await run(10); }, { unseenFirst: true });
  console.log('--- rolls: later rolls open after the respawn, alive ---');
  await match('alive', plainFirst, { alive: true });
  console.log('--- rolls: every roll is hidden for 12 s, then shown again ---');
  await match('hidden long', async () => {
    world.screen = ROLLS[0];
    await run(5);
    world.screen = 'plain';
    await run(12);
    await roll(ROLLS[0]);
  }, { hide: true });
  console.log('--- rolls: one card is rerolled, slowly, twice ---');
  await match('card reroll', async () => {
    world.screen = ROLLS[0];
    await run(5);
    for (const name of ['Deft', 'Recursion']) {
      world.screen = 'plain';
      await run(7);
      world.screen = [ROLLS[0][0], name, ROLLS[0][2]];
      await run(5);
    }
    await roll([ROLLS[0][0], 'Recursion', ROLLS[0][2]]);
  });
  console.log('--- rolls: the panel was dismissed with PageUp on the first roll ---');
  await match('dismissed', async () => {
    world.screen = ROLLS[0];
    await run(5);
    monitor.dismissMayhemAugmentPanelFromHotkey();
    await run(3);
    world.screen = 'plain';
    await run(5);
  }, { unseenFirst: true });

  console.log('--- rolls: the pick count runs two ahead (phantom picks) ---');
  await match('count ahead', async () => { await plainFirst(); await rest(); setMayhemPicksTaken(3); }, { countAhead: true });
  console.log('--- rolls: a slow PC, where one read outlasts the gap between two reads ---');
  scanMs = 1500;
  await match('slow PC', plainFirst, { slow: true });
  scanMs = 180;

  // ---- the end of a game ---------------------------------------------------
  const ending = async (label: string, how: () => Promise<void>, within: number): Promise<void> => {
    await start();
    await run(400);
    ok(monitor.isCurrentlyInGame(), `${label}: the match is running`);
    await how();
    const t = await until(within + 60, () => !monitor.isCurrentlyInGame());
    ok(t >= 0 && t <= within, `${label}: the end is noticed within ${within} s (${t < 0 ? 'NEVER' : `${t.toFixed(1)} s`})`);
    const before = starts;
    await run(20);
    ok(!monitor.isCurrentlyInGame() && starts === before, `${label}: the finished game does not start again on its end screen`);
    await stop();
    // The next game must be seen, even right after.
    await start();
    ok(monitor.isCurrentlyInGame(), `${label}: the next match is seen`);
    await run(5);
    await stop();
  };
  console.log('--- end: the game announces it, the client phase is stuck (his logs: never ended) ---');
  await ending('GameEnd, stuck phase', async () => { world.ended = true; }, 10);
  console.log('--- end: the game announces it and closes at once ---');
  await ending('GameEnd then closed', async () => { world.ended = true; await run(2); world.live = false; }, 10);
  console.log('--- end: the game announces it, the client moves on normally ---');
  await ending('GameEnd, normal', async () => { world.ended = true; await run(3); phase('PreEndOfGame'); }, 10);
  console.log('--- end: no announcement was read, the client says WaitForStats ---');
  await ending('WaitForStats', async () => { world.live = false; phase('WaitForStats'); }, 12);
  console.log('--- end: nothing was announced, the client is back in the lobby ---');
  await ending('lobby', async () => { world.live = false; phase('Lobby'); }, 16);
  console.log('--- end: the game vanished and the client phase is stuck ---');
  await ending('vanished, stuck phase', async () => { world.live = false; }, 185);

  console.log('--- end: a new game starts and the old one was never noticed ending ---');
  await start();
  await plainFirst();
  await rest();
  for (const [i, level] of [[1, 7], [2, 11], [3, 15]] as const) {
    await toDeath(level);
    await roll(ROLLS[i], { respawnEarly: true });
    await rest();
  }
  world.live = false;
  await run(30);
  Object.assign(world, { live: true, time: 0.5, level: 3, dead: false, screen: 'plain', ended: false });
  await run(6);
  await match('merged', plainFirst, { started: true });

  console.log('--- not the end: a hitch must never take the overlay down ---');
  await start();
  await run(400);
  let dropped = false;
  const watch = (): void => { if (!monitor.isCurrentlyInGame()) dropped = true; };
  world.live = false;
  await run(60, watch);
  world.live = true;
  world.time += 60;
  await run(10, watch);
  ok(!dropped, 'a 60 s Live Client dropout mid-game keeps the match');
  phase('PreEndOfGame');
  await run(5, watch);
  phase('InProgress');
  await run(5, watch);
  ok(!dropped, 'a false end-of-game phase while the clock moves keeps the match');
  phase('Reconnect');
  await run(30, watch);
  ok(!dropped, 'the Reconnect phase keeps the match');
  await stop();

  console.log('--- the match log database ---');
  await run(6);
  const { DatabaseSync } = await import('node:sqlite');
  const rows = (): Array<Record<string, unknown>> => {
    const db = new DatabaseSync(path.join(dir, 'matches.db'), { readOnly: true });
    try { return db.prepare('SELECT * FROM matches ORDER BY started_at').all(); } finally { db.close(); }
  };
  const saved = rows();
  ok(saved.length >= 25, `every simulated match was saved after it ended (${saved.length})`);
  ok(saved.some((r) => r.end_reason === 'game_end') && saved.some((r) => r.end_reason === 'new_game_clock'), 'with how each one ended');
  ok(saved[0].mode === 'mayhem' && saved[0].rolls === 4 && saved[0].picks === 4, `the ordinary match has its 4 rolls and 4 picks (${saved[0].rolls}, ${saved[0].picks})`);
  ok(!fs.existsSync(path.join(dir, 'One Trick', 'matches.db')), 'nothing is copied out unless it was turned on');
  const settings = await import('../../electron/app-settings');
  settings.updateAppSettings({ matchDbOneDrive: true });
  await monitor.saveMatchDb();
  ok(fs.existsSync(path.join(dir, 'One Trick', 'matches.db')), 'and is copied once it is');

  console.log(`    (${scans} scripted scans)`);
  monitor.stopGameMonitor();
  mock.timers.reset();
  if (failures) console.error(`verify:mayhem-full-match FAILED (${failures} check(s))`);
  else console.log('verify:mayhem-full-match ok');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
