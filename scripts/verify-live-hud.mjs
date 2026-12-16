#!/usr/bin/env node
/**
 * verify:live-hud — does the in-match HUD actually render with the settings and
 * slot production sends?
 *
 * Mounts the REAL `src/overlay/OverlayApp.tsx` offscreen (same harness pattern
 * as verify-overlay-handoff.mjs) with a fake `window.electronAPI` whose status
 * carries the slot built by `lockedSlotIds` — the function the main process
 * uses for locked mode — and the module map / layout produced by the shipped
 * settings migrations. Earlier harnesses hand-wrote a slot that listed
 * `frames`, which production never sends, so the bottom-centre HUD skin passed
 * every test while never drawing in a real match.
 *
 * Scenarios (one page each):
 *   pure     migration + slot rules (fresh defaults, legacy store, user opt-out)
 *   ranked   legacy store, ranked payload: bottom-centre skin, minimap frame and
 *            the summoner rail render; the window reports content
 *   fresh    no stored layout (fresh install), ranked payload: skin renders
 *   mayhem   KIWI / Map12 roll: augment panel with the offered names, bottom
 *            skin present, ranked-only rails absent
 *   optout   user turned Frames off after the migration: no skin
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import electronPath from 'electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeRequire = createRequire(path.join(root, 'package.json'));

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};

// Same resolver workaround as verify-overlay-handoff.mjs (Yarn PnP manifest above home).
const nodeModulesPlugin = {
  name: 'node-modules',
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      try {
        return { path: nodeRequire.resolve(args.path) };
      } catch {
        return null;
      }
    });
  },
};

const bundleJson = JSON.parse(fs.readFileSync(path.join(root, 'src/data/mayhem/bundle.json'), 'utf8'));
const OFFERS = bundleJson.augments.slice(0, 3).map((a) => ({ id: a.id, name: a.name }));

const entry = `
import './src/index.css';
import './src/app/tokens.css';
import './src/overlay/overlay-theme.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { OverlayApp } from './src/overlay/OverlayApp';
import { DEFAULT_HUD_MODULES, FRAMES_DEFAULT_MIGRATION_KEY, migrateFramesDefault, migrateMayhemDefaults, normalizeHudModules } from './src/overlay/hudModules';
import { lockedSlotIds } from './src/overlay/hudLayout';

const page = window as any;
const scenario: string = page.__SCENARIO;
const offers = page.__OFFERS as Array<{ id: string; name: string }>;
const W = 1280;
const H = 800;

// The store a pre-fix install has on disk: Frames off (the old default), Mayhem
// already migrated, the layout's frames element hidden (the old preset).
const legacyStore: Record<string, unknown> = {
  hudModules: { sums: true, gank: true, vision: true, buy: true, action: true, mayhem: true, frames: false },
  hudLayout: {
    name: 'Locked dual-rail',
    elements: [
      { id: 'sums', visible: true, x: 0.018, y: 0.078, scale: 1, opacity: 1, anchor: 'tl' },
      { id: 'gank', visible: true, x: 0.982, y: 0.078, scale: 1, opacity: 1, anchor: 'tr' },
      { id: 'vision', visible: true, x: 0.982, y: 0.26, scale: 1, opacity: 1, anchor: 'tr' },
      { id: 'buy', visible: true, x: 0.982, y: 0.42, scale: 1, opacity: 1, anchor: 'tr' },
      { id: 'action', visible: true, x: 0.982, y: 0.54, scale: 1, opacity: 1, anchor: 'tr' },
      { id: 'mayhem', visible: true, x: 0.982, y: 0.26, scale: 1, opacity: 1, anchor: 'tr' },
      { id: 'frames', visible: false, x: 0.5, y: 0.82, scale: 1, opacity: 1, anchor: 'center' },
    ],
    stickers: [],
  },
  mayhemDefaultsMigrated: true,
};

/** What loadSettings() ends up with for a store (both one-time migrations). */
function loadStore(store: Record<string, unknown>) {
  const settled = migrateFramesDefault(migrateMayhemDefaults(store).settings).settings as Record<string, unknown>;
  return { hudModules: normalizeHudModules(settled.hudModules), hudLayout: settled.hudLayout ?? null };
}

function settingsFor(name: string) {
  if (name === 'fresh') return { hudModules: { ...DEFAULT_HUD_MODULES }, hudLayout: null };
  const loaded = loadStore(legacyStore);
  if (name !== 'optout') return loaded;
  // The user switched Frames off in the app after the migration (OverlayView
  // writes the module map and mirrors it into the layout).
  const layout = loaded.hudLayout as any;
  return {
    hudModules: { ...loaded.hudModules, frames: false },
    hudLayout: { ...layout, elements: layout.elements.map((el: any) => (el.id === 'frames' ? { ...el, visible: false } : el)) },
  };
}

const pure: Record<string, boolean> = {};
if (scenario === 'pure') {
  const migrated = migrateFramesDefault(legacyStore);
  const layoutFrames = (migrated.settings.hudLayout as any).elements.find((el: any) => el.id === 'frames');
  pure.defaultsOn = DEFAULT_HUD_MODULES.frames === true;
  pure.legacyMigrated = migrated.migrated && (migrated.settings.hudModules as any).frames === true;
  pure.legacyLayoutVisible = layoutFrames?.visible === true;
  pure.legacyMarker = migrated.settings[FRAMES_DEFAULT_MIGRATION_KEY] === true;
  pure.legacyOtherModulesKept = (migrated.settings.hudModules as any).sums === true && (migrated.settings.hudModules as any).mayhem === true;
  const optedOut = { ...migrated.settings, hudModules: { ...(migrated.settings.hudModules as any), frames: false } };
  const again = migrateFramesDefault(optedOut);
  pure.optOutSticks = !again.migrated && (again.settings.hudModules as any).frames === false;
  const slot = lockedSlotIds(loadStore(legacyStore).hudLayout, loadStore(legacyStore).hudModules);
  pure.slotNeverListsFrames = !slot.moduleIds.includes('frames');
  pure.slotListsRails = ['sums', 'gank', 'vision', 'buy', 'action', 'mayhem'].every((id) => slot.moduleIds.includes(id));
  const freshSlot = lockedSlotIds(null, { ...DEFAULT_HUD_MODULES });
  pure.freshSlotListsMayhem = freshSlot.moduleIds.includes('mayhem');
  page.__hudDomResult = { pure };
} else {
  const settings = settingsFor(scenario);
  const slot = { id: 'slot-0', originX: 0, originY: 0, ...lockedSlotIds(settings.hudLayout, settings.hudModules), mode: 'locked' };
  const reports: boolean[] = [];
  let pushUpdate: ((payload: unknown) => void) | null = null;
  const noop = () => Promise.resolve({ success: true });
  page.electronAPI = {
    onOverlayUpdate: (cb: (payload: unknown) => void) => {
      pushUpdate = cb;
      return () => { pushUpdate = null; };
    },
    onOverlayMeta: () => () => {},
    getOverlayStatus: () =>
      Promise.resolve({
        success: true,
        slot,
        displayWidth: W,
        displayHeight: H,
        visible: true,
        clickThrough: true,
        alignMode: false,
        inGame: true,
        hudScale: 20,
        mapScale: 33,
        chromeColor: '#e8b84a',
        overlayTextScale: 1,
        hudModules: settings.hudModules,
        hudLayout: settings.hudLayout,
        gameWidth: W,
        gameHeight: H,
        pet: {},
      }),
    getCatalog: () =>
      Promise.resolve({
        success: true,
        catalog: {
          manifest: { patch: '0.0.0', generatedAt: 'harness' },
          champions: [
            { id: 'Ahri', key: '103', name: 'Ahri', tags: ['Mage', 'Assassin'], roles: ['Mid'], damageType: 'Magic' },
            { id: 'Jinx', key: '222', name: 'Jinx', tags: ['Marksman'], roles: ['Bot'], damageType: 'Physical' },
            { id: 'Thresh', key: '412', name: 'Thresh', tags: ['Support'], roles: ['Support'], damageType: 'Magic' },
          ],
          items: [],
          runes: [],
          recommendations: [],
          profiles: [],
        },
      }),
    reportOverlayContent: (value: boolean) => reports.push(value),
    reportOverlayHeartbeat: () => {},
    toggleOverlay: noop,
    toggleOverlayClickThrough: noop,
    setOverlayAlignMode: noop,
    adjustOverlayCalibration: noop,
    resetOverlayCalibration: noop,
    syncLeagueScales: noop,
  };
  page.fetch = () => Promise.reject(new Error('offline harness'));

  const container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  createRoot(container).render(React.createElement(OverlayApp));

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const effectiveOpacity = (el: Element | null): number => {
    if (!el) return 0;
    let value = 1;
    let node: Element | null = el;
    while (node) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return 0;
      value *= Number(style.opacity) || 0;
      node = node.parentElement;
    }
    return value;
  };
  const box = (sel: string) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, opacity: Number(effectiveOpacity(el).toFixed(3)) };
  };

  const now = Date.now();
  const lp = (championName: string) => ({
    championName,
    level: 6,
    isDead: false,
    items: [],
    position: scenario === 'mayhem' ? '' : 'MIDDLE',
    scores: { kills: 1, deaths: 0, assists: 2, creepScore: 40, wardScore: 3 },
    summonerSpells: { summonerSpellOne: { displayName: 'Flash' }, summonerSpellTwo: { displayName: 'Ignite' } },
  });
  const ranked = {
    inGame: true,
    loading: false,
    gameflowPhase: 'InProgress',
    gameTime: 420,
    gameMode: 'CLASSIC',
    mapName: 'Map11',
    mapId: 11,
    queueId: 420,
    championId: 103,
    localPlayer: lp('Ahri'),
    enemies: [],
    allies: [],
    enemyBotSummoners: [
      { role: 'Bot', championName: 'Jinx', spells: [{ name: 'Flash', short: 'F', baseCd: 300, remaining: 0, ready: true }] },
      { role: 'Support', championName: 'Thresh', spells: [{ name: 'Flash', short: 'F', baseCd: 300, remaining: 0, ready: true }] },
    ],
    pet: { enabled: false },
    timestamp: now,
  };
  const mayhem = {
    ...ranked,
    gameMode: 'KIWI',
    mapName: 'Map12',
    mapId: 12,
    queueId: 2400,
    gameTime: 30,
    localPlayer: { ...lp('Ahri'), level: 1 },
    enemyBotSummoners: [],
    mayhemOfferIds: offers.map((o) => o.id),
    mayhemOwnedIds: [],
    mayhemAugmentWindow: true,
    mayhemVerification: 'verified',
    timestamp: now,
  };

  // OP.GG builds as the main process sends them (src/logic/liveBuild.ts).
  const set = (ids: number[], names: string[]) => ({ ids, names, pickRate: 0.5, games: 1000 });
  const opgg = (champion: string, mode: string, core: [number, string][]) => ({
    source: 'OP.GG', patch: '16.23', champion, role: 'Mid', mode, fetchedAt: 0,
    core: set(core.map((c) => c[0]), core.map((c) => c[1])),
    boots: set([3020], ["Sorcerer's Shoes"]),
    starter: set([1056], ["Doran's Ring"]),
    runes: null, skillOrder: [],
  });
  const owned = [
    { itemID: 1056, displayName: "Doran's Ring", count: 1, slot: 0, price: 400 },
    { itemID: 3020, displayName: "Sorcerer's Shoes", count: 1, slot: 1, price: 1100 },
  ];
  const withBuild = (p: any, liveBuild: any) => ({
    ...p,
    localPlayer: { ...p.localPlayer, items: owned, currentGold: 1500 },
    liveBuild,
  });
  const aram = { ...ranked, gameMode: 'ARAM', mapName: 'Map12', mapId: 12, queueId: 450, enemyBotSummoners: [] };
  const RANKED_CORE: [number, string][] = [[6655, "Luden's Companion"], [4645, 'Shadowflame'], [3089, "Rabadon's Deathcap"]];
  const ARAM_CORE: [number, string][] = [[6653, "Liandry's Torment"], [3116, "Rylai's Crystal Scepter"], [3089, "Rabadon's Deathcap"]];
  const payloads: Record<string, unknown> = {
    mayhem,
    hint: { ...mayhem, mayhemOfferIds: [], mayhemVerification: 'unverified', mayhemOcrHint: 'Could not verify (test) - #6' },
    'build-ranked': withBuild(ranked, opgg('Ahri', 'ranked', RANKED_CORE)),
    'build-aram': withBuild(aram, opgg('Ahri', 'aram', ARAM_CORE)),
    // A build for another champion (stale) or the wrong mode must never apply.
    'build-mismatch': withBuild(ranked, opgg('Lux', 'ranked', RANKED_CORE)),
    'build-wrong-mode': withBuild(ranked, opgg('Ahri', 'aram', ARAM_CORE)),
  };

  (async () => {
    const result: any = { scenario, slot };
    try {
      for (let i = 0; i < 50 && !pushUpdate; i++) await sleep(20);
      if (!pushUpdate) throw new Error('OverlayApp never subscribed to overlay updates');
      await sleep(150); // status + catalog promises settle
      pushUpdate(payloads[scenario] ?? ranked);
      await sleep(400);
      result.skin = box('.game-hud-skin');
      result.skinPieces = document.querySelectorAll('.game-hud-skin .ghs-piece').length;
      result.map = box('.chrome-frame-map');
      result.sums = !!document.querySelector('[data-hud-rail="sums"]');
      result.panelText = Array.from(document.querySelectorAll('.hud-chrome-title, ol li'))
        .map((el) => (el.textContent || '').trim())
        .join(' | ');
      // Rail text plus item icon names/ids (alt, title, src), on one line.
      const root = document.querySelector('[data-ov-hud-root]') as HTMLElement | null;
      const icons = Array.from(root?.querySelectorAll('img') ?? []).map((img) => [img.getAttribute('alt'), img.getAttribute('title'), img.getAttribute('src')].join(' '));
      result.hudText = [(root?.innerText ?? '').split(String.fromCharCode(10)).join(' '), ...icons].join(' | ');
      result.reported = reports.slice(-1)[0] ?? null;
      result.viewport = { w: innerWidth, h: innerHeight };
    } catch (error) {
      result.error = String(error);
    }
    page.__hudDomResult = result;
  })();
}
`;

let bundle;
try {
  bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, sourcefile: 'live-hud-entry.tsx', loader: 'tsx' },
    bundle: true,
    write: false,
    outfile: 'live-hud-bundle.js',
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    loader: { '.css': 'css' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.BASE_URL': '"/"' },
    plugins: [nodeModulesPlugin],
    logLevel: 'silent',
  });
} catch (error) {
  console.error('could not bundle OverlayApp:', String(error));
  process.exit(1);
}
const js = bundle.outputFiles.find((f) => f.path.endsWith('.js'))?.text || '';
const css = bundle.outputFiles.find((f) => f.path.endsWith('.css'))?.text || '';

const host = path.join(root, 'scripts', 'hud-skins-dom-main.cjs');

function runPage(scenario) {
  const html = `<!doctype html><html lang="en" class="overlay-root"><head><meta charset="UTF-8" />
<style>${css}</style><style>html, body { margin: 0; background: transparent; }</style></head>
<body><script>window.__SCENARIO = ${JSON.stringify(scenario)}; window.__OFFERS = ${JSON.stringify(OFFERS)};</script>
<script>${js}</script></body></html>`;
  const pagePath = path.join(os.tmpdir(), `onetrick-live-hud-${scenario}-${process.pid}.html`);
  fs.writeFileSync(pagePath, html, 'utf8');
  try {
    const child = spawnSync(electronPath, [host], {
      cwd: root,
      env: { ...process.env, HUD_DOM_PAGE: pagePath },
      encoding: 'utf8',
      timeout: 90000,
    });
    const out = `${child.stdout || ''}\n${child.stderr || ''}`;
    const line = out.split(/\r?\n/).find((row) => row.startsWith('HUD_DOM_RESULT '));
    if (!line) {
      console.error(out.slice(-2000));
      return null;
    }
    return JSON.parse(line.slice('HUD_DOM_RESULT '.length));
  } finally {
    try {
      fs.unlinkSync(pagePath);
    } catch {
      /* ignore */
    }
  }
}

/** The skin is painted, visible and sits over League's bottom-centre cluster. */
function checkSkin(r, label) {
  const s = r.skin;
  ok(!!s, `${label}: bottom-centre game HUD skin is mounted (.game-hud-skin)`);
  if (!s) return;
  const vw = r.viewport.w;
  const vh = r.viewport.h;
  ok(s.w > 200 && s.h > 40, `${label}: skin paints a real box (${Math.round(s.w)}x${Math.round(s.h)})`);
  ok(s.opacity > 0.99, `${label}: skin is effectively visible (opacity ${s.opacity})`);
  ok(Math.abs(s.x + s.w / 2 - vw / 2) < 0.05 * vw, `${label}: skin is horizontally centred`);
  ok(s.y > vh * 0.7 && s.y + s.h <= vh + 1, `${label}: skin sits in the bottom band of the screen`);
  ok(r.skinPieces >= 4, `${label}: skin draws its perimeter pieces (${r.skinPieces})`);
  ok(!!r.map && r.map.opacity > 0.99, `${label}: minimap frame is drawn`);
}

console.log('--- verify:live-hud: migration and slot rules ---');
const pure = runPage('pure')?.pure;
ok(!!pure, 'pure checks ran');
if (pure) {
  ok(pure.defaultsOn, 'fresh installs ship the game HUD frame on');
  ok(pure.legacyMigrated, 'a pre-fix store (frames off, no marker) is turned on once');
  ok(pure.legacyLayoutVisible, 'the migrated layout shows the frames element too (the page reads modules from it)');
  ok(pure.legacyMarker, 'the migrated store is stamped');
  ok(pure.legacyOtherModulesKept, 'other module switches are untouched by the migration');
  ok(pure.optOutSticks, 'a stamped store keeps a later "Frames off"');
  ok(pure.slotNeverListsFrames, 'the production locked slot never lists frames (so the page must not gate on it)');
  ok(pure.slotListsRails, 'the production locked slot lists every enabled rail module');
  ok(pure.freshSlotListsMayhem, 'a fresh-install slot includes Mayhem');
}

console.log('--- verify:live-hud: ranked match, migrated store ---');
const ranked = runPage('ranked');
ok(!!ranked && !ranked.error, `ranked page mounted (${ranked?.error || 'ok'})`);
if (ranked && !ranked.error) {
  checkSkin(ranked, 'ranked');
  ok(ranked.sums, 'ranked: the summoner rail renders next to it');
  ok(ranked.reported === true, 'ranked: the window reports content (it is not hidden as empty)');
}

console.log('--- verify:live-hud: ranked match, fresh install ---');
const fresh = runPage('fresh');
ok(!!fresh && !fresh.error, `fresh page mounted (${fresh?.error || 'ok'})`);
if (fresh && !fresh.error) checkSkin(fresh, 'fresh');

console.log('--- verify:live-hud: ARAM Mayhem roll ---');
const mayhem = runPage('mayhem');
ok(!!mayhem && !mayhem.error, `mayhem page mounted (${mayhem?.error || 'ok'})`);
if (mayhem && !mayhem.error) {
  checkSkin(mayhem, 'mayhem');
  ok(/Augments · Ahri/.test(mayhem.panelText), `mayhem: augment panel is up for the live champion (${mayhem.panelText.slice(0, 80)})`);
  for (const offer of OFFERS) {
    ok(mayhem.panelText.includes(offer.name), `mayhem: the panel names the offered augment "${offer.name}"`);
  }
  ok(!mayhem.sums, 'mayhem: ranked-only summoner rail is absent');
  ok(mayhem.reported === true, 'mayhem: the window reports content');
}

console.log('--- verify:live-hud: items rail uses the OP.GG build ---');
const buildRanked = runPage('build-ranked');
ok(!!buildRanked && !buildRanked.error, `build-ranked page mounted (${buildRanked?.error || 'ok'})`);
if (buildRanked && !buildRanked.error) {
  const t = buildRanked.hudText;
  const at = (name) => t.indexOf(`${name} https`);
  ok(at("Luden's Companion") >= 0 && at("Luden's Companion") < at('Shadowflame') && at('Shadowflame') < at("Rabadon's Deathcap"), 'ranked: the numbered markers follow OP.GG order (1 Luden, 2 Shadowflame, 3 Rabadon)');
  ok(!/Doran's Ring https|Sorcerer's Shoes https/.test(t), 'ranked: owned starter and boots are not queued again');
  ok(/Luden's Companion/.test(t), `ranked: BUY NEXT is OP.GG's first core item after the owned starter + boots (${t.slice(0, 600)})`);
}
const buildAram = runPage('build-aram');
ok(!!buildAram && !buildAram.error, `build-aram page mounted (${buildAram?.error || 'ok'})`);
if (buildAram && !buildAram.error) {
  const t = buildAram.hudText;
  ok(/Liandry's Torment/.test(t), `classic ARAM: the items rail is shown with the OP.GG ARAM build (${t.slice(0, 600)})`);
  ok(!/Luden's Companion/.test(t), 'classic ARAM: no ranked item leaks in');
  ok(!/sweeper|Oracle|ward/i.test(t), 'classic ARAM: no Rift vision/ward advice (no wards on Howling Abyss)');
}
for (const name of ['build-mismatch', 'build-wrong-mode']) {
  const r = runPage(name);
  ok(!!r && !r.error, `${name} page mounted (${r?.error || 'ok'})`);
  if (r && !r.error) {
    ok(!/Shadowflame|Liandry's Torment/.test(r.hudText), `${name}: a build for another champion or mode is ignored (catalog fallback)`);
  }
}

console.log('--- verify:live-hud: one retry hint ---');
const hint = runPage('hint');
const hints = (hint?.hudText?.match(/Could not verify/g) || []).length;
ok(hints === 1, `"Could not verify" is shown once, not twice (${hints})`);

console.log('--- verify:live-hud: user turned Frames off ---');
const optout = runPage('optout');
ok(!!optout && !optout.error, `opt-out page mounted (${optout?.error || 'ok'})`);
if (optout && !optout.error) {
  ok(!optout.skin, 'opt-out: no game HUD skin is drawn');
  ok(optout.sums, 'opt-out: the rails still render');
}

if (failures > 0) {
  console.error(`verify:live-hud FAILED (${failures} check(s))`);
  process.exit(1);
}
console.log('verify:live-hud ok');
