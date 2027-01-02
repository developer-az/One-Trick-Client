/**
 * verify:game-hud-skin — the skin drawn around League's bottom-centre HUD
 * cluster (health/mana, abilities, summoners, items).
 *
 *   1. shared client anchors, photo references, manual presets and DPI;
 *   2. component source: skin only when live (not align mode), aria-hidden,
 *      no observers or layout reads;
 *   3. CSS: a block per skin, static paint only, transparent frame;
 *   4. wiring: OverlayApp gate unchanged, frames default on, script wired.
 *
 * Run: npx --yes tsx scripts/verify/verify_game_hud_skin.ts
 */
import fs from 'node:fs';
import { computeLeagueGeometry, frameFit, migrateFrameFit } from '../../src/overlay/leagueGeometry';
import { gameHudSkinRects, type Rect } from '../../src/overlay/gameHudSkin';
import { HUD_SKIN_IDS } from '../../src/overlay/hudSkins';
import { DEFAULT_HUD_MODULES } from '../../src/overlay/hudModules';

let failures = 0;
let checks = 0;
function ok(cond: boolean, msg: string, quiet = false): void {
  checks += 1;
  if (!cond) {
    console.error('FAIL:', msg);
    failures += 1;
  } else if (!quiet) {
    console.log('ok', msg);
  }
}
const read = (p: string) => fs.readFileSync(p, 'utf8');

const right = (r: Rect) => r.left + r.width;
const bottom = (r: Rect) => r.top + r.height;
/** Strict interior overlap (touching edges is fine). */
const overlaps = (a: Rect, b: Rect) =>
  a.left < right(b) - 0.5 && right(a) > b.left + 0.5 && a.top < bottom(b) - 0.5 && bottom(a) > b.top + 0.5;

console.log('--- 1. geometry ---');
{
  // Fixture calibration: ChromeGameHud math reproduced literally.
  const geo = computeLeagueGeometry({ vw: 1920, vh: 1080, hudScale: 20, mapScale: 33 });
  const cal = { ability: { dx: 6, dy: -2, dw: 10, dh: 4 }, minimap: { dx: 0, dy: 0, dw: 0, dh: 0 } };
  const r = gameHudSkinRects({ geo, calibration: cal });
  const photo = gameHudSkinRects({ geo: computeLeagueGeometry({ vw: 2000, vh: 1500,
    client: { x: 0, y: 130, width: 2000, height: 1170 } }) });
  ok(bottom(photo.ability) === 1300 && bottom(photo.minimap) === 1300 && right(photo.minimap) === 2000,
    'angled laptop reference: use the game bottom, not the canvas or a presumed letterbox');
  ok(Math.abs(photo.ability.top - 1180) < 10 && Math.abs(photo.ability.left - 720) < 15 &&
    Math.abs(right(photo.ability) - 1316) < 15, 'mapped top meets the buff row: keep centre open, exclude side stats');
  const mapped = gameHudSkinRects({ geo });
  ok(mapped.ability.left === 708 && right(mapped.ability) === 1242 && mapped.ability.top === 963,
    'PlayerFrame and InventoryRegion use the bottom centre anchor and clip below the client');
  ok(mapped.minimap.left === 1641 && mapped.minimap.top === 800 && mapped.minimap.width === 279 &&
    mapped.minimap.height === 280, 'MinimapFrame uses 310×311 at 1200 source height');
  for (const x of [545, 619, 693, 767]) {
    const k = 0.9 * (0.66 + 0.34 * 0.2);
    const spell = { left: 960 + (x - 800) * k, top: 1080 - 146 * k, width: 64 * k, height: 64 * k };
    ok(spell.left > mapped.ability.left && right(spell) < right(mapped.ability) &&
      spell.top > mapped.ability.top && bottom(spell) < bottom(mapped.ability), `spell at ${x} stays inside the clear area`);
  }
  const saved = { ability: { ...cal.minimap, fit: 100 }, minimap: { ...cal.minimap, fit: 150 } };
  const laptop = computeLeagueGeometry({ vw: 1536, vh: 864, gameWidth: 1920, gameHeight: 1080 });
  const manual = gameHudSkinRects({ geo: laptop, calibration: saved });
  ok(manual.minimap.width === 255 && manual.ability.height === 80 && !manual.hudLimited,
    '125% DPI: 100/150 presets at 20/33 reproduce the 255 logical px map and 80px HUD height');
  const nudged = gameHudSkinRects({ geo, calibration: { ...saved, ability: { ...saved.ability, dw: -24, dh: -20 } } });
  ok(nudged.ability.width === 608 && nudged.ability.height === 80, '608×80 is possible with saved nudges, never forced');
  const legacy = { ...cal.minimap, fit: 200 };
  ok(migrateFrameFit(legacy, false) === 0 && migrateFrameFit(legacy, true) === 200 &&
    migrateFrameFit({ ...legacy, dx: 2 }, false) === 200 && migrateFrameFit(saved.minimap, false) === 150,
    'migrate only untouched old defaults and retain new manual choices');
  ok(frameFit(cal.minimap) === 0 && frameFit(cal.ability) === 100, 'legacy zeroes upgrade; legacy nudges retain original scale');
  ok(frameFit({ ...cal.minimap, fit: 100 }) === 100 && frameFit({ ...cal.ability, fit: 125 }) === 125,
    'explicit saved fit wins over both defaults and legacy nudges');
  const w = 632 + 10;
  const h = 100 + 4;
  const cssLeft = geo.offsetX + geo.gameViewW / 2 + 6; // translateX(-50%) centre
  const cssBottom = geo.displayBottomInset - 2;
  ok(r.ability.width === w && r.ability.height === h, 'ability size matches ChromeGameHud');
  ok(Math.abs(r.ability.left - (cssLeft - w / 2)) < 0.01, 'ability left matches ChromeGameHud centre - w/2');
  ok(Math.abs(geo.vh - bottom(r.ability) - cssBottom) < 0.01, 'ability bottom matches ChromeGameHud');
}

const RES: Array<[number, number, number?, number?]> = [
  [800, 600, 800, 600],
  [1024, 768, 1024, 768],
  [1280, 720],
  [1366, 768],
  [1920, 1080],
  [2560, 1440],
  [3440, 1440],
  [3440, 1440, 1920, 1080], // pillarbox
  [1920, 1200, 1920, 1080], // letterbox
];
const HUD = [0, 20, 40, 60, 80, 100];
const MAP = [0, 33, 100];
let combos = 0;
for (const [vw, vh, gw, gh] of RES) {
  for (const hudScale of HUD) {
    for (const mapScale of MAP) {
      combos += 1;
      const tag = `${vw}x${vh}${gw ? ` game ${gw}x${gh}` : ''} hud${hudScale} map${mapScale}`;
      const geo = computeLeagueGeometry({ vw, vh, hudScale, mapScale, gameWidth: gw, gameHeight: gh });
      const r = gameHudSkinRects({ geo });
      const { ability: a, minimap: m } = r;
      ok(Math.abs(m.height - m.width) <= Math.ceil(vh / 800) && right(m) === vw && bottom(a) === vh && bottom(m) === vh,
        `${tag}: full viewport fallback, flush to both edges`, true);
      ok(r.hudLimited === (a.width < geo.abilityW) && r.mapLimited === (m.width < geo.mapSize),
        `${tag}: show only active limits`, true);
      for (const [name, rect] of Object.entries({ a, m }) as Array<[string, Rect]>) {
        ok(rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.top >= 0 && right(rect) <= vw && bottom(rect) <= vh, `${tag}: ${name} on screen`, true);
      }
      ok(!overlaps(a, m) && right(a) + a.width * .01 + 2 <= m.left, `${tag}: shoulders clear of minimap`, true);
    }
  }
}
ok(failures === 0, `geometry holds across ${combos} resolution/HUD/map combinations`);

console.log('--- 2. component source ---');
const HUD_TSX = read('src/overlay/ChromeGameHud.tsx');
ok(/\{!showGuides && <GameHudSkin /.test(HUD_TSX), 'skin renders only when not in align mode');
ok(HUD_TSX.includes('<Sigil') && !HUD_TSX.includes('ghs-health'), 'open shoulder art without raised health outline');
ok(HUD_TSX.includes('useHudSkinChrome()'), 'skin reads the existing skin context');
ok(/className="game-hud-skin"[\s\S]{0,80}aria-hidden/.test(HUD_TSX), 'skin is aria-hidden');
ok(HUD_TSX.includes('chrome-frame-ability'), 'ability anchor box still rendered (handoff check)');
for (const banned of ['ResizeObserver', 'MutationObserver', 'getBoundingClientRect', 'offsetWidth', 'clientHeight', 'requestAnimationFrame', 'setInterval']) {
  ok(!HUD_TSX.includes(banned) && !read('src/overlay/gameHudSkin.ts').includes(banned), `no ${banned} in the skin path`);
}

console.log('--- 3. CSS ---');
const CSS = read('src/overlay/game-hud-skin.css');
const code = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
for (const skin of HUD_SKIN_IDS) {
  ok(code.includes(`.game-hud-skin[data-ov-skin='${skin}']`), `${skin}: has a game HUD skin block`);
}
ok(/\.game-hud-skin\s*\{[^}]*pointer-events:\s*none/.test(code), '.game-hud-skin is pointer-events: none');
ok(/\.game-hud-skin \*\s*\{[^}]*pointer-events:\s*none/.test(code), 'every skin child is pointer-events: none');
ok(/\.ghs-frame\s*\{[^}]*background:\s*transparent/.test(code), 'frame centre stays transparent');
for (const [re, label] of [
  [/@keyframes/, '@keyframes'],
  [/\banimation\s*:/, 'animation'],
  [/\btransition\s*:/, 'transition'],
  [/backdrop-filter\s*:/, 'backdrop-filter'],
  [/(^|[^-])filter\s*:/m, 'filter'],
  [/blur\(/, 'blur'],
  [/box-shadow\s*:/, 'box-shadow'],
  [/will-change\s*:/, 'will-change'],
  [/@import/, '@import'],
] as Array<[RegExp, string]>) {
  ok(!re.test(code), `game-hud-skin.css has no ${label}`);
}
ok(HUD_TSX.includes("import './game-hud-skin.css'"), 'stylesheet imported by ChromeGameHud');

console.log('--- 4. wiring ---');
const APP = read('src/overlay/OverlayApp.tsx');
ok(APP.includes('const showFrames = alignMode || (hudModules.frames && !compactPanel);'), 'OverlayApp showFrames gate unchanged');
// The locked slot never lists frames (lockedSlotIds), so a slot gate kept the skin off in every real match.
ok(APP.includes("enabled={showFrames}"), 'ChromeGameHud is gated by the frames module, not the slot');
ok(!APP.includes("slotHasModule('frames')"), 'no slot gate on frames anywhere in OverlayApp');
ok(DEFAULT_HUD_MODULES.frames === true, 'frames module is on by default');
ok(/frames:\s*\{[^}]*Game HUD \+ minimap frame\/skin/.test(read('src/app/views/OverlayView.tsx')), 'Frames hint describes the game HUD skin');
const pkg = JSON.parse(read('package.json'));
ok(pkg.scripts['verify:game-hud-skin'] === 'npx --yes tsx scripts/verify/verify_game_hud_skin.ts', 'verify:game-hud-skin script exists');
ok(String(pkg.scripts['verify:release']).includes('npm run verify:game-hud-skin'), 'wired into verify:release');

console.log(`\n${checks} checks, ${failures} failures`);
if (failures) process.exit(1);
