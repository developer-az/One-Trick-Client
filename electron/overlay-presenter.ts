// Native overlay driver (native-overlay remake).
//
// Owns the offscreen Chromium renderer and the onetrick-presenter.exe
// sidecar. The renderer paints the HUD into bitmaps; this module forwards
// them over a named pipe; the presenter (a plain Win32 layered window)
// puts them on screen. Chromium never owns an on-screen window in this
// backend, so the DWM/MPO presentation path is out of the picture.
//
// One direction only: overlay-window.ts imports this module, never the
// reverse (the overlay URL logic is duplicated here on purpose to avoid a
// require cycle with overlay-window.ts).

import { app, BrowserWindow, screen } from 'electron';
import { spawn, type ChildProcess } from 'child_process';
import net from 'net';
import path from 'path';
import { overlayLog } from './overlay-log';
import { isWinAlive, safeCall } from './safe-window';
import { nativePresenterPath } from './paths';
import { cropDirtyRect } from './presenter-frame';
import { createPaintThrottle, type PaintRect } from './paint-throttle';
import { PresenterSupervisor, presenterPingVerdict } from './presenter-supervisor';

export const PRESENTER_PIPE_NAME = '\\\\.\\pipe\\onetrick-presenter';
export const PRESENTER_PROTOCOL_VERSION = 1;
export const PRESENTER_MSG = {
    HELLO: 1,
    FRAME: 2,
    SHOW: 3,
    HIDE: 4,
    CLICKTHROUGH: 5,
    BOUNDS: 6,
    CAPTURE: 7,
    PING: 8,
    READY: 101,
    PONG: 102,
    ERROR: 103,
} as const;

/** Pipe protocol message types (must match native/presenter/presenter.c). */
const MSG_HELLO = PRESENTER_MSG.HELLO;
const MSG_FRAME = PRESENTER_MSG.FRAME;
const MSG_SHOW = PRESENTER_MSG.SHOW;
const MSG_HIDE = PRESENTER_MSG.HIDE;
const MSG_CLICKTHROUGH = PRESENTER_MSG.CLICKTHROUGH;
const MSG_BOUNDS = PRESENTER_MSG.BOUNDS;
const MSG_CAPTURE = PRESENTER_MSG.CAPTURE;
const MSG_PING = PRESENTER_MSG.PING;
const MSG_READY = PRESENTER_MSG.READY;
const MSG_PONG = PRESENTER_MSG.PONG;
const MSG_ERROR = PRESENTER_MSG.ERROR;

const PROTOCOL_VERSION = PRESENTER_PROTOCOL_VERSION;
/** Same HUD paint budget as the Electron overlay (12 fps shown). */
const NATIVE_FRAME_RATE = 12;
/** Strict main-process throttle window: one forwarded paint per 1000/12 ms. */
const PAINT_THROTTLE_MS = Math.ceil(1000 / NATIVE_FRAME_RATE);
/** Stop forwarding paints while this many bytes are still queued. */
const MAX_QUEUED_BYTES = 12 * 1024 * 1024;
const CONNECT_TIMEOUT_MS = 5_000;
const READY_TIMEOUT_MS = 5_000;
const PING_EVERY_MS = 5_000;
/** No PONG for this long means the presenter is wedged, not merely alive. */
const PING_TIMEOUT_MS = 3 * PING_EVERY_MS;
const CHILD_EXIT_TIMEOUT_MS = 1_500;
/** Presenter-side sanity cap, mirrored here so a corrupt length never allocates blindly. */
const MAX_MESSAGE_BYTES = 256 * 1024 * 1024;

export interface NativeDisplay {
    x: number;
    y: number;
    width: number;
    height: number;
    scaleFactor: number;
}

export interface NativeSurfaceOptions {
    captureProtection: boolean;
    onLoaded: () => void;
    onDown: () => void;
    onFallback: (reason: string) => void;
}

/** A paint kept as its raw OSR image until it actually has to be shipped. */
interface PaintFrame {
    image: Electron.NativeImage | null;
    bytes: Buffer | null;
    width: number;
    height: number;
}

export interface NativeSurfaceStats {
    alive: boolean;
    shown: boolean;
    frames: number;
    /** Paints rejected as corrupt/unshippable; intentional throttle/queue skips are not counted. */
    framesDropped: number;
    lastFrameAt: number | null;
    respawns: number;
    fallbacks: number;
}

export interface NativeSurfaceHandle {
    webContentsId: number;
    isLive(): boolean;
    isShown(): boolean;
    show(): void;
    hide(): void;
    setClickThrough(on: boolean): void;
    setBounds(rect: { x: number; y: number; width: number; height: number }): void;
    setDisplay(display: NativeDisplay): void;
    setCaptureProtection(on: boolean): void;
    requestFullFrame(): void;
    refresh(): void;
    respawn(): void;
    fellBack(): boolean;
    destroy(): void;
    stats(): NativeSurfaceStats;
}

export function encodePresenterMessage(type: number, payload: Buffer): Buffer {
    const header = Buffer.alloc(8);
    header.writeUInt32LE(type, 0);
    header.writeUInt32LE(payload.length, 4);
    return Buffer.concat([header, payload]);
}

/** Streaming parser for presenter replies. Tolerates split deliveries. */
export function createPresenterMessageParser(
    onMessage: (type: number, payload: Buffer) => void
): { push(chunk: Buffer): void } {
    let buffer = Buffer.alloc(0);
    return {
        push(chunk: Buffer): void {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 8) {
                const type = buffer.readUInt32LE(0);
                const len = buffer.readUInt32LE(4);
                if (len > MAX_MESSAGE_BYTES) {
                    throw new Error(`presenter message too large: ${len} bytes`);
                }
                if (buffer.length < 8 + len) return;
                const payload = buffer.subarray(8, 8 + len);
                buffer = buffer.subarray(8 + len);
                onMessage(type, payload);
            }
        },
    };
}

function encodeMessage(type: number, payload: Buffer): Buffer {
    return encodePresenterMessage(type, payload);
}

function encodeU32s(values: number[]): Buffer {
    const buf = Buffer.alloc(values.length * 4);
    values.forEach((v, i) => buf.writeUInt32LE(v >>> 0, i * 4));
    return buf;
}

/**
 * Overlay page URL. Duplicated from overlay-window.ts (same rules) so this
 * module stays importable without a require cycle.
 */
function getOverlayUrl(): string {
    const devUrl = process.env['VITE_DEV_SERVER_URL'];
    if (devUrl) return `${devUrl.replace(/\/$/, '')}/overlay.html`;
    if (!app.isPackaged) return 'http://localhost:5173/overlay.html';
    return path.join(process.env.DIST || '', 'overlay.html');
}

function connectPipe(): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
        const started = Date.now();
        const attempt = (): void => {
            const socket = net.createConnection(PRESENTER_PIPE_NAME);
            socket.once('connect', () => resolve(socket));
            socket.once('error', (error: unknown) => {
                socket.destroy();
                if (Date.now() - started > CONNECT_TIMEOUT_MS) {
                    reject(error instanceof Error ? error : new Error(String(error)));
                    return;
                }
                setTimeout(attempt, 250);
            });
        };
        attempt();
    });
}

class NativeSurface implements NativeSurfaceHandle {
    readonly webContentsId: number;
    private osrWin: BrowserWindow;
    private display: NativeDisplay;
    private scaleFactor: number;
    private child: ChildProcess | null = null;
    private socket: net.Socket | null = null;
    private parser = createPresenterMessageParser((type, payload) => this.onReply(type, payload));
    private readyWaiter: { resolve: () => void; reject: (error: Error) => void } | null = null;
    private alive = false;
    private shown = false;
    private destroyed = false;
    private frames = 0;
    private framesDropped = 0;
    private lastFrameAt: number | null = null;
    private queuedBytes = 0;
    private needsFullFrame = false;
    /**
     * Latest paint (Electron 39 OSR always ships a full bitmap): held as the
     * raw NativeImage and converted only when a frame is actually shipped.
     */
    private lastFrame: PaintFrame | null = null;
    /**
     * Last bitmap that converted successfully. Resends use only this frame so
     * a failed conversion can never displace the last good presenter image.
     */
    private lastValidatedFrame: PaintFrame | null = null;
    private pingTimer: ReturnType<typeof setInterval> | null = null;
    /** Last PONG (or READY) from the presenter; 0 before the first handshake. */
    private lastPongAt = 0;
    /** When the oldest PING still waiting for its PONG was sent; null when none is. */
    private pingOutstandingSince: number | null = null;
    /** When the ping interval last ran: a late tick means our loop stalled, not the presenter. */
    private lastPingTickAt = 0;
    /**
     * Self-heal timer. A presenter that went down used to wait for the game
     * monitor's 20 s keep-on-top poll before anything respawned it, so every
     * crash or pipe drop blanked the overlay for up to 20 s. The surface now
     * re-arms itself at the supervisor's backoff.
     */
    private healTimer: ReturnType<typeof setTimeout> | null = null;
    private lastReloadAt = 0;
    private supervisor = new PresenterSupervisor();
    private spawning: Promise<void> | null = null;
    private fallbackNotified = false;
    private downNoted = false;
    private instance = 0;
    private onLoaded: () => void;
    private onDown: () => void;
    private onFallback: (reason: string) => void;
    private captureProtection: boolean;
    /** Strict paint throttle: drops intermediate paints, merges dirty rects, flushes the latest. */
    private paintThrottle: ReturnType<typeof createPaintThrottle>;
    private paintFlushTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(osrWin: BrowserWindow, display: NativeDisplay, opts: NativeSurfaceOptions) {
        this.osrWin = osrWin;
        this.webContentsId = osrWin.webContents.id;
        this.display = display;
        this.scaleFactor = display.scaleFactor || 1;
        this.onLoaded = opts.onLoaded;
        this.onDown = opts.onDown;
        this.onFallback = opts.onFallback;
        this.captureProtection = opts.captureProtection;
        this.paintThrottle = createPaintThrottle(() => Date.now(), PAINT_THROTTLE_MS);
    }

    isLive(): boolean {
        return this.alive && !!this.socket && !this.socket.destroyed && !!this.child && !this.child.killed;
    }

    isShown(): boolean {
        return this.shown;
    }

    stats(): NativeSurfaceStats {
        return {
            alive: this.isLive(),
            shown: this.shown,
            frames: this.frames,
            framesDropped: this.framesDropped,
            lastFrameAt: this.lastFrameAt,
            // The supervisor counts the initial attach as a spawn; health lines
            // must report actual respawns.
            respawns: Math.max(0, this.supervisor.snapshot().respawns - 1),
            fallbacks: this.fallbackNotified ? 1 : 0,
        };
    }

    private send(type: number, payload: Buffer): boolean {
        if (!this.socket || this.socket.destroyed) return false;
        const message = encodeMessage(type, payload);
        // Back-pressure is counted per presenter instance: bytes queued on a
        // pipe that died must never hold back the frames of its replacement
        // (a stuck count would make forwardPaint skip every paint, leaving a
        // fresh presenter with a blank surface for the rest of the match).
        const token = this.instance;
        this.queuedBytes += message.length;
        const flushed = this.socket.write(message, () => {
            if (token !== this.instance) return;
            this.queuedBytes = Math.max(0, this.queuedBytes - message.length);
        });
        void flushed;
        return true;
    }

    private physicalWidth(): number {
        return Math.max(1, Math.round(this.display.width * this.scaleFactor));
    }

    private physicalHeight(): number {
        return Math.max(1, Math.round(this.display.height * this.scaleFactor));
    }

    private physicalRect(rect: { x: number; y: number; width: number; height: number }): {
        x: number;
        y: number;
        width: number;
        height: number;
    } {
        // A neighbouring monitor's origin depends on the DPI of the screens before it.
        const origin = process.platform === 'win32' ? screen.dipToScreenPoint({ x: rect.x, y: rect.y }) : rect;
        return {
            x: origin.x,
            y: origin.y,
            width: Math.round(rect.width * this.scaleFactor),
            height: Math.round(rect.height * this.scaleFactor),
        };
    }

    async start(): Promise<void> {
        const initial = this.spawnAndConnect();
        this.spawning = initial;
        try {
            await initial;
        } catch (error) {
            // The renderer still arms; respawn() ticks retry with backoff.
            console.warn('[presenter] initial presenter attach failed', error);
            overlayLog('presenter-spawn-failed', { error: String(error), initial: true });
        } finally {
            if (this.spawning === initial) this.spawning = null;
        }
        this.armRenderer();
        this.osrWin.webContents.on('did-finish-load', () => {
            // The window can be torn down between the load event and this
            // callback (post-match destroy races the finished render).
            if (!isWinAlive(this.osrWin)) return;
            safeCall(() => this.osrWin.webContents.startPainting(), (error) => {
                // Older Electron — painting starts on load; log anything else.
                console.warn('[presenter] startPainting failed', error);
            });
            this.requestFullFrame();
            this.onLoaded();
        });
        this.osrWin.webContents.on('paint', (_event, dirtyRect, image) => {
            if (!isWinAlive(this.osrWin)) return;
            this.forwardPaint(dirtyRect, image);
        });
        const url = getOverlayUrl();
        const load = url.startsWith('http') ? this.osrWin.loadURL(url) : this.osrWin.loadFile(url);
        void load.catch((error: unknown) => {
            console.warn('[presenter] overlay load failed', error);
            overlayLog('presenter-load-failed', { error: String(error) });
        });
        this.pingTimer = setInterval(() => this.pingTick(), PING_EVERY_MS);
    }

    private pingTick(): void {
        if (this.destroyed) return;
        const now = Date.now();
        const verdict = presenterPingVerdict({
            now,
            lastTickAt: this.lastPingTickAt,
            outstandingSince: this.pingOutstandingSince,
            pingEveryMs: PING_EVERY_MS,
            timeoutMs: PING_TIMEOUT_MS,
        });
        this.lastPingTickAt = now;
        if (this.spawning !== null) return;
        if (!this.isLive()) {
            this.markDown('ping-no-live-presenter');
            return;
        }
        if (verdict === 'loop-stalled') {
            // The PONG may be sitting unread behind this timer: start the wait over.
            if (this.pingOutstandingSince !== null) this.pingOutstandingSince = now;
        } else if (verdict === 'timeout') {
            overlayLog('presenter-ping-timeout', {
                sinceMs: now - (this.pingOutstandingSince ?? now),
                sincePongMs: now - this.lastPongAt,
            });
            this.markDown('ping-timeout');
            return;
        }
        if (this.pingOutstandingSince === null) this.pingOutstandingSince = now;
        this.send(MSG_PING, Buffer.alloc(0));
    }

    /** Try a respawn at `atMs` (the supervisor decides whether it is allowed then). */
    private scheduleHeal(atMs: number): void {
        if (this.destroyed) return;
        if (this.healTimer) clearTimeout(this.healTimer);
        const wait = Math.max(0, atMs - Date.now());
        this.healTimer = setTimeout(() => {
            this.healTimer = null;
            if (this.destroyed || this.isLive()) return;
            // A spawn still settling owns the next decision; look again shortly.
            if (this.spawning) {
                this.scheduleHeal(Date.now() + 250);
                return;
            }
            this.respawn();
        }, wait);
        this.healTimer.unref?.();
    }

    private async spawnAndConnect(): Promise<void> {
        this.downNoted = false;
        this.instance += 1;
        const token = this.instance;
        this.supervisor.noteStarting(Date.now());
        this.queuedBytes = 0;
        this.parser = createPresenterMessageParser((type, payload) => this.onReply(type, payload));
        const exe = nativePresenterPath();
        let child: ChildProcess;
        try {
            child = spawn(exe, [], { windowsHide: true });
        } catch (error) {
            this.markDown('spawn-failed');
            throw error;
        }
        this.child = child;
        child.on('error', (error: unknown) => {
            if (token !== this.instance) return;
            console.warn('[presenter] spawn failed', error);
            overlayLog('presenter-spawn-failed', { error: String(error) });
            this.markDown('spawn-failed');
        });
        child.on('exit', (code) => {
            if (token !== this.instance) return;
            overlayLog('presenter-exited', { code });
            this.markDown('child-exited');
        });
        try {
            const socket = await connectPipe();
            if (token !== this.instance || this.destroyed) {
                socket.destroy();
                throw new Error('presenter spawn cancelled');
            }
            this.socket = socket;
            socket.on('data', (chunk: Buffer) => {
                if (token !== this.instance) return;
                try {
                    this.parser.push(chunk);
                } catch (error) {
                    console.warn('[presenter] parser error', error);
                    this.markDown('parser-error');
                }
            });
            socket.on('close', () => {
                if (token !== this.instance) return;
                this.markDown('pipe-closed');
            });
            socket.on('error', (error: unknown) => {
                if (token !== this.instance) return;
                console.warn('[presenter] pipe error', error);
                this.markDown('pipe-error');
            });
            const ready = new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => {
                    this.readyWaiter = null;
                    reject(new Error('presenter READY timeout'));
                }, READY_TIMEOUT_MS);
                this.readyWaiter = {
                    resolve: () => {
                        clearTimeout(timer);
                        resolve();
                    },
                    reject: (error: Error) => {
                        clearTimeout(timer);
                        reject(error);
                    },
                };
            });
            const hello = encodeU32s([PROTOCOL_VERSION, this.physicalWidth(), this.physicalHeight()]);
            this.send(MSG_HELLO, hello);
            await ready;
        } catch (error) {
            if (token === this.instance) this.markDown('spawn-connect-failed');
            throw error;
        }
        if (token !== this.instance || this.destroyed) {
            throw new Error('presenter spawn cancelled');
        }
        this.alive = true;
        this.lastPongAt = Date.now();
        this.pingOutstandingSince = null;
        this.supervisor.noteReady(Date.now());
        this.send(MSG_CAPTURE, Buffer.from([this.captureProtection ? 1 : 0]));
        this.send(MSG_CLICKTHROUGH, Buffer.from([1]));
        if (this.shown) this.send(MSG_SHOW, Buffer.alloc(0));
        const physical = this.physicalRect({
            x: this.display.x,
            y: this.display.y,
            width: this.display.width,
            height: this.display.height,
        });
        this.send(MSG_BOUNDS, encodeU32s([physical.x, physical.y, physical.width, physical.height]));
        overlayLog('presenter-spawned', {
            width: this.physicalWidth(),
            height: this.physicalHeight(),
        });
        // First paint after connect is the full frame.
        this.requestFullFrame();
    }

    private onReply(type: number, payload: Buffer): void {
        if (type === MSG_PONG) {
            // Liveness reply: reset the wedged-presenter clock, nothing else.
            this.lastPongAt = Date.now();
            this.pingOutstandingSince = null;
            return;
        }
        if (type === MSG_READY) {
            if (this.readyWaiter) {
                const waiter = this.readyWaiter;
                this.readyWaiter = null;
                waiter.resolve();
            }
            return;
        }
        if (type === MSG_ERROR) {
            const message = payload.toString('utf8');
            console.warn('[presenter] presenter error:', message);
            overlayLog('presenter-error', { message });
            if (this.readyWaiter) {
                const waiter = this.readyWaiter;
                this.readyWaiter = null;
                waiter.reject(new Error(`presenter error: ${message}`));
            }
        }
        // PONG needs no action here.
    }

    private markDown(reason: string): void {
        if (this.downNoted) return;
        this.downNoted = true;
        const wasAlive = this.alive;
        this.alive = false;
        this.supervisor.noteDown(Date.now(), reason);
        if (this.socket) {
            try {
                this.socket.destroy();
            } catch {
                // ignore
            }
            this.socket = null;
        }
        if (wasAlive) {
            overlayLog('presenter-down', { reason });
            this.onDown();
        }
        // Heal on our own clock (the supervisor's backoff), not the next poll.
        this.scheduleHeal(Date.now());
    }

    /**
     * Retain a paint as its raw image, reading only its (cheap) size. A paint
     * can land just as the offscreen window is destroyed; touching a dead
     * NativeImage throws "Object has been destroyed".
     */
    private retainFrame(image: Electron.NativeImage): PaintFrame | null {
        const size = safeCall(() => image.getSize(), (error) => {
            console.warn('[presenter] paint getSize failed', error);
        });
        if (!size) return null;
        return { image, bytes: null, width: size.width, height: size.height };
    }

    /** Convert a retained frame exactly once, when it is actually shipped. */
    private frameBytes(frame: PaintFrame): Buffer | null {
        if (frame.bytes) return frame.bytes;
        const image = frame.image;
        if (!image) return null;
        const bytes = safeCall(() => image.toBitmap(), (error) => {
            console.warn('[presenter] paint toBitmap failed', error);
        });
        if (!bytes) return null;
        if (bytes.length !== frame.width * frame.height * 4) return null;
        frame.bytes = bytes;
        frame.image = null;
        return bytes;
    }

    private forwardPaint(
        dirtyRect: { x: number; y: number; width: number; height: number },
        image: Electron.NativeImage
    ): void {
        // Retain the latest paint cheaply (size only). The full bitmap copy is
        // deferred to frameBytes(), so every dropped paint below — presenter
        // down, queue full, or throttled/coalesced — avoids the ~8 MB
        // toBitmap cost. Resends use the last validated frame, not this raw
        // candidate.
        const retained = this.retainFrame(image);
        if (retained) this.lastFrame = retained;
        // Only an unreadable image is a corrupt-frame drop. A dead surface is a
        // lifecycle skip, not corruption.
        if (!retained) {
            this.framesDropped++;
            return;
        }
        if (this.destroyed || !this.isLive()) return;
        if (this.queuedBytes > MAX_QUEUED_BYTES) {
            // Queue back-pressure: an intentional skip, not a corrupt frame.
            // Force the next frame to be FULL so the presenter never ends up
            // with a hole.
            this.needsFullFrame = true;
            return;
        }
        // Strict main-process paint throttle: one forwarded paint per
        // PAINT_THROTTLE_MS window. The leading paint of a window ships
        // immediately; intermediate paints are coalesced with their dirty rects
        // merged into a union; the union is always flushed once the window
        // elapses (see flushHeldPaint). Coalescing is the intended 12 fps
        // budget, not frame corruption, so it must not increment framesDropped.
        const shipped = this.paintThrottle.accept(dirtyRect);
        this.schedulePaintFlush();
        if (!shipped) {
            // Coalesced: the throttle keeps the dirty-rect union and lastFrame
            // keeps the latest image; flushHeldPaint converts it once.
            return;
        }
        this.shipFrame(shipped);
    }

    private shipFrame(dirtyRect: PaintRect): void {
        const frame = this.lastFrame;
        if (!frame) {
            this.framesDropped++;
            return;
        }
        const bytes = this.frameBytes(frame);
        if (!bytes) {
            // Drop the failed paint, keep the previous validated frame for
            // resend, and ask the renderer for a fresh full paint. Never crop
            // the older bitmap with this paint's dirty rect.
            if (this.lastFrame === frame) this.lastFrame = null;
            this.framesDropped++;
            this.requestFullFrame();
            return;
        }
        this.lastValidatedFrame = frame;
        // The dirty rect is already in physical pixels of this bitmap; ship
        // exactly that sub-rectangle so the presenter pastes it at (x, y).
        const cropped = cropDirtyRect(bytes, frame.width, frame.height, this.needsFullFrame
            ? { x: 0, y: 0, width: frame.width, height: frame.height }
            : dirtyRect);
        if (!cropped) {
            // Corrupt bitmap or empty rect — never send a broken frame.
            this.framesDropped++;
            return;
        }
        const header = encodeU32s([cropped.x, cropped.y, cropped.width, cropped.height]);
        if (!this.send(MSG_FRAME, Buffer.concat([header, cropped.data]))) {
            this.framesDropped++;
            return;
        }
        this.frames++;
        this.lastFrameAt = Date.now();
        // Show only after the fresh full bitmap has replaced the retained DIB.
        if (this.needsFullFrame && this.shown) this.send(MSG_SHOW, Buffer.alloc(0));
        this.needsFullFrame = false;
    }

    /** Arm (once) the timer that flushes the throttled paint union at window close. */
    private schedulePaintFlush(): void {
        const at = this.paintThrottle.flushAt();
        if (at === null) {
            if (this.paintFlushTimer) {
                clearTimeout(this.paintFlushTimer);
                this.paintFlushTimer = null;
            }
            return;
        }
        if (this.paintFlushTimer) return;
        const wait = Math.max(0, at - Date.now());
        this.paintFlushTimer = setTimeout(() => {
            this.paintFlushTimer = null;
            this.flushHeldPaint();
        }, wait);
    }

    /** Flush the throttled union — the "final one" is always sent at window close. */
    private flushHeldPaint(): void {
        if (this.destroyed || !this.isLive()) return;
        const rect = this.paintThrottle.flush();
        if (!rect) return;
        if (this.queuedBytes > MAX_QUEUED_BYTES) {
            // Queue back-pressure: an intentional skip, not a corrupt frame.
            this.needsFullFrame = true;
            return;
        }
        this.shipFrame(rect);
    }

    private resendLastFrame(): void {
        const frame = this.lastValidatedFrame;
        if (this.destroyed || !this.isLive() || !frame) return;
        // The OSR image can be a pixel larger than the presenter surface (DPI
        // rounding); the presenter clips, so no size-equality guard here.
        if (this.queuedBytes > MAX_QUEUED_BYTES) return;
        const bytes = this.frameBytes(frame);
        if (!bytes) return;
        const header = encodeU32s([0, 0, frame.width, frame.height]);
        if (!this.send(MSG_FRAME, Buffer.concat([header, bytes]))) return;
        this.frames++;
        this.lastFrameAt = Date.now();
    }

    requestFullFrame(): void {
        if (this.destroyed || this.osrWin.isDestroyed()) return;
        try {
            this.osrWin.webContents.invalidate();
        } catch {
            // Renderer not ready yet — the next paint covers it.
        }
        this.resendLastFrame();
    }

    show(): void {
        this.shown = true;
        if (this.isLive()) {
            if (!this.needsFullFrame) this.send(MSG_SHOW, Buffer.alloc(0));
            this.requestFullFrame();
        }
    }

    hide(): void {
        this.shown = false;
        if (this.isLive()) this.send(MSG_HIDE, Buffer.alloc(0));
    }

    setClickThrough(on: boolean): void {
        if (this.isLive()) this.send(MSG_CLICKTHROUGH, Buffer.from([on ? 1 : 0]));
    }

    setBounds(rect: { x: number; y: number; width: number; height: number }): void {
        const physical = this.physicalRect(rect);
        this.display = { ...rect, scaleFactor: this.scaleFactor };
        if (this.isLive()) {
            this.send(MSG_BOUNDS, encodeU32s([physical.x, physical.y, physical.width, physical.height]));
            this.requestFullFrame();
        }
    }

    setDisplay(display: NativeDisplay): void {
        if (this.destroyed) return;
        // A queued crop or cached bitmap from the previous surface cannot
        // erase old rails when relocking or switching DPI.
        this.lastFrame = null;
        this.lastValidatedFrame = null;
        this.paintThrottle.reset();
        this.schedulePaintFlush();
        this.needsFullFrame = true;
        this.display = { ...display };
        this.scaleFactor = display.scaleFactor || 1;
        const bounds = { x: display.x, y: display.y, width: display.width, height: display.height };
        if (!this.osrWin.isDestroyed()) {
            try {
                this.osrWin.setBounds(bounds);
            } catch {
                // The offscreen window can vanish during a display change.
            }
        }
        if (!this.isLive()) return;
        const physical = this.physicalRect(bounds);
        this.send(MSG_BOUNDS, encodeU32s([physical.x, physical.y, physical.width, physical.height]));
        this.requestFullFrame();
    }

    refresh(): void {
        if (!this.isLive()) return;
        this.send(MSG_CLICKTHROUGH, Buffer.from([1]));
        const physical = this.physicalRect({
            x: this.display.x,
            y: this.display.y,
            width: this.display.width,
            height: this.display.height,
        });
        this.send(MSG_BOUNDS, encodeU32s([physical.x, physical.y, physical.width, physical.height]));
        if (this.shown) this.send(MSG_SHOW, Buffer.alloc(0));
        this.requestFullFrame();
    }

    setCaptureProtection(on: boolean): void {
        this.captureProtection = on;
        if (this.isLive()) this.send(MSG_CAPTURE, Buffer.from([on ? 1 : 0]));
    }

    respawn(): void {
        if (this.destroyed || this.osrWin.isDestroyed()) return;
        if (this.spawning) return;
        const action = this.supervisor.decide(Date.now(), { wanted: !this.destroyed });
        if (action.kind === 'none') return;
        if (action.kind === 'wait') {
            this.scheduleHeal(action.untilMs);
            return;
        }
        if (action.kind === 'fallback') {
            overlayLog('presenter-fallback', { reason: action.reason });
            if (!this.fallbackNotified) {
                this.fallbackNotified = true;
                this.onFallback(action.reason);
            }
            return;
        }
        // The supervisor's attempt counts the initial attach; log human attempts.
        overlayLog('presenter-respawned', { attempt: action.attempt - 1 });
        const task = this.runRespawn();
        this.spawning = task;
        void task
            .catch((error: unknown) => {
                console.warn('[presenter] respawn failed', error);
                overlayLog('presenter-spawn-failed', { error: String(error), respawn: true });
            })
            .finally(() => {
                if (this.spawning === task) this.spawning = null;
            });
    }

    fellBack(): boolean {
        return this.fallbackNotified || this.supervisor.snapshot().fellBack;
    }

    private async runRespawn(): Promise<void> {
        await this.disposePresenter();
        if (this.destroyed) return;
        await this.spawnAndConnect();
        if (this.shown) this.send(MSG_SHOW, Buffer.alloc(0));
        const physical = this.physicalRect({
            x: this.display.x,
            y: this.display.y,
            width: this.display.width,
            height: this.display.height,
        });
        this.send(MSG_BOUNDS, encodeU32s([physical.x, physical.y, physical.width, physical.height]));
        this.requestFullFrame();
    }

    private async disposePresenter(): Promise<void> {
        const child = this.child;
        const socket = this.socket;
        this.child = null;
        this.socket = null;
        this.alive = false;
        this.instance += 1;
        this.readyWaiter = null;
        if (socket) {
            socket.removeAllListeners();
            try {
                socket.destroy();
            } catch {
                // ignore
            }
        }
        if (!child) return;
        child.removeAllListeners();
        if (child.exitCode !== null || child.signalCode !== null) {
            try {
                child.kill();
            } catch {
                // ignore
            }
            return;
        }
        await new Promise<void>((resolve) => {
            let settled = false;
            let timer: ReturnType<typeof setTimeout> | null = null;
            const finish = (): void => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                child.removeListener('exit', finish);
                resolve();
            };
            timer = setTimeout(finish, CHILD_EXIT_TIMEOUT_MS);
            child.once('exit', finish);
            try {
                child.kill();
            } catch {
                finish();
            }
        });
    }

    private armRenderer(): void {
        const contents = this.osrWin.webContents;
        const reload = (): void => {
            if (this.destroyed || this.osrWin.isDestroyed()) return;
            const now = Date.now();
            if (now - this.lastReloadAt < 5_000) return;
            this.lastReloadAt = now;
            const url = getOverlayUrl();
            const load = safeCall(() => (url.startsWith('http') ? this.osrWin.loadURL(url) : this.osrWin.loadFile(url)), (error) => {
                console.warn('[presenter] overlay reload failed', error);
            });
            if (load) {
                void load.catch((error: unknown) => {
                    console.warn('[presenter] overlay reload failed', error);
                });
            }
            overlayLog('presenter-renderer-reload', {});
        };
        contents.on('render-process-gone', (_event, details) => {
            overlayLog('presenter-renderer-exited', {
                reason: details?.reason ?? 'unknown',
                exitCode: details?.exitCode ?? null,
            });
            reload();
        });
        contents.on('unresponsive', () => {
            overlayLog('presenter-renderer-unresponsive', {});
            reload();
        });
        contents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
            if (!isMainFrame || errorCode === -3) return;
            overlayLog('presenter-load-failed', { errorCode, errorDescription });
            reload();
        });
    }

    destroy(): void {
        this.destroyed = true;
        this.alive = false;
        this.instance += 1;
        this.readyWaiter = null;
        this.lastFrame = null;
        this.lastValidatedFrame = null;
        this.paintThrottle.reset();
        if (this.paintFlushTimer) {
            clearTimeout(this.paintFlushTimer);
            this.paintFlushTimer = null;
        }
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
        if (this.healTimer) {
            clearTimeout(this.healTimer);
            this.healTimer = null;
        }
        if (this.socket) {
            this.socket.removeAllListeners();
            try {
                this.socket.destroy();
            } catch {
                // ignore
            }
            this.socket = null;
        }
        if (this.child) {
            const child = this.child;
            child.removeAllListeners();
            this.child = null;
            // The pipe is closed above, so the presenter exits by itself and logs
            // `destroy` (the match-end acceptance line); kill only a straggler.
            const straggler = setTimeout(() => {
                if (child.exitCode !== null || child.signalCode !== null) return;
                try {
                    child.kill();
                } catch {
                    // ignore
                }
            }, CHILD_EXIT_TIMEOUT_MS);
            straggler.unref?.();
        }
        if (!this.osrWin.isDestroyed()) {
            try {
                this.osrWin.destroy();
            } catch {
                // ignore
            }
        }
    }
}

/** Create the offscreen renderer window (synchronous; the presenter attaches after). */
export function createOsrWindow(display: NativeDisplay): BrowserWindow {
    const osrWin = new BrowserWindow({
        enableLargerThanScreen: true,
        useContentSize: true,
        width: Math.max(1, Math.round(display.width)),
        height: Math.max(1, Math.round(display.height)),
        x: Math.round(display.x),
        y: Math.round(display.y),
        show: false,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        skipTaskbar: true,
        resizable: false,
        movable: false,
        focusable: false,
        hasShadow: false,
        fullscreenable: false,
        roundedCorners: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            offscreen: true,
            backgroundThrottling: false,
        },
    });
    try {
        osrWin.webContents.setBackgroundThrottling(false);
    } catch {
        // Older Electron — the webPreference already covers it.
    }
    osrWin.webContents.setFrameRate(NATIVE_FRAME_RATE);
    return osrWin;
}

/** Attach the presenter sidecar to an offscreen window created by createOsrWindow. */
export async function attachNativeSurface(
    osrWin: BrowserWindow,
    display: NativeDisplay,
    opts: NativeSurfaceOptions
): Promise<NativeSurfaceHandle> {
    const surface = new NativeSurface(osrWin, display, opts);
    try {
        await surface.start();
    } catch (error) {
        // Never leave a started sidecar/pipe behind when the attach fails
        // (e.g. the window closed while the presenter was starting).
        surface.destroy();
        throw error;
    }
    return surface;
}

export async function createNativeSurface(
    display: NativeDisplay,
    opts: NativeSurfaceOptions
): Promise<NativeSurfaceHandle> {
    const osrWin = createOsrWindow(display);
    return attachNativeSurface(osrWin, display, opts);
}
