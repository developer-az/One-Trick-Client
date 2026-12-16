/**
 * When a match is allowed to take the overlay down.
 *
 * A dropped League client socket, a slow Live Client read, or one bad
 * gameflow event must not hide the HUD in the middle of a game. The overlay
 * stays up until League is actually done, or until the game process itself
 * has been gone for a long time.
 */

export const IN_GAME_PHASES = ['InProgress', 'GameStart', 'Reconnect'] as const;

export const TERMINAL_PHASES = ['WaitForStats', 'PreEndOfGame', 'EndOfGame'] as const;

/** Client is back in a menu. These are real, but they can flap for one event. */
export const OUT_OF_GAME_PHASES = [
    'None',
    'Lobby',
    'Matchmaking',
    'ReadyCheck',
    'ChampSelect',
    'FailedToLaunch',
    'TerminatedInError',
] as const;

/** Post-game phase must sit this long, with the live clock stopped, before the HUD closes. */
export const TERMINAL_PHASE_HOLD_MS = 8_000;

/** Menu phase plus a dead Live Client — long enough to ignore a one-frame flap. */
export const OUT_OF_GAME_HOLD_MS = 12_000;

/**
 * No Live Client proof at all (full payload or the cheap clock) and no
 * in-game phase. A teamfight hitch is a few seconds; a closed game is not.
 */
export const LIVE_SILENCE_END_MS = 60_000;

/** When the match clock is deep into the game, tolerate longer Live Client / LCU gaps. */
export const LIVE_SILENCE_MIDGAME_END_MS = 180_000;

/** Trusted clock past this point proves a live match; a short socket drop is not game over. */
const MIDGAME_PROOF_SEC = 300;

export { LIVE_CLOCK_ADVANCE_SEC, isMatchLoading, type MatchLoadingInput } from '../src/logic/matchLoading';
import { LIVE_CLOCK_ADVANCE_SEC } from '../src/logic/matchLoading';

const IN_GAME = new Set<string>(IN_GAME_PHASES);
const TERMINAL = new Set<string>(TERMINAL_PHASES);
const OUT_OF_GAME = new Set<string>(OUT_OF_GAME_PHASES);

export function isInGamePhase(phase: string | null | undefined): boolean {
    return !!phase && IN_GAME.has(phase);
}

export function isTerminalPhase(phase: string | null | undefined): boolean {
    return !!phase && TERMINAL.has(phase);
}

export function isOutOfGamePhase(phase: string | null | undefined): boolean {
    return !!phase && OUT_OF_GAME.has(phase);
}

export interface EndMatchInput {
    phase: string | null;
    /** Milliseconds since allgamedata or gamestats last answered. */
    liveSilenceMs: number;
    /** How long `phase` has been the current phase. */
    phaseHeldMs: number;
    /** Clock from the read that just succeeded, or null when this tick got nothing. */
    liveGameTime: number | null;
    /** Last clock we accepted from a successful read. */
    trustedGameTime: number;
    /** The game itself announced its end (Live Client `GameEnd` event). */
    gameEnded?: boolean;
}

/** A clock this far behind the trusted one belongs to another game. */
export const NEW_GAME_CLOCK_BACK_SEC = 60;

/** The clock jumped back: the match we were following is over and a new one is running. */
export function liveClockRestarted(liveGameTime: number | null, trustedGameTime: number): boolean {
    return liveGameTime != null && liveGameTime < trustedGameTime - NEW_GAME_CLOCK_BACK_SEC;
}

/**
 * The end screen keeps answering the Live Client for a while: that board must not
 * start the finished game again. A lower clock, or a moving one, is a real game.
 */
export function mayBeginMatch(input: {
    phase: string | null;
    gameTime: number;
    gameEnded: boolean;
    /** Clock of the match that just ended, null when none did. */
    endedGameTime: number | null;
    /** That match ended on its own `GameEnd`. */
    endedByGame: boolean;
}): boolean {
    if (input.gameEnded) return false;
    if (input.endedGameTime === null || liveClockRestarted(input.gameTime, input.endedGameTime)) return true;
    if (input.endedByGame) return false;
    return !isTerminalPhase(input.phase) || liveClockStillRunning(input.gameTime, input.endedGameTime);
}

/** True when the live clock is still moving, so a phase label cannot end the match. */
export function liveClockStillRunning(liveGameTime: number | null, trustedGameTime: number): boolean {
    if (liveGameTime == null || !Number.isFinite(liveGameTime) || liveGameTime <= 1) return false;
    return liveGameTime > trustedGameTime + LIVE_CLOCK_ADVANCE_SEC;
}

/**
 * Whether to tear the overlay down.
 * The game's own word (GameEnd, or a restarted clock) outranks the client phase: a
 * phase stuck on InProgress kept finished matches running. InProgress / GameStart /
 * Reconnect otherwise hold the match until the game has been silent for 180 s.
 */
export function shouldEndMatch(input: EndMatchInput): boolean {
    if (input.gameEnded || liveClockRestarted(input.liveGameTime, input.trustedGameTime)) return true;
    if (isInGamePhase(input.phase)) return input.liveSilenceMs >= LIVE_SILENCE_MIDGAME_END_MS;
    if (liveClockStillRunning(input.liveGameTime, input.trustedGameTime)) return false;

    if (isTerminalPhase(input.phase)) {
        return input.phaseHeldMs >= TERMINAL_PHASE_HOLD_MS;
    }

    if (isOutOfGamePhase(input.phase)) {
        return input.phaseHeldMs >= OUT_OF_GAME_HOLD_MS && input.liveSilenceMs >= OUT_OF_GAME_HOLD_MS;
    }

    // Socket dropped and the lockfile is gone, or the phase is unknown.
    // A trusted mid-game clock keeps the HUD up until the full 180 s silence;
    // only a menu/terminal phase or a real end can end it sooner.
    const silenceLimit =
        input.trustedGameTime >= MIDGAME_PROOF_SEC ? LIVE_SILENCE_MIDGAME_END_MS : LIVE_SILENCE_END_MS;
    return input.liveSilenceMs >= silenceLimit;
}

/** Human-readable reason when `shouldEndMatch` is true — for debug / perf panel. */
export function describeEndMatchReason(input: EndMatchInput): string | null {
    if (!shouldEndMatch(input)) return null;
    if (input.gameEnded) return 'game_end';
    if (liveClockRestarted(input.liveGameTime, input.trustedGameTime)) return 'new_game_clock';
    if (isTerminalPhase(input.phase)) {
        return `terminal_phase:${input.phase ?? 'unknown'} held ${Math.round(input.phaseHeldMs / 1000)}s`;
    }
    if (isOutOfGamePhase(input.phase)) {
        return `menu_phase:${input.phase ?? 'unknown'} live_silent ${Math.round(input.liveSilenceMs / 1000)}s`;
    }
    return `live_silent ${Math.round(input.liveSilenceMs / 1000)}s phase=${input.phase ?? 'null'}`;
}

/** Ends that rest only on silence: the game may just be too busy to answer. */
export function isSilenceEnd(reason: string | null): boolean {
    return !!reason && (reason.startsWith('live_silent') || reason.startsWith('menu_phase:'));
}

/** A port probe older than this does not count as fresh evidence. */
export const LIVE_PORT_PROBE_FRESH_MS = 10_000;
/** Silence past this ends the match even while the port still accepts (a hung game). */
export const LIVE_PORT_HOLD_MAX_MS = 10 * 60_000;

/**
 * Whether a silence-based end may go ahead.
 *
 * A false end mid-game took the HUD down, popped the dashboard over League and
 * wiped the match (Mayhem picks, event cursor); the next tick then started the
 * "new" match and the overlay came back. Before trusting silence, ask the
 * cheapest witness there is: does the game process still accept connections on
 * the Live Client port? Alive means a hitch, not an end. Refused means gone.
 * A stale or missing probe holds the end for one tick while a fresh one runs.
 */
export function silenceEndDecision(input: {
    reason: string | null;
    now: number;
    liveSilenceMs: number;
    probe: { at: number; alive: boolean } | null;
}): 'end' | 'hold' | 'probe' {
    if (!isSilenceEnd(input.reason)) return 'end';
    if (input.liveSilenceMs >= LIVE_PORT_HOLD_MAX_MS) return 'end';
    const fresh = input.probe !== null && input.now - input.probe.at < LIVE_PORT_PROBE_FRESH_MS;
    if (!fresh) return 'probe';
    return input.probe!.alive ? 'hold' : 'end';
}

/** A match end that is only silence is not proof enough to pop the dashboard at once. */
export function endIsConfirmed(reason: string | null): boolean {
    return !isSilenceEnd(reason);
}

/**
 * The live board after an unconfirmed end belongs to the same game when its
 * clock carries on from where the match stopped. Then the match resumes: the
 * Mayhem picks, event cursor and identity are kept instead of wiped.
 */
export const RESUME_CLOCK_SLACK_SEC = 5;
export const RESUME_WINDOW_MS = 10 * 60_000;

export function isResumedMatch(input: {
    endedGameTime: number | null;
    endedByGame: boolean;
    endConfirmed: boolean;
    msSinceEnd: number;
    liveGameTime: number | null;
}): boolean {
    if (input.endedGameTime === null || input.endedByGame || input.endConfirmed) return false;
    if (input.msSinceEnd > RESUME_WINDOW_MS) return false;
    if (input.liveGameTime === null || !Number.isFinite(input.liveGameTime)) return false;
    return input.liveGameTime >= input.endedGameTime - RESUME_CLOCK_SLACK_SEC;
}
