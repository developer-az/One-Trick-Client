/**
 * verify:mayhem-card-geometry - the augment cards are read in ONE space.
 *
 * Root cause pinned here (1.8.0-beta.8 and earlier): OCR boxes were mapped
 * from the captured offer band into full-frame fractions, but the card pixel
 * probes and the cursor were not. A live capture is the band (x 0.08-0.92 of
 * the frame), so a probe at band 0.33 sat at screen 0.357 while the real left
 * title sits at 0.307, and its gap probe landed inside the same card. The
 * click columns (band 0.33 / 0.5 / 0.67, y up to 0.94) missed the outer half
 * of the left and right cards and took a reroll click (y 0.73) for a card.
 * The four-card table assumed the old 0.17 pitch, so a Maestro deal at the
 * real card pitch read as two cards and never showed.
 *
 * Part 1 is pure TypeScript. Part 2 runs the SHIPPED PowerShell probe
 * functions (Get-CardSlotEvidenceSet) on rendered frames of the measured
 * layout, with a pixel shim instead of System.Drawing, under pwsh (Linux CI
 * images ship it) or Windows PowerShell; it is skipped only when neither exists.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bundle from '../../src/data/mayhem/bundle.json';
import { ASPECT_16_10, ASPECT_16_9, CARD_BOTTOM_Y, CARD_TOP_Y, mayhemCardCenters, mayhemCardHalfWidth } from '../../src/logic/mayhem/cardLayout';
import { parseMayhemOcrOutput, type MayhemCardSlot } from '../../src/logic/mayhem/ocrOutput';
import { addKnownAugments } from '../../src/logic/mayhem/remote';
import { classifyMayhemFrame, createMayhemPipelineState, type MayhemFrameLine } from '../../src/logic/mayhem/pipeline';
import { mayhemCardIndexAtCursor, pickedMayhemAugment } from '../../src/logic/mayhem/selection';
import type { MayhemBundle } from '../../src/logic/mayhem/types';

let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};
const near = (a: number, b: number, eps = 0.0015): boolean => Math.abs(a - b) <= eps;
const augments = (bundle as MayhemBundle).augments;
const BAND = [0.08, 0.18, 0.84, 0.62] as const;
const toBand = (x: number): number => (x - BAND[0]) / BAND[2];
const line = (text: string, cx: number, cy = 0.408, h = 0.0157, w = 0.08): MayhemFrameLine => ({
  text,
  rect: { x: cx - w / 2, y: cy - h / 2, w, h },
});
const classify = (lines: MayhemFrameLine[], cardSlots?: MayhemCardSlot[], cardsVisible?: boolean) =>
  classifyMayhemFrame({
    lines, augments, mode: 'mayhem', state: createMayhemPipelineState(), now: 1, cardSlots, cardsVisible,
  });

const THREE = mayhemCardCenters(3, ASPECT_16_9);
const THREE_1610 = mayhemCardCenters(3, ASPECT_16_10);
const FOUR = mayhemCardCenters(4, ASPECT_16_9);
const FOUR_1610 = mayhemCardCenters(4, ASPECT_16_10);
const NAMES3 = ['Soul Eater', 'Pursuit of Haste', 'Transmute: Prismatic'];
const IDS3 = 'soul_eater,pursuit_of_haste,transmute_prismatic';
const NAMES4 = ['Goliath', 'Eureka', 'Soul Eater', 'Pursuit of Haste'];
const UNKNOWN3 = ['Zorbletron Prime', 'Quixel Vortex', 'Mumblecrest Ward'];

console.log('--- 1. one measured layout ---');
ok(near(THREE[0], 0.307) && THREE[1] === 0.5 && near(THREE[2], 0.693), `16:9 three-card centres are the measured titles (${THREE})`);
ok(near(THREE_1610[0], 0.286) && near(THREE_1610[2], 0.714), `16:10 deals the same cards further apart (${THREE_1610})`);
ok(near(FOUR[1] - FOUR[0], THREE[1] - THREE[0]), `four cards keep the measured pitch (${FOUR})`);
ok(near(mayhemCardHalfWidth(), 0.083), 'card half-width is the measured 0.166 / 2');
for (const name of [...NAMES3, ...NAMES4, ...UNKNOWN3]) {
  const known = augments.some((a) => a.name.toLowerCase() === name.toLowerCase());
  ok(UNKNOWN3.includes(name) ? !known : known, `fixture title "${name}" is ${UNKNOWN3.includes(name) ? 'not ' : ''}in the bundle`);
}

console.log('--- 2. rows: three, four (both aspects), no phantom fourth ---');
{
  const r = classify(NAMES3.map((n, i) => line(n, THREE[i])));
  ok(r.decision === 'accept' && r.ids.join(',') === IDS3, `measured three-card roll accepts (${r.decision} ${r.reasons})`);
  ok(r.columns.length === 3 && r.columns.every((x, i) => near(x, THREE[i], 0.002)), `accepted frame reports its card columns (${r.columns})`);
}
for (const [label, cols] of [['16:9', FOUR], ['16:10', FOUR_1610]] as const) {
  const r = classify(NAMES4.map((n, i) => line(n, cols[i])));
  ok(r.decision === 'accept' && r.ids.length === 4, `${label} four-card deal at the card pitch reads all four (${r.decision} ${r.reasons} ${r.ids})`);
  ok(r.columns.length === r.ids.length, `${label} four-card columns align with the ids`);
}
{
  // The compressed guess stays readable as the second Maestro hypothesis.
  const r = classify(NAMES4.map((n, i) => line(n, [0.245, 0.415, 0.585, 0.755][i])));
  ok(r.decision === 'accept' && r.ids.length === 4, `compressed four-card guess still reads (${r.decision} ${r.reasons})`);
}
{
  // Background text right of a real three-card roll is not a fourth card.
  const r = classify([...NAMES3.map((n, i) => line(n, THREE[i])), line('Zorbletron Prime', FOUR[3])]);
  ok(r.decision === 'accept' && r.ids.join(',') === IDS3, `text at the four-card outer column beside a 3-card roll is ignored (${r.ids})`);
}
{
  const r = classify(NAMES3.map((n, i) => line(n, THREE_1610[i])));
  ok(r.decision === 'accept' && r.ids.join(',') === IDS3, '16:10 three-card roll accepts');
}

console.log('--- 3. pixel probes count cards, not samples ---');
{
  const lines = UNKNOWN3.map((n, i) => line(n, THREE[i]));
  const good = (x: number): MayhemCardSlot => ({ x, body: 9, rim: 0, gap: 0 });
  const twoCards = classify(lines, [good(THREE[0]), good(THREE[1])], true);
  ok(twoCards.decision === 'accept' && twoCards.placeholderIds.length === 3, `two proven cards accept an all-unknown roll (${twoCards.reasons})`);
  const oneCardTwice = classify(lines, [good(THREE[0]), good(0.33)], true);
  ok(oneCardTwice.decision !== 'accept', `two probes on ONE card are not two cards (${oneCardTwice.decision} ${oneCardTwice.reasons})`);
}

console.log('--- 4. probes and cursor are mapped from the band into the frame ---');
{
  const frame = JSON.stringify({ frame: BAND, lines: [] });
  const slots = JSON.stringify(THREE.map((x) => ({ x: Math.round(toBand(x) * 10_000) / 10_000, body: 9, rim: 0, gap: 0 })));
  const cursor = JSON.stringify({ x: toBand(0.23), y: (0.4 - BAND[1]) / BAND[3] });
  const parsed = parseMayhemOcrOutput([`__OT_CARD_SLOTS__${slots}`, `__OT_CURSOR__${cursor}`, `__OT_LINES__${frame}`].join('\n'));
  ok(parsed.cardSlots?.length === 3 && parsed.cardSlots.every((s, i) => near(s.x, THREE[i], 0.0005)), `slot x lands on the card titles (${parsed.cardSlots?.map((s) => s.x)})`);
  ok(parsed.cursor && near(parsed.cursor.x, 0.23, 0.0005) && near(parsed.cursor.y, 0.4, 0.0005), `cursor is full-frame (${parsed.cursor?.x},${parsed.cursor?.y})`);
  const identity = parseMayhemOcrOutput(['__OT_CURSOR__{"x":0.25,"y":0.6}', `__OT_CARD_SLOTS__[{"x":0.4,"body":9,"rim":0,"gap":0}]`].join('\n'));
  ok(identity.cursor?.x === 0.25 && identity.cardSlots?.[0].x === 0.4, 'a whole-screen read (no band frame) keeps its coordinates');
}

console.log('--- 5. which card a click took ---');
{
  const roll = ['a', 'b', 'c'];
  ok(pickedMayhemAugment(roll, { x: 0.23, y: 0.4 })?.id === 'a', 'the outer edge of the left card is the left card');
  ok(pickedMayhemAugment(roll, { x: 0.77, y: 0.4 })?.id === 'c', 'the outer edge of the right card is the right card');
  ok(pickedMayhemAugment(roll, { x: 0.5, y: CARD_TOP_Y + 0.01 })?.id === 'b', 'the top of a card counts');
  ok(pickedMayhemAugment(roll, { x: 0.5, y: CARD_BOTTOM_Y })?.id === 'b', 'the bottom of a card counts');
  ok(pickedMayhemAugment(roll, { x: 0.307, y: 0.73 }) === null, 'a reroll button click (y 0.73) is not a pick');
  ok(pickedMayhemAugment(roll, { x: 0.5, y: 0.79 }) === null, 'the hide button (y 0.79) is not a pick');
  ok(pickedMayhemAugment(roll, { x: 0.4035, y: 0.4 }) === null, 'the gap between two cards is no card');
  // 16:10: the measured 16:9 columns miss the outer cards; the columns the frame read do not.
  ok(mayhemCardIndexAtCursor({ x: 0.2, y: 0.4 }, 3) === null, '16:10 left-card edge misses the 16:9 layout');
  ok(pickedMayhemAugment(roll, { x: 0.2, y: 0.4 }, THREE_1610)?.id === 'a', '...and hits with the columns that frame read');
  ok(pickedMayhemAugment(['a', 'b', 'c', 'd'], { x: FOUR[3] + 0.07, y: 0.4 }, FOUR)?.id === 'd', 'four-card outer edge with observed columns');
  ok(pickedMayhemAugment(['a', 'b', 'c', 'd'], { x: 0.5, y: 0.4 }, FOUR) === null, 'between the middle two of four is no card');
  ok(pickedMayhemAugment(roll, { x: 0.23, y: 0.4 }, [0.5, 0.3, 0.7])?.id === 'a', 'unordered columns fall back to the layout');
}

console.log('--- 6. augments the open data missed ---');
{
  ok(augments.some((a) => a.id === 'surge_field' && a.rarity === 'prismatic'), 'Surge Field ships (Prismatic)');
  const shipped = bundle as MayhemBundle;
  ok(addKnownAugments(shipped).augments.length === shipped.augments.length, 'adding known augments twice adds nothing');
  const listed = { ...shipped, augments: shipped.augments.filter((a) => a.id !== 'surge_field').concat({ id: 'x_surge', slug: 'x', name: 'Surge Field', rarity: 'gold', pickRate: 3, pickRateRank: 50, tags: [] }) };
  ok(addKnownAugments(listed).augments.filter((a) => a.name === 'Surge Field').length === 1, 'a source that lists it wins: no duplicate');
  const r = classify(['Surge Field', 'Pursuit of Haste', 'Soul Eater'].map((n, i) => line(n, THREE[i])));
  ok(r.decision === 'accept' && r.knownIds.includes('surge_field'), `a roll with Surge Field is read by name (${r.ids})`);
}

console.log('--- 7. shipped PowerShell probes on rendered frames ---');
const shell = ['pwsh', 'powershell.exe', 'powershell'].find((cmd) => {
  const r = spawnSync(cmd, ['-NoProfile', '-NonInteractive', '-Command', '1'], { encoding: 'utf8' });
  return r.status === 0;
});
if (!shell) {
  console.log('skip: no PowerShell on this machine (CI images ship pwsh)');
} else {
  const ps1 = fs.readFileSync(path.join('electron', 'scripts', 'mayhem-ocr.ps1'), 'utf8');
  const fn = (name: string): string => {
    const m = ps1.match(new RegExp(`function ${name} \\{[\\s\\S]*?\\n\\}`));
    if (!m) throw new Error(`missing ${name}`);
    return m[0].replace(/\[System\.Drawing\.Bitmap\]\$Bitmap/g, '$Bitmap');
  };
  const consts = ps1.match(/\$CARD_BODY_MIN = \d+[\s\S]*?\$LEGACY_SLOT_COUNT = \d+/)?.[0];
  ok(!!consts, 'probe constants found in the shipped script');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-geometry-'));

  /** A full frame of real-layout cards (dark neutral bodies from a real log), cropped to the band. */
  const render = (width: number, height: number, centers: number[], opts: { band?: boolean } = {}): string => {
    const aspect = width / height;
    const half = mayhemCardHalfWidth(aspect);
    const fx0 = opts.band === false ? 0 : Math.trunc(width * BAND[0]);
    const fy0 = opts.band === false ? 0 : Math.trunc(height * BAND[1]);
    const w = opts.band === false ? width : Math.trunc(width * BAND[2]);
    const h = opts.band === false ? height : Math.trunc(height * BAND[3]);
    const buf = Buffer.alloc(w * h * 3);
    const frameEdge = 0.006;
    for (let y = 0; y < h; y += 1) {
      const fy = (y + fy0) / height;
      for (let x = 0; x < w; x += 1) {
        const fx = (x + fx0) / width;
        // Bluish HUD between cards (real log 29,50,59): never body-like.
        let rgb = [29, 50, 59];
        for (const c of centers) {
          const inX = Math.abs(fx - c) <= half;
          const inY = fy >= CARD_TOP_Y && fy <= CARD_BOTTOM_Y;
          if (!inX || !inY) continue;
          const edge = Math.min(half - Math.abs(fx - c), fy - CARD_TOP_Y, CARD_BOTTOM_Y - fy);
          rgb = edge * aspect <= frameEdge ? [232, 214, 204] : [40, 42, 41];
          // Title and description ink.
          if (Math.abs(fx - c) < half * 0.6 && ((fy > 0.401 && fy < 0.414) || (fy > 0.47 && fy < 0.476))) rgb = [235, 235, 235];
        }
        buf.set(rgb, (y * w + x) * 3);
      }
    }
    const file = path.join(tmp, `f${width}x${height}-${centers.length}-${opts.band === false ? 'full' : 'band'}.rgb`);
    fs.writeFileSync(file, buf);
    return `${file}|${w}|${h}`;
  };

  const runSet = (spec: string, frame: readonly number[]): MayhemCardSlot[] => {
    const [file, w, h] = spec.split('|');
    const script = [
      consts,
      fn('Test-CardIndigo'), fn('Test-CardBody'), fn('Test-CardMean'), fn('Get-CardSlotEvidence'), fn('Get-CardSlotEvidenceSet'),
      'class ShimBitmap { [int]$Width; [int]$Height; [byte[]]$Data',
      '  ShimBitmap([int]$w, [int]$h, [byte[]]$d) { $this.Width = $w; $this.Height = $h; $this.Data = $d }',
      '  [object] GetPixel([int]$x, [int]$y) { $i = ($y * $this.Width + $x) * 3; return [pscustomobject]@{ R = [int]$this.Data[$i]; G = [int]$this.Data[$i + 1]; B = [int]$this.Data[$i + 2] } } }',
      `$bmp = [ShimBitmap]::new(${w}, ${h}, [System.IO.File]::ReadAllBytes('${file}'))`,
      `$slots = @(Get-CardSlotEvidenceSet -Bitmap $bmp -Frame @(${frame.join(', ')}))`,
      `Write-Output ('__OT_CARD_SLOTS__' + (ConvertTo-Json -InputObject $slots -Compress -Depth 5))`,
      `Write-Output ('__OT_LINES__' + (ConvertTo-Json -InputObject ([ordered]@{ frame = @(${frame.join(', ')}); lines = @() }) -Compress -Depth 5))`,
    ].join('\n');
    const scriptPath = path.join(tmp, 'probe.ps1');
    fs.writeFileSync(scriptPath, script);
    const out = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-File', scriptPath], { encoding: 'utf8', maxBuffer: 8 << 20 });
    return parseMayhemOcrOutput(out).cardSlots ?? [];
  };
  const proven = (slots: MayhemCardSlot[], cols: number[]): number =>
    cols.filter((c) => slots.some((s) => Math.abs(s.x - c) <= 0.03 && s.body >= 8 && s.gap === 0)).length;

  // Live capture (the band) of a 1080p 16:9 frame.
  const live = runSet(render(1920, 1080, THREE), BAND);
  const legacy = live.slice(0, 7);
  ok(live.length > 7, `the sampler adds measured probes to the legacy ones (${live.length})`);
  ok(proven(legacy, THREE) === 0, `legacy probes alone prove no card on the real layout (${legacy.map((s) => `${s.x}:b${s.body}/g${s.gap}`).join(' ')})`);
  ok(proven(live, THREE) === 3, `measured probes prove all three real cards (${live.slice(7).map((s) => `${s.x}:b${s.body}/g${s.gap}`).join(' ')})`);
  const r = classify(UNKNOWN3.map((n, i) => line(n, THREE[i])), live, true);
  ok(r.decision === 'accept' && r.reasons.includes('all-unknown-card-pixels'), `patch-day roll (three unknown titles) is proven by pixels (${r.decision} ${r.reasons})`);

  // 16:10 and a four-card deal, both from a live band.
  const wide = runSet(render(1920, 1200, THREE_1610), BAND);
  ok(proven(wide, THREE_1610) === 3, '16:10: measured probes follow the aspect ratio');
  const four = runSet(render(1920, 1080, FOUR), BAND);
  ok(proven(four, FOUR) === 4, 'four cards at the card pitch: every card proven');

  // A whole-screen image (file OCR) uses the identity frame and still lines up.
  const full = runSet(render(1920, 1080, THREE, { band: false }), [0, 0, 1, 1]);
  ok(proven(full, THREE) === 3, 'a whole-screen image is probed at the same screen positions');

  // No cards: nothing is proven anywhere.
  const empty = runSet(render(1920, 1080, []), BAND);
  ok(proven(empty, [...THREE, ...FOUR]) === 0, 'an empty frame proves no card');
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log('\nall card geometry checks passed');
