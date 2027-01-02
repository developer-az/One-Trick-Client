import { app, BrowserWindow, powerMonitor, screen } from 'electron';
import { userDataDir } from './paths';
import fs from 'fs';
import path from 'path';
import { readLeagueHudScales } from './league-settings';
import { DEFAULT_FRAME_FIT, migrateFrameFit } from '../src/overlay/leagueGeometry';
import { execFile } from 'child_process';
import { mayhemOcrScriptPath } from '../src/logic/mayhem/ocrRunner';
import { overlayWindowFaults, overlayWindowWanted } from './overlay-bounds';
import { overlayLog } from './overlay-log';
import { lockedBoundsDrift } from './focus-safety';
import { isWinAlive, safeCall } from './safe-window';
import { getAppSettings } from './app-settings';
import { getKeyHookStatus } from './global-key-hook';
import { attachNativeSurface, createOsrWindow, type NativeSurfaceHandle } from './overlay-presenter';
import {
    explicitSavedBackend,
    backendSettingsFields,
    resolveOverlayBackend,
    shouldClearFallbackLatch,
    type OverlayBackend,
    type OverlayBackendSource,
} from './overlay-backend';
import {
    pageReadyAfterBeat,
    resetPageReadiness,
    type OverlayPageBeat,
} from './prematch-loading';
import {
    DEFAULT_HUD_SKIN_SETTINGS,
    normalizeHudSkinSettings,
    type HudSkinSettings,
} from '../src/overlay/hudSkins';
import {
    DEFAULT_HUD_MODULES,
    HUD_MODULE_IDS,
    FRAMES_DEFAULT_MIGRATION_KEY,
    MAYHEM_DEFAULTS_MIGRATION_KEY,
    migrateFramesDefault,
    migrateMayhemDefaults,
    normalizeHudModules,
    type HudModules,
} from '../src/overlay/hudModules';
import { lockedSlotIds } from '../src/overlay/hudLayout';

export type { HudModuleId, HudModules } from '../src/overlay/hudModules';

export type { HudSkinChoice, HudSkinSettings } from '../src/overlay/hudSkins';

export interface FrameCalibration {
    fit?: number;
    dx: number;
    dy: number;
    dw: number;
    dh: number;
}

export interface OverlayCalibration {
    ability: FrameCalibration;
    minimap: FrameCalibration;
}

const DEFAULT_CALIBRATION: OverlayCalibration = {
    ability: { dx: 0, dy: 0, dw: 0, dh: 0, fit: DEFAULT_FRAME_FIT },
    minimap: { dx: 0, dy: 0, dw: 0, dh: 0, fit: DEFAULT_FRAME_FIT },
};

let overlayWin: BrowserWindow | null = null;

/**
 * Overlay backend (native-overlay remake, 2026-11-11). 'electron' is the
 * original on-screen Chromium window; 'native' renders the same page
 * offscreen and presents its frames through onetrick-presenter.exe, a
 * plain Win32 layered window. Unlocked/align modes always use the
 * Electron window — the presenter is paint-only.
 */
export type { OverlayBackend } from './overlay-backend';
let backend: OverlayBackend = 'electron';
/** Where `backend` came from (logged at every surface creation). */
let backendSource: OverlayBackendSource = 'default';
/** The user's explicit saved choice; the only backend value ever written to disk. */
let explicitBackendChoice: OverlayBackend | null = null;
/** Offscreen renderer window, native backend only. */
let osrWin: BrowserWindow | null = null;
/** Presenter sidecar handle, native backend only. */
let nativeSurface: NativeSurfaceHandle | null = null;
/** Native backend + unlocked/align: the Electron window is the surface. */
let electronSurfaceActive = false;
/** One fallback per process is enough; the log keeps the reason. */
let fallbackCount = 0;
/**
 * Once the presenter falls back, the rest of THAT match stays on the Electron
 * overlay. loadSettings() re-derives the backend from disk/packaging on every
 * createOverlayWindow(), so without this latch the fallback was overwritten
 * and the native surface came straight back. Never persisted, and cleared when
 * the match's overlay is destroyed (see destroyOverlay) until native has
 * fallen back in MAX_NATIVE_FALLBACKS_PER_PROCESS matches of this run.
 */
let nativeFallbackLatched = false;
let nativeWatchersInstalled = false;
let nativeRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/** The native surface presents locked mode. Anything else is the Electron window. */
function isNativeLocked(): boolean {
    return backend === 'native' && process.platform === 'win32' && !electronSurfaceActive;
}

/** Packaged build default for the backend (extraMetadata.overlayBackend). */
function readPackagedOverlayBackend(): OverlayBackend | null {
    if (!app.isPackaged) return null;
    try {
        const pkg = JSON.parse(
            fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')
        ) as { overlayBackend?: unknown };
        if (pkg.overlayBackend === 'native' || pkg.overlayBackend === 'electron') {
            return pkg.overlayBackend;
        }
    } catch {
        // No packaged default — fall through to electron.
    }
    return null;
}

export function getOverlayBackend(): OverlayBackend {
    ensureSettingsLoaded();
    return backend;
}

/** Which overlay engine runs and why: shown in diagnostics, logged per match. */
export function getOverlayBackendInfo(): {
    backend: OverlayBackend;
    source: OverlayBackendSource;
    fallbacks: number;
    latched: boolean;
} {
    ensureSettingsLoaded();
    return { backend, source: backendSource, fallbacks: fallbackCount, latched: nativeFallbackLatched };
}

/**
 * An explicit user choice: the only path that persists a backend. Takes
 * effect on the next surface creation (createOverlayWindow).
 */
export function setOverlayBackend(next: OverlayBackend): OverlayBackend {
    ensureSettingsLoaded();
    explicitBackendChoice = next;
    backend = next;
    backendSource = 'explicit';
    saveSettings();
    return backend;
}

/**
 * The overlay is a single window (Step 2 remake, 2026-11-10). The list shape
 * stays so the module's loops read as before; it never holds more than one.
 */
function overlayWindows(): BrowserWindow[] {
    return overlayWin && !overlayWin.isDestroyed() ? [overlayWin] : [];
}

/**
 * Whether a window still exists AND belongs to the given webContents id.
 * Never throws: a window mid-teardown (methods raising
 * "Object has been destroyed") simply reports false.
 */
function windowHasWebContents(win: BrowserWindow | null, webContentsId: number): boolean {
    if (!isWinAlive(win)) return false;
    return safeCall(() => win.webContents.id === webContentsId, () => undefined) === true;
}

/** Shown HUD rate. The clock moves once a second; 60 software frames of a transparent window hitch League. */
const OVERLAY_SHOWN_FPS = 12;

/**
 * Visible windows paint at a low HUD rate. Hidden ones are throttled so a
 * transparent Chromium process is not compositing while League has the screen.
 */
function applyWindowPaintBudget(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    const shown = win.isVisible();
    try {
        win.webContents.setBackgroundThrottling(!shown);
        win.webContents.setFrameRate(shown ? OVERLAY_SHOWN_FPS : 1);
    } catch {
        // Older Electron builds — ignore
    }
}

function syncOverlayPaintBudget(): void {
    for (const win of overlayWindows()) applyWindowPaintBudget(win);
}

/** Last ignore-mouse value applied. Re-binding the same flag freezes the cursor over League. */
const mouseIgnored = new WeakMap<BrowserWindow, boolean>();

function setMouseIgnored(win: BrowserWindow, ignored: boolean): void {
    if (win.isDestroyed()) return;
    if (mouseIgnored.get(win) === ignored) return;
    mouseIgnored.set(win, ignored);
    win.setIgnoreMouseEvents(ignored);
}

let clickThrough = true;
let userHidden = false;
/**
 * Whether the overlay page currently has anything to draw. The window stays
 * hidden until it does: an empty transparent window still sits over League's
 * swap chain and keeps DWM compositing the game.
 */
let pageHasContent = false;
/** Delay before an occupied window is allowed to hide, so one empty frame cannot blank the HUD. */
let contentGraceTimer: ReturnType<typeof setTimeout> | null = null;
const EMPTY_HIDE_GRACE_MS = 8_000;
const RENDERER_RELOAD_MIN_MS = 5_000;
const lastRendererReload = new WeakMap<BrowserWindow, number>();

/** Tab is held down (reported by the native key helper). */
let holdDown = false;

/** A match is running (set by the game monitor). */
let matchActive = false;

/** Last report from each overlay page, keyed by webContents id. */
const overlayBeats = new Map<number, OverlayPageBeat>();
/** Since when the overlay window has been on screen, as seen by the health log. */
let shownSince: number | null = null;
let lastHealthSignature = '';
let lastHealthLogAt = 0;
const HEALTH_LOG_EVERY_MS = 60_000;

/**
 * Match start used to clear the empty set and force every overlay HWND on
 * screen for the whole game. That is the DWM cost this module exists to avoid.
 * Callers still notify match start and end; that signal now keeps the window
 * up for a live game even when the renderer reports an empty slot.
 */
export function setOverlayMatchActive(active: boolean): void {
    matchActive = active;
    if (!active) {
        gameClient = null;
        measurement++;
    }
    // Each match gets a fresh health line.
    lastHealthSignature = '';
    lastHealthLogAt = 0;
}

function lockedLayout(): boolean {
    return clickThrough && !alignMode;
}

/**
 * Hold-to-show applies only when the key helper can see Tab; without it the
 * overlay could never appear, so it falls back to always shown.
 */
export function holdToShowActive(): boolean {
    return getAppSettings().overlayHoldToShow && getKeyHookStatus().mode === 'native';
}

function shouldShowWindow(): boolean {
    return overlayWindowWanted({
        userHidden,
        overlayEnabled: getAppSettings().overlayEnabled,
        locked: lockedLayout(),
        holdToShow: holdToShowActive(),
        holdDown,
        emptySlot: !pageHasContent,
        gameLive: matchActive,
    });
}

/** Tab down/up. Shows or hides the locked overlay windows in hold-to-show mode. */
export function setOverlayHold(down: boolean): void {
    if (holdDown === down) return;
    holdDown = down;
    if (isNativeLocked()) {
        syncNativeVisibility();
        return;
    }
    for (const win of overlayWindows()) {
        try {
            syncWindowVisibility(win);
            if (win.isVisible()) assertAlwaysOnTop(win);
        } catch {
            // ignore
        }
    }
}

/**
 * The overlay must never be OCR'd back as augment cards. Content protection
 * (WDA_EXCLUDEFROMCAPTURE) is therefore always on for our own surfaces,
 * regardless of the user's screenshot/stream setting.
 */
export function mayhemOverlaySelfCaptureProtected(): boolean {
    return true;
}

/** Exclude overlay windows from screen capture (WDA_EXCLUDEFROMCAPTURE). */
function applyCaptureProtection(win: BrowserWindow): void {
    try {
        win.setContentProtection(mayhemOverlaySelfCaptureProtected() || getAppSettings().overlayHideFromCapture);
    } catch (error) {
        // The call is best-effort on Windows; surface the failure so a missed
        // exclusion is visible in the capture log instead of silently ignored.
        overlayLog('capture-protection-failed', { window: win.webContents.id, error: String(error) });
    }
}

export function refreshOverlayCaptureProtection(): void {
    if (isNativeLocked()) {
        if (nativeSurface) {
            nativeSurface.setCaptureProtection(mayhemOverlaySelfCaptureProtected() || getAppSettings().overlayHideFromCapture);
        }
        return;
    }
    for (const win of overlayWindows()) applyCaptureProtection(win);
}

/** Re-apply visibility after a setting that affects it changes. */
export function refreshOverlayVisibility(): void {
    if (isNativeLocked()) {
        syncNativeVisibility();
        return;
    }
    for (const win of overlayWindows()) {
        try {
            syncWindowVisibility(win);
        } catch {
            // ignore
        }
    }
}

/** Native-backend mirror of syncWindowVisibility: show/hide the presenter. */
function syncNativeVisibility(): void {
    if (!nativeSurface || !isNativeLocked()) return;
    if (shouldShowWindow()) {
        if (!nativeSurface.isShown()) {
            nativeSurface.show();
            overlayLog('show', {
                backend: 'native',
                reason: 'slot-content',
                userHidden,
                content: pageHasContent,
                gameLive: matchActive,
                holdToShow: holdToShowActive(),
            });
        }
    } else if (nativeSurface.isShown()) {
        nativeSurface.hide();
        overlayLog('hide', {
            backend: 'native',
            reason: 'slot-content',
            userHidden,
            content: pageHasContent,
            gameLive: matchActive,
            holdToShow: holdToShowActive(),
        });
    }
}

function syncWindowVisibility(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    const want = !isNativeLocked() && shouldShowWindow();
    const visible = win.isVisible();
    if (want && !visible) {
        win.showInactive();
        overlayLog('show', {
            window: win.webContents.id,
            reason: 'slot-content',
            userHidden,
            content: pageHasContent,
            gameLive: matchActive,
            holdToShow: holdToShowActive(),
        });
    } else if (!want && visible) {
        win.hide();
        // Hide/show drops the OS click-through flag. Forget it so the next show re-applies once.
        mouseIgnored.delete(win);
        overlayLog('hide', {
            window: win.webContents.id,
            reason: 'slot-content',
            userHidden,
            content: pageHasContent,
            gameLive: matchActive,
            holdToShow: holdToShowActive(),
        });
    }
    applyWindowPaintBudget(win);
}

/** Renderer reports whether it has anything to draw (see OverlayApp). */
const lastHudReports = new Map<number, string>();

/**
 * The page's own summary of what it draws (OverlayApp sends it on change).
 * Logged only when it differs, so a shown-but-blank HUD mid-match is visible
 * in overlay.log next to match-start / health.
 */
export function noteOverlayHudReport(webContentsId: number, summary: string): void {
    const isNative = isNativeLocked() && windowHasWebContents(osrWin, webContentsId);
    const isElectron = windowHasWebContents(overlayWin, webContentsId);
    if (!isNative && !isElectron) return;
    const clean = summary.replace(/[\r\n]+/g, ' ').slice(0, 300);
    if (!clean || lastHudReports.get(webContentsId) === clean) return;
    lastHudReports.set(webContentsId, clean);
    overlayLog('hud-render', { window: webContentsId, gameLive: matchActive, report: clean });
}

export function setOverlaySlotContent(webContentsId: number, hasContent: boolean): void {
    const isNative = isNativeLocked() && windowHasWebContents(osrWin, webContentsId);
    const isElectron = !isNativeLocked() && windowHasWebContents(overlayWin, webContentsId);
    if (!isNative && !isElectron) return;
    // During a match the window stays shown whatever the page says, so a
    // content drop never reached the log. Record each change.
    if (matchActive && hasContent !== pageHasContent) {
        overlayLog('slot-content', { window: webContentsId, content: hasContent, gameLive: true });
    }
    if (hasContent) {
        if (contentGraceTimer) {
            clearTimeout(contentGraceTimer);
            contentGraceTimer = null;
        }
        if (!pageHasContent) {
            pageHasContent = true;
            if (isNative) syncNativeVisibility();
            else if (overlayWin) syncWindowVisibility(overlayWin);
        }
        return;
    }
    // Already hidden, or already waiting out a blip.
    if (!pageHasContent || contentGraceTimer) return;
    contentGraceTimer = setTimeout(() => {
        contentGraceTimer = null;
        pageHasContent = false;
        if (isNativeLocked() && osrWin && !osrWin.isDestroyed()) syncNativeVisibility();
        else if (overlayWin && !overlayWin.isDestroyed()) syncWindowVisibility(overlayWin);
    }, EMPTY_HIDE_GRACE_MS);
}

function forgetSlot(webContentsId: number): void {
    lastHudReports.delete(webContentsId);
    overlayBeats.delete(webContentsId);
    if (contentGraceTimer) {
        clearTimeout(contentGraceTimer);
        contentGraceTimer = null;
    }
    pageHasContent = false;
    shownSince = null;
}

/**
 * A renderer reload keeps the same webContents id, so its beat entry would
 * survive and the remounted page's first heartbeat would never fire the
 * page-ready replay. Clear readiness whenever a page mount can start.
 */
function resetOverlayPageReadiness(webContentsId: number, reason: string): void {
    resetPageReadiness(overlayBeats, webContentsId, reason, overlayLog);
}

/** Arm the fresh-page signals on one overlay webContents (electron or OSR). */
function armPageReadiness(win: BrowserWindow): void {
    const contentsId = win.webContents.id;
    win.webContents.on('did-start-navigation', (_event, _url, _isInPlace, isMainFrame) => {
        if (!isMainFrame) return;
        resetOverlayPageReadiness(contentsId, 'did-start-navigation');
    });
    win.webContents.on('did-finish-load', () => {
        resetOverlayPageReadiness(contentsId, 'did-finish-load');
    });
    win.webContents.on('render-process-gone', () => {
        resetOverlayPageReadiness(contentsId, 'render-process-gone');
    });
}

function reloadOverlayRenderer(win: BrowserWindow): void {
    // isWinAlive wraps both destroy checks in a try/catch, and the explicit
    // webContents check closes the window-destroyed-but-webContents-alive gap.
    if (!isWinAlive(win) || win.webContents.isDestroyed()) return;
    const now = Date.now();
    const previous = lastRendererReload.get(win) ?? 0;
    if (now - previous < RENDERER_RELOAD_MIN_MS) return;
    lastRendererReload.set(win, now);
    console.warn('[overlay] reloading renderer');
    overlayLog('renderer-reload', { window: win.webContents.id });
    const url = getOverlayUrl();
    const load = safeCall(
        () => (url.startsWith('http') ? win.loadURL(url) : win.loadFile(url)),
        (error) => {
            console.warn('[overlay] renderer reload failed', error);
        }
    );
    if (load) {
        void load.catch((error: unknown) => {
            console.warn('[overlay] renderer reload failed', error);
            try {
                overlayLog('renderer-reload-failed', { window: win.webContents.id, error: String(error) });
            } catch {
                // ignore
            }
        });
    }
}

function armOverlayRenderer(win: BrowserWindow): void {
    const contentsId = win.webContents.id;
    win.on('closed', () => forgetSlot(contentsId));
    // A reload/navigation keeps the webContents id: re-arm page readiness so the
    // remounted page's first heartbeat replays the payload again.
    armPageReadiness(win);
    win.webContents.on('render-process-gone', (_event, details) => {
        console.warn('[overlay] renderer exited');
        overlayLog('renderer-exited', {
            window: contentsId,
            reason: details?.reason ?? 'unknown',
            exitCode: details?.exitCode ?? null,
        });
        reloadOverlayRenderer(win);
    });
    win.webContents.on('unresponsive', () => {
        console.warn('[overlay] renderer unresponsive');
        overlayLog('renderer-unresponsive', { window: contentsId });
        reloadOverlayRenderer(win);
    });
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3) return;
        console.warn(`[overlay] load failed (${errorCode} ${errorDescription})`);
        overlayLog('load-failed', { window: contentsId, errorCode, errorDescription });
        reloadOverlayRenderer(win);
    });
}

/**
 * Reload a crashed overlay renderer while a match is running. Visibility is
 * not forced here — keepOverlayOnTop re-shows a window that should be shown;
 * an empty window is hidden only outside a live game.
 * Does not re-bind mouse passthrough — that path freezes the cursor over League.
 */
export function healOverlayWindows(): void {
    if (userHidden || !getAppSettings().overlayEnabled) return;
    if (holdToShowActive() && !holdDown) return;
    if (isNativeLocked()) {
        // A dead presenter respawns here; the HUD repaints on reconnect.
        if (nativeSurface && !nativeSurface.isLive()) nativeSurface.respawn();
        return;
    }
    if (!overlayWin || overlayWin.isDestroyed()) return;
    try {
        if (overlayWin.webContents.isCrashed()) reloadOverlayRenderer(overlayWin);
    } catch {
        // ignore
    }
}

/**
 * An overlay page reports that it is alive and whether a frame was produced.
 * This is the only signal that separates "shown" from "actually drawn".
 * The first beat of a page also tells the game monitor the page is mounted, so
 * it can replay its last payload; the health line in overlay.log is what a
 * human reads afterwards.
 */
export function noteOverlayHeartbeat(
    webContentsId: number,
    beat: { frames: boolean; pageVisible: boolean }
): void {
    const isNative = isNativeLocked() && windowHasWebContents(osrWin, webContentsId);
    const isElectron = windowHasWebContents(overlayWin, webContentsId);
    if (!isNative && !isElectron) return;
    const now = Date.now();
    // `previous` is true when this page mount already reported a beat. Page
    // reloads clear it (resetOverlayPageReadiness), so the next beat is first
    // again and gets its own replay.
    const previous = pageReadyAfterBeat(overlayBeats, webContentsId, beat, now);
    // First beat of a page: its effects have run, so a replay is actually heard.
    if (!previous && overlayPageReadyHandler) {
        try {
            overlayPageReadyHandler();
        } catch {
            // A replay listener must not break the beat path.
        }
    }
}

/**
 * Once a minute during a match, write what the OS and the page say about
 * the one overlay window to overlay.log. No repairs: if the window is ever
 * presented wrongly again, this line is the evidence, not the fix.
 */
function logOverlayHealth(): void {
    if (!matchActive) return;
    if (isNativeLocked() && nativeSurface) {
        const now = Date.now();
        const stats = nativeSurface.stats();
        const beat = osrWin ? overlayBeats.get(osrWin.webContents.id) : undefined;
        const frameMs = stats.lastFrameAt === null ? null : now - stats.lastFrameAt;
        const faults: string[] = [];
        if (!stats.alive) faults.push('presenter-down');
        if (stats.shown && frameMs !== null && frameMs > 30_000) faults.push('stale-frames');
        const signature = `${stats.shown ? 1 : 0}:${stats.alive ? 1 : 0}:${faults.join('+')}`;
        if (signature === lastHealthSignature && now - lastHealthLogAt < HEALTH_LOG_EVERY_MS) return;
        lastHealthSignature = signature;
        lastHealthLogAt = now;
        overlayLog('health', {
            backend: 'native',
            source: backendSource,
            visible: stats.shown,
            presenterAlive: stats.alive,
            frames: stats.frames,
            framesDropped: stats.framesDropped,
            frameMs,
            beatMs: beat ? now - beat.at : null,
            respawns: stats.respawns,
            fallbacks: stats.fallbacks,
            faults: faults.length ? faults.join('+') : 'none',
        });
        return;
    }
    const win = overlayWin;
    if (!win || win.isDestroyed()) return;
    const now = Date.now();
    const visible = win.isVisible();
    if (!visible) shownSince = null;
    else if (shownSince === null) shownSince = now;
    const beat = overlayBeats.get(win.webContents.id);
    const bounds = win.getBounds();
    const display = overlayDisplay();
    const faults = overlayWindowFaults({
        visible,
        minimized: win.isMinimized(),
        onTop: win.isAlwaysOnTop(),
        boundsOk:
            !lockedLayout() ||
            (bounds.x === display.bounds.x &&
                bounds.y === display.bounds.y &&
                bounds.width === display.bounds.width &&
                bounds.height === display.bounds.height),
        msShown: shownSince === null ? null : now - shownSince,
        msSinceBeat: beat ? now - beat.at : null,
        msSinceFrame: beat?.frameAt != null ? now - beat.frameAt : null,
        pageVisible: beat ? beat.pageVisible : null,
    });
    const signature = `${visible ? 1 : 0}:${faults.join('+')}`;
    if (signature === lastHealthSignature && now - lastHealthLogAt < HEALTH_LOG_EVERY_MS) return;
    lastHealthSignature = signature;
    lastHealthLogAt = now;
    overlayLog('health', {
        backend: 'electron',
        source: backendSource,
        window: win.webContents.id,
        visible,
        minimized: win.isMinimized(),
        onTop: win.isAlwaysOnTop(),
        bounds: `${bounds.x},${bounds.y},${bounds.width}x${bounds.height}`,
        shownMs: shownSince === null ? null : now - shownSince,
        beatMs: beat ? now - beat.at : null,
        frameMs: beat?.frameAt != null ? now - beat.frameAt : null,
        page: beat ? (beat.pageVisible ? 'visible' : 'hidden') : 'unknown',
        fallbacks: fallbackCount,
        faults: faults.length ? faults.join('+') : 'none',
    });
}


export function getOverlayWindowStats(): { windows: number; visible: number } {
    if (isNativeLocked()) {
        return { windows: 1, visible: nativeSurface && nativeSurface.isShown() ? 1 : 0 };
    }
    const wins = overlayWindows();
    return { windows: wins.length, visible: wins.filter((w) => w.isVisible()).length };
}
let hudScale = 20;
/** Default ~MinimapScale 1.0 (was 88 ≈ 1.82 — caused huge map frame vs HUD). */
let mapScale = 33;
let chromeColor = '#e8b84a';
/** Overlay text scale multiplier (0.85–1.6). Independent of HUD geometry. */
let overlayTextScale = 1;
let gameWidth = 1920;
let gameHeight = 1080;
let calibration: OverlayCalibration = { ...DEFAULT_CALIBRATION, ability: { ...DEFAULT_CALIBRATION.ability }, minimap: { ...DEFAULT_CALIBRATION.minimap } };

let hudModules: HudModules = { ...DEFAULT_HUD_MODULES };
let hudLayout: unknown = null;

/** HUD skin tweaks (Brief I) — persisted with the overlay settings. */
let hudSkin: HudSkinSettings = { ...DEFAULT_HUD_SKIN_SETTINGS };
let settingsLoaded = false;
/** Persisted marker: the one-time Mayhem defaults migration already ran. */
let mayhemDefaultsMigrated = false;
/**
 * In-memory guard: this process has already settled the Mayhem default. A later
 * loadSettings() (createOverlayWindow re-reads disk) must not re-run the legacy
 * flip over a choice the user made in this session.
 */
let mayhemDefaultsSettled = false;

function normalizeChromeColor(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    return /^#[0-9A-Fa-f]{6}$/.test(v) ? v.toLowerCase() : null;
}

function normalizeFrameCalibration(value: unknown, mapped: boolean): FrameCalibration | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as Record<string, unknown>;
    const nums = ['dx', 'dy', 'dw', 'dh'].map((k) => (Number.isFinite(v[k]) ? Number(v[k]) : 0));
    const frame = { dx: nums[0], dy: nums[1], dw: nums[2], dh: nums[3], fit: typeof v.fit === 'number' ? v.fit : undefined };
    return { ...frame, fit: migrateFrameFit(frame, mapped) };
}
let interactiveBounds: Electron.Rectangle | null = null;

/** Compact unlocked panel — keep small so it never eats the game view. */
const INTERACTIVE_WIDTH = 280;
const INTERACTIVE_HEIGHT = 380;

/**
 * Fullscreen HUD/minimap guide mode (separate from "Unlocked · Move").
 * Unlock = small draggable panel. Align = temporary fullscreen calibration.
 */
let alignMode = false;

const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL'];

function getOverlayUrl(): string {
    if (VITE_DEV_SERVER_URL) {
        return `${VITE_DEV_SERVER_URL.replace(/\/$/, '')}/overlay.html`;
    }
    if (!app.isPackaged) {
        return 'http://localhost:5173/overlay.html';
    }
    return path.join(process.env.DIST || '', 'overlay.html');
}

export function getOverlayWindow(): BrowserWindow | null {
    // Native locked mode: the hidden Electron panel (if any) is not the
    // surface — callers must see the OSR window or nothing.
    if (isNativeLocked()) {
        return osrWin && !osrWin.isDestroyed() ? osrWin : null;
    }
    if (overlayWin && !overlayWin.isDestroyed()) return overlayWin;
    if (osrWin && !osrWin.isDestroyed()) return osrWin;
    return overlayWindows()[0] || null;
}

/** Screen-relative client bounds in Electron device-independent pixels. */
let gameClient: Electron.Rectangle | null = null;
let measurement = 0;

// Only on sync / display changes. No capture, OCR or per-frame window queries.
function measureGameClient(): void {
    if (process.platform !== 'win32' || !app?.getAppPath || !matchActive) return;
    const request = ++measurement;
    const script = mayhemOcrScriptPath(app.getAppPath());
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-BoundsOnly'],
        { windowsHide: true, timeout: 5000 }, (error, stdout) => {
            if (request !== measurement) return;
            let next: Electron.Rectangle | null = null;
            if (!error && stdout.trim()) {
                try {
                    const { Left: x, Top: y, Width: width, Height: height } = JSON.parse(stdout);
                    if ([x, y, width, height].every(Number.isSafeInteger) && width >= 200 && height >= 200) {
                        next = screen.screenToDipRect(null, { x, y, width, height });
                    }
                } catch { /* Fall back to the full display when no client can be measured. */ }
            }
            // Alt-tab can temporarily minimise League during alignment.
            if (!next && gameClient) return;
            gameClient = next;
            const display = overlayDisplay();
            if (isNativeLocked() && nativeSurface) {
                nativeSurface.setDisplay({ ...display.bounds, scaleFactor: display.scaleFactor });
            } else if (alignMode || clickThrough) applyFullscreenBounds();
            broadcastOverlayMeta();
        });
}

function clientViewport(display: Electron.Display): Electron.Rectangle | null {
    if (!gameClient) return null;
    const { x, y, width, height } = gameClient;
    return { x: x - display.bounds.x, y: y - display.bounds.y, width, height };
}

function overlayDisplay(): Electron.Display {
    if (gameClient) return screen.getDisplayMatching(gameClient);
    if (overlayWin && !overlayWin.isDestroyed()) {
        return screen.getDisplayMatching(overlayWin.getBounds()) || screen.getPrimaryDisplay();
    }
    return screen.getPrimaryDisplay();
}

/**
 * Locked mode is one window over the whole display. The page lays modules
 * out in display coordinates (see currentSlot), so the window only needs
 * the display's bounds; nothing is created, moved or destroyed when the
 * layout changes — the new layout travels in the next meta broadcast.
 */
function applyLockedBounds(): void {
    const display = overlayDisplay();
    if (isNativeLocked()) {
        if (nativeSurface) nativeSurface.setBounds(display.bounds);
        return;
    }
    if (!overlayWin || overlayWin.isDestroyed()) return;
    overlayWin.setBounds(display.bounds);
    overlayWin.setMovable(false);
}


/**
 * Electron surface only: re-cover the display after a resolution, DPI or
 * monitor change (League switching video mode at game start does this). The
 * native presenter has its own display watcher; this window had none, so it
 * kept the old bounds until the next show.
 */
function reapplyLockedBoundsIfDrifted(reason: string): void {
    if (isNativeLocked() || !lockedLayout()) return;
    if (!overlayWin || overlayWin.isDestroyed()) return;
    const display = overlayDisplay();
    if (!lockedBoundsDrift(overlayWin.getBounds(), display.bounds)) return;
    applyLockedBounds();
    overlayLog('bounds-reapplied', { reason, bounds: `${display.bounds.x},${display.bounds.y},${display.bounds.width}x${display.bounds.height}` });
}

let electronDisplayWatchInstalled = false;
function installElectronDisplayWatch(): void {
    if (electronDisplayWatchInstalled) return;
    electronDisplayWatchInstalled = true;
    const onChange = (): void => {
        reapplyLockedBoundsIfDrifted('display-change');
        if (!isNativeLocked()) measureGameClient();
    };
    screen.on('display-metrics-changed', onChange);
    screen.on('display-added', onChange);
    screen.on('display-removed', onChange);
    powerMonitor.on('resume', onChange);
    powerMonitor.on('unlock-screen', onChange);
}

export function isOverlayUserHidden(): boolean {
    return userHidden;
}

function settingsPath(): string {
    return path.join(userDataDir(), 'overlay-settings.json');
}

function ensureSettingsLoaded(): void {
    if (settingsLoaded) return;
    loadSettings();
}

export interface MayhemSettingsLoadDecision {
    /** Re-read the stored HUD module map (false once this process settled it). */
    useStoredHudModules: boolean;
    /** Run the one-time legacy Mayhem-on flip. */
    migrate: boolean;
    /** Persist the migrated store in place, synchronously. */
    write: boolean;
    /** Emit the one-per-process `settings-migrated` log line. */
    log: boolean;
}

/**
 * What a `loadSettings()` read may do to the Mayhem defaults.
 *
 * A store without the migration marker predates the on-by-default switch: its
 * `mayhem: false` is the old install default, so it is flipped once and
 * stamped. A stamped store keeps exactly what the user chose. Once this
 * process has settled the default, a later disk re-read must change neither the
 * module map nor the marker.
 */
export function decideSettingsLoad(
    wasSettled: boolean,
    settings: Record<string, unknown> | null | undefined
): MayhemSettingsLoadDecision {
    if (wasSettled) {
        return { useStoredHudModules: false, migrate: false, write: false, log: false };
    }
    const stamped = settings?.[MAYHEM_DEFAULTS_MIGRATION_KEY] === true;
    return {
        useStoredHudModules: true,
        migrate: !stamped,
        write: !stamped,
        log: true,
    };
}

function loadSettings(): void {
    settingsLoaded = true;
    // Prefer live League game.cfg (your actual Interface scales)
    const league = readLeagueHudScales();
    if (league) {
        hudScale = league.hudScale;
        mapScale = league.mapScale;
        gameWidth = league.width;
        gameHeight = league.height;
    }

    let migratedSettings: Record<string, unknown> | null = null;
    const wasSettled = mayhemDefaultsSettled;
    let decision: MayhemSettingsLoadDecision = decideSettingsLoad(wasSettled, null);
    try {
        const settings = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) as {
            hudScale?: unknown;
            mapScale?: unknown;
            chromeColor?: unknown;
            overlayTextScale?: unknown;
            interactiveBounds?: Electron.Rectangle;
            preferLeagueCfg?: unknown;
            hudModules?: unknown;
            hudLayout?: unknown;
            hudSkin?: unknown;
            overlayBackend?: unknown;
            overlayBackendExplicit?: unknown;
        };
        // One-time Mayhem defaults migration: older builds shipped Mayhem off, so
        // a stored `false` is the install default, not a choice. Stores without
        // the marker are flipped on and stamped; a stamped store keeps exactly
        // what the user saved (turning it off sticks). Once this process has
        // settled the default, a disk re-read must not run the flip again.
        decision = decideSettingsLoad(wasSettled, settings);
        const mayhemMigration = decision.migrate
            ? migrateMayhemDefaults(settings)
            : { settings, migrated: false };
        // Same first-settle rule for the game HUD frame, under its own marker.
        const framesMigration = wasSettled
            ? { settings: mayhemMigration.settings, migrated: false }
            : migrateFramesDefault(mayhemMigration.settings);
        const migration = {
            settings: framesMigration.settings,
            migrated: mayhemMigration.migrated || framesMigration.migrated,
        };
        if ((decision.write || framesMigration.migrated) && migration.migrated) {
            migratedSettings = migration.settings;
        }
        // Only override with saved values if user explicitly tuned after import
        // (preferLeagueCfg false). Default: keep League cfg values.
        if (settings.preferLeagueCfg === false) {
            if (typeof settings.hudScale === 'number') {
                hudScale = Math.max(0, Math.min(100, Math.round(settings.hudScale)));
            }
            if (typeof settings.mapScale === 'number') {
                mapScale = Math.max(0, Math.min(100, Math.round(settings.mapScale)));
            }
        }
        const savedColor = normalizeChromeColor(settings.chromeColor);
        if (savedColor) chromeColor = savedColor;
        const savedTextScale = normalizeOverlayTextScale(settings.overlayTextScale);
        if (savedTextScale != null) overlayTextScale = savedTextScale;
        const savedCalibration = settings as { mappedFrames?: boolean; calibration?: { ability?: unknown; minimap?: unknown } };
        if (savedCalibration.calibration) {
            const mapped = savedCalibration.mappedFrames === true;
            const ability = normalizeFrameCalibration(savedCalibration.calibration.ability, mapped);
            const minimap = normalizeFrameCalibration(savedCalibration.calibration.minimap, mapped);
            if (ability) calibration.ability = ability;
            if (minimap) calibration.minimap = minimap;
        }
        if (settings.interactiveBounds &&
            Number.isFinite(settings.interactiveBounds.x) &&
            Number.isFinite(settings.interactiveBounds.y) &&
            Number.isFinite(settings.interactiveBounds.width) &&
            Number.isFinite(settings.interactiveBounds.height)) {
            interactiveBounds = settings.interactiveBounds;
        }
        // A settled process owns the live module map: an unmarked store on disk
        // would otherwise re-apply the legacy default over a fresh choice.
        if (decision.useStoredHudModules) hudModules = normalizeHudModules(migration.settings.hudModules);
        hudSkin = normalizeHudSkinSettings(settings.hudSkin);
        const savedLayout = migration.settings.hudLayout;
        if (savedLayout && typeof savedLayout === 'object') hudLayout = savedLayout;
        // Backend: only an explicit saved choice counts. A bare saved value is
        // a side effect of older builds (they wrote whatever ran, including a
        // fallback) and is ignored; see electron/overlay-backend.ts.
        explicitBackendChoice = explicitSavedBackend(settings.overlayBackend, settings.overlayBackendExplicit);
    } catch {
        // No saved settings yet: nothing to migrate, the defaults ship Mayhem on.
        decision = decideSettingsLoad(wasSettled, null);
        explicitBackendChoice = null;
    }
    // A fallback this match already made survives every settings reload.
    const resolved = resolveOverlayBackend({
        platform: process.platform,
        isPackaged: app.isPackaged,
        packaged: readPackagedOverlayBackend(),
        saved: explicitBackendChoice,
        savedExplicit: explicitBackendChoice !== null,
        latched: nativeFallbackLatched,
    });
    backend = resolved.backend;
    backendSource = resolved.source;
    // Every later save carries the marker, so the legacy flip can never undo a
    // user's deliberate off switch on the next launch.
    mayhemDefaultsMigrated = true;
    if (decision.log) {
        mayhemDefaultsSettled = true;
        // Written synchronously: a fire-and-forget write could interleave with
        // the debounced saveSettings() below and leave disk unmarked, which the
        // next createOverlayWindow() would migrate all over again.
        const write = migratedSettings ? writeMigratedMayhemSettings(migratedSettings) : null;
        overlayLog('settings-migrated', {
            migrated: Boolean(migratedSettings),
            persisted: write ? write.persisted : null,
            ...(write?.error ? { error: write.error } : {}),
        });
    }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** Debounced async write — sliders and nudges never block the main thread on disk. */
function persistSettings(preferLeagueCfg: boolean): void {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
        persistTimer = null;
        writeSettingsNow(preferLeagueCfg);
    }, 250);
}

function writeSettingsNow(preferLeagueCfg: boolean): void {
    try {
        void fs.promises.writeFile(
            settingsPath(),
            JSON.stringify({
                hudScale,
                mapScale,
                chromeColor,
                overlayTextScale,
                interactiveBounds,
                calibration,
                mappedFrames: true,
                hudModules,
                hudLayout,
                hudSkin,
                // Never the running backend: only an explicit choice is saved.
                ...backendSettingsFields(explicitBackendChoice),
                preferLeagueCfg,
                ...(mayhemDefaultsMigrated
                    ? { mayhemDefaultsMigrated: true, [FRAMES_DEFAULT_MIGRATION_KEY]: true }
                    : {}),
            }),
            'utf8'
        ).catch((error) => console.warn('[overlay] Failed to save settings:', error));
    } catch (error) {
        console.warn('[overlay] Failed to save settings:', error);
    }
}

/**
 * Persist the one-time Mayhem migration in place: the parsed store plus only
 * the flipped Mayhem values and the marker, so unrelated keys stay byte-equal.
 * Synchronous so it cannot race the debounced writeSettingsNow(); reports the
 * outcome for the settings-migrated log line instead of only console.warn.
 */
function writeMigratedMayhemSettings(settings: Record<string, unknown>): {
    persisted: boolean;
    error?: string;
} {
    try {
        fs.writeFileSync(settingsPath(), JSON.stringify(settings), 'utf8');
        return { persisted: true };
    } catch (error) {
        console.warn('[overlay] Failed to save settings:', error);
        return { persisted: false, error: String(error) };
    }
}

function saveSettings(): void {
    persistSettings(false);
}

/** Re-read League game.cfg and push scales to overlay + callers. */
export function syncScalesFromLeague(): {
    hudScale: number;
    mapScale: number;
    source?: string;
    gameWidth?: number;
    gameHeight?: number;
} {
    const league = readLeagueHudScales();
    measureGameClient();
    if (league) {
        hudScale = league.hudScale;
        mapScale = league.mapScale;
        gameWidth = league.width;
        gameHeight = league.height;
        try {
            // Must include calibration/etc — this used to omit them and silently
            // wipe the user's saved nudge positions from disk on every game start.
            persistSettings(true);
        } catch {
            // ignore
        }
    }
    if (alignMode) applyFullscreenBounds();
    else if (clickThrough) applyLockedBounds();
    broadcastOverlayMeta();
    return { hudScale, mapScale, source: league?.source, gameWidth, gameHeight };
}

const workspacePinned = new WeakSet<BrowserWindow>();

function assertAlwaysOnTop(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    // Blur and the 20s keep-alive both call this. Repeating setAlwaysOnTop
    // while League owns focus is a hitch, so only re-apply what was lost.
    const needsTop = !win.isAlwaysOnTop();
    const needsPin = !workspacePinned.has(win);
    if (!needsTop && !needsPin) return;
    if (needsTop) win.setAlwaysOnTop(true, 'screen-saver');
    if (needsPin) {
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        workspacePinned.add(win);
    }
}

const overlayWindowCreatedListeners = new Set<() => void>();

/** Fires once per newly created main overlay window, after its renderer loads. */
export function onOverlayWindowCreated(listener: () => void): () => void {
    overlayWindowCreatedListeners.add(listener);
    return () => {
        overlayWindowCreatedListeners.delete(listener);
    };
}

/**
 * The page's first heartbeat means its React effects ran and the overlay-update
 * listener is bound. A payload sent at did-finish-load can be missed when the
 * bundle mounts late (or the window came from a backend fallback), so the game
 * monitor replays its last payload here. One call per page, not per beat.
 */
let overlayPageReadyHandler: (() => void) | null = null;

export function setOverlayPageReadyHandler(handler: (() => void) | null): void {
    overlayPageReadyHandler = handler;
}

/**
 * Native backend: create the offscreen renderer synchronously (callers need
 * a BrowserWindow back immediately) and attach the presenter sidecar in the
 * background. Frames start flowing once the pipe handshake completes.
 */
function installNativeWatchers(): void {
    if (nativeWatchersInstalled) return;
    nativeWatchersInstalled = true;
    const onDisplayChange = (): void => {
        if (!isNativeLocked() || !nativeSurface) return;
        measureGameClient();
        const display = overlayDisplay();
        nativeSurface.setDisplay({
            x: display.bounds.x,
            y: display.bounds.y,
            width: display.bounds.width,
            height: display.bounds.height,
            scaleFactor: display.scaleFactor || 1,
        });
    };
    screen.on('display-metrics-changed', onDisplayChange);
    screen.on('display-added', onDisplayChange);
    screen.on('display-removed', onDisplayChange);
    const refreshAfterWake = (): void => {
        if (nativeRefreshTimer) clearTimeout(nativeRefreshTimer);
        nativeRefreshTimer = setTimeout(() => {
            nativeRefreshTimer = null;
            if (!isNativeLocked() || !nativeSurface) return;
            nativeSurface.refresh();
        }, 1_500);
    };
    powerMonitor.on('resume', refreshAfterWake);
    powerMonitor.on('unlock-screen', refreshAfterWake);
}

/** Dispose a surface whose attach finished after its window was superseded. */
function discardStaleNativeSurface(handle: NativeSurfaceHandle): void {
    destroyNativeSurface(handle);
}

function handleNativeFallback(reason: string): void {
    if (backend !== 'native') return;
    nativeFallbackLatched = true;
    backend = 'electron';
    backendSource = 'fallback';
    fallbackCount += 1;
    overlayLog('backend-fallback', { reason, fallbacks: fallbackCount });
    if (nativeSurface) {
        destroyNativeSurface(nativeSurface);
        nativeSurface = null;
    } else if (osrWin && !osrWin.isDestroyed()) {
        destroyOsrWindow();
    }
    osrWin = null;
    electronSurfaceActive = false;
    if (!userHidden && getAppSettings().overlayEnabled) {
        createOverlayWindow();
        showOverlay();
    }
    broadcastOverlayMeta();
}

function createNativeOverlayWindow(display: Electron.Display): BrowserWindow {
    installNativeWatchers();
    electronSurfaceActive = false;
    const bounds = display.bounds;
    const win = createOsrWindow({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        scaleFactor: display.scaleFactor || 1,
    });
    osrWin = win;
    pageHasContent = false;
    overlayLog('created', { kind: 'main', backend: 'native', source: backendSource, fallbacks: fallbackCount });
    // webContents is torn down with the window; capture its id before the
    // closed callback can read it after teardown.
    const wcId = win.webContents.id;
    // The OSR page reloads independently of the Electron overlay: give it the
    // same fresh-page readiness signals.
    armPageReadiness(win);
    win.on('closed', () => {
        forgetSlot(wcId);
        if (osrWin === win) osrWin = null;
        if (nativeSurface && nativeSurface.webContentsId === wcId) nativeSurface = null;
    });
    void attachNativeSurface(
        win,
        {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            scaleFactor: display.scaleFactor || 1,
        },
        {
            captureProtection: mayhemOverlaySelfCaptureProtected() || getAppSettings().overlayHideFromCapture,
            onLoaded: () => {
                broadcastOverlayMeta();
                for (const listener of overlayWindowCreatedListeners) {
                    try {
                        listener();
                    } catch {
                        // A listener must not break overlay startup.
                    }
                }
            },
            onDown: () => {
                // Heal/respawn happens on the next keepOverlayOnTop poll.
            },
            onFallback: (reason) => handleNativeFallback(reason),
        }
    )
        .then((handle) => {
            if (osrWin !== win || win.isDestroyed()) {
                // This attach was superseded (window closed/replaced while the
                // presenter was starting): never adopt or keep its sidecar.
                discardStaleNativeSurface(handle);
                return;
            }
            nativeSurface = handle;
            syncNativeVisibility();
        })
        .catch((error: unknown) => {
            console.warn('[overlay] presenter attach failed', error);
            overlayLog('presenter-spawn-failed', { error: String(error) });
            // A stale attach must not tear down a newer window or latch the fallback.
            if (osrWin !== win || win.isDestroyed()) return;
            handleNativeFallback(`attach-failed: ${String(error)}`);
        });
    return win;
}

export function createOverlayWindow(): BrowserWindow {
    // Switching surfaces may precede the debounced settings write.
    ensureSettingsLoaded();
    // Backend-aware early return: in native locked mode the hidden Electron
    // panel (kept for the next unlock) must not satisfy this check.
    if (backend === 'native' && process.platform === 'win32' && clickThrough && !alignMode) {
        if (osrWin && !osrWin.isDestroyed()) {
            return osrWin;
        }
    } else if (overlayWin && !overlayWin.isDestroyed()) {
        return overlayWin;
    }

    // A second surface shares the live scales, including manual slider edits.
    if ((!overlayWin || overlayWin.isDestroyed()) && (!osrWin || osrWin.isDestroyed())) syncScalesFromLeague();
    const display = overlayDisplay();

    if (backend === 'native' && process.platform === 'win32' && clickThrough && !alignMode) {
        return createNativeOverlayWindow(display);
    }

    overlayWin = new BrowserWindow({
        width: 260,
        height: 320,
        x: display.bounds.x + 16,
        y: display.bounds.y + 48,
        transparent: true,
        frame: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        focusable: false,
        hasShadow: false,
        fullscreenable: false,
        roundedCorners: false,
        show: false,
        backgroundColor: '#00000000',
        paintWhenInitiallyHidden: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            backgroundThrottling: false,
        },
    });

    pageHasContent = false;
    // Locked + Windows + 'electron' means a fallback or an explicit choice:
    // the line says which, so a vanished overlay can be tied to its engine.
    overlayLog('created', {
        kind: 'main',
        backend: 'electron',
        source: backendSource,
        fallbacks: fallbackCount,
        locked: clickThrough && !alignMode,
    });
    installElectronDisplayWatch();
    // Every show/hide path (unlock, align, showOverlay, OS) must refresh the
    // paint budget: a window hidden once stayed throttled when shown by a path
    // that never called applyWindowPaintBudget.
    const budgetWin = overlayWin;
    budgetWin.on('show', () => applyWindowPaintBudget(budgetWin));
    budgetWin.on('hide', () => applyWindowPaintBudget(budgetWin));
    assertAlwaysOnTop(overlayWin);
    applyCaptureProtection(overlayWin);

    // Creating the interactive surface for the first time must not re-lock
    // the presenter halfway through setAlignMode / setClickThrough(false).
    if (clickThrough && !alignMode) setClickThrough(true);
    // A fresh HWND during a live game shows at once: the loading layer counts as content.
    if (matchActive) syncWindowVisibility(overlayWin);

    // No OS chrome / context menu — accidental right-clicks must not surface UI that
    // steals focus from League or makes the overlay feel like it "closed".
    overlayWin.setMenu(null);
    overlayWin.webContents.on('context-menu', (e) => {
        e.preventDefault();
    });
    armOverlayRenderer(overlayWin);
    overlayWin.on('blur', () => {
        // Never tear down on blur — just re-assert topmost while supposed to be visible
        if (isNativeLocked() || userHidden || !overlayWin || overlayWin.isDestroyed()) return;
        if (clickThrough && !alignMode) {
            try {
                for (const win of overlayWindows()) {
                    syncWindowVisibility(win);
                    if (win.isVisible()) assertAlwaysOnTop(win);
                }
            } catch {
                // ignore
            }
        }
    });
    let notifiedCreated = false;
    overlayWin.webContents.on('did-finish-load', () => {
        broadcastOverlayMeta();
        if (notifiedCreated) return;
        notifiedCreated = true;
        for (const listener of overlayWindowCreatedListeners) {
            try {
                listener();
            } catch {
                // A listener must not break overlay startup.
            }
        }
    });

    const url = getOverlayUrl();
    if (url.startsWith('http')) {
        overlayWin.loadURL(url);
    } else {
        overlayWin.loadFile(url);
    }

    overlayWin.on('closed', () => {
        overlayWin = null;
    });
    let moveSaveTimer: ReturnType<typeof setTimeout> | null = null;
    overlayWin.on('moved', () => {
        if (clickThrough || !overlayWin || overlayWin.isDestroyed()) return;
        interactiveBounds = overlayWin.getBounds();
        // 'moved' fires repeatedly through a drag gesture — debounce the
        // synchronous disk write instead of blocking the main thread per event.
        if (moveSaveTimer) clearTimeout(moveSaveTimer);
        moveSaveTimer = setTimeout(saveSettings, 300);
    });

    return overlayWin;
}

/**
 * Cheap periodic self-heal: Windows can drop topmost / visibility mid-match.
 * Do NOT re-arm setIgnoreMouseEvents every poll — that causes brief mouse freezes
 * while Windows rebinds the layered-window hit-test path over League.
 */
/**
 * How often the game monitor should call keepOverlayOnTop. The native
 * presenter guards its own z-order every 50 ms, so the poll there is only a
 * health line. The Electron window (fallback, or the electron backend) has no
 * guard of its own: when League is activated it lands above the overlay, and
 * a 20 s poll left the HUD hidden for up to 20 s ("disappears mid-game, then
 * comes back"). During a match it is raised every 2 s instead.
 */
export const KEEP_ON_TOP_NATIVE_MS = 20_000;
export const KEEP_ON_TOP_ELECTRON_MATCH_MS = 2_000;

export function overlayKeepOnTopIntervalMs(): number {
    if (isNativeLocked()) return KEEP_ON_TOP_NATIVE_MS;
    return matchActive ? KEEP_ON_TOP_ELECTRON_MATCH_MS : KEEP_ON_TOP_NATIVE_MS;
}

export function keepOverlayOnTop(): void {
    if (userHidden) return;
    if (isNativeLocked()) {
        if (nativeSurface && !nativeSurface.isLive()) nativeSurface.respawn();
        syncNativeVisibility();
        logOverlayHealth();
        return;
    }
    reapplyLockedBoundsIfDrifted('keep-on-top');
    for (const win of overlayWindows()) {
        try {
            syncWindowVisibility(win);
            if (win.isVisible()) {
                if (!win.isAlwaysOnTop()) assertAlwaysOnTop(win);
                // moveTop is SetWindowPos(HWND_TOP, NOACTIVATE): it lifts the window
                // above a topmost game that was just activated, without taking
                // focus. showInactive alone does not reorder a visible window.
                if (matchActive && lockedLayout()) win.moveTop();
            }
        } catch {
            // ignore
        }
    }
    logOverlayHealth();
}

export function showOverlay(): void {
    if (userHidden || !getAppSettings().overlayEnabled) return;

    const win = createOverlayWindow();
    if (isNativeLocked()) {
        syncNativeVisibility();
        return;
    }
    if (clickThrough && !alignMode) {
        applyLockedBounds();
        syncWindowVisibility(win);
    } else if (!win.isVisible()) {
        win.showInactive();
    }
    // Live-game presence does not wait for the renderer's content report.
    if (matchActive && !win.isVisible() && (!holdToShowActive() || holdDown)) {
        win.showInactive();
    }
    syncOverlayPaintBudget();
    assertAlwaysOnTop(win);
    // Re-apply click-through after show — Windows can drop ignore-mouse state on hide/show
    setClickThrough(clickThrough);
    overlayLog('show', { windows: overlayWindows().length, clickThrough, alignMode });
}

export function hideOverlay(): void {
    if (isNativeLocked()) {
        if (nativeSurface) nativeSurface.hide();
        syncOverlayPaintBudget();
        overlayLog('hide', { backend: 'native' });
        return;
    }
    const shown = overlayWindows().filter((win) => win.isVisible()).length;
    for (const win of overlayWindows()) {
        if (win.isVisible()) win.hide();
    }
    // Hidden overlay should not keep a hot compositor path against the game.
    syncOverlayPaintBudget();
    overlayLog('hide', { windows: shown });
}

export function destroyOverlay(): void {
    measurement++;
    gameClient = null;
    overlayLog('destroy', { windows: overlayWindows().length, backend: isNativeLocked() ? 'native' : 'electron' });
    // A fallback belongs to the match it happened in: the next match tries the
    // native presenter again, unless it already failed repeatedly this run.
    if (nativeFallbackLatched && shouldClearFallbackLatch(fallbackCount)) {
        nativeFallbackLatched = false;
        settingsLoaded = false;
        overlayLog('backend-fallback-cleared', { fallbacks: fallbackCount });
    }
    if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
        writeSettingsNow(true);
    }
    if (contentGraceTimer) {
        clearTimeout(contentGraceTimer);
        contentGraceTimer = null;
    }
    pageHasContent = false;
    shownSince = null;
    if (isNativeLocked() || nativeSurface || osrWin) {
        if (nativeSurface) {
            destroyNativeSurface(nativeSurface);
            nativeSurface = null;
        }
        if (osrWin && !osrWin.isDestroyed()) {
            destroyOsrWindow();
        }
        osrWin = null;
        electronSurfaceActive = false;
    }
    if (overlayWin && !overlayWin.isDestroyed()) {
        destroyElectronWindow();
    }
    overlayWin = null;
}

function destroyNativeSurface(handle: NativeSurfaceHandle): void {
    handle.destroy();
}

function destroyOsrWindow(): void {
    if (osrWin && !osrWin.isDestroyed()) osrWin.destroy();
}

function destroyElectronWindow(): void {
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy();
}

/**
 * Bring the HUD back after the user hid it: show the same window again.
 * Hiding never destroys it, so off/on mid-match cannot churn windows.
 */
export function toggleOverlayVisibility(): boolean {
    userHidden = !userHidden;
    overlayLog('user-hidden', { hidden: userHidden, source: 'toggle' });
    if (userHidden) {
        hideOverlay();
    } else {
        showOverlay();
    }
    broadcastOverlayMeta();
    return !userHidden;
}

export interface OverlayUserHiddenDeps {
    /** The overlay surface is created and visible right now. */
    isShown: () => boolean;
    show: () => void;
    hide: () => void;
    broadcast: () => void;
}

/**
 * "Is the overlay actually on screen?" A live native presenter is not enough:
 * a healthy presenter can be hidden. Electron visibility is its own signal.
 */
export interface OverlaySurfaceProbe {
    /** The native presenter is the active surface (locked mode). */
    nativeLocked: boolean;
    /** The presenter process/socket is alive. */
    nativeAlive: boolean;
    /** The presenter was told to show (the actual native visibility). */
    nativeShown: boolean;
    /** Any Electron overlay window is visible. */
    electronShown: boolean;
}

export function overlaySurfaceShown(probe: OverlaySurfaceProbe): boolean {
    if (probe.nativeLocked) return probe.nativeAlive && probe.nativeShown;
    return probe.electronShown;
}

function defaultUserHiddenDeps(): OverlayUserHiddenDeps {
    return {
        isShown: () =>
            overlaySurfaceShown({
                nativeLocked: isNativeLocked(),
                nativeAlive: !!nativeSurface && nativeSurface.isLive(),
                nativeShown: !!nativeSurface && nativeSurface.isShown(),
                electronShown: overlayWindows().some((win) => safeCall(() => win.isVisible()) === true),
            }),
        show: showOverlay,
        hide: hideOverlay,
        broadcast: broadcastOverlayMeta,
    };
}

/**
 * Set the user-hidden flag. Clearing it must never re-show (or re-apply the
 * bounds of) a window that is already on screen: match start calls this on a
 * window the loading screen already showed, and showOverlay() would re-apply
 * locked bounds and flicker the handoff.
 */
export function setOverlayUserHidden(hidden: boolean, deps?: OverlayUserHiddenDeps): void {
    const d = deps ?? defaultUserHiddenDeps();
    // Unchanged and already in the requested state: a no-op. Hidden=true stays
    // a no-op even if a stale surface exists; shown=true is the match-start case.
    if (userHidden === hidden && (hidden || d.isShown())) return;
    userHidden = hidden;
    overlayLog('user-hidden', { hidden, source: 'set' });
    if (hidden) {
        d.hide();
    } else if (!d.isShown()) {
        d.show();
    }
    d.broadcast();
}

function applyFullscreenBounds(): void {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    const display = overlayDisplay();
    overlayWin.setBounds(display.bounds);
    overlayWin.setMovable(false);
}

function applyCompactPanelBounds(): void {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    const display = screen.getPrimaryDisplay();
    const fallbackBounds: Electron.Rectangle = {
        x: display.workArea.x + display.workArea.width - INTERACTIVE_WIDTH - 16,
        y: display.workArea.y + 48,
        width: INTERACTIVE_WIDTH,
        height: INTERACTIVE_HEIGHT,
    };
    const target = interactiveBounds || fallbackBounds;
    overlayWin.setBounds({
        x: target.x,
        y: target.y,
        width: INTERACTIVE_WIDTH,
        height: INTERACTIVE_HEIGHT,
    });
    overlayWin.setMovable(true);
}

export function setClickThrough(enabled: boolean): void {
    const wasClickThrough = clickThrough;
    const wasAlign = alignMode;
    clickThrough = enabled;
    if (backend === 'native' && process.platform === 'win32') {
        if (enabled) {
            // Re-locking: back to the native presenter. The Electron window
            // is hidden, not destroyed — destroyOverlay stays the one place
            // a surface is destroyed, and the panel is cheap to re-show.
            alignMode = false;
            electronSurfaceActive = false;
            if (overlayWin && !overlayWin.isDestroyed()) {
                if (!wasClickThrough && !wasAlign) {
                    interactiveBounds = overlayWin.getBounds();
                    saveSettings();
                }
                overlayWin.hide();
            }
            if (!osrWin || osrWin.isDestroyed()) createOverlayWindow();
            const display = overlayDisplay();
            nativeSurface?.setDisplay({ ...display.bounds, scaleFactor: display.scaleFactor });
            broadcastOverlayMeta();
            syncNativeVisibility();
            return;
        }
        // Unlocking: the Electron compact panel is the surface.
        electronSurfaceActive = true;
        alignMode = false;
        if (nativeSurface) nativeSurface.hide();
        if (!overlayWin || overlayWin.isDestroyed()) createOverlayWindow();
        // Fall through to the existing unlocked handling below.
    }
    if (!overlayWin || overlayWin.isDestroyed()) return;

    if (enabled) {
        // Save only when leaving the compact movable panel (not fullscreen align)
        if (!wasClickThrough && !wasAlign) {
            interactiveBounds = overlayWin.getBounds();
            saveSettings();
        }
        alignMode = false;
        // One window over the whole display (Step 2 remake) — see applyLockedBounds.
        applyLockedBounds();
        overlayWin.setFocusable(false);
        // No { forward: true }: forwarding still routes every mousemove through
        // Chromium for hit-testing, which hitchs the cursor over League. Locked
        // UI is paint-only (pointer-events: none) — OS pass-through is enough.
        setMouseIgnored(overlayWin, true);
        // Never steal focus back from League when re-locking
        if (overlayWin.isVisible()) {
            overlayWin.showInactive();
        }
    } else {
        // Unlocked = compact movable panel (game stays clickable around it)
        alignMode = false;
        applyCompactPanelBounds();
        overlayWin.setFocusable(true);
        setMouseIgnored(overlayWin, false);
        // showInactive — do NOT focus() or League loses input / can flicker the overlay
        overlayWin.showInactive();
    }
    broadcastOverlayMeta();
}

export function toggleClickThrough(): boolean {
    setClickThrough(!clickThrough);
    return clickThrough;
}

export function isClickThrough(): boolean {
    return clickThrough;
}

export function isAlignMode(): boolean {
    return alignMode;
}

/** Fullscreen HUD/minimap guides for calibration — not the same as Unlock/Move. */
export function setAlignMode(enabled: boolean): boolean {
    if (!enabled && !alignMode) return false;
    if (enabled) measureGameClient();
    if (backend === 'native' && process.platform === 'win32') {
        // Align is always the Electron surface (guides need clicks).
        electronSurfaceActive = true;
        if (enabled) {
            alignMode = true;
            clickThrough = false;
            if (nativeSurface) nativeSurface.hide();
            if (!overlayWin || overlayWin.isDestroyed()) createOverlayWindow();
        }
        // Leaving align falls through to the existing compact-panel handling.
    }
    if (!overlayWin || overlayWin.isDestroyed()) {
        alignMode = enabled;
        return alignMode;
    }

    if (enabled) {
        // Remember compact position if we were in the movable panel
        if (!clickThrough && !alignMode) {
            interactiveBounds = overlayWin.getBounds();
            saveSettings();
        }
        alignMode = true;
        clickThrough = false;
        applyFullscreenBounds();
        overlayWin.setFocusable(true);
        setMouseIgnored(overlayWin, false);
        // showInactive — focus() steals input from League and can freeze the cursor
        overlayWin.showInactive();
    } else {
        alignMode = false;
        // Back to compact movable panel (still unlocked)
        clickThrough = false;
        applyCompactPanelBounds();
        overlayWin.setFocusable(true);
        setMouseIgnored(overlayWin, false);
        overlayWin.showInactive();
    }
    broadcastOverlayMeta();
    return alignMode;
}

export function toggleAlignMode(): boolean {
    return setAlignMode(!alignMode);
}

export function getHudModules(): HudModules {
    ensureSettingsLoaded();
    return { ...hudModules };
}

export function setHudModules(next: unknown): HudModules {
    ensureSettingsLoaded();
    hudModules = normalizeHudModules({ ...hudModules, ...(next && typeof next === 'object' ? next : {}) });
    saveSettings();
    broadcastOverlayMeta();
    return { ...hudModules };
}

export function getHudLayout(): unknown {
    ensureSettingsLoaded();
    return hudLayout;
}
export function setHudLayout(next: unknown): unknown {
    ensureSettingsLoaded();
    if (next && typeof next === 'object') {
        hudLayout = next;
        saveSettings();
        broadcastOverlayMeta();
    }
    return hudLayout;
}

export function getHudSkin(): HudSkinSettings {
    ensureSettingsLoaded();
    return { ...hudSkin };
}

/** Merge a tweak patch, clamp it, persist and push to a running overlay. */
export function setHudSkin(next: unknown): HudSkinSettings {
    ensureSettingsLoaded();
    hudSkin = normalizeHudSkinSettings({ ...hudSkin, ...(next && typeof next === 'object' ? next : {}) });
    saveSettings();
    broadcastOverlayMeta();
    return { ...hudSkin };
}

export function getHudScale(): number {
    ensureSettingsLoaded();
    return hudScale;
}

export function setHudScale(scale: number): number {
    hudScale = Math.max(0, Math.min(100, Math.round(scale)));
    saveSettings();
    broadcastOverlayMeta();
    return hudScale;
}

export function getMapScale(): number {
    ensureSettingsLoaded();
    return mapScale;
}

export function setMapScale(scale: number): number {
    mapScale = Math.max(0, Math.min(100, Math.round(scale)));
    saveSettings();
    broadcastOverlayMeta();
    return mapScale;
}

export function getCalibration(): OverlayCalibration {
    ensureSettingsLoaded();
    return calibration;
}

/** Fit is an absolute percentage; fine adjustments are pixel deltas. */
export function adjustCalibration(
    target: 'ability' | 'minimap',
    field: keyof FrameCalibration,
    delta: number
): OverlayCalibration {
    ensureSettingsLoaded();
    if (!Number.isFinite(delta) || (target !== 'ability' && target !== 'minimap') ||
        !['dx', 'dy', 'dw', 'dh', 'fit'].includes(field)) return calibration;
    const next = field === 'fit'
        ? (delta === DEFAULT_FRAME_FIT ? DEFAULT_FRAME_FIT : Math.max(50, Math.min(200, delta)))
        : Math.max(-400, Math.min(400, calibration[target][field] + delta));
    calibration = {
        ...calibration,
        [target]: { ...calibration[target], [field]: next },
    };
    saveSettings();
    broadcastOverlayMeta();
    return calibration;
}

export function resetCalibration(): OverlayCalibration {
    ensureSettingsLoaded();
    calibration = {
        ability: { ...DEFAULT_CALIBRATION.ability },
        minimap: { ...DEFAULT_CALIBRATION.minimap },
    };
    saveSettings();
    broadcastOverlayMeta();
    return calibration;
}

export function getChromeColor(): string {
    ensureSettingsLoaded();
    return chromeColor;
}

/** Clamp to a sane range: below 0.85 is unreadable, above 1.6 the panels outgrow their anchors. */
function normalizeOverlayTextScale(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return Math.round(Math.max(0.85, Math.min(1.6, value)) * 100) / 100;
}

export function getOverlayTextScale(): number {
    ensureSettingsLoaded();
    return overlayTextScale;
}

export function setOverlayTextScale(value: unknown): number {
    const next = normalizeOverlayTextScale(value);
    if (next != null) {
        overlayTextScale = next;
        saveSettings();
        broadcastOverlayMeta();
    }
    return overlayTextScale;
}

export function setChromeColor(color: string): string {
    const next = normalizeChromeColor(color);
    if (next) {
        chromeColor = next;
        saveSettings();
        broadcastOverlayMeta();
    }
    return chromeColor;
}

export function getGameResolution(): { gameWidth: number; gameHeight: number } {
    return { gameWidth, gameHeight };
}

export interface OverlaySlot {
    id: string;
    originX: number;
    originY: number;
    moduleIds: readonly string[];
    stickerIds: readonly string[];
    mode: 'locked' | 'compact' | 'align';
}

/**
 * The one slot the single overlay window renders. Locked mode covers the
 * whole display: the page lays every module out in display coordinates and
 * the window is the display, so the origin is (0, 0) and the module set is
 * the union the per-cluster windows used to split between them (lockedSlotIds;
 * frames is never in it - the page draws the game HUD frame from hudModules).
 * Compact/align keep their single pseudo-slot.
 */
function currentSlot(offscreen = false): OverlaySlot {
    if (offscreen || (clickThrough && !alignMode)) {
        return { id: 'slot-0', originX: 0, originY: 0, ...lockedSlotIds(hudLayout, hudModules), mode: 'locked' };
    }
    return {
        id: alignMode ? 'align' : 'compact',
        originX: 0,
        originY: 0,
        moduleIds: HUD_MODULE_IDS,
        stickerIds: [],
        mode: alignMode ? ('align' as const) : ('compact' as const),
    };
}

/**
 * Slot and display size for the overlay renderer. The renderer also asks for
 * this on mount: the 'overlay-meta' push on did-finish-load can arrive before
 * React has subscribed, and a window without its slot used to paint every
 * module (the same panel twice on screen).
 */
export function overlaySlotFor(webContentsId: number): {
    gameClient: Electron.Rectangle | null;
    slot: OverlaySlot | null;
    displayWidth: number;
    displayHeight: number;
} {
    const display = overlayDisplay();
    const offscreen = windowHasWebContents(osrWin, webContentsId);
    const isOverlay = offscreen || windowHasWebContents(overlayWin, webContentsId);
    return {
        slot: isOverlay ? currentSlot(offscreen) : null,
        gameClient: clientViewport(display),
        displayWidth: display.bounds.width,
        displayHeight: display.bounds.height,
    };
}

let dashboardMeta: ((meta: object) => void) | undefined;
export function setDashboardMetaHandler(handler: (meta: object) => void): void {
    dashboardMeta = handler;
}

export function broadcastOverlayMeta(): void {
    const native = isNativeLocked();
    const win = native ? osrWin : overlayWin;
    if (!win || win.isDestroyed()) return;
    const display = overlayDisplay();
    const meta = {
        gameClient: clientViewport(display),
        visible: native
            ? !userHidden && (nativeSurface?.isShown() ?? false)
            : !userHidden && win.isVisible(),
        clickThrough,
        userHidden,
        hudScale,
        mapScale,
        chromeColor,
        overlayTextScale,
        calibration,
        gameWidth,
        gameHeight,
        alignMode,
        hudModules,
        hudLayout,
        hudSkin,
        pet: getAppSettings().pet,
        displayWidth: display.bounds.width,
        displayHeight: display.bounds.height,
        slot: currentSlot(),
        version: app.getVersion(),
    };
    win.webContents.send('overlay-meta', meta);
    dashboardMeta?.({ calibration, clickThrough, hudScale, mapScale, viewport: meta.gameClient ?? display.bounds });
    // Keep the hidden presenter calibrated without ever painting the align toolbar into it.
    if (!native && osrWin && !osrWin.isDestroyed()) {
        osrWin.webContents.send('overlay-meta', {
            ...meta, alignMode: false, clickThrough: true,
            slot: currentSlot(true),
        });
    }
}

/**
 * One-shot push of a freshly fetched augment bundle. Kept off `overlay-meta`
 * so ordinary settings broadcasts never carry (or fail on) the large payload.
 */
export function broadcastMayhemBundleUpdate(bundle: unknown): void {
    const native = isNativeLocked();
    const win = native ? osrWin : overlayWin;
    if (!win || win.isDestroyed()) return;
    win.webContents.send('mayhem-bundle-updated', bundle);
}

interface OverlayUpdatePayload {
    inGame?: boolean;
    profileHint?: string | null;
    enemyBotSummoners?: unknown;
    localPlayer?: { championName?: string } | null;
    timestamp?: number;
    [key: string]: unknown;
}

/**
 * The main window only needs match state, the profile hint and the bot-lane
 * timers — sending it the full live payload (every player, every item, every
 * score) forced a React pass on data it never renders while a game is running.
 */
function slimForMainWindow(payload: OverlayUpdatePayload): OverlayUpdatePayload {
    return {
        inGame: payload.inGame,
        queueId: payload.queueId,
        gameMode: payload.gameMode,
        loading: payload.loading,
        gameTime: payload.gameTime,
        trustedGameTime: payload.trustedGameTime,
        profileHint: payload.profileHint ?? null,
        enemyBotSummoners: payload.enemyBotSummoners,
        localPlayer: payload.localPlayer
            ? { championName: payload.localPlayer.championName }
            : null,
        timestamp: payload.timestamp,
    };
}

export function sendOverlayUpdate(payload: unknown): void {
    const full = (payload || {}) as OverlayUpdatePayload;
    const slim = slimForMainWindow(full);

    for (const win of BrowserWindow.getAllWindows()) {
        if (!isWinAlive(win)) continue;
        const isOverlay =
            overlayWindows().some((overlay) => overlay.id === win.id) ||
            (!!osrWin && !osrWin.isDestroyed() && osrWin.id === win.id);
        safeCall(() => win.webContents.send('overlay-update', isOverlay ? full : slim), (error) => {
            console.warn('[overlay] overlay-update send failed', error);
        });
    }
}
