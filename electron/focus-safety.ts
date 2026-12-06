/**
 * Pure rules that keep One Trick from taking focus off League or letting
 * Chromium park the overlay. Electron-free so verify_overlay_focus.ts can
 * drive them directly; main.ts and overlay-window.ts apply the results.
 */

/**
 * Command-line switches that must be set before app ready.
 *
 * CalculateNativeWinOcclusion: Chromium's native occlusion tracker walks the
 * Windows z-order and marks a window "occluded" when an opaque window covers
 * it (transparent/cloaked windows do not count). An occluded Chromium window
 * stops painting and its renderer is backgrounded. The Electron fallback
 * overlay sits over a fullscreen League window, and a game that was activated
 * above it (before the z-order lift) is exactly an occluder. Turning the
 * tracker off means the overlay renderer is never put to sleep by it.
 * disable-backgrounding-occluded-windows is the older, matching switch.
 * Timer throttling stays per-webContents (backgroundThrottling) so the hidden
 * dashboard still sleeps and leaves the CPU to League.
 */
export const OVERLAY_COMMAND_LINE_SWITCHES: ReadonlyArray<readonly [string, string?]> = [
    ['disable-features', 'CalculateNativeWinOcclusion'],
    ['disable-backgrounding-occluded-windows'],
];

export interface CommandLineLike {
    appendSwitch(name: string, value?: string): void;
}

export function applyOverlayCommandLineSwitches(commandLine: CommandLineLike): void {
    for (const [name, value] of OVERLAY_COMMAND_LINE_SWITCHES) {
        if (value === undefined) commandLine.appendSwitch(name);
        else commandLine.appendSwitch(name, value);
    }
}

export type DashboardOp = 'show' | 'showInactive' | 'restore' | 'focus';

/**
 * Bring the dashboard up. `show()`, `restore()` and `focus()` all activate the
 * window; activating a window over an exclusive-fullscreen game minimises the
 * game, which looks like the overlay vanishing. During a match only a
 * deliberate user action (tray click) may do that; a second launch may not.
 */
export function planDashboardShow(input: {
    inGame: boolean;
    visible: boolean;
    minimized: boolean;
    userInitiated: boolean;
}): DashboardOp[] {
    if (input.inGame && !input.userInitiated) return [];
    const ops: DashboardOp[] = [];
    if (!input.visible) ops.push('show');
    if (input.minimized) ops.push('restore');
    ops.push('focus');
    return ops;
}

/**
 * Dashboard comes back after a match. It never activates: the next thing the
 * player does is usually in the League client or another game, and a restore()
 * activates the dashboard on top of it.
 */
export function planDashboardAfterGame(input: {
    hiddenForMatch: boolean;
    minimized: boolean;
    inGame: boolean;
}): DashboardOp[] {
    if (input.inGame) return [];
    if (input.hiddenForMatch || input.minimized) return ['showInactive'];
    return [];
}

export interface BoundsLike {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** A locked overlay window no longer covers its display (resolution/DPI/monitor change). */
export function lockedBoundsDrift(current: BoundsLike, display: BoundsLike): boolean {
    return (
        current.x !== display.x ||
        current.y !== display.y ||
        current.width !== display.width ||
        current.height !== display.height
    );
}
