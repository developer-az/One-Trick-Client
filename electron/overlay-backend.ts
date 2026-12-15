// Which surface presents the locked in-game overlay: the native presenter
// (onetrick-presenter.exe, a plain Win32 layered window) or the Electron
// window. Pure and Electron-free so the rules are unit-tested
// (verify_overlay_backend.ts).
//
// Why this exists (the "overlay drops ~9-10 min into ranked" regression):
// the backend used to be written into overlay-settings.json on EVERY settings
// write, and a saved value beat the build's own default. Every match start
// writes settings (game.cfg scale sync), including the overlay rebuild a
// presenter fallback triggers. So one fallback, or one run of a build without
// the native stamp, saved "electron" for good. From then on every beta loaded
// that value and ran the Electron overlay, the surface the native presenter
// was built to replace, which is the one that vanishes mid-match. The native
// presenter fixes after that never ran on the PC that reported the drop.
//
// The rules now:
// - The backend is persisted ONLY as an explicit user choice, marked with
//   `overlayBackendExplicit: true`. An unmarked saved value is a side effect
//   of an older build and is ignored (and dropped on the next write).
// - Packaged Windows builds default to native, stamped or not (the presenter
//   ships in every Windows package). A stamp can still say otherwise.
// - A fallback to Electron lasts for the match it happened in. The next match
//   tries native again, unless native has already failed in
//   MAX_NATIVE_FALLBACKS_PER_PROCESS matches of this process.

export type OverlayBackend = 'electron' | 'native';

export type OverlayBackendSource = 'explicit' | 'packaged' | 'default' | 'fallback' | 'platform';

export interface BackendInputs {
    platform: string;
    isPackaged: boolean;
    /** extraMetadata.overlayBackend from the packaged package.json, if any. */
    packaged: OverlayBackend | null;
    /** Raw saved settings fields. */
    saved: unknown;
    savedExplicit: unknown;
    /** A fallback happened in this match (the latch). */
    latched: boolean;
}

export interface BackendDecision {
    backend: OverlayBackend;
    source: OverlayBackendSource;
}

/** Matches in one app run that may fall back before native stays off for the run. */
export const MAX_NATIVE_FALLBACKS_PER_PROCESS = 2;

export function isOverlayBackend(value: unknown): value is OverlayBackend {
    return value === 'native' || value === 'electron';
}

/** The user's explicit saved choice, or null when the saved value is only a side effect. */
export function explicitSavedBackend(saved: unknown, savedExplicit: unknown): OverlayBackend | null {
    return savedExplicit === true && isOverlayBackend(saved) ? saved : null;
}

export function resolveOverlayBackend(input: BackendInputs): BackendDecision {
    // The presenter is a Win32 exe: nothing else can run it.
    if (input.platform !== 'win32') return { backend: 'electron', source: 'platform' };
    if (input.latched) return { backend: 'electron', source: 'fallback' };
    const explicit = explicitSavedBackend(input.saved, input.savedExplicit);
    if (explicit) return { backend: explicit, source: 'explicit' };
    if (input.packaged) return { backend: input.packaged, source: 'packaged' };
    return { backend: input.isPackaged ? 'native' : 'electron', source: 'default' };
}

/**
 * The settings fields to write for the backend. Only an explicit choice is
 * written; otherwise nothing, which also clears a legacy side-effect value.
 */
export function backendSettingsFields(explicitChoice: OverlayBackend | null): Record<string, unknown> {
    return explicitChoice ? { overlayBackend: explicitChoice, overlayBackendExplicit: true } : {};
}

/**
 * Whether the fallback latch clears when a match's overlay is torn down.
 * A fallback is per match; only repeated failures in one run make it stick.
 */
export function shouldClearFallbackLatch(fallbacksThisProcess: number): boolean {
    return fallbacksThisProcess < MAX_NATIVE_FALLBACKS_PER_PROCESS;
}
