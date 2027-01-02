/**
 * verify:overlay-focus - paths other than z-order that can hide, throttle or
 * demote the overlay while League has focus, or steal focus from League.
 *
 *  1. Chromium switches (native window occlusion) are applied before ready.
 *  2. The dashboard never activates during a match (second launch) and never
 *     restore()s after one (restore activates and can minimise a fullscreen game).
 *  3. The Electron overlay re-covers its display after a resolution/DPI change.
 *  4. Every show/hide of the Electron overlay refreshes its paint budget, so a
 *     window hidden once is never left throttled while visible.
 *  5. Source guards: no focus()/show()/app.focus() in the overlay modules.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import Module from 'node:module';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-focus-'));
process.env.ONETRICK_USER_DATA = dir;
process.env.OneDrive = dir;

let failures = 0;
const ok = (cond: unknown, msg: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};

const screenEvents = new EventEmitter();
const power = new EventEmitter();
let displayBounds = { x: 0, y: 0, width: 1920, height: 1080 };
const wins: FakeWin[] = [];
let nativeShown = false;
let nativeWindow: FakeWin;

class FakeContents extends EventEmitter {
  static next = 1;
  id = FakeContents.next++;
  throttling: boolean[] = [];
  rates: number[] = [];
  setBackgroundThrottling(v: boolean): void { this.throttling.push(v); }
  setFrameRate(v: number): void { this.rates.push(v); }
  isDestroyed(): boolean { return false; }
  isCrashed(): boolean { return false; }
  loadURL(): Promise<void> { return Promise.resolve(); }
  loadFile(): Promise<void> { return Promise.resolve(); }
  meta?: { slot: { mode: string }; calibration: { minimap: { fit?: number } } };
  send(channel: string, value: typeof this.meta): void { if (channel === 'overlay-meta') this.meta = value; }
}
class FakeWin extends EventEmitter {
  webContents = new FakeContents();
  visible = false;
  top = false;
  bounds = { x: 0, y: 0, width: 260, height: 320 };
  constructor() { super(); wins.push(this); }
  isDestroyed(): boolean { return false; }
  isVisible(): boolean { return this.visible; }
  isMinimized(): boolean { return false; }
  isAlwaysOnTop(): boolean { return this.top; }
  setAlwaysOnTop(v: boolean): void { this.top = v; }
  setVisibleOnAllWorkspaces(): void { /* none */ }
  setContentProtection(): void { /* none */ }
  setMenu(): void { /* none */ }
  setMovable(): void { /* none */ }
  setFocusable(): void { /* none */ }
  setIgnoreMouseEvents(): void { /* none */ }
  getBounds(): typeof this.bounds { return { ...this.bounds }; }
  setBounds(b: typeof this.bounds): void { this.bounds = { ...b }; }
  moveTop(): void { /* none */ }
  loadURL(): Promise<void> { return Promise.resolve(); }
  loadFile(): Promise<void> { return Promise.resolve(); }
  showInactive(): void { this.visible = true; this.emit('show'); }
  show(): void { throw new Error('overlay must never call show()'); }
  focus(): void { throw new Error('overlay must never call focus()'); }
  hide(): void { this.visible = false; this.emit('hide'); this.emit('blur'); }
  destroy(): void { /* none */ }
}
const fakeScreen = Object.assign(screenEvents, {
  screenToDipRect: (_win: null, r: typeof displayBounds) => ({
    x: r.x / 1.25, y: r.y / 1.25, width: r.width / 1.25, height: r.height / 1.25,
  }),
  getPrimaryDisplay: () => ({ bounds: { ...displayBounds }, workArea: { ...displayBounds }, scaleFactor: 1 }),
  getDisplayMatching: () => ({ bounds: { ...displayBounds }, workArea: { ...displayBounds }, scaleFactor: 1 }),
});
const electron = {
  app: { getPath: () => dir, getAppPath: () => process.cwd(), isPackaged: false, getVersion: () => 'test', on: () => undefined, whenReady: () => Promise.resolve() },
  BrowserWindow: FakeWin,
  screen: fakeScreen,
  powerMonitor: power,
  ipcMain: { handle: () => undefined, on: () => undefined },
};
const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown };
const realLoad = loader._load;
loader._load = (id, ...rest) => {
  if (id === 'electron') return electron;
  if (id === 'child_process') return {
    ...realLoad.call(Module, id, ...rest) as object,
    execFile: (_file: string, args: string[], _options: unknown, done: (err: null, raw: string) => void) => {
      if (!args.includes('-BoundsOnly')) throw new Error('Alignment must not capture the screen');
      setImmediate(() => done(null, '{"Left":-1800,"Top":50,"Width":1600,"Height":900}'));
    },
  };
  if (id === './overlay-presenter') return {
    createOsrWindow: () => (nativeWindow = new FakeWin()),
    attachNativeSurface: async () => ({
      show: () => { nativeShown = true; }, hide: () => { nativeShown = false; },
      isShown: () => nativeShown, setDisplay: () => {}, setBounds: () => {},
    }),
  };
  return realLoad.call(Module, id, ...rest);
};

async function main(): Promise<void> {
  const safety = await import('../../electron/focus-safety');

  // 1. switches
  const seen: string[] = [];
  safety.applyOverlayCommandLineSwitches({ appendSwitch: (n, v) => seen.push(v === undefined ? n : `${n}=${v}`) });
  ok(seen.includes('disable-features=CalculateNativeWinOcclusion'), 'native window occlusion tracker is disabled');
  ok(seen.includes('disable-backgrounding-occluded-windows'), 'occluded windows are not backgrounded');
  const mainSrc = fs.readFileSync('electron/main.ts', 'utf8');
  const ready = mainSrc.indexOf('app.whenReady()');
  const applyAt = mainSrc.indexOf('applyOverlayCommandLineSwitches(app.commandLine)');
  ok(applyAt > 0 && applyAt < ready, 'switches are applied before app ready');

  // 2. dashboard focus
  ok(safety.planDashboardShow({ inGame: true, visible: true, minimized: true, userInitiated: false }).length === 0,
    'second launch during a match does not activate the dashboard');
  const tray = safety.planDashboardShow({ inGame: true, visible: false, minimized: true, userInitiated: true });
  ok(tray.join() === 'show,restore,focus', 'tray click during a match still opens the dashboard');
  ok(safety.planDashboardShow({ inGame: false, visible: true, minimized: false, userInitiated: false }).join() === 'focus',
    'second launch outside a match focuses the dashboard');
  for (const hiddenForMatch of [true, false]) {
    for (const minimized of [true, false]) {
      const ops = safety.planDashboardAfterGame({ hiddenForMatch, minimized, inGame: false });
      ok(!ops.includes('restore') && !ops.includes('focus') && !ops.includes('show'),
        `after-game restore never activates (hidden=${hiddenForMatch} minimized=${minimized})`);
    }
  }
  ok(safety.planDashboardAfterGame({ hiddenForMatch: true, minimized: false, inGame: true }).length === 0,
    'a match that resumed leaves the dashboard parked');
  ok(!/win\.restore\(\)/.test(mainSrc.replace(/\/\/.*$/gm, '')), 'main.ts has no direct win.restore()');

  // 3 + 4. Electron overlay window
  const ow = await import('../../electron/overlay-window');
  const win = ow.createOverlayWindow() as unknown as FakeWin;
  ok(wins.includes(win), 'overlay is the fake Electron window');
  win.top = true;
  ow.setOverlayMatchActive(true);
  ow.showOverlay();
  ok(win.visible, 'overlay shown for a live match');
  ok(win.webContents.throttling.at(-1) === false, 'shown overlay is not throttled');

  // External hide/show (OS, unlock path) must refresh the budget.
  win.visible = false; win.emit('hide');
  ok(win.webContents.throttling.at(-1) === true, 'hidden overlay is throttled');
  win.visible = true; win.emit('show');
  ok(win.webContents.throttling.at(-1) === false, 'a show that bypassed showOverlay un-throttles the page');

  // Resolution change while locked.
  displayBounds = { x: 0, y: 0, width: 1280, height: 720 };
  ok(safety.lockedBoundsDrift(win.getBounds(), displayBounds), 'drift detected');
  screenEvents.emit('display-metrics-changed');
  ok(JSON.stringify(win.bounds) === JSON.stringify(displayBounds), 'overlay re-covers the display after a mode change');
  displayBounds = { x: 0, y: 0, width: 2560, height: 1440 };
  ow.keepOverlayOnTop();
  ok(JSON.stringify(win.bounds) === JSON.stringify(displayBounds), 'keep-on-top repairs drifted bounds');

  // Trigger the Windows handoff, including the synchronous blur caused by hide().
  const platform = process.platform;
  Object.defineProperty(process, 'platform', { value: 'win32' });
  const backend = ow.getOverlayBackend();
  fs.writeFileSync(path.join(dir, 'overlay-settings.json'), JSON.stringify({
    overlayBackend: 'native', overlayBackendExplicit: true,
  }));
  ow.setOverlayBackend('native');
  displayBounds = { x: -1536, y: 0, width: 1536, height: 864 };
  let dashboard: object = {};
  ow.setDashboardMetaHandler(meta => { dashboard = meta; });
  win.emit('closed');
  ow.createOverlayWindow();
  await new Promise(resolve => setImmediate(resolve));
  ok(nativeShown, 'start a live match with just the native presenter');
  ow.setAlignMode(true);
  await new Promise(resolve => setImmediate(resolve));
  const interactive = wins.at(-1)!;
  const client = ow.overlaySlotFor(interactive.webContents.id).gameClient;
  ok(client?.x === 96 && client.y === 40 && client.width === 1280 && client.height === 720,
    'physical game client on negative-origin monitor becomes local DIPs exactly once');
  ow.adjustCalibration('ability', 'fit', 100);
  ow.adjustCalibration('minimap', 'fit', 150);
  const align = interactive.webContents.meta;
  ok(JSON.stringify((dashboard as { calibration?: unknown }).calibration) === JSON.stringify(align?.calibration),
    'dashboard mirrors the toolbar immediately without a focus change');
  ok(align?.slot.mode === 'align' && interactive.visible && !nativeShown, 'first alignment is the only visible interactive surface');
  ow.toggleClickThrough();
  await new Promise(resolve => setImmediate(resolve));
  interactive.emit('blur');
  ow.setOverlaySlotContent(interactive.webContents.id, true);
  ok(nativeShown && !interactive.visible, 'lock and subsequent blur cannot resurrect the interactive window');
  ok(JSON.stringify(ow.overlaySlotFor(nativeWindow.webContents.id).gameClient) === JSON.stringify(client),
    'native and interactive windows see the same client viewport');
  ok(nativeWindow.webContents.meta?.slot.mode === 'locked' &&
    nativeWindow.webContents.meta.calibration.minimap.fit === 150 &&
    JSON.stringify(nativeWindow.webContents.meta.calibration) === JSON.stringify(align?.calibration),
    'locked renderer receives the same calibration even before settings flush');
  ow.setAlignMode(true);
  ow.setAlignMode(false);
  ok(!nativeShown && interactive.visible && interactive.webContents.meta?.slot.mode === 'compact', 'Done aligning opens only the movable panel');
  ow.toggleClickThrough();
  ok(nativeShown && !interactive.visible, 'locking again leaves just one surface');
  Object.defineProperty(process, 'platform', { value: platform });
  ow.setOverlayBackend(backend);

  // 5. overlay modules never activate
  for (const file of ['electron/overlay-window.ts', 'electron/overlay-presenter.ts']) {
    const src = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    ok(!/\.focus\(|app\.focus|\.restore\(|\bwin\.show\(|overlayWin\.show\(/.test(src), `${file} never activates a window`);
  }

  console.log(failures ? `\n${failures} FAILED` : '\nall focus checks passed');
  process.exit(failures ? 1 : 0);
}
void main();
