/**
 * One SQLite file with every match the logs know, so a report about a game does not
 * depend on finding that game's log afterwards.
 *
 * It is built from the log files, not from live state: a match whose end was missed, or
 * that the app crashed in, is picked up by the next sync. `node:sqlite` ships with
 * Electron. The logs carry no player names or chat, so neither does this.
 */
import fs from 'fs';
import path from 'path';

/** Older matches are dropped beyond this. */
export const MATCH_DB_KEEP = 100;
/** Written on every scan and says nothing about the match. */
const NOISE = new Set(['ocr-language', 'created', 'show', 'health']);

export interface MatchLogEvent {
    at: string;
    source: string;
    kind: string;
    detail: string;
}

export interface LoggedMatch {
    startedAt: string;
    endedAt: string;
    version: string;
    mode: string;
    endReason: string;
    events: MatchLogEvent[];
}

const LINE = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) (\S+) ?(.*)$/;

const field = (detail: string, key: string): string => new RegExp(`(?:^| )${key}=(\\S*)`).exec(detail)?.[1] ?? '';

/** Matches in these logs. The last one counts only when something shows it is over. */
export function matchesFromLogs(logs: Array<{ source: string; text: string }>): LoggedMatch[] {
    const rows = logs
        .flatMap(({ source, text }) =>
            text.split(/\r?\n/).flatMap((line) => {
                const m = LINE.exec(line);
                return m ? [{ at: m[1], source, kind: m[2], detail: m[3] }] : [];
            })
        )
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const out: LoggedMatch[] = [];
    let version = '';
    let open: LoggedMatch | null = null;
    const close = (reason: string): void => {
        if (!open) return;
        out.push({ ...open, endedAt: open.events[open.events.length - 1].at, endReason: reason });
        open = null;
    };
    for (const row of rows) {
        const overlay = row.source === 'overlay';
        if (overlay && row.kind === 'app-start') {
            close('app closed');
            version = field(row.detail, 'version') || version;
        }
        if (overlay && row.kind === 'match-start') {
            close('never noticed');
            open = { startedAt: row.at, endedAt: row.at, version, mode: field(row.detail, 'mode'), endReason: '', events: [] };
        }
        if (open && !NOISE.has(row.kind)) open.events.push(row);
        if (overlay && row.kind === 'match-end') close(/reason=(.*)/.exec(row.detail)?.[1] ?? '');
    }
    return out;
}

/** The counts worth reading first; everything else is in `events`. */
function summary(match: LoggedMatch): { rolls: number; picks: number; frames: number; stale: number; errors: number } {
    const count = (test: (e: MatchLogEvent) => boolean): number => match.events.filter(test).length;
    let lastRoll = '';
    let rolls = 0;
    for (const e of match.events) {
        const ids = e.kind === 'mayhem-frame' && field(e.detail, 'decision') === 'accept' ? field(e.detail, 'acceptedIds') : '';
        if (ids && ids !== lastRoll) {
            rolls += 1;
            lastRoll = ids;
        }
    }
    return {
        rolls,
        picks: count((e) => e.kind === 'mayhem-augment-pick'),
        frames: count((e) => e.kind === 'mayhem-frame'),
        stale: count((e) => e.kind === 'mayhem-scan-stale'),
        errors: count((e) => e.kind === 'ocr-error' || e.kind === 'mayhem-no-bundle'),
    };
}

/** Add every finished match in `<userData>/logs` to `<userData>/matches.db`; returns how many were new. */
export async function syncMatchDb(userData: string): Promise<number> {
    const logs = ['overlay.log.1', 'overlay.log', 'state-service.log.1', 'state-service.log'].flatMap((name) => {
        try {
            return [{ source: name.startsWith('overlay') ? 'overlay' : 'state', text: fs.readFileSync(path.join(userData, 'logs', name), 'utf8') }];
        } catch {
            return [];
        }
    });
    const matches = matchesFromLogs(logs);
    if (!matches.length) return 0;
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path.join(userData, 'matches.db'));
    try {
        db.exec(`PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS matches (
                id INTEGER PRIMARY KEY, started_at TEXT UNIQUE, ended_at TEXT, duration_sec INTEGER, version TEXT, mode TEXT,
                end_reason TEXT, rolls INTEGER, picks INTEGER, frames INTEGER, stale_scans INTEGER, errors INTEGER);
            CREATE TABLE IF NOT EXISTS events (
                match_id INTEGER REFERENCES matches(id) ON DELETE CASCADE, at TEXT, source TEXT, kind TEXT, detail TEXT);
            CREATE INDEX IF NOT EXISTS events_match ON events(match_id);`);
        const addMatch = db.prepare('INSERT OR IGNORE INTO matches VALUES (NULL,?,?,?,?,?,?,?,?,?,?,?)');
        const addEvent = db.prepare('INSERT INTO events VALUES (?,?,?,?,?)');
        let added = 0;
        db.exec('BEGIN');
        try {
            for (const m of matches) {
                const s = summary(m);
                const seconds = Math.round((Date.parse(m.endedAt) - Date.parse(m.startedAt)) / 1000);
                const r = addMatch.run(m.startedAt, m.endedAt, seconds, m.version, m.mode, m.endReason, s.rolls, s.picks, s.frames, s.stale, s.errors);
                if (!r.changes) continue;
                added += 1;
                for (const e of m.events) addEvent.run(r.lastInsertRowid, e.at, e.source, e.kind, e.detail);
            }
            db.prepare('DELETE FROM matches WHERE id NOT IN (SELECT id FROM matches ORDER BY started_at DESC LIMIT ?)').run(MATCH_DB_KEEP);
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return added;
    } finally {
        db.close();
    }
}

/** Put a copy where another PC can read it. Off unless the player turned it on. */
export function copyMatchDbToOneDrive(userData: string, oneDrive = process.env.OneDrive): string | null {
    const db = path.join(userData, 'matches.db');
    if (!oneDrive || !fs.existsSync(oneDrive) || !fs.existsSync(db)) return null;
    const target = path.join(oneDrive, 'One Trick', 'matches.db');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(db, target);
    return target;
}
