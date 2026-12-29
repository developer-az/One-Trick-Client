/** verify:match-db - logs in, SQLite rows out. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MATCH_DB_KEEP, copyMatchDbToOneDrive, matchesFromLogs, syncMatchDb } from '../../electron/match-db';

let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};
const at = (min: number, sec = 0): string => new Date(Date.UTC(2026, 10, 30, 2, min, sec)).toISOString();
const frame = (t: string, ids: string): string => `${t} mayhem-frame reason=x cardCount=3 acceptedIds=${ids} decision=${ids ? 'accept' : 'unverified'}`;
const OVERLAY = [
  `${at(0)} app-start version=1.8.0-beta.6`,
  `${at(1)} match-start mode=mayhem queueId=2400`,
  `${at(1, 1)} ocr-language language=en-US`,
  frame(at(1, 2), 'a,b,c'), frame(at(1, 3), 'a,b,c'), frame(at(1, 4), ''), frame(at(6), 'd,e,f'),
  `${at(6, 5)} mayhem-augment-pick roll=d,e,f id=e`,
  `${at(6, 6)} mayhem-scan-stale level=7`,
  `${at(20)} match-end reason=game_end`,
  `${at(21)} show windows=1`,
  `${at(22)} match-start mode=aram`,
  `${at(30)} match-start mode=mayhem`,
  'a torn line that is not a log row',
  `${at(31)} ocr-error message=x`,
].join('\r\n');
const STATE = [`${at(5)} [event] #4 ChampionKill t=200s`, `${at(20)} [event] #9 GameEnd t=1100s`, `${at(25)} [event] #1 x`].join('\n');

async function main(): Promise<void> {
  const logs = [{ source: 'overlay', text: OVERLAY }, { source: 'state', text: STATE }];
  const m = matchesFromLogs(logs);
  ok(m.length === 2, `a match still running is not saved yet (${m.length})`);
  ok(m[0].endReason === 'game_end' && m[1].endReason === 'never noticed', 'a match whose end was missed says so');
  ok(m[0].events.some((e) => e.source === 'state' && e.detail.includes('ChampionKill')), 'game events are filed under their match');
  ok(!m[0].events.some((e) => e.kind === 'ocr-language'), 'per-scan noise is left out');
  ok(matchesFromLogs([{ source: 'overlay', text: `${OVERLAY}\n${at(40)} app-start version=2` }])[2]?.endReason === 'app closed', 'a match the app died in is saved at the next start');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-db-'));
  ok((await syncMatchDb(dir)) === 0 && !fs.existsSync(path.join(dir, 'matches.db')), 'no logs, no file');
  ok(copyMatchDbToOneDrive(dir, dir) === null, 'nothing to copy yet');
  fs.mkdirSync(path.join(dir, 'logs'));
  fs.writeFileSync(path.join(dir, 'logs', 'overlay.log'), OVERLAY);
  fs.writeFileSync(path.join(dir, 'logs', 'state-service.log'), STATE);
  ok((await syncMatchDb(dir)) === 2, 'both finished matches are added');
  ok((await syncMatchDb(dir)) === 0, 'a second sync adds nothing twice');
  const read = <T>(sql: string): T[] => {
    const db = new DatabaseSync(path.join(dir, 'matches.db'), { readOnly: true });
    try { return db.prepare(sql).all() as T[]; } finally { db.close(); }
  };
  const row = read<Record<string, unknown>>('SELECT * FROM matches ORDER BY started_at')[0];
  ok(row.version === '1.8.0-beta.6' && row.mode === 'mayhem' && row.duration_sec === 1140, `version, mode and length (${row.version}, ${row.mode}, ${row.duration_sec} s)`);
  ok(row.rolls === 2 && row.picks === 1 && row.frames === 4 && row.stale_scans === 1, `rolls ${row.rolls}, picks ${row.picks}, scans ${row.frames}, thrown away ${row.stale_scans}`);
  ok(read("SELECT 1 FROM events e JOIN matches m ON m.id = e.match_id WHERE m.mode = 'mayhem' AND e.kind = 'mayhem-augment-pick'").length === 1, 'events can be queried by match');

  const many = Array.from({ length: MATCH_DB_KEEP + 5 }, (_, i) => `${at(60 + i * 2)} match-start mode=aram\n${at(61 + i * 2)} match-end reason=game_end`).join('\n');
  fs.writeFileSync(path.join(dir, 'logs', 'overlay.log'), many);
  await syncMatchDb(dir);
  ok(read('SELECT 1 FROM matches').length === MATCH_DB_KEEP, `only the newest ${MATCH_DB_KEEP} matches are kept`);
  ok(read('SELECT 1 FROM events WHERE match_id NOT IN (SELECT id FROM matches)').length === 0, 'their events go with them');

  ok(copyMatchDbToOneDrive(dir, path.join(dir, 'missing')) === null, 'no OneDrive folder, no copy');
  const copy = copyMatchDbToOneDrive(dir, dir);
  ok(copy && fs.statSync(copy).size === fs.statSync(path.join(dir, 'matches.db')).size, 'the copy is the whole database');

  fs.rmSync(dir, { recursive: true, force: true });
  if (failures) console.error(`verify:match-db FAILED (${failures})`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
