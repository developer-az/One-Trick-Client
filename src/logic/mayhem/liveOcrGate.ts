/**
 * Policy gate for the legacy live Mayhem screen reader.
 *
 * Public/latest builds must expose only the static pre-game guide: no live
 * screen OCR, no current-roll or owned-augment state. The Electron entry point
 * calls `disableMayhemLiveOcr()` before anything else starts; the default is
 * true only so the existing source-level OCR verifies can exercise the legacy
 * internals in isolation. Never expose a way for the renderer or IPC to turn
 * this back on.
 */
let enabled = true;

export function disableMayhemLiveOcr(): void {
    enabled = false;
}

export function isMayhemLiveOcrEnabled(): boolean {
    return enabled;
}
