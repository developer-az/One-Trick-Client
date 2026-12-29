/**
 * verify:mayhem-real-layout - a real selection card is a title, a tag line under
 * it and a description. Every older positive fixture had titles only, so fusing
 * the tag into the title ("Soul Eater Resilience") passed the suite and failed
 * every real roll (user photos, 1.8.0-beta.3, 2026-11-29).
 *
 * Boxes are Windows OCR output, mapped to the full frame: REPLICA from a clean
 * render of the measured layout, PHOTO from the flattened user photo.
 */
import bundle from '../../src/data/mayhem/bundle.json';
import { classifyMayhemFrame, createMayhemPipelineState, type MayhemFrameLine } from '../../src/logic/mayhem/pipeline';
import { parseMayhemOcrOutput } from '../../src/logic/mayhem/ocrOutput';
import type { MayhemBundle } from '../../src/logic/mayhem/types';

let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};
const line = (text: string, cx: number, cy: number, h: number, w = 0.08): MayhemFrameLine => ({
  text,
  rect: { x: cx - w / 2, y: cy - h / 2, w, h },
});
const classify = (lines: MayhemFrameLine[]) =>
  classifyMayhemFrame({
    lines,
    augments: (bundle as MayhemBundle).augments,
    mode: 'mayhem',
    state: createMayhemPipelineState(),
    now: 1,
  });
const ROLL = 'soul_eater,pursuit_of_haste,transmute_prismatic';
const accepts = (lines: MayhemFrameLine[], label: string): void => {
  const r = classify(lines);
  ok(r.decision === 'accept' && r.knownIds.join(',') === ROLL, `${label}: names all three (${r.decision} ${r.reasons} ${r.ids})`);
};

const REPLICA = [
  line('Soul Eater', 0.307, 0.408, 0.0157),
  line('Resilience', 0.307, 0.433, 0.0102, 0.05),
  line('Pursuit of Haste', 0.5, 0.408, 0.0157),
  line('Ctility Questline', 0.501, 0.435, 0.013),
  line('Transmute: Prismatic', 0.693, 0.408, 0.0157),
  line('Ctilitv', 0.693, 0.433, 0.0102, 0.04),
];
const PHOTO = [
  line('Soul Eater', 0.309, 0.407, 0.0148),
  line('Reslinnce', 0.309, 0.434, 0.0084, 0.025),
  line('Pursuit of Haste', 0.501, 0.408, 0.0148),
  line('Transmute: Prisnndc', 0.693, 0.407, 0.0148),
];
accepts(REPLICA, 'every tag read (1080p)');
accepts([...REPLICA].reverse(), 'OCR order reversed');
accepts(REPLICA.filter((l) => l.text !== 'Ctilitv'), 'some tags read');
accepts(
  [
    line('Soul Eater', 0.308, 0.407, 0.0153), line('Resilience', 0.307, 0.433, 0.0091),
    line('Pursuit of Haste', 0.5, 0.407, 0.0153), line('Utility Qu estline', 0.5, 0.435, 0.0118),
    line('Transmute: Prismatic', 0.693, 0.407, 0.0153), line('Utility', 0.693, 0.435, 0.0118),
  ],
  'every tag read (1440p)'
);
accepts([...REPLICA, line('30 max Health.', 0.307, 0.489, 0.0102), line('Grab 10 times.', 0.5, 0.489, 0.0102)], 'with descriptions');
{
  const r = classify(PHOTO);
  ok(r.decision === 'accept' && r.knownIds.includes('soul_eater') && r.knownIds.includes('pursuit_of_haste'),
    `user photo, one tag and one title misread: still a roll (${r.decision} ${r.reasons} ${r.ids})`);
}

// What the fusion is for: equal-height stacked rows are a list, not card titles.
const stack = (n: number): MayhemFrameLine[] =>
  [0.33, 0.5, 0.67].flatMap((cx, c) =>
    Array.from({ length: n }, (_, i) => line(['Eureka', 'Goliath', 'Soul Eater'][(c + i) % 3], cx, 0.39 + i * 0.025, 0.015)));
for (const n of [2, 3]) {
  const r = classify(stack(n));
  ok(r.decision !== 'accept', `${n} equal-height rows per column (a list) is not a roll (${r.decision} ${r.reasons})`);
}

// Each case below fails on its own when its rule is removed (checked by breaking the rule).
const ids = (lines: MayhemFrameLine[]): string => {
  const r = classify(lines);
  return `${r.decision}:${r.knownIds.join(',')}`;
};
const beside = (cxs = [0.5, 0.693]): MayhemFrameLine[] => [line('Goliath', cxs[0], 0.408, 0.0157), line('Goredrink', cxs[1], 0.408, 0.0157)];
const only = (id: string, lines: MayhemFrameLine[], label: string, cxs?: number[]): void => {
  const got = ids([...lines, ...beside(cxs)]);
  ok(got === `accept:${id},goliath,goredrink`, `${label} (${got})`);
};
only('soul_eater', [line('Soul Eater', 0.307, 0.434, 0.0157), line('Resilience', 0.307, 0.459, 0.0102)], 'a tag never drags a low title out of the row');
only('enchanting_butterflies', [line('Enchanting', 0.307, 0.397, 0.0204), line('Butterflies', 0.307, 0.418, 0.0157), line('Utility', 0.307, 0.452, 0.01)], 'a wrapped title whose second line is shorter');
only('upgrade_sundered_sky', [line('Upgrade Sundered', 0.307, 0.397, 0.0204), line('Sky', 0.307, 0.42, 0.0204)], 'a wrapped title ending in a three-letter word');
only('rise', [line('RISE', 0.307, 0.407, 0.0148), line('Mobility', 0.307, 0.433, 0.0139)], 'a short title no taller than its tag');
only('eureka', [line('E u reka', 0.307, 0.408, 0.0157)], 'letters OCR split apart');
only('quest_steel_your_heart', [line('Steel Your Heart', 0.307, 0.408, 0.0157)], 'a quest named without the "Quest:" prefix');
only('quest_steel_your_heart', [line('Quest: Steel Your Heart', 0.307, 0.408, 0.0157)], 'a quest named with the prefix');
only('soul_eater', [line('Soul Eater', 0.286, 0.408, 0.0157)], '16:10 card spacing', [0.5, 0.714]);
only('soul_eater', [line('Soul Eater', 0.356, 0.408, 0.0157)], '21:9 card spacing', [0.5, 0.644]);
{
  const r = classify([line('Den', 0.307, 0.408, 0.0157), ...beside()]);
  ok(r.decision === 'accept' && r.knownIds.join() === 'goliath,goredrink', `one misread short title ("Deft" as "Den") keeps the two beside it (${r.decision} ${r.ids})`);
}

// A bullet read by OCR reached the app as a raw 0x07: invalid JSON, every line lost.
{
  const scan = (text: string): string => `__OT_LINES__{"frame":[0,0,1,1],"lines":[{"text":"${text}","rect":{"x":0.1,"y":0.1,"w":0.1,"h":0.02}},{"text":"Soul Eater","rect":{"x":0.27,"y":0.4,"w":0.08,"h":0.016}}]}`;
  const lines = parseMayhemOcrOutput(scan('\u0007 30 H e')).lines ?? [];
  ok(lines.some((l) => l.text === 'Soul Eater'), `a control byte in one line does not cost the rest of the scan (${lines.length} lines)`);
}

if (failures) {
  console.error(`verify:mayhem-real-layout FAILED (${failures} check(s))`);
  process.exit(1);
}
console.log('verify:mayhem-real-layout ok');
