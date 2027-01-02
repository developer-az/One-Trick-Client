#!/usr/bin/env node
/**
 * smoke:e2e — the BUILT app in a ranked and an ARAM Mayhem match, no League
 * needed, with Windows screenshots as evidence.
 *
 *   mock Live Client (CLASSIC/Map11 or KIWI/Map12) ─┐
 *   stand-in "League of Legends.exe" (fullscreen,    ├─> packaged OneTrick.exe
 *   foreground; real capture + Windows OCR)         ─┘   overlay read over CDP
 *
 * Every check below pins a failure that shipped before (docs/ai/HANDOFF.md):
 *   ranked  R1 bottom-centre HUD skin + minimap frame drawn in a live match
 *           (never drawn before 1.8.0-beta.1), summoner rail drawn with it
 *   mayhem  G1 no stale/live augment panel appears in a public Mayhem build
 *           G2 an on-screen augment roll is not captured or named (live OCR
 *              and current-roll ranking are gated off in public builds)
 *           G3 no live Mayhem OCR/pick log lines are written
 *
 * Windows only; takes the foreground for ~2 minutes and keeps the display on.
 *   node scripts/smoke-mayhem-e2e.mjs [--exe release/win-unpacked/OneTrick.exe]
 *        [--shots docs/ai/screenshots/e2e] [--only ranked|mayhem]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
};
const exe = path.resolve(root, arg('--exe', 'release/win-unpacked/OneTrick.exe'));
const shots = path.resolve(root, arg('--shots', 'docs/ai/screenshots/e2e'));
const only = arg('--only', '');
// The real card layout (title, tag, description). A title-only roll passed while every real one failed.
const rollImage = path.resolve(root, 'test-fixtures/mayhem-ocr/real-layout-roll.png');
const plainImage = path.resolve(root, 'test-fixtures/mayhem-ocr/labelled/negative-no-geometry.png');
const CDP_PORT = 9339;
const userData = path.join(process.env.APPDATA || '', 'One Trick');

const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/data/mayhem/bundle.json'), 'utf8'));
const expectedIds = ['soul_eater', 'pursuit_of_haste', 'transmute_prismatic'];
const expectedNames = expectedIds.map((id) => bundle.augments.find((a) => a.id === id)?.name).filter(Boolean);

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (process.platform !== 'win32') {
  console.log('smoke:e2e skipped (Windows only)');
  process.exit(0);
}
if (!fs.existsSync(exe)) {
  console.error(`built app not found: ${exe} (run scripts/package-test-build.ps1 -NoPublish first)`);
  process.exit(1);
}
if (expectedNames.length < 3) {
  console.error('the roll fixture has no expected augment names in the manifest/bundle');
  process.exit(1);
}

// ---- Windows helpers -------------------------------------------------------
const ps = (script) =>
  spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8' });

/**
 * Evidence screenshot. Windows never captures the overlay itself: it is always
 * excluded from capture (WDA_EXCLUDEFROMCAPTURE) so the augment reader can never
 * OCR its own panel (verify_mayhem_self_capture pins that). So each shot is the
 * Windows GDI capture of the screen (`<name>.windows.png`, what the OCR sees)
 * with the overlay page's own rendered frame from CDP drawn on top
 * (`<name>.png`, what the player sees). Returns the Windows capture's mean luma.
 */
async function screenshot(name) {
  fs.mkdirSync(shots, { recursive: true });
  const windowsOut = path.join(shots, `${name}.windows.png`);
  const luma = captureWindows(windowsOut);
  const target = await overlayTarget();
  const frame = target ? await cdp(target, 'Page.captureScreenshot', { format: 'png' }) : null;
  const out = path.join(shots, `${name}.png`);
  if (frame?.data) {
    const overlayPng = path.join(work, `${name}.overlay.png`);
    fs.writeFileSync(overlayPng, Buffer.from(frame.data, 'base64'));
    ps(`Add-Type -AssemblyName System.Drawing
$g0=[System.Drawing.Image]::FromFile('${windowsOut.replace(/'/g, "''")}'); $o=[System.Drawing.Image]::FromFile('${overlayPng.replace(/'/g, "''")}')
$b=New-Object System.Drawing.Bitmap $g0.Width,$g0.Height; $g=[System.Drawing.Graphics]::FromImage($b)
$g.DrawImage($g0,0,0,$g0.Width,$g0.Height); $g.DrawImage($o,0,0,$g0.Width,$g0.Height)
$b.Save('${out.replace(/'/g, "''")}'); $g0.Dispose(); $o.Dispose()`);
  } else {
    fs.copyFileSync(windowsOut, out);
  }
  console.log(`  screenshot ${path.relative(root, out)}`);
  return luma;
}

function captureWindows(out) {
  const r = ps(`Add-Type -AssemblyName System.Drawing, System.Windows.Forms
$s=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$b=New-Object System.Drawing.Bitmap $s.Width,$s.Height
$g=[System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($s.X,$s.Y,0,0,$b.Size)
$sum=0; $n=0; for($x=0;$x -lt $s.Width;$x+=37){for($y=0;$y -lt $s.Height;$y+=37){$c=$b.GetPixel($x,$y);$sum+=($c.R+$c.G+$c.B)/3;$n++}}
$b.Save('${out.replace(/'/g, "''")}'); [int]($sum/$n)`);
  return Number(String(r.stdout).trim()) || 0;
}

/** Put the cursor at a fraction of the primary screen (the card the player "clicks"). */
function setCursor(fx, fy) {
  ps(`Add-Type -AssemblyName System.Windows.Forms
$s=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point ([int]($s.Width*${fx})), ([int]($s.Height*${fy}))`);
}

// ---- stand-in League window -----------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-e2e-'));
const fakeExe = path.join(work, 'League of Legends.exe');
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const compile = spawnSync(
  csc,
  ['/nologo', '/target:winexe', `/out:${fakeExe}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', path.join(root, 'scripts', 'smoke', 'fake-league-window.cs')],
  { encoding: 'utf8' }
);
if (compile.status !== 0) {
  console.error('could not compile the stand-in League window:', compile.stdout, compile.stderr);
  process.exit(1);
}

// The run seeds this file; put the user's own copy back afterwards.
const ownedFile = path.join(userData, 'mayhem-owned.json');
const ownedBackup = fs.existsSync(ownedFile) ? fs.readFileSync(ownedFile) : null;
fs.mkdirSync(userData, { recursive: true });

let children = [];
let control = '';
function stopAll() {
  try {
    if (control) fs.writeFileSync(control, 'exit');
  } catch {
    /* ignore */
  }
  for (const child of children) {
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
  }
  children = [];
}
process.on('exit', () => {
  stopAll();
  if (ownedBackup) fs.writeFileSync(ownedFile, ownedBackup);
  else fs.rmSync(ownedFile, { force: true });
});
process.on('SIGINT', () => process.exit(130));

// ---- CDP ------------------------------------------------------------------
async function overlayTarget() {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    return list.find((t) => t.type === 'page' && /overlay\.html/.test(t.url)) || null;
  } catch {
    return null;
  }
}

async function cdp(target, method, params = {}) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  try {
    const reply = new Promise((resolve) => {
      ws.onmessage = (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id === 1) resolve(msg.result);
      };
    });
    ws.send(JSON.stringify({ id: 1, method, params }));
    return await Promise.race([reply, sleep(8000).then(() => undefined)]);
  } finally {
    ws.close();
  }
}

const evaluate = async (target, expression) =>
  (await cdp(target, 'Runtime.evaluate', { expression, returnByValue: true }))?.result?.value;

const READ_HUD = `(() => {
  const text = Array.from(document.querySelectorAll('.hud-chrome-title, ol li, .hud-chrome-meta, .hud-rail-label-text')).map((el) => (el.textContent || '').trim()).join(' | ');
  return {
    text,
    hud: !!document.querySelector('[data-ov-hud-root]'),
    skin: !!document.querySelector('.game-hud-skin'),
    map: !!document.querySelector('.chrome-frame-map'),
    sums: !!document.querySelector('[data-hud-rail="sums"]'),
    panel: /Augments ·/.test(text),
    // Item ids on the items rail, in marker order.
    items: Array.from(document.querySelectorAll('[data-ov-hud-root] img'))
      .map((img) => ((img.getAttribute('src') || '').split('/item/')[1] || '').split('.')[0])
      .filter(Boolean),
    panelCoversItems: (() => {
      const title = Array.from(document.querySelectorAll('.hud-chrome-title'))
        .find((el) => /Augments ·/.test(el.textContent || ''));
      if (!title) return { covers: null, why: 'no augment panel' };
      // The deepest element whose text is the "Items ..." line (it is split over text nodes).
      const starts = (el) => /^Items /.test((el.textContent || '').trim());
      const line = Array.from(document.querySelectorAll('[data-ov-hud-root] *'))
        .filter((el) => starts(el) && !Array.from(el.children).some(starts))
        .pop();
      if (!line) return { covers: null, why: 'no items line' };
      // The augment panel's own box: its outermost ancestor that is not also the
      // items rail's container (the rail may be stacked in the same column).
      let panel = title;
      while (panel.parentElement && !panel.parentElement.contains(line) && panel.parentElement.closest('[data-ov-hud-root]')) {
        panel = panel.parentElement;
      }
      const p = panel.getBoundingClientRect();
      const r = line.getBoundingClientRect();
      const box = (b) => [b.left, b.top, b.right, b.bottom].map(Math.round).join(',');
      return { covers: !(r.top >= p.bottom || r.bottom <= p.top || r.left >= p.right || r.right <= p.left), panel: box(p), items: box(r) };
    })(),
  };
})()`;

async function readHud() {
  const target = await overlayTarget();
  return target ? evaluate(target, READ_HUD).catch(() => null) : null;
}

async function waitFor(label, timeoutMs, test) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    last = await readHud();
    if (last && test(last)) return { ms: Date.now() - started, state: last };
    await sleep(400);
  }
  console.log(`  last overlay state while waiting for ${label}: ${JSON.stringify(last)}`);
  return null;
}

function logSince(iso) {
  const log = path.join(userData, 'logs', 'overlay.log');
  if (!fs.existsSync(log)) return [];
  return fs.readFileSync(log, 'utf8').split(/\r?\n/).filter((l) => l >= iso);
}

/**
 * The items rail shows OP.GG's popular build for this champion and mode
 * (real network call; disk-cached per patch). The log line names the core ids.
 */
async function checkOpggRail(since, key) {
  let line = null;
  for (let i = 0; i < 40 && !line; i++) {
    line = logSince(since).find((l) => l.includes(`live-build key=${key}`)) || null;
    if (!line) await sleep(500);
  }
  ok(!!line && line.includes('source=OP.GG '), `OP.GG build fetched for ${key}${line ? `: ${line.slice(25, 160)}` : ''}`);
  const core = (((line || '').split('core=')[1] || '').split(' ')[0] || '').split(',').filter(Boolean);
  const rail = await waitFor('the OP.GG items on the rail', 10000, (s) => s.items.some((id) => core.includes(id)));
  ok(!!rail, `the items rail shows OP.GG core items (core ${core.join(',')} / rail ${rail?.state.items.join(',') ?? '-'})`);
}

/** Start mock + app + stand-in game; resolves once the in-match HUD is mounted. */
async function startMatch(mode, image, extraMockArgs = []) {
  control = path.join(work, `control-${mode}.txt`);
  fs.writeFileSync(control, '');
  children.push(
    spawn(process.execPath, [path.join(root, 'scripts/perf/mock-live-client.mjs'), '--mode', mode, ...extraMockArgs, '--out', path.join(work, `mock-${mode}.json`)], { stdio: 'ignore' })
  );
  // The stand-in game is up (foreground, display kept on) before the app starts.
  children.push(spawn(fakeExe, [image, control, '240'], { stdio: 'ignore' }));
  await sleep(2500);
  children.push(spawn(exe, [`--remote-debugging-port=${CDP_PORT}`], { stdio: 'ignore' }));
  return waitFor('the in-match HUD', 45000, (s) => s.hud);
}

// ---- ranked ---------------------------------------------------------------
async function ranked() {
  console.log('--- ranked match ---');
  const since = new Date().toISOString();
  // A champion without an authored doctrine, so the rail must be OP.GG's ranked build.
  const inMatch = await startMatch('classic', plainImage, ['--champion', 'Ezreal', '--position', 'BOTTOM']);
  ok(!!inMatch, `the app entered the mock ranked match and mounted the HUD${inMatch ? ` (${inMatch.ms} ms)` : ''}`);
  const full = await waitFor('the ranked HUD', 15000, (s) => s.skin && s.sums);
  ok(!!full?.state.skin, 'R1: the bottom-centre HUD skin is drawn in a live ranked match');
  ok(!!full?.state.map, 'R1: the minimap frame is drawn');
  ok(!!full?.state.sums, 'the summoner rail is drawn next to it');
  await checkOpggRail(since, 'Ezreal|Bot|ranked');
  await sleep(1500);
  const luma = await screenshot('1-ranked-hud');
  ok(luma > 3, `the ranked screenshot is not black (mean luma ${luma})`);
  stopAll();
  await sleep(3000);
}

// ---- mayhem ---------------------------------------------------------------
async function mayhem() {
  console.log('--- ARAM Mayhem match (static pre-game guide only; live OCR gated off) ---');
  // A stale roll file from older builds must not reviving a live augment panel.
  const stale = bundle.augments.filter((a) => !expectedIds.includes(a.id)).slice(0, 3);
  fs.writeFileSync(path.join(userData, 'mayhem-owned.json'), JSON.stringify({ roll: stale.map((a) => a.id), picksTaken: 0, owned: [] }));
  const since = new Date().toISOString();

  const inMatch = await startMatch('mayhem', plainImage, ['--start-time', '5']);
  ok(!!inMatch, `the app entered the mock Mayhem match and mounted the HUD${inMatch ? ` (${inMatch.ms} ms)` : ''}`);
  ok(!!inMatch?.state.skin, 'R1: the bottom-centre HUD skin is drawn in Mayhem too');

  let livePanelSeen = null;
  for (let i = 0; i < 8; i++) {
    const s = await readHud();
    if (s?.panel || /Augments ·|Could not verify|Cannot verify/i.test(s?.text || '')) livePanelSeen = s.text;
    await sleep(400);
  }
  ok(!livePanelSeen, `G1: no stale/live augment panel in a public Mayhem build${livePanelSeen ? ` (saw: ${livePanelSeen.slice(0, 100)})` : ''}`);
  await screenshot('2-mayhem-before-roll');

  // Put a readable three-card roll on screen. The gated public build must not
  // capture it, not name its cards and not log an OCR frame or a pick.
  fs.writeFileSync(control, rollImage);
  await sleep(9000);
  const afterRoll = await readHud();
  ok(!!afterRoll && !afterRoll.panel, 'G2: showing augment cards does not open an augment panel');
  ok(!!afterRoll && !expectedNames.some((name) => afterRoll.text.includes(name)), 'G2: the on-screen augment names are not read into the HUD');
  await screenshot('3-mayhem-roll-static-only');

  const lines = logSince(since);
  const ocrLines = lines.filter((l) => /ocr-target|mayhem-frame|mayhem-augment-pick|mayhem-cards-gone|ocr-poll-error/.test(l));
  ok(ocrLines.length === 0, `G3: no live Mayhem OCR frame/pick log lines (${ocrLines.length} found)`);
  await checkOpggRail(since, 'Pyke|Mid|aram');
  stopAll();
}

console.log(`app: ${exe}`);
fs.mkdirSync(shots, { recursive: true });
const probe = captureWindows(path.join(shots, '0-display-check.png'));
if (probe <= 3) {
  console.error('the display is off or locked: every capture is black, so this smoke cannot run. Wake the screen and retry.');
  process.exit(1);
}
if (only !== 'mayhem') await ranked();
if (only !== 'ranked') await mayhem();
fs.rmSync(path.join(shots, '0-display-check.png'), { force: true });

if (failures) {
  console.error(`smoke:e2e FAILED (${failures} check(s))`);
  process.exit(1);
}
console.log('smoke:e2e ok');
