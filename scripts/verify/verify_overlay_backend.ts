/**
 * The overlay engine choice (native presenter vs Electron window) must never
 * be rewritten as a side effect.
 *
 * Regression this pins (the "overlay drops ~9-10 min into ranked" report that
 * came back on every beta): settings writes saved the RUNNING backend, a saved
 * value beat the build's stamp, and every match start writes settings. One
 * presenter fallback, or one run of an unstamped build, saved "electron" for
 * good, so later betas ran the Electron overlay (the surface that vanishes
 * mid-match) and none of the native presenter fixes ran on that PC.
 *
 * Behavioural checks run the pure rules in electron/overlay-backend.ts; the
 * wiring checks read electron/overlay-window.ts (electron is not importable
 * under tsx).
 */
import fs from 'node:fs';
import {
    backendSettingsFields,
    explicitSavedBackend,
    MAX_NATIVE_FALLBACKS_PER_PROCESS,
    resolveOverlayBackend,
    shouldClearFallbackLatch,
    type BackendInputs,
} from '../../electron/overlay-backend';

let failures = 0;
function ok(cond: boolean, msg: string): void {
    if (!cond) {
        failures += 1;
        console.error('FAIL', msg);
    } else {
        console.log('ok', msg);
    }
}

const base: BackendInputs = {
    platform: 'win32',
    isPackaged: true,
    packaged: 'native',
    saved: undefined,
    savedExplicit: undefined,
    latched: false,
};
const decide = (over: Partial<BackendInputs>) => resolveOverlayBackend({ ...base, ...over });

// ---- the stamp / default ----
ok(decide({}).backend === 'native' && decide({}).source === 'packaged', 'stamped native build runs native');
ok(decide({ packaged: null }).backend === 'native' && decide({ packaged: null }).source === 'default',
    'an unstamped packaged Windows build defaults to native (the presenter ships in every Windows package)');
ok(decide({ packaged: null, isPackaged: false }).backend === 'electron', 'a dev run (unpackaged) stays on Electron');
ok(decide({ platform: 'linux' }).backend === 'electron' && decide({ platform: 'linux' }).source === 'platform',
    'non-Windows always uses Electron');
ok(decide({ packaged: 'electron' }).backend === 'electron', 'a build stamped electron runs electron');

// ---- a legacy side-effect value no longer wins ----
ok(decide({ saved: 'electron' }).backend === 'native',
    'a bare saved "electron" (written by an older build) does NOT override the native stamp');
ok(decide({ saved: 'electron', savedExplicit: 'yes' }).backend === 'native', 'only a literal true marks a choice explicit');
ok(explicitSavedBackend('electron', true) === 'electron', 'an explicit electron choice is honoured');
ok(decide({ saved: 'electron', savedExplicit: true }).source === 'explicit', 'explicit choice is reported as explicit');
ok(decide({ saved: 'native', savedExplicit: true, packaged: 'electron' }).backend === 'native',
    'an explicit native choice beats an electron stamp');
ok(explicitSavedBackend('bogus', true) === null, 'garbage saved values are ignored');

// ---- what gets written ----
ok(JSON.stringify(backendSettingsFields(null)) === '{}', 'with no explicit choice nothing about the backend is written');
ok(backendSettingsFields('electron').overlayBackend === 'electron' && backendSettingsFields('electron').overlayBackendExplicit === true,
    'an explicit choice is written with its marker');

// ---- the whole regression scenario, across three app runs ----
{
    // Run 1: native presenter fails 4x in a minute; the overlay falls back.
    const run1 = decide({ latched: true });
    ok(run1.backend === 'electron' && run1.source === 'fallback', 'run 1: a fallback switches this match to Electron');
    // The fallback rebuild writes settings (game.cfg sync). Simulate that write:
    const written = { hudScale: 20, ...backendSettingsFields(null) } as Record<string, unknown>;
    ok(!('overlayBackend' in written), 'run 1: the settings write after a fallback does not record "electron"');
    // Run 2 (next launch, or the next beta): reads that file back.
    const run2 = decide({ saved: written.overlayBackend, savedExplicit: written.overlayBackendExplicit });
    ok(run2.backend === 'native', 'run 2: the next launch is back on the native presenter');
    // A file an older beta already poisoned:
    const poisoned = { hudScale: 20, overlayBackend: 'electron' };
    const run3 = decide({ saved: poisoned.overlayBackend, savedExplicit: (poisoned as Record<string, unknown>).overlayBackendExplicit });
    ok(run3.backend === 'native', 'run 3: a settings file poisoned by an older beta is healed');
}

// ---- the latch is per match, capped per process ----
ok(shouldClearFallbackLatch(1), 'after one fallback the next match tries native again');
ok(!shouldClearFallbackLatch(MAX_NATIVE_FALLBACKS_PER_PROCESS), 'after repeated fallbacks this run stays on Electron');

// ---- wiring in overlay-window.ts ----
const src = fs.readFileSync('electron/overlay-window.ts', 'utf8').replace(/\r\n/g, '\n');
ok(!/overlayBackend:\s*backend\b/.test(src), 'writeSettingsNow never persists the running backend');
ok(src.includes('...backendSettingsFields(explicitBackendChoice)'), 'writeSettingsNow writes only the explicit choice');
ok(src.includes('resolveOverlayBackend({'), 'loadSettings resolves the backend through the pure rules');
ok(src.includes('latched: nativeFallbackLatched'), 'loadSettings feeds the per-match fallback latch');
const destroyAt = src.indexOf('export function destroyOverlay(): void {');
const destroyBody = src.slice(destroyAt, src.indexOf('\n}\n', destroyAt));
ok(destroyBody.includes('shouldClearFallbackLatch(fallbackCount)') && destroyBody.includes('nativeFallbackLatched = false'),
    'destroyOverlay (match end) clears the fallback latch while under the per-run cap');
ok(/overlayLog\('created', \{ kind: 'main', backend: 'native', source: backendSource/.test(src),
    'native surface creation logs its backend source');
ok(/overlayLog\('created', \{\n\s+kind: 'main',\n\s+backend: 'electron',\n\s+source: backendSource/.test(src),
    'Electron surface creation logs backend=electron and why');
const setAt = src.indexOf('export function setOverlayBackend');
const setBody = src.slice(setAt, src.indexOf('\n}\n', setAt));
ok(setBody.includes('explicitBackendChoice = next'), 'setOverlayBackend is the explicit-choice path');

const main = fs.readFileSync('electron/main.ts', 'utf8');
ok(main.includes('overlayBackend: getOverlayBackendInfo()'), 'perf-stats reports the overlay engine');
const perf = fs.readFileSync('src/app/views/PerformanceView.tsx', 'utf8');
ok(perf.includes("label: 'Overlay engine'"), 'the Performance view shows which overlay engine runs');

if (failures) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log('\nverify_overlay_backend: all checks passed');
