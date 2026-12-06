/**
 * State Service — the Electron-side adapter around `src/logic/stateEngine.ts`.
 *
 * This is the only place that reads the Live Client for game state. It owns the
 * 600 ms timer; the engine owns the EventID cursor, the event bus and the
 * objective timers. `game-monitor.ts` became a *consumer* of this module: it
 * reads the cached board on its own (slower) HUD cadence instead of doing its
 * own network fetch, so the HUD render rate and the state sample rate are
 * decoupled.
 *
 * Every read is a granular endpoint. `/allgamedata` is never polled here.
 *
 * Compliance: localhost only, read-only. Nothing here sends input or touches
 * the League process.
 */

import { userDataDir } from './paths';
import fs from 'fs';
import path from 'path';
import {
    createStateEngine,
    mergeLiveBoard,
    type LiveBoardParts,
    type StateEngine,
    type StateEngineStatus,
    type StatePollResult,
} from '../src/logic/stateEngine';
import type { GameEvent, GameState, LiveBoardLike, ObjectiveTimers } from '../src/logic/gameState';
import {
    fetchActivePlayer,
    fetchActivePlayerAbilities,
    fetchEventData,
    fetchGameStats,
    fetchPlayerList,
    type LiveClientAllGameData,
    type LiveClientGameData,
} from './live-client';
import {
    createLatencyRecorder,
    timeAsync,
    type LatencyRecorder,
    type LatencySummary,
} from '../src/logic/latencyStats';

/** The State Service sample rate. Events must land within a fight's reaction window. */
export const POLL_MS = 600;
/** In-game with the HUD hidden: still sample for timers/events, but far less often. */
export const HIDDEN_POLL_MS = 4000;
/** Idle probe: engaged but no match running yet (lobby / loading screen). */
export const IDLE_PROBE_MS = 2000;
/** `playerlist` is the big payload and changes slowly — read every Nth poll. */
const PLAYERLIST_EVERY = 4;
/** Debug log rotation cap. */
const LOG_MAX_BYTES = 2 * 1024 * 1024;

let engine: StateEngine | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let engaged = false;
let pollIndex = 0;
let inFlight = false;
/** Whether the HUD is currently hidden (user toggle or overlay disabled). */
let hudHidden = false;
/** Last good reads for the endpoints we poll less often. */
let lastPlayers: LiveBoardParts['players'] = null;
/**
 * Last good `/activeplayer`. It names the local player, so a board without it
 * made every consumer guess who we are (see resolveLocalPlayer). A slow read
 * now reuses the previous one, like `playerlist` already did.
 */
let lastActivePlayer: LiveBoardParts['activePlayer'] = null;
let lastAbilities: LiveBoardParts['abilities'] = null;
let lastClock: LiveClientGameData | null = null;
/** Self level from the most recent successful `activeplayer` read. */
let lastSelfLevel: number | null = null;
/** Self level at the last successful `activeplayerabilities` read. */
let lastAbilitiesLevel: number | null = null;
/** Polls since the last successful abilities read; drives unspent-point refreshes. */
let pollsSinceAbilitiesFetch = 0;
/** Date.now() when the observed self level last changed; null until a level is seen. */
let lastSelfLevelChangeAt: number | null = null;
/** Last merged board — what game-monitor reads instead of doing its own fetch. */
let lastBoard: LiveClientAllGameData | null = null;
/**
 * Generation of the cached board. `clearStateBoard()` bumps it so a poll that
 * was already in flight when the match ended discards its result instead of
 * resurrecting lastBoard/lastClock (the cache void must stick).
 */
let boardGeneration = 0;
/** Per-match latency samples for the endpoint reads and the engine poll/merge. */
const latencyRecorder: LatencyRecorder = createLatencyRecorder();
let loggedLines = 0;
let logBuffer: string[] = [];
let logFlushTimer: ReturnType<typeof setTimeout> | null = null;

function logFilePath(): string {
    return path.join(userDataDir(), 'logs', 'state-service.log');
}

/** Size-capped rotation: state-service.log → state-service.log.1, then start fresh. */
function rotateIfNeeded(file: string): void {
    try {
        if (fs.statSync(file).size < LOG_MAX_BYTES) return;
        const rolled = `${file}.1`;
        if (fs.existsSync(rolled)) fs.unlinkSync(rolled);
        fs.renameSync(file, rolled);
    } catch {
        // No file yet, or the OS refused the rename. Never fatal.
    }
}

let logChain: Promise<void> = Promise.resolve();

function flushLog(): void {
    if (logFlushTimer) {
        clearTimeout(logFlushTimer);
        logFlushTimer = null;
    }
    if (!logBuffer.length) return;
    const chunk = `${logBuffer.join('\n')}\n`;
    logBuffer = [];
    // Disk IO stays off the Live Client poll. A sync append here hitches the match.
    logChain = logChain
        .then(async () => {
            const file = logFilePath();
            await fs.promises.mkdir(path.dirname(file), { recursive: true });
            rotateIfNeeded(file);
            await fs.promises.appendFile(file, chunk, 'utf8');
        })
        .catch(() => {
            // Logging must never break the state loop.
        });
}

function mirrorNewLogLines(): void {
    if (!engine) return;
    const lines = engine.log();
    if (lines.length <= loggedLines) {
        loggedLines = lines.length;
        return;
    }
    logBuffer.push(...lines.slice(loggedLines));
    loggedLines = lines.length;
    if (logBuffer.length >= 40 || !engaged) {
        flushLog();
        return;
    }
    if (!logFlushTimer) {
        logFlushTimer = setTimeout(flushLog, 2000);
        logFlushTimer?.unref?.();
    }
}

/**
 * Pure cadence policy for `activeplayerabilities`: ability ranks only change on
 * level-up, so fetch on the first read and afterwards only when the level from
 * the most recent `activeplayer` read differs from the level at the last
 * successful abilities fetch.
 */
export function shouldFetchAbilities(
    lastFetchedLevel: number | null,
    knownLevel: number | null
): boolean {
    return lastFetchedLevel === null || (knownLevel !== null && knownLevel !== lastFetchedLevel);
}

/**
 * Pure refresh policy for the separate moments of a level-up and the skill point
 * being spent. If the last abilities payload still shows an unspent point, poll
 * it again a few times shortly after the level change instead of waiting for the
 * next level-up to update the cached ranks.
 */
export function shouldRefreshUnspentAbilities(input: {
    ranksSum: number | null;
    level: number | null;
    pollsSinceAbilitiesFetch: number;
    msSinceLevelChange: number | null;
}): boolean {
    return (
        input.ranksSum !== null &&
        input.level !== null &&
        input.ranksSum < input.level &&
        input.pollsSinceAbilitiesFetch >= 5 &&
        input.msSinceLevelChange !== null &&
        input.msSinceLevelChange <= 30_000
    );
}

const ABILITY_SLOTS = ['Q', 'W', 'E', 'R'] as const;

/** Sum of the four basic ability ranks in an abilities payload, or null if none. */
function abilityRanksSum(abilities: LiveBoardParts['abilities']): number | null {
    if (!abilities) return null;
    return ABILITY_SLOTS.reduce((sum, slot) => {
        const rank = abilities[slot]?.abilityLevel;
        return sum + (typeof rank === 'number' && Number.isFinite(rank) ? rank : 0);
    }, 0);
}

/**
 * One board read across the granular endpoints.
 *
 * `gamestats` is read first because it is the liveness proof and the cheap game
 * clock — and it gates `/eventdata`, which can only feed a board once the
 * clock read succeeded (a failed clock read means no board this poll anyway,
 * so skipping eventdata saves a second HTTP read exactly when the poll is
 * already failing). `playerlist` is staggered every 4th poll (the big payload
 * changes slowly and its last good value is reused between). `activeplayer` is
 * read every poll and its level drives `activeplayerabilities`: abilities are
 * fetched on the first read and then only when the level changes (ability ranks
 * only change on level-up). A failed staggered read keeps its last good value
 * instead of voiding the board; a failed abilities read leaves the level that
 * triggered it untouched so it retries on the next poll.
 */
async function fetchBoardParts(): Promise<LiveBoardLike | null> {
    const generationAtPollStart = boardGeneration;
    pollIndex += 1;
    pollsSinceAbilitiesFetch += 1;
    const now = Date.now();
    const wantPlayers = pollIndex % PLAYERLIST_EVERY === 0;
    const wantAbilities =
        shouldFetchAbilities(lastAbilitiesLevel, lastSelfLevel) ||
        shouldRefreshUnspentAbilities({
            ranksSum: abilityRanksSum(lastAbilities),
            level: lastSelfLevel,
            pollsSinceAbilitiesFetch,
            msSinceLevelChange:
                lastSelfLevelChangeAt === null ? null : now - lastSelfLevelChangeAt,
        });

    const gameData = await timeAsync(latencyRecorder, 'http.gamestats', fetchGameStats);
    const [events, activePlayer, players, abilities] = await Promise.all([
        gameData
            ? timeAsync(latencyRecorder, 'http.eventdata', fetchEventData)
            : Promise.resolve(null),
        timeAsync(latencyRecorder, 'http.activeplayer', fetchActivePlayer),
        wantPlayers
            ? timeAsync(latencyRecorder, 'http.playerlist', fetchPlayerList)
            : Promise.resolve(null),
        wantAbilities
            ? timeAsync(latencyRecorder, 'http.abilities', fetchActivePlayerAbilities)
            : Promise.resolve(null),
    ]);

    if (players) lastPlayers = players;
    if (activePlayer && stateBoardGenerationValid(generationAtPollStart)) lastActivePlayer = activePlayer;
    // A clearStateBoard() that ran while this poll was in flight means the
    // match ended mid-read: publishing a late clock/board would bring
    // readLiveBoard()/readLiveClock() back to life after they were voided.
    if (gameData && stateBoardGenerationValid(generationAtPollStart)) lastClock = gameData;
    const activePlayerLevel =
        typeof activePlayer?.level === 'number' && Number.isFinite(activePlayer.level)
            ? activePlayer.level
            : null;
    if (abilities) {
        lastAbilities = abilities;
        // The level that triggered this read. First poll: take it from this
        // poll's activeplayer if no earlier read had supplied one.
        lastAbilitiesLevel = lastSelfLevel ?? activePlayerLevel;
        pollsSinceAbilitiesFetch = 0;
    }
    // Remember the level from the most recent successful activeplayer read.
    if (activePlayerLevel !== null && activePlayerLevel !== lastSelfLevel) {
        lastSelfLevel = activePlayerLevel;
        lastSelfLevelChangeAt = now;
    }

    const board = mergeLiveBoard({
        events,
        activePlayer: activePlayer ?? lastActivePlayer,
        players: players ?? lastPlayers,
        gameData,
        abilities: abilities ?? lastAbilities,
    });
    // `mergeLiveBoard` reconstructs exactly the `/allgamedata` shape from the
    // same four endpoints that endpoint is built from, so the non-null result is
    // the board the rest of the app already consumes. The assertion is purely a
    // type-level one: `mergeLiveBoard` is typed against the structural
    // `LiveBoardLike` so it stays Electron-free and unit-testable.
    // A poll invalidated by clearStateBoard()/resetStateService() while awaiting HTTP
    // belongs to an ended match: neither cache it nor hand it to the engine.
    if (!stateBoardGenerationValid(generationAtPollStart)) return null;
    if (board) lastBoard = board as LiveClientAllGameData;
    return board;
}

function ensureEngine(): StateEngine {
    if (engine) return engine;
    engine = createStateEngine({ fetchBoard: fetchBoardParts });
    return engine;
}

/**
 * Pure cadence policy: idle probing ignores the HUD, in-game slows down when the
 * HUD is hidden because nothing is rendering the samples.
 */
export function stateServiceCadence(inGame: boolean, hudHidden: boolean): number {
    if (!inGame) return IDLE_PROBE_MS;
    return hudHidden ? HIDDEN_POLL_MS : POLL_MS;
}

function cadence(): number {
    return stateServiceCadence(ensureEngine().status().inGame, hudHidden);
}

/** The cadence the next schedule will use. */
export function getStateServiceCadenceMs(): number {
    return cadence();
}

/**
 * Set whether the HUD is hidden. A change while engaged reschedules the pending
 * timer so the new cadence takes effect immediately (going visible must not wait
 * out a 4000 ms hidden interval). `scheduleNext` keeps a single timer and the
 * `inFlight` guard keeps a second concurrent tick from starting.
 */
export function setStateServiceHudHidden(hidden: boolean): void {
    if (hudHidden === hidden) return;
    hudHidden = hidden;
    if (engaged && timer) scheduleNext();
}

export function isStateServiceHudHidden(): boolean {
    return hudHidden;
}

function scheduleNext(): void {
    if (!engaged) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
        timer = null;
        void tick();
    }, cadence());
}

async function tick(): Promise<void> {
    if (!engaged || inFlight) {
        if (engaged) scheduleNext();
        return;
    }
    inFlight = true;
    try {
        // 'poll' covers the whole pollOnce, including the HTTP reads it drives.
        await timeAsync(latencyRecorder, 'poll', () => ensureEngine().pollOnce());
        if (engaged) mirrorNewLogLines();
    } catch (error) {
        // The engine already turns read failures into state. This catch is for
        // anything the engine could not absorb, and must not kill the loop.
        console.warn('[state] poll failed:', error);
    } finally {
        inFlight = false;
        if (engaged) scheduleNext();
    }
}

/* ------------------------------------------------------------------ *
 * Public API — game-monitor.ts consumes this
 * ------------------------------------------------------------------ */

/** Start the sample loop. Idempotent. */
export function startStateService(): void {
    ensureEngine();
    const wasEngaged = engaged;
    engaged = true;
    if (timer || inFlight) return;
    // Read once immediately so a match that is already running is picked up on
    // the first tick instead of after one idle-probe interval.
    if (!wasEngaged) void tick();
    else scheduleNext();
}

/** Stop sampling. The last state is retained but marked as not polling. */
export function stopStateService(): void {
    engaged = false;
    if (timer) clearTimeout(timer);
    timer = null;
    ensureEngine().setPolling(false);
    lastBoard = null;
    lastClock = null;
    lastPlayers = null;
    lastActivePlayer = null;
    lastAbilities = null;
    lastSelfLevel = null;
    lastAbilitiesLevel = null;
    pollsSinceAbilitiesFetch = 0;
    lastSelfLevelChangeAt = null;
    pollIndex = 0;
    latencyRecorder.reset();
    flushLog();
}
/**
 * Whether the Live Client is worth reading at all. game-monitor drives this from
 * its own lifecycle knowledge (LCU phase present, or a match already running),
 * so the service does not have to duplicate that policy.
 */
export function setStateServiceEngaged(next: boolean): void {
    if (engaged === next) return;
    engaged = next;
    ensureEngine().setPolling(next);
    if (next) {
        if (!timer && !inFlight) scheduleNext();
        return;
    }
    if (timer) clearTimeout(timer);
    timer = null;
}

/**
 * Latest merged board from the last poll — **no IO, never blocks.**
 * Returns null when no poll has ever succeeded (not in game yet).
 */
export function readLiveBoard(): LiveClientAllGameData | null {
    const status = engine?.status();
    if (!status || status.lastSuccessAt === 0 || !status.inGame) return null;
    return lastBoard;
}

/** Cheap game clock from the last successful `gamestats` read. */
export function readLiveClock(): LiveClientGameData | null {
    if (!lastClock) return null;
    const status = engine?.status();
    if (!status?.inGame) return null;
    return lastClock;
}

export function getGameState(): GameState | null {
    return engine?.snapshot() ?? null;
}

export function getObjectiveTimers(): ObjectiveTimers | null {
    return engine?.timers() ?? null;
}

export function getRecentGameSnapshots(): GameState[] {
    return engine?.recentSnapshots() ?? [];
}

export function getRecentGameEvents(): GameEvent[] {
    return engine?.events() ?? [];
}

export function getStateServiceStatus(): StateEngineStatus | null {
    return engine?.status() ?? null;
}

/** Latest per-name latency summary collected since the current match began. */
export function getLatencySummary(): Record<string, LatencySummary> {
    return latencyRecorder.summary();
}

/** Add a sample to the shared recorder (used by the HUD and OCR timers). */
export function recordLatency(name: string, ms: number): void {
    latencyRecorder.record(name, ms);
}

/** Rotating debug log — in-memory ring plus the size-capped file on disk. */
export function getStateServiceLog(limit = 200): string[] {
    return engine?.log(limit) ?? [];
}

/** Subscribe to every newly-seen Live Client event, exactly once each. */
export function onGameEvent(listener: (event: GameEvent) => void): () => void {
    return ensureEngine().onEvent(listener);
}

/** Subscribe to state updates. Fires on every successful poll. */
export function onGameState(
    listener: (state: GameState, result: StatePollResult) => void
): () => void {
    return ensureEngine().onState(listener);
}

/**
 * Drop cursor, events, timers and snapshots. Called on match start so a new
 * game's EventIDs (which restart at 0) can never be mistaken for old ones.
 */
export function resetStateService(reason = 'match start'): void {
    boardGeneration += 1;
    lastBoard = null;
    lastClock = null;
    lastPlayers = null;
    lastActivePlayer = null;
    lastAbilities = null;
    lastSelfLevel = null;
    lastAbilitiesLevel = null;
    pollsSinceAbilitiesFetch = 0;
    lastSelfLevelChangeAt = null;
    pollIndex = 0;
    latencyRecorder.reset();
    ensureEngine().reset(reason);
}


/**
 * Void only the cached live board and clock. Called at match end so a late
 * poll (already in flight when the game ended) cannot hand the monitor a
 * fresh board and make readLiveBoard()/readLiveClock() non-null again — which
 * would let a late liveTick restart the whole match lifecycle (beginMatch)
 * after the overlay was torn down.
 */
export function clearStateBoard(): void {
    boardGeneration += 1;
    lastBoard = null;
    lastClock = null;
}

/**
 * Current board-generation counter, bumped by every `clearStateBoard()` call.
 * Exposed for the verify harness to exercise the in-flight poll guard.
 */
export function getStateBoardGeneration(): number {
    return boardGeneration;
}

/**
 * True when a poll that captured `generationAtPollStart` may still publish its
 * board/clock into the cache. A clearStateBoard() in between (e.g. match end
 * while the poll was awaiting HTTP) makes the poll's result stale.
 */
export function stateBoardGenerationValid(generationAtPollStart: number): boolean {
    return generationAtPollStart === boardGeneration;
}

export { rotateIfNeeded, LOG_MAX_BYTES, logFilePath, flushLog, fetchBoardParts };
