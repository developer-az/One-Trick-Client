/**
 * verify:mayhem-live-ocr-gate — public builds expose only the static pre-game
 * Mayhem guide. The legacy live screen-OCR/current-roll reader stays available
 * to the isolated legacy unit harnesses but is disabled at Electron startup:
 * no scan/poll, no live offer/owned fields in overlay payloads, no live-state
 * IPC mutations, and no overlay settings toggle. Also checks that the static
 * guide has no live state/directive/win-rate wording and that the pending Riot
 * registration caveat is present in release notes and in-app/site provenance.
 *
 * Run: npx --yes tsx scripts/verify/verify_mayhem_live_ocr_gate.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { disableMayhemLiveOcr, isMayhemLiveOcrEnabled } from '../../src/logic/mayhem/liveOcrGate';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-riot-gate-'));
process.env.ONETRICK_USER_DATA = dir;
process.env.OneDrive = dir;

const anything: unknown = new Proxy(function stub() { /* empty */ }, {
  get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator] : k === 'isDestroyed' || k === 'isCrashed' ? () => false : anything),
  apply: () => anything,
  construct: () => anything as object,
});
const electron = new Proxy({}, {
  get: (_t, k) => (k === 'app' ? { getPath: () => dir, getAppPath: () => process.cwd(), isPackaged: false, getVersion: () => 'test', on: () => undefined, whenReady: () => Promise.resolve() } : k === '__esModule' ? false : anything),
});
const loader = Module as unknown as { _load: (id: string, ...rest: unknown[]) => unknown };
const realLoad = loader._load;
loader._load = (id, ...rest) => (id === 'electron' ? electron : realLoad.call(Module, id, ...rest));

const read = (rel: string): string => fs.readFileSync(rel, 'utf8').replace(/\r\n/g, '\n');
const section = (src: string, start: string, end: string): string => {
  const from = src.indexOf(start);
  const to = from >= 0 ? src.indexOf(end, from) : -1;
  return from >= 0 && to > from ? src.slice(from, to) : '';
};

async function main(): Promise<void> {
  assert.equal(isMayhemLiveOcrEnabled(), true, 'gate default exists only for isolated legacy harnesses');
  disableMayhemLiveOcr();
  assert.equal(isMayhemLiveOcrEnabled(), false, 'main-entry disable turns the live OCR gate off');

  const monitor = await import('../../electron/game-monitor');
  const payload = monitor.buildOverlayPayload(null, null) as Record<string, unknown>;
  assert.equal(payload.mayhemOfferIds, undefined, 'disabled gate omits live offer ids');
  assert.equal(payload.mayhemOwnedIds, undefined, 'disabled gate omits live owned list');
  assert.equal(payload.mayhemAugmentWindow, false, 'disabled gate never activates the augment panel');
  assert.equal(payload.mayhemVerification, undefined, 'disabled gate omits verification state');
  assert.equal(payload.mayhemPickHint, undefined, 'disabled gate omits pick hints');
  assert.equal(payload.mayhemWaitingForDeath, undefined, 'disabled gate omits pick timing hints');
  assert.equal(payload.mayhemOcrHint, undefined, 'disabled gate omits OCR hints');
  assert.equal(monitor.mayhemOcrHintValue(), undefined, 'disabled gate returns no interactive OCR status');
  assert.deepEqual(monitor.getMayhemLiveOfferIds(), [], 'disabled gate exposes no live offer ids');

  const main = read('electron/main.ts');
  const disableAt = main.indexOf('disableMayhemLiveOcr();');
  const startAt = main.indexOf('startGameMonitor();');
  assert.ok(disableAt >= 0 && startAt > disableAt, 'main.ts disables live Mayhem OCR before the monitor starts');
  assert.equal(
    (main.match(/if \(!isMayhemLiveOcrEnabled\(\)\) return \{ success: false, error: 'Mayhem live tracking is disabled' \};/g) ?? []).length,
    5,
    'all five live offer/owned IPC handlers refuse mutations/reads'
  );
  assert.equal((main.match(/routed: 'disabled'/g) ?? []).length, 2, 'PageUp/PageDown log disabled instead of invoking live OCR');

  const monitorSrc = read('electron/game-monitor.ts');
  const payloadSrc = section(monitorSrc, 'function buildOverlayPayload(', 'function overlayFingerprint(');
  assert.ok(payloadSrc.includes('const mayhemLive = isMayhemLiveOcrEnabled();'), 'payload builder reads the gate');
  assert.ok(payloadSrc.includes('mayhemOfferIds: mayhemLive'), 'payload offer ids are gated');
  assert.ok(payloadSrc.includes('mayhemOwnedIds: mayhemLive ? getOwnedMayhemAugmentIds() : undefined'), 'payload owned list is gated');
  assert.ok(payloadSrc.includes('mayhemAugmentWindow: mayhemLive ? mayhemAugmentHudShouldShow() : false'), 'payload panel flag is gated');
  assert.ok(!payloadSrc.includes('syncMayhemPickPhase(live);\n    }') || payloadSrc.includes('isMayhemLiveOcrEnabled() && shouldSyncMayhemPickPhase'), 'live owned-augment sync is gated');
  const tickSrc = section(monitorSrc, 'async function tickMayhemOcr(): Promise<void> {', 'export function clearMayhemOffersForDashboard');
  assert.ok(tickSrc.startsWith('async function tickMayhemOcr(): Promise<void> {\n    if (!isMayhemLiveOcrEnabled()) return;'), 'automatic OCR tick returns immediately when disabled');
  const manualSrc = section(monitorSrc, 'export async function triggerManualMayhemOcrFromHotkey', 'export function getMonitorStats');
  assert.ok(manualSrc.includes("reason: 'disabled'"), 'manual hotkey scan refuses with a disabled log when gated');
  const pollSrc = section(monitorSrc, 'function syncMayhemPollForMode(', '/** File the finished matches');
  assert.ok(pollSrc.includes('if (!isMayhemLiveOcrEnabled())') && pollSrc.includes('stopMayhemPoll();'), 'mode sync stops the OCR poll when gated');

  const overlayView = read('src/app/views/OverlayView.tsx');
  assert.ok(overlayView.includes("HUD_MODULE_IDS.filter((id) => id !== 'mayhem')"), 'overlay settings does not render a live Mayhem toggle');
  assert.ok(!overlayView.includes('ARAM Mayhem (beta)') && !overlayView.includes('OCR on augment cards'), 'overlay settings copy does not advertise live OCR');

  const guide = ['views/MayhemView.tsx', 'mayhem/prep.ts', 'mayhem/ChampionGuide.tsx'].map(path => read(`src/app/${path}`)).join('\n');
  assert.doesNotMatch(guide, /rankMayhemChoices|suggestMayhemAugments|getMayhemRoll|getMayhemOwned|mayhemOfferIds|mayhemOwnedIds|localStorage/i);
  assert.doesNotMatch(guide, /win\s*-?\s*rate|\b(PICK|SKIP|OCR)\b|overlay/i);
  assert.match(guide, /Pre-game guide/);
  assert.match(guide, /Data: arammayhem\.com/);
  assert.match(guide, /limited sample/);

  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  assert.ok(pkg.scripts['verify:mayhem-live-ocr-gate'], 'package.json has the live OCR gate verifier');
  assert.ok(
    pkg.scripts['verify:release'].includes('verify:mayhem-prep && npm run verify:mayhem-live-ocr-gate'),
    'verify:release runs the static guide and live OCR gate checks'
  );

  const smoke = read('scripts/smoke-mayhem-e2e.mjs');
  assert.ok(smoke.includes('showing augment cards does not open an augment panel'), 'packaged smoke expects no live augment panel');
  assert.ok(smoke.includes('no live Mayhem OCR frame/pick log lines'), 'packaged smoke expects no live OCR/pick logs');

  const changelog = read('CHANGELOG.md');
  const unreleased = section(changelog, '## 1.8.0\n', '\n## ');
  assert.ok(unreleased.includes('prepared but not submitted'), 'release notes carry the pending-registration caveat');
  assert.ok(unreleased.includes('no augment win rates'), 'release notes describe the static pre-game guide');
  assert.ok(unreleased.includes('Live Mayhem screen reading is disabled'), 'release notes describe the live OCR gate');
  assert.ok(read('scripts/package-test-build.ps1').includes('NOT submitted'), 'manual packaging notes carry the pending-registration caveat');

  const record = read('docs/compliance/riot-developer-portal-record.md');
  assert.ok(record.includes('PREPARED — NOT SUBMITTED') && record.includes('Owner decision (2027-01-02, option b)'));
  assert.ok(record.includes('No portal registration or support ticket was submitted by this worker'));
  assert.ok(record.includes('Owner follow-up (2027-01-02)'));
  assert.ok(read('docs/compliance/riot-support-ticket.md').includes('prepared, NOT submitted'));

  const notices = read('src/components/RiotNotices.tsx');
  assert.ok(
    notices.includes('Riot Developer Portal registration') &&
      notices.includes('prepared but not submitted') &&
      notices.includes('not been reviewed or approved by Riot Games'),
    'shared provenance notice states pending registration and non-approval'
  );
  for (const file of [
    'src/app/views/ProfileView.tsx',
    'src/app/views/MayhemView.tsx',
    'website/src/pages/AboutPage.tsx',
    'website/src/components/SiteFooter.tsx',
  ]) {
    assert.ok(read(file).includes('RiotRegistrationNotice'), `${file} renders the pending-registration provenance notice`);
  }
  assert.ok(read('README.md').includes('prepared but not submitted'), 'README states the pending registration');

  console.log('verify:mayhem-live-ocr-gate ok');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
