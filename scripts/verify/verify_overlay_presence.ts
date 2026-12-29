/**
 * verify:overlay-presence - "the overlay disappears mid-game and comes back".
 *
 * Drives the REAL game monitor (tick, State Service, match lifecycle, payload
 * builder) on a fake clock. Only the edges are scripted: the Live Client HTTP
 * answers, the TCP witness on port 2999, and the client phase. Each scenario is
 * a mechanism that blanked or swapped the HUD in a live match:
 *
 *  1. A slow `/activeplayer` read made the payload name `allPlayers[0]` (the
 *     first blue player) as us: on red side the HUD was rebuilt around an enemy
 *     for a tick, then snapped back. Ranked and ARAM Mayhem.
 *  2. Live Client silence alone ended the match while the game was still
 *     running (busy, not gone): HUD down, dashboard over the game, match state
 *     wiped, then a "new" match started.
 *  3. When such an end does happen and the same game carries on, the match
 *     resumes with its Mayhem picks instead of starting over.
 *  4. Real ends still end at once.
 *
 * Plus the pure rules (port witness, resume, presenter ping verdict) and source
 * guards for the presenter's z-order guard and threading.
 */
import { mock } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import Module from 'node:module';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-presence-'));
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
const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown };
const realLoad = loader._load;
loader._load = (id, ...rest) => (id === 'electron' ? electron : realLoad.call(Module, id, ...rest));

let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};

interface World {
  live: boolean;
  /** HTTP side answers (false = every request times out, the game is busy or gone). */
  http: boolean;
  /** Port 2999 accepts TCP connections (the game process is alive). */
  port: boolean;
  time: number;
  level: number;
  dead: boolean;
  ended: boolean;
  mode: 'CLASSIC' | 'KIWI';
  /** `/activeplayer` fails on polls where this returns true. */
  activeFails: (poll: number) => boolean;
  /** The first blue player (allPlayers[0]) is dead: what a wrong lookup would report as "us". */
  blueOneDead: boolean;
}
const world: World = {
  live: false, http: true, port: true, time: 0, level: 3, dead: false, ended: false,
  mode: 'CLASSIC', activeFails: () => false, blueOneDead: false,
};

const BLUE = ['Garen', 'Amumu', 'Lux', 'Jinx', 'Thresh'];
const RED = ['Darius', 'Nunu', 'Ahri', 'Kaisa', 'Nautilus'];
const ME = 'Ahri';

function players(): unknown[] {
  const row = (champ: string, i: number, team: 'ORDER' | 'CHAOS') => {
    const me = champ === ME;
    const name = me ? 'Me' : `${team === 'ORDER' ? 'Blue' : 'Red'}${i + 1}`;
    return {
      championName: champ, rawChampionName: `game_character_displayname_${champ}`, isBot: false,
      isDead: me ? world.dead : team === 'ORDER' && i === 0 ? world.blueOneDead : false,
      items: [], level: me ? world.level : 9, position: ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'][i],
      riotId: `${name}#1`, riotIdGameName: name, riotIdTagLine: '1', summonerName: name,
      scores: { kills: 0, deaths: 0, assists: 0, creepScore: 0, wardScore: 0 }, summonerSpells: {}, team, respawnTimer: 0,
    };
  };
  // Me plays red side: allPlayers[0] is an enemy.
  return [...BLUE.map((c, i) => row(c, i, 'ORDER')), ...RED.map((c, i) => row(c, i, 'CHAOS'))];
}

async function main(): Promise<void> {
  const axios = Module.createRequire(path.resolve('package.json'))('axios') as typeof import('axios').default;
  const { lcuSocket } = await import('../../electron/lcu-socket');
  const monitor = await import('../../electron/game-monitor');
  const mayhemState = await import('../../electron/mayhem-state');

  let activePolls = 0;
  const reply = (url: string): unknown => {
    if (!url.includes(':2999') || !world.live) return null;
    if (!world.http) return null;
    if (url.endsWith('/gamestats')) {
      return world.mode === 'KIWI'
        ? { gameMode: 'KIWI', gameTime: world.time, mapName: 'Map12', mapNumber: 12 }
        : { gameMode: 'CLASSIC', gameTime: world.time, mapName: 'Map11', mapNumber: 11 };
    }
    if (url.endsWith('/playerlist')) return players();
    if (url.endsWith('/activeplayer')) {
      activePolls += 1;
      if (world.activeFails(activePolls)) return null;
      return { riotId: 'Me#1', riotIdGameName: 'Me', summonerName: 'Me', level: world.level, currentGold: 500, championStats: {} };
    }
    if (url.endsWith('/eventdata')) {
      return { Events: [{ EventID: 0, EventName: 'GameStart', EventTime: 0 }, ...(world.ended ? [{ EventID: 1, EventName: 'GameEnd', EventTime: world.time, Result: 'Win' }] : [])] };
    }
    return {};
  };
  (axios as unknown as { get: unknown }).get = async (url: string) => {
    const data = reply(String(url));
    if (data === null) throw new Error('timeout of 1200ms exceeded');
    return { status: 200, data };
  };
  globalThis.fetch = (async () => { throw new Error('offline test'); }) as typeof fetch;

  // The TCP witness: connect succeeds while the game process "listens".
  let portProbes = 0;
  (net as unknown as { connect: unknown }).connect = () => {
    portProbes += 1;
    const socket = new EventEmitter() as EventEmitter & { destroy: () => void };
    socket.destroy = () => undefined;
    setImmediate(() => socket.emit(world.live && world.port ? 'connect' : 'error', new Error('ECONNREFUSED')));
    return socket;
  };

  const starts: string[] = [];
  const info = console.info;
  console.info = (...a: unknown[]) => {
    const tag = String(a[0]);
    if (tag === '[match] started' || tag === '[match] resumed') starts.push(tag);
    else if (!tag.startsWith('[')) info(...a);
  };
  const dashboard: Array<{ active: boolean; at: number }> = [];
  monitor.setGameStateChangeHandler((active) => dashboard.push({ active, at: Date.now() }));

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
  type Payload = { inGame?: boolean; localPlayer?: { championName?: string; isDead?: boolean; level?: number } | null; enemies?: Array<{ championName: string }> };
  const payload = (): Payload => (monitor.getLastOverlayPayload() || {}) as Payload;
  const startMatch = async (mode: World['mode']): Promise<void> => {
    Object.assign(world, { live: true, http: true, port: true, time: 0.5, level: 3, dead: false, ended: false, mode, blueOneDead: false, activeFails: () => false });
    phase('InProgress');
    await run(4);
  };
  const endMatch = async (): Promise<void> => {
    world.ended = true;
    await run(3);
    Object.assign(world, { live: false, ended: false });
    phase('EndOfGame');
    await run(15);
    phase('Lobby');
    await run(15);
  };

  monitor.startGameMonitor();
  await settle();

  /* ---------- 1. identity: a slow /activeplayer must never swap the HUD ---------- */
  for (const mode of ['CLASSIC', 'KIWI'] as const) {
    console.log(`--- identity under flaky /activeplayer (${mode}, red side) ---`);
    await startMatch(mode);
    ok(monitor.isCurrentlyInGame(), `${mode}: the match is seen`);
    // The first blue player is dead the whole time; we are alive.
    world.blueOneDead = true;
    // Every third /activeplayer read times out (a big fight).
    world.activeFails = (n) => n % 3 === 0;
    const seen = new Set<string>();
    let deadReports = 0;
    let enemyListHadMe = false;
    let samples = 0;
    await run(90, () => {
      const p = payload();
      if (!p.localPlayer) return;
      samples += 1;
      seen.add(p.localPlayer.championName || '?');
      if (p.localPlayer.isDead) deadReports += 1;
      if ((p.enemies || []).some((e) => e.championName === ME)) enemyListHadMe = true;
    });
    ok(samples > 100, `${mode}: payloads were sampled (${samples})`);
    ok(seen.size === 1 && seen.has(ME), `${mode}: the HUD always names ${ME} as us (saw ${[...seen].join(', ')})`);
    ok(deadReports === 0, `${mode}: the HUD never reports us dead because an enemy is (${deadReports} ticks)`);
    ok(!enemyListHadMe, `${mode}: we never appear in our own enemy list`);
    // /activeplayer down for a long stretch: still us.
    world.activeFails = () => true;
    const seenLong = new Set<string>();
    await run(20, () => { const p = payload(); if (p.localPlayer) seenLong.add(p.localPlayer.championName || '?'); });
    ok(seenLong.size === 1 && seenLong.has(ME), `${mode}: 20 s with no /activeplayer at all still names ${ME} (saw ${[...seenLong].join(', ')})`);
    await endMatch();
    ok(!monitor.isCurrentlyInGame(), `${mode}: the match ends normally`);
  }

  /* ---------- 2. silence while the game still runs ---------- */
  console.log('--- the game stops answering HTTP but is still running ---');
  starts.length = 0;
  dashboard.length = 0;
  await startMatch('CLASSIC');
  await run(400); // past the 5 min mid-game proof
  world.http = false; // every read times out; the process still listens
  let droppedAt = -1;
  await run(300, () => { if (droppedAt < 0 && !monitor.isCurrentlyInGame()) droppedAt = world.time; });
  ok(droppedAt < 0, `a 5 min HTTP stall with the game alive keeps the match (ended at ${droppedAt < 0 ? 'never' : `${droppedAt.toFixed(0)} s`})`);
  ok(!dashboard.some((d) => !d.active), 'the dashboard is not restored over a running game');
  ok(portProbes > 0, `the port witness was asked (${portProbes} probes)`);
  world.http = true;
  await run(5);
  ok(monitor.isCurrentlyInGame() && payload().inGame === true, 'the HUD carries on when the game answers again');
  ok(starts.length === 1, `no second match was started (${starts.join(', ')})`);
  // Now the game really is gone: the port refuses.
  world.live = false;
  phase(null);
  let goneAfter = -1;
  const goneStart = Date.now();
  await run(240, () => { if (goneAfter < 0 && !monitor.isCurrentlyInGame()) goneAfter = (Date.now() - goneStart) / 1000; });
  ok(goneAfter > 0 && goneAfter <= 200, `a game that is really gone still ends (${goneAfter < 0 ? 'never' : `${goneAfter.toFixed(0)} s`})`);
  await run(25);
  ok(dashboard.some((d) => !d.active), 'the dashboard comes back after an unconfirmed end once the game stays gone');
  phase('Lobby');
  await run(15);

  /* ---------- 3. resume: the same game carries on after an unconfirmed end ---------- */
  console.log('--- an unconfirmed end, then the same game answers again ---');
  starts.length = 0;
  dashboard.length = 0;
  await startMatch('KIWI');
  await run(30);
  mayhemState.setMayhemPicksTaken(2);
  // LCU gone and the game silent and refusing (it is restarting its server).
  phase(null);
  world.http = false;
  world.port = false;
  let endedAt = -1;
  for (let s = 0; s < 150 && endedAt < 0; s += 1) {
    await run(1, () => { if (endedAt < 0 && !monitor.isCurrentlyInGame()) endedAt = world.time; });
  }
  ok(endedAt > 0, `silence with a refused port ends the match (${endedAt < 0 ? 'never' : `at ${endedAt.toFixed(0)} s`})`);
  // A blip: the game answers again well inside the dashboard delay.
  await run(8);
  ok(!dashboard.some((d) => !d.active), 'the dashboard waits before coming back after an unconfirmed end');
  // The same game answers again, clock carried on.
  world.http = true;
  world.port = true;
  phase('InProgress');
  await run(5);
  ok(monitor.isCurrentlyInGame(), 'the same game is followed again');
  ok(starts[starts.length - 1] === '[match] resumed', `it resumes rather than starting a new match (${starts.join(', ')})`);
  ok(mayhemState.getMayhemPicksTaken() === 2, `Mayhem picks survive the resume (${mayhemState.getMayhemPicksTaken()})`);
  ok(payload().localPlayer?.championName === ME, 'the HUD names us again after the resume');
  await run(30);
  ok(!dashboard.some((d) => !d.active), 'the dashboard never popped over the resumed game');
  await endMatch();

  /* ---------- 4. a real end is still immediate ---------- */
  console.log('--- a real end ---');
  dashboard.length = 0;
  await startMatch('CLASSIC');
  await run(60);
  world.ended = true;
  await run(3);
  ok(!monitor.isCurrentlyInGame(), 'GameEnd ends the match at once');
  ok(dashboard.some((d) => !d.active), 'the dashboard comes back at once after a confirmed end');
  Object.assign(world, { live: false, ended: false });
  phase('EndOfGame');
  await run(15);
  phase('Lobby');
  await run(15);

  monitor.stopGameMonitor();
  mock.timers.reset();
  console.info = info;
}

async function pure(): Promise<void> {
  console.log('--- pure rules ---');
  const lifecycle = await import('../../electron/match-lifecycle');
  const { resolveLocalPlayer } = await import('../../electron/live-client');
  const { presenterPingVerdict } = await import('../../electron/presenter-supervisor');

  const all = players() as Array<{ championName: string; riotId: string }>;
  const active = { riotId: 'Me#1', summonerName: 'Me' };
  ok(resolveLocalPlayer({ allPlayers: all as never, activePlayer: active as never }).player?.championName === ME, 'resolve: /activeplayer names us');
  ok(resolveLocalPlayer({ allPlayers: all as never, activePlayer: undefined as never }, { riotId: 'Me#1' }).player?.championName === ME, 'resolve: a remembered identity names us without /activeplayer');
  const stranger = resolveLocalPlayer({ allPlayers: all as never, activePlayer: undefined as never }, { riotId: 'Nobody#9' });
  ok(stranger.player === null && stranger.source === 'none', 'resolve: a known identity that is not in the list never picks a stranger');
  const blind = resolveLocalPlayer({ allPlayers: all as never, activePlayer: undefined as never });
  ok(blind.source === 'first', 'resolve: with nothing known, the first row is only a labelled guess');
  ok(resolveLocalPlayer({ allPlayers: all as never, activePlayer: { level: 3 } as never }, { riotId: 'Me#1' }).player?.championName === ME, 'resolve: an /activeplayer without identity fields does not override the memory');

  const now = 1_000_000;
  ok(lifecycle.silenceEndDecision({ reason: 'game_end', now, liveSilenceMs: 0, probe: null }) === 'end', 'witness: GameEnd never waits on the port');
  ok(lifecycle.silenceEndDecision({ reason: 'terminal_phase:EndOfGame held 9s', now, liveSilenceMs: 0, probe: { at: now, alive: true } }) === 'end', 'witness: the end screen ends even though the game still listens');
  ok(lifecycle.silenceEndDecision({ reason: 'live_silent 190s phase=InProgress', now, liveSilenceMs: 190_000, probe: null }) === 'probe', 'witness: silence without a probe asks first');
  ok(lifecycle.silenceEndDecision({ reason: 'live_silent 190s phase=InProgress', now, liveSilenceMs: 190_000, probe: { at: now - 1000, alive: true } }) === 'hold', 'witness: silence with the port alive holds');
  ok(lifecycle.silenceEndDecision({ reason: 'live_silent 190s phase=InProgress', now, liveSilenceMs: 190_000, probe: { at: now - 1000, alive: false } }) === 'end', 'witness: silence with the port refused ends');
  ok(lifecycle.silenceEndDecision({ reason: 'live_silent 190s phase=InProgress', now, liveSilenceMs: 190_000, probe: { at: now - 60_000, alive: true } }) === 'probe', 'witness: a stale probe does not count');
  ok(lifecycle.silenceEndDecision({ reason: 'menu_phase:Lobby live_silent 20s', now, liveSilenceMs: 20_000, probe: { at: now, alive: true } }) === 'hold', 'witness: a menu phase while the game still listens holds');
  ok(lifecycle.silenceEndDecision({ reason: 'live_silent 700s phase=null', now, liveSilenceMs: lifecycle.LIVE_PORT_HOLD_MAX_MS, probe: { at: now, alive: true } }) === 'end', 'witness: a hung game cannot hold the HUD forever');
  ok(!lifecycle.endIsConfirmed('live_silent 61s phase=null') && lifecycle.endIsConfirmed('game_end') && lifecycle.endIsConfirmed('terminal_phase:EndOfGame held 9s'), 'confirmed: only silence is unconfirmed');

  const base = { endedGameTime: 600, endedByGame: false, endConfirmed: false, msSinceEnd: 30_000 };
  ok(lifecycle.isResumedMatch({ ...base, liveGameTime: 640 }), 'resume: the clock carries on after an unconfirmed end');
  ok(!lifecycle.isResumedMatch({ ...base, liveGameTime: 20 }), 'resume: a low clock is a new game');
  ok(!lifecycle.isResumedMatch({ ...base, endConfirmed: true, liveGameTime: 640 }), 'resume: never after a confirmed end');
  ok(!lifecycle.isResumedMatch({ ...base, endedByGame: true, liveGameTime: 640 }), 'resume: never after GameEnd');
  ok(!lifecycle.isResumedMatch({ ...base, msSinceEnd: lifecycle.RESUME_WINDOW_MS + 1, liveGameTime: 640 }), 'resume: not after the resume window');
  ok(!lifecycle.isResumedMatch({ ...base, endedGameTime: null, liveGameTime: 640 }), 'resume: needs an ended match');

  const ping = { pingEveryMs: 5000, timeoutMs: 15000 };
  ok(presenterPingVerdict({ ...ping, now: 20_000, lastTickAt: 15_000, outstandingSince: 4_000 }) === 'timeout', 'ping: 16 s unanswered on an on-time tick is a timeout');
  ok(presenterPingVerdict({ ...ping, now: 30_000, lastTickAt: 10_000, outstandingSince: 9_000 }) === 'loop-stalled', 'ping: a tick 20 s late is our stall, not the presenter');
  ok(presenterPingVerdict({ ...ping, now: 20_000, lastTickAt: 15_000, outstandingSince: null }) === 'ok', 'ping: nothing outstanding is ok');
  ok(presenterPingVerdict({ ...ping, now: 20_000, lastTickAt: 15_000, outstandingSince: 10_000 }) === 'ok', 'ping: 10 s outstanding is still ok');
  ok(presenterPingVerdict({ ...ping, now: 5_000, lastTickAt: 0, outstandingSince: null }) === 'ok', 'ping: the first tick is ok');
}

function sources(): void {
  console.log('--- source guards ---');
  const read = (rel: string): string => fs.readFileSync(rel, 'utf8').replace(/\r\n/g, '\n');
  const c = read('native/presenter/presenter.c');
  const zguard = Number((c.match(/#define ZGUARD_MS (\d+)/) || [])[1]);
  ok(zguard > 0 && zguard <= 100, `presenter: the z-order guard runs at least every 100 ms (ZGUARD_MS=${zguard})`);
  ok(/SetTimer\(g_hwnd, TIMER_ZGUARD, ZGUARD_MS/.test(c), 'presenter: the guard is a plain timer');
  ok(!c.includes('SetWinEventHook') && !c.includes('SetWindowsHookEx'), 'presenter: still no hooks (PLAN.md)');
  ok(c.includes('GetForegroundWindow()') && /foregroundChanged/.test(c), 'presenter: a foreground change re-arms the guard at once');
  ok(c.includes('isCloaked') && c.includes('FIGHT_LIFTS'), 'presenter: cloaked windows are ignored and a z-order fight is rate limited');
  const pipeStart = c.indexOf('static DWORD WINAPI PipeThread');
  const pipeEnd = c.indexOf('static DWORD WINAPI ConnectThread');
  const pipe = c.slice(pipeStart, pipeEnd);
  ok(pipeStart > 0 && pipeEnd > pipeStart, 'presenter: PipeThread found');
  for (const call of ['ShowWindow', 'SetWindowPos', 'UpdateLayeredWindow', 'SetWindowLongPtr', 'SetWindowDisplayAffinity', 'applyShow(', 'applyClickThrough(', 'applyCapture(', 'present()']) {
    ok(!pipe.includes(call), `presenter: the pipe thread never calls ${call}`);
  }
  ok(/case WM_APP_SHOW:[\s\S]*applyShow/.test(c) && /case WM_APP_PRESENT:[\s\S]*present\(\)/.test(c), 'presenter: show and present run on the UI thread');
  const frameFn = c.slice(c.indexOf('static void applyFrame('), c.indexOf('static void applyClickThrough('));
  ok(frameFn.includes('requestPresent()') && !frameFn.includes('UpdateLayeredWindow'), 'presenter: a frame only copies pixels and requests a present');

  const driver = read('electron/overlay-presenter.ts');
  ok(/private markDown[\s\S]*?this\.scheduleHeal\(Date\.now\(\)\)/.test(driver), 'driver: a presenter that goes down schedules its own respawn');
  ok(/action\.kind === 'wait'[\s\S]{0,80}this\.scheduleHeal\(action\.untilMs\)/.test(driver), 'driver: a backoff wait re-arms the heal timer');
  ok(driver.includes('presenterPingVerdict'), 'driver: ping timeouts use the stall-aware verdict');

  const win = read('electron/overlay-window.ts');
  const keep = win.slice(win.indexOf('export function keepOverlayOnTop'), win.indexOf('export function showOverlay'));
  ok(keep.includes('win.moveTop()'), 'electron overlay: the keep-on-top poll lifts the window during a match');
  ok(/KEEP_ON_TOP_ELECTRON_MATCH_MS = 2_000/.test(win), 'electron overlay: it runs every 2 s during a match');
  const gm = read('electron/game-monitor.ts');
  ok(gm.includes('overlayKeepOnTopIntervalMs()'), 'game monitor: keep-on-top cadence follows the backend');
  ok(!/findLocalPlayer\(/.test(gm), 'game monitor: never uses the blind local-player lookup');
  const ss = read('electron/state-service.ts');
  ok(/activePlayer: activePlayer \?\? lastActivePlayer/.test(ss), 'state service: a failed /activeplayer read reuses the last good one');
}

main()
  .then(pure)
  .then(sources)
  .then(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    if (failures) {
      console.error(`verify:overlay-presence FAILED (${failures} check(s))`);
      process.exit(1);
    }
    console.log('verify:overlay-presence ok');
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
