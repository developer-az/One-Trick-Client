/**
 * verify:mayhem-real-layout - a real selection card is a title, a tag line under
 * it and a description. Every older positive fixture had titles only, so fusing
 * the tag into the title ("Soul Eater Resilience") passed the suite and failed
 * every real roll (user photos, 1.8.0-beta.3, 2026-11-29).
 *
 * Boxes are Windows OCR output, mapped to the full frame: REPLICA from a clean
 * render of the measured layout, PHOTO from the flattened user photo.
 */
import bundle from './src/data/mayhem/bundle.json';
import { classifyMayhemFrame, createMayhemPipelineState, type MayhemFrameLine } from './src/logic/mayhem/pipeline';
import type { MayhemBundle } from './src/logic/mayhem/types';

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

if (failures) {
  console.error(`verify:mayhem-real-layout FAILED (${failures} check(s))`);
  process.exit(1);
}
console.log('verify:mayhem-real-layout ok');
