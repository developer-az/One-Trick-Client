// Dashboard screenshot harness: renders the Vite renderer in Playwright Chromium
// with window.electronAPI mocked (no Electron, no League). Usage:
//   node scripts/dashboard-shots.mjs <outDir> [port=5182] [--only=name,name]
// Start vite first: npx vite --port 5182 --strictPort
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const out = process.argv[2];
const port = Number(process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : 5182);
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
if (!out) throw new Error('outDir required');
fs.mkdirSync(out, { recursive: true });

const bundle = JSON.parse(fs.readFileSync(new URL('../src/data/mayhem/bundle.json', import.meta.url), 'utf8'));
const KEYS = [555, 80, 777, 412, 99, 238];
const now = Date.now();
const games = Array.from({ length: 16 }, (_, i) => ({
  gameId: 7000 + i, at: now - i * 3.1 * 3600e3, durationSec: 1500 + ((i * 137) % 900),
  queueId: i % 5 === 4 ? 450 : 420, championId: KEYS[i % 3], win: [0, 1, 3, 4, 6, 7, 9, 12, 13].includes(i),
  kills: 3 + (i % 7), deaths: 2 + (i % 5), assists: 5 + ((i * 3) % 9), cs: 140 + ((i * 17) % 90),
  role: i % 5 === 4 ? null : 'Support', enemies: [KEYS[3], KEYS[4]], laneOpponent: KEYS[3],
  allies: [KEYS[5]], lanePartner: KEYS[5],
}));

const settings = {
  gpuAcceleration: false, hideDashboardInGame: true, overlayEnabled: true, overlayHoldToShow: false,
  overlayHideFromCapture: false, autoImport: true, autoSpells: false, autoClip: false, matchDbOneDrive: false,
  appearance: { theme: 'gothic', accent: 'champion', density: 'comfortable', radius: 6, glass: 0, fontScale: 1, mainChampion: 'Pyke', layoutPreset: 'compact', ornament: 50 },
  pinnedChampions: ['Pyke', 'Pantheon', 'Yone'], pet: { species: 'imp', color: 'teal' },
};

function mockSource(scn) {
  return `(() => {
  const S = ${JSON.stringify(scn)};
  const bundle = ${JSON.stringify(bundle)};
  const games = ${JSON.stringify(games)};
  const settings = ${JSON.stringify(settings)};
  const lcu = S.connected
    ? { state: 'connected', phase: S.phase || 'None', summonerName: 'Duskwalker', gameName: 'Duskwalker', tagLine: 'EUW', puuid: 'p', connectedAt: Date.now() - 600000 }
    : { state: 'searching', phase: null, summonerName: null, connectedAt: null };
  const noop = () => () => {};
  const ok = (v = {}) => Promise.resolve({ success: true, ...v });
  window.electronAPI = {
    connectLCU: () => ok(), riotStatus: () => Promise.resolve({ state: 'no-key', message: 'No Riot API key set', riotId: null, region: null, level: null, profileIconId: null, ranks: [], recentMatchIds: [], recentMatches: [], fetchedAt: null }),
    riotSetKey: () => Promise.resolve({ ok: true }), riotClearKey: () => Promise.resolve(),
    getLiveBuild: () => Promise.resolve(null), requestLCU: () => ok(), exportItemSet: () => ok(), exportRunePage: () => ok(),
    clipboardWrite: () => ok(), markSummonerSpell: () => ok(), toggleSummonerSpell: () => ok({ active: true }),
    onUpdate: () => {}, windowMinimize: () => Promise.resolve(), windowMaximize: () => Promise.resolve(), windowClose: () => Promise.resolve(),
    getLiveClientData: () => ok(), toggleOverlay: () => ok({ visible: true }), setOverlayVisible: () => ok({ visible: true }),
    toggleOverlayClickThrough: () => ok({ clickThrough: true }), setOverlayAlignMode: () => ok({ alignMode: false, clickThrough: true }),
    setOverlayHudScale: () => ok({ hudScale: 1 }), setOverlayMapScale: () => ok({ mapScale: 1 }), setOverlayChromeColor: () => ok({}),
    setOverlayTextScale: () => ok({}), setOverlayHudModules: () => ok({}), setOverlayHudLayout: () => ok({}), setOverlayHudSkin: () => ok({}),
    getCatalog: () => Promise.resolve({ success: false }), refreshCatalog: () => Promise.resolve({ success: false }),
    syncLeagueScales: () => ok({ hudScale: 1, mapScale: 1 }), adjustOverlayCalibration: () => ok({}), resetOverlayCalibration: () => ok({}),
    getOverlayStatus: () => ok({ visible: false, clickThrough: true, inGame: false, hudScale: 1, mapScale: 1, version: '0.9.0' }),
    onOverlayUpdate: noop, onOverlayMeta: noop, onOverlayVisibilityChanged: noop,
    getLcuStatus: () => Promise.resolve(lcu), onLcuStatus: noop,
    getChampSelect: () => Promise.resolve({ session: null }), onChampSelect: noop,
    getScouting: () => ok({ players: [] }),
    getAppSettings: () => Promise.resolve(JSON.parse(JSON.stringify(settings))),
    getAppVersion: () => Promise.resolve('0.9.0'),
    setAppSettings: (patch) => { Object.assign(settings, patch); if (patch.appearance) settings.appearance = { ...settings.appearance, ...patch.appearance }; return Promise.resolve({ settings: JSON.parse(JSON.stringify(settings)), restartRequired: false }); },
    getMatchHistory: () => Promise.resolve(S.connected ? { success: true, games } : { success: false, games: [], error: 'League client is not running' }),
    getMayhemBundle: () => ok({ bundle }), onMayhemBundleUpdate: noop, refreshMayhemBundle: () => ok({ bundle, fromNetwork: false }),
    getMayhemOwned: () => ok({ owned: [] }), getMayhemRoll: () => ok({ roll: [] }), setMayhemOwned: () => ok(), setMayhemRoll: () => ok(), takeMayhemAugment: () => ok({ owned: [] }),
    setSummonerSpells: () => ok(), relaunchApp: () => Promise.resolve(),
    getPerfStats: () => Promise.resolve({ processes: [{ type: 'Browser', name: 'Browser', cpu: 0.4, memoryMb: 92 }, { type: 'Tab', name: 'Renderer', cpu: 0.2, memoryMb: 61 }], totalCpu: 0.6, totalMemoryMb: 153, overlayWindows: 0, overlayVisible: false, gpuAcceleration: false, gpuActive: false, hotkeys: { mode: 'hook', error: null }, overlayHold: false, environment: { windowMode: 'borderless', recorders: [], mpoOff: null, windowedGameOptimizations: null }, lcu, inGame: false, livePollMs: null, liveReads: 0, lastEndReason: null, overlayBackend: { backend: 'native', source: 'packaged', fallbacks: 0, latched: false } }),
    getMatchRecap: () => Promise.resolve([]),
    getClipperStatus: () => Promise.resolve({ status: 'disabled', detail: 'Auto-clip is off', clipsDir: 'C:/Users/me/Videos/One Trick', ffmpeg: 'ready', clips: [] }),
    revealClip: () => ok(), reportOverlayContent: () => {}, reportOverlayHud: () => {}, reportOverlayHeartbeat: () => {},
  };
  })();`;
}

const VIEWS = ['home', 'draft', 'loadout', 'mayhem', 'stats', 'review', 'overlay', 'performance', 'profile'];
const SIZES = { default: [1240, 860], min: [880, 640] };
const SCENARIOS = { connected: { connected: true }, offline: { connected: false } };

const browser = await chromium.launch();
let n = 0;
for (const [scnName, scn] of Object.entries(SCENARIOS)) {
  for (const [sizeName, [w, h]] of Object.entries(SIZES)) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    // Image hosts are not reachable here; a neutral slate keeps layout honest.
    await ctx.route((u) => u.hostname !== 'localhost', (r) =>
      r.request().resourceType() === 'image'
        ? r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#23262d"/><circle cx="60" cy="60" r="26" fill="#2f333c"/></svg>' })
        : r.fulfill({ status: 503, body: '' }));
    for (const view of VIEWS) {
      const name = `${scnName}-${sizeName}-${view}`;
      if (only.length && !only.some((o) => name.includes(o))) continue;
      const page = await ctx.newPage();
      await page.addInitScript(mockSource(scn));
      await page.addInitScript((v) => { try { localStorage.setItem('onetrick.view', v); } catch {} }, view);
      page.on('pageerror', (e) => console.log('pageerror', name, e.message));
      await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' });
      await page.waitForTimeout(2500);
      await page.screenshot({ path: path.join(out, `${name}.png`) });
      n++;
      if (view === 'home' && sizeName === 'default') {
        // appearance drawer (opened from the profile view button)
      }
      await page.close();
    }
    if (!only.length || only.some((o) => 'appearance'.includes(o) || o === 'all')) {
      const page = await ctx.newPage();
      await page.addInitScript(mockSource(scn));
      await page.addInitScript(() => { try { localStorage.setItem('onetrick.view', 'profile'); } catch {} });
      await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' });
      await page.waitForTimeout(1000);
      const btn = page.getByRole('button', { name: /appearance/i }).first();
      if (await btn.count()) { await btn.click(); await page.waitForTimeout(600); await page.screenshot({ path: path.join(out, `${scnName}-${sizeName}-appearance.png`) }); n++; }
      await page.close();
    }
    await ctx.close();
  }
}
await browser.close();
console.log('wrote', n, 'screenshots to', out);
