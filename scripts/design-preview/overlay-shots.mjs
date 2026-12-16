#!/usr/bin/env node
/**
 * Renders the real overlay (overlay.html on a running Vite dev server) with a
 * mocked window.electronAPI over a synthetic dark, busy backdrop (no game art)
 * at deviceScaleFactor 2 and saves one PNG per state.
 *
 *   npx vite --port 5181 &            # in the repo root
 *   node scripts/design-preview/overlay-shots.mjs <outDir> [baseUrl] [--skin=<id>] [--text-scale=1.25]
 *
 * Payloads are real buildOverlayPayload output from the recorded mock board
 * (scripts/design-preview/dump-payload.ts), then edited per state.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const flag = (name, dflt) => (args.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] ?? dflt;
const pos = args.filter((a) => !a.startsWith('--'));
const outDir = path.resolve(pos[0] || '/tmp/overlay-shots');
const baseUrl = pos[1] || 'http://localhost:5181';
const skin = flag('skin', '');
const textScale = Number(flag('text-scale', '1'));
const only = flag('only', '');
fs.mkdirSync(outDir, { recursive: true });

const payloadFile = path.join(outDir, '.payloads.json');
execFileSync('npx', ['--yes', 'tsx', 'scripts/design-preview/dump-payload.ts', payloadFile], { cwd: root, stdio: 'ignore' });
const P = JSON.parse(fs.readFileSync(payloadFile, 'utf8'));
fs.unlinkSync(payloadFile);
const now = Date.now();
const clone = (o) => JSON.parse(JSON.stringify(o));

const ranked = { ...clone(P.base), timestamp: now };
const rankedLate = { ...clone(P.late), timestamp: now };
const aram = {
  ...clone(P.base), gameMode: 'ARAM', mapName: 'Map12', mapId: 12, queueId: 450, enemyBotSummoners: [],
  mayhemOfferIds: [], mayhemAugmentWindow: false, timestamp: now,
};
const mayhemRoll = {
  ...clone(P.base), gameMode: 'KIWI', mapName: 'Map12', mapId: 12, queueId: 2400, gameTime: 62, enemyBotSummoners: [],
  mayhemOfferIds: ['jeweled_gauntlet', 'giant_slayer', 'recursion'], mayhemOwnedIds: [],
  mayhemAugmentWindow: true, mayhemVerification: 'verified', timestamp: now,
};
const mayhemAfter = {
  ...mayhemRoll, gameTime: 118, mayhemOfferIds: [], mayhemOwnedIds: ['giant_slayer'], mayhemAugmentWindow: false,
  mayhemWaitingForDeath: true, timestamp: now,
};
const mayhemHint = { ...mayhemRoll, mayhemOfferIds: [], mayhemVerification: 'unverified', mayhemOcrHint: 'Scanning…', timestamp: now };
const loading = {
  inGame: false, loading: true, gameflowPhase: 'InProgress', championName: 'Pyke', championId: 555, queueId: 420,
  loadingStats: { games: 10, winRate: 60, streak: 'W3', kda: 3.42, form: ['L', 'W', 'W', 'L', 'W', 'W', 'L', 'W', 'W', 'W'], scope: 'ranked' },
  loadingSlot: { source: 'gameflow-session', side: 'blue', index: 3, teamSize: 5 },
  pet: { species: 'imp', color: 'teal' }, timestamp: now,
};
const loadingPending = { ...clone(loading), loadingStats: null, loadingSlot: null };

const STATES = {
  'ranked-sr': ranked,
  'ranked-sr-late': rankedLate,
  'aram-classic': aram,
  'mayhem-roll': mayhemRoll,
  'mayhem-after-pick': mayhemAfter,
  'mayhem-scanning': mayhemHint,
  'loading-card': loading,
  'loading-pending': loadingPending,
};

// Synthetic dark busy backdrop: layered gradients + a grid of noise tiles. No art.
const BACKDROP = `
<div id="__bd" style="position:fixed;inset:0;z-index:-1;background:
 radial-gradient(circle at 18% 30%, rgba(74,96,60,.85), transparent 38%),
 radial-gradient(circle at 78% 68%, rgba(98,78,52,.8), transparent 42%),
 radial-gradient(circle at 52% 14%, rgba(48,62,92,.8), transparent 36%),
 repeating-linear-gradient(45deg, rgba(255,255,255,.035) 0 6px, rgba(0,0,0,.05) 6px 12px),
 linear-gradient(135deg,#1a2230,#2b3326 55%,#3a3126)"></div>
<div id="__bar" style="position:fixed;left:50%;bottom:0;transform:translateX(-50%);width:640px;height:140px;background:#10151f;border:1px solid #3a4658;z-index:-1"></div>
<div id="__mm" style="position:fixed;right:0;bottom:0;width:220px;height:220px;background:#233326;border:1px solid #5a4a2a;z-index:-1"></div>`;

const initScript = ({ W, H, slot, textScale, skin, bundleSkin }) => {
  let push = null;
  const noop = () => Promise.resolve({ success: true });
  window.__push = (p) => push && push(p);
  window.electronAPI = {
    onOverlayUpdate: (cb) => { push = cb; window.__subscribed = true; return () => { push = null; }; },
    onOverlayMeta: () => () => {},
    getOverlayStatus: () => Promise.resolve({
      success: true, slot, displayWidth: W, displayHeight: H, visible: true, clickThrough: true, alignMode: false,
      inGame: true, hudScale: 20, mapScale: 33, chromeColor: '#d4d8de', overlayTextScale: textScale,
      gameWidth: W, gameHeight: H, pet: {}, ...(bundleSkin ? { hudSkin: bundleSkin } : {}),
    }),
    getCatalog: () => Promise.resolve({ success: false }),
    reportOverlayContent: () => {}, reportOverlayHeartbeat: () => {}, reportOverlayHud: () => {},
    toggleOverlay: noop, toggleOverlayClickThrough: noop, setOverlayAlignMode: noop,
    adjustOverlayCalibration: noop, resetOverlayCalibration: noop, syncLeagueScales: noop,
  };
};

const W = 1920;
const H = 1080;
const slot = { id: 'slot-0', originX: 0, originY: 0, moduleIds: ['sums', 'gank', 'vision', 'buy', 'action', 'mayhem'], stickerIds: [], mode: 'locked' };
const browser = await chromium.launch();
for (const [name, payload] of Object.entries(STATES)) {
  if (only && !only.split(',').includes(name)) continue;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.addInitScript(initScript, {
    W, H, slot, textScale, skin,
    bundleSkin: skin ? { hudSkin: skin, hudSkinOrnaments: true } : null,
  });
  await page.route((u) => u.hostname !== 'localhost', (r) => r.abort());
  page.on('console', (m) => process.env.DBG && console.log('C', m.text().slice(0, 200)));
  page.on('requestfailed', (r) => process.env.DBG && console.log('RF', r.url().slice(0, 120)));
  page.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 300)));
  await page.goto(`${baseUrl}/overlay.html`, { waitUntil: 'load' });
  await page.evaluate((html) => document.body.insertAdjacentHTML('afterbegin', html), BACKDROP);
  await page.waitForFunction(() => window.__subscribed === true, null, { timeout: 90000 });
  await page.waitForTimeout(800);
  await page.evaluate((p) => window.__push(p), payload);
  await page.waitForTimeout(1200);
  if (process.env.DBG) { page.on; console.log(await page.evaluate(() => document.getElementById("root").innerHTML.slice(0, 600))); }
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log('shot', name);
  await ctx.close();
}
await browser.close();
