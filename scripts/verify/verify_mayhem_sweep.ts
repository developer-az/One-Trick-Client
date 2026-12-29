/**
 * verify:mayhem-sweep - every augment, every card theme, every common screen size,
 * rendered in the real card layout and read by the SHIPPED capture script (real
 * Windows OCR) and classifier. Windows only, a few minutes; run before every beta.
 *
 *   npx tsx verify_mayhem_sweep.ts [--live | --quick]
 *     --live   also checks Riot's current list
 *     --quick  a few screens per known OCR failure, for verify:release
 *
 * shortcut: simulated cards, not captures. It proves the reader on this layout;
 * only a real game proves the layout.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bundleJson from '../../src/data/mayhem/bundle.json';
import { PsScriptWorker } from '../../electron/ps-worker';
import { detectMayhemOffers, parseTargetOwner, resetMayhemOcrCache, setMayhemOcrRetainOffers } from '../../electron/mayhem-ocr';
import { createMayhemMonitorState, runMayhemMonitorScan } from '../../src/logic/mayhem/monitor';
import { parseMayhemOcrOutput } from '../../src/logic/mayhem/ocrOutput';
import { classifyMayhemFrame, createMayhemPipelineState } from '../../src/logic/mayhem/pipeline';
import { fuzzyNameScore } from '../../src/logic/mayhem/match';
import { RIOT_AUGMENTS_URL, RIOT_AUGMENT_LISTS_URL, addRiotAugments } from '../../src/logic/mayhem/remote';
import type { MayhemBundle } from '../../src/logic/mayhem/types';

const bundle = bundleJson as MayhemBundle;
let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};

const TAGS = ['Resilience', 'Utility+Questline', 'Utility', 'Damage', 'Mobility', 'Ability Power', 'Survivability', 'Gold'];
const THEMES = ['silver', 'gold', 'prismatic', 'indigo', 'pink', 'silver+gold+prismatic'];
const BACKGROUNDS = ['busy', 'dark', 'light'];
const SIZES: Array<[number, number]> = [
  [1280, 720], [1366, 768], [1600, 900], [1920, 1080], [1920, 1200], [2560, 1440], [2560, 1080], [3440, 1440], [3840, 2160],
];
// Measured at 16:9 and scaled with height: cards keep their size on wider screens.
const columns = (w: number, h: number, cards: number): number[] => {
  const pitch = (cards === 4 ? 0.17 : 0.1925) * ((16 / 9) / (w / h));
  return Array.from({ length: cards }, (_, i) => 0.5 + (i - (cards - 1) / 2) * pitch);
};

interface Shot { file: string; w: number; h: number; theme: string; bg: string; titles: string[]; tags: string[]; xs: number[]; group: string }
const shots: Shot[] = [];
const add = (group: string, names: string[], w: number, h: number, theme: string, bg: string): void => {
  const i = shots.length;
  shots.push({ file: `s${i}.png`, w, h, theme, bg, titles: names, tags: names.map((_, j) => TAGS[(i + j) % TAGS.length]), xs: columns(w, h, names.length || 3), group });
};
const names = bundle.augments.filter((a) => !a.legacy).map((a) => a.name);
const rolls = (n: number): string[][] =>
  Array.from({ length: Math.ceil(names.length / n) }, (_, i) => Array.from({ length: n }, (_, j) => names[(i * n + j) % names.length]));
const QUICK = process.argv.includes('--quick');
if (QUICK) {
  // Each group is a failure that shipped: whole-band blank, bullet, deskewed duplicate.
  const pick = (...n: string[]): string[] => n;
  for (const t of THEMES) add('quick: band reads nothing (dark map)', pick('Soul Eater', 'Pursuit of Haste', 'Transmute: Prismatic'), 1920, 1080, t, 'dark');
  for (const [w, h] of [[1920, 1080], [1920, 1200], [2560, 1440], [1366, 768]]) add('quick: band reads nothing (dark map)', pick('Goliath', 'Eureka', 'Goredrink'), w, h, 'gold', 'dark');
  for (const bg of ['busy', 'light']) for (const n of [pick('Goliath', 'Soul Eater', 'Flashy'), pick('Archmage', 'Recursion', 'Mad Scientist')]) add('quick: bullet in the description (720p)', n, 1280, 720, 'gold', bg);
  for (const n of [pick('Blunt Force', 'The Boom and the Bass', 'Goredrink'), pick('Firebrand', 'Courage of the Colossus', 'Cruelty'), pick('Flashy', 'Devil on Your Shoulder', 'Perseverance')]) add('quick: wrapped middle title (OCR deskews)', n, 1920, 1200, 'prismatic', 'light');
  for (const bg of BACKGROUNDS) { add('quick: pick flow', pick('Soul Eater', 'Pursuit of Haste', 'Transmute: Prismatic'), 1920, 1080, 'gold', bg); add(`no cards, ${bg}`, [], 1920, 1080, 'silver', bg); }
}
if (!QUICK) THEMES.forEach((t) => rolls(3).forEach((r, i) => add(`theme ${t}`, r, 1920, 1080, t, BACKGROUNDS[i % 3])));
if (!QUICK) SIZES.forEach(([w, h]) => rolls(3).forEach((r, i) => add(`size ${w}x${h}`, r, w, h, THEMES[i % THEMES.length], BACKGROUNDS[i % 3])));
if (!QUICK) rolls(4).forEach((r, i) => add('four cards (Maestro)', r, 1920, 1080, THEMES[i % THEMES.length], BACKGROUNDS[i % 3]));
if (!QUICK) for (const bg of BACKGROUNDS) for (const [w, h] of SIZES) add(`no cards, ${bg}`, [], w, h, 'silver', bg);

async function main(): Promise<void> {
  if (process.platform !== 'win32') {
    console.log('verify:mayhem-sweep skipped (Windows OCR only)');
    return;
  }
  if (process.argv.includes('--live')) {
    const [lists, riot] = await Promise.all([RIOT_AUGMENT_LISTS_URL, RIOT_AUGMENTS_URL].map(async (u) => (await fetch(u)).json()));
    const added = addRiotAugments(bundle, lists, riot).augments.slice(bundle.augments.length).map((a) => a.name);
    ok(Array.isArray(lists) && lists.some((l: { modeName?: string }) => l.modeName === 'KIWI'), "Riot's list still names the Mayhem pool");
    ok(added.length === 0, `the shipped list has every augment Riot deals in Mayhem today${added.length ? ` (missing: ${added.join(', ')}; run npm run sync:mayhem)` : ''}`);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-sweep-'));
  const worker = new PsScriptWorker();
  try {
    fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(shots));
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/fixtures/mayhem/render-rolls.ps1', '-Spec', path.join(dir, 'spec.json'), '-OutDir', dir], { stdio: 'pipe' });
    const made = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).length;
    if (made !== shots.length) throw new Error(`rendered ${made} of ${shots.length} screens: the sweep would prove nothing`);

    const idsByName = new Map(bundle.augments.map((a) => [a.name.toLowerCase(), a.id]));
    const tally = new Map<string, { named: number; want: number; full: number; screens: number; gate: number }>();
    const misses = new Map<string, string[]>();
    const wrong: string[] = [];
    const lost = new Set<string>();
    const dirty: string[] = [];
    const doubled: string[] = [];
    for (const s of shots) {
      const r = await worker.run(path.resolve('electron/scripts/mayhem-ocr.ps1'), { ImagePath: path.join(dir, s.file), BandImage: true }, 30_000);
      if (r.code !== 0) throw new Error(`OCR failed on ${s.file}: ${r.err}`);
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(r.out)) dirty.push(s.file);
      const p = parseMayhemOcrOutput(r.out);
      const inRow = (p.lines ?? []).filter((l) => l.rect.y > 0.37 && l.rect.y < 0.46 && l.text.length > 3);
      if (inRow.some((a, i) => inRow.some((b, j) => j > i && fuzzyNameScore(a.text, b.text) >= 0.7 && Math.abs(a.rect.x + a.rect.w / 2 - b.rect.x - b.rect.w / 2) < 0.02))) doubled.push(s.file);
      const e = classifyMayhemFrame({ lines: p.lines ?? [], augments: bundle.augments, mode: 'mayhem', state: createMayhemPipelineState(), now: 1, cardsVisible: p.cardsVisible, cardSlots: p.cardSlots });
      const want = s.titles.map((n) => idsByName.get(n.toLowerCase())!);
      const t = tally.get(s.group) ?? { named: 0, want: 0, full: 0, screens: 0, gate: 0 };
      const named = want.filter((id) => e.knownIds.includes(id)).length;
      t.named += named; t.want += want.length; t.screens += 1;
      if (named === want.length) t.full += 1;
      else lost.add(s.file);
      if (p.cardsVisible === s.titles.length > 0) t.gate += 1;
      tally.set(s.group, t);
      for (const id of e.knownIds) if (!want.includes(id)) wrong.push(`${s.group}: read ${id} on [${s.titles.join(' | ')}]`);
      want.forEach((id, i) => { if (!e.knownIds.includes(id)) misses.set(s.titles[i], [...(misses.get(s.titles[i]) ?? []), `${s.group}(${s.bg}) ${e.decision}/${e.reasons}`]); });
      if (!s.titles.length && e.decision === 'accept') wrong.push(`${s.group} ${s.w}x${s.h}: accepted a roll with no cards`);
    }
    for (const [g, t] of tally) {
      const pct = t.want ? t.named / t.want : 1;
      const gate = `pixel gate right on ${t.gate}/${t.screens}`;
      if (!t.want) continue;
      ok(pct >= (QUICK ? 1 : 0.95), `${g}: ${t.named}/${t.want} cards named (${(pct * 100).toFixed(1)}%), ${t.full}/${t.screens} full rolls; ${gate}`);
    }
    // The whole pick, through the shipped reader and monitor: cards up, then the same map without them.
    const scan = async (s: Shot): Promise<Awaited<ReturnType<typeof detectMayhemOffers>>> =>
      detectMayhemOffers(bundle.augments, 0, {
        minMatches: 2, mayhemMatch: true,
        readScreen: async () => {
          const r = await worker.run(path.resolve('electron/scripts/mayhem-ocr.ps1'), { ImagePath: path.join(dir, s.file), BandImage: true }, 30_000);
          const target = { pid: 1, exe: 'League of Legends', foreground: true };
          return { parsed: { ...parseMayhemOcrOutput(r.out), target }, owner: parseTargetOwner(`__OT_TARGET__${JSON.stringify({ ...target, owner: true })}`) };
        },
      });
    const run = async (frames: Shot[]): Promise<{ picks: number; closedAfter: number }> => {
      resetMayhemOcrCache();
      setMayhemOcrRetainOffers(false);
      let state = createMayhemMonitorState();
      let picks = 0, closedAfter = -1;
      for (let i = 0; i < frames.length; i += 1) {
        const read = await scan(frames[i]);
        const r = await runMayhemMonitorScan(state, { now: 1_000_000 + i * 1_100, level: 3, isDead: false, signals: { gameMode: 'KIWI', mapName: 'Map12', queueId: 2400, mapId: 12, augmentOffersDetected: false }, liveAugmentIds: [], autoOcrAllowed: true, manualScanActive: false }, async () => read);
        state = r.state;
        picks += r.counted;
        if (!frames[i].titles.length && closedAfter < 0 && (r.counted > 0 || r.hudAction === 'purge')) closedAfter = frames.slice(0, i + 1).filter((f) => !f.titles.length).length;
      }
      return { picks, closedAfter };
    };
    for (const empty of shots.filter((s) => !s.titles.length)) {
      const up = shots.find((s) => s.w === empty.w && s.h === empty.h && s.bg === empty.bg && s.titles.length === 3 && !lost.has(s.file));
      if (!up) { ok(false, `pick flow ${empty.bg} ${empty.w}x${empty.h}: no readable roll to test with`); continue; }
      const picked = await run([up, up, empty, empty, empty, empty, empty]);
      const held = await run([up, up, up, up, up, up]);
      ok(picked.picks === 1 && picked.closedAfter > 0 && picked.closedAfter <= 4 && held.picks === 0,
        `pick flow ${empty.bg} ${empty.w}x${empty.h}: one pick counted (${picked.picks}), panel closes after ${picked.closedAfter} scans, none while cards stay up (${held.picks})`);
    }
    ok(dirty.length === 0, `the reader never prints a control byte (${dirty.length} screens)`);
    ok(doubled.length === 0, `no line is read twice in one column (${doubled.length} screens)`);
    ok(wrong.length === 0, `no card is ever given the wrong name, and no empty screen is a roll (${wrong.length})`);
    for (const w of wrong.slice(0, 12)) console.log(`     ${w}`);
    if (!QUICK) {
    const perName = names.map((n) => [n, misses.get(n)?.length ?? 0] as const);
    const runs = THEMES.length + SIZES.length + 1;
    const never = perName.filter(([, m]) => m >= runs);
    ok(never.length === 0, `every augment is readable in at least one condition${never.length ? ` (never: ${never.map(([n]) => n).join(', ')})` : ''}`);
    console.log(`     most-missed: ${perName.filter(([, m]) => m > 0).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([n, m]) => `${n} x${m}`).join(', ') || 'none'}`);
    const why = new Map<string, number>();
    for (const list of misses.values()) for (const m of list) why.set(m.split(' ').pop()!, (why.get(m.split(' ').pop()!) ?? 0) + 1);
    console.log(`     miss reasons: ${[...why].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} x${v}`).join(', ') || 'none'}`);
    console.log(`     ${shots.length} screens, ${names.length} augments, ${runs} conditions each`);
    }
  } finally {
    worker.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (failures) console.error(`verify:mayhem-sweep FAILED (${failures} check(s))`);
  else console.log('verify:mayhem-sweep ok');
  process.exitCode = failures ? 1 : 0;
}
void main().catch((e) => { console.error(e); process.exit(1); });
