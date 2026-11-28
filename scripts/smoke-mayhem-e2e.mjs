#!/usr/bin/env node
/**
 * smoke:mayhem-e2e — the whole ARAM Mayhem chain on this PC, no League needed.
 *
 *   mock Live Client (KIWI / Map12, level 1, ~5 s in)  ─┐
 *   fake "League of Legends.exe" showing an augment roll ├─> the BUILT app
 *   (fullscreen, foreground; real capture + Windows OCR) ─┘   (packaged exe)
 *
 * It reads the overlay page over CDP and checks, with no key press:
 *   M2  the augment panel shows the roll's three names within 20 s
 *       and the bottom-centre HUD skin is drawn;
 *   M3  once the cards are gone (plain frame on the fake game), the panel
 *       clears within 15 s.
 *
 * Windows only. Takes the foreground for about a minute.
 *   node scripts/smoke-mayhem-e2e.mjs [--exe release/win-unpacked/OneTrick.exe]
 * Needs openssl on PATH (the mock's TLS) and the .NET Framework csc.exe.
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
const rollImage = path.resolve(root, arg('--roll', 'test-fixtures/mayhem-ocr/labelled/positive-3-en.png'));
const plainImage = path.resolve(root, arg('--plain', 'test-fixtures/mayhem-ocr/labelled/negative-no-geometry.png'));
const CDP_PORT = 9339;

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'test-fixtures/mayhem-ocr/labelled/manifest.json'), 'utf8'));
const fixture = manifest.fixtures.find((f) => path.resolve(root, f.image) === rollImage);
const bundle = JSON.parse(fs.readFileSync(path.join(root, 'src/data/mayhem/bundle.json'), 'utf8'));
const expectedNames = (fixture?.expectedIds || []).map((id) => bundle.augments.find((a) => a.id === id)?.name).filter(Boolean);

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${msg}`);
  if (!cond) failures += 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (process.platform !== 'win32') {
  console.log('smoke:mayhem-e2e skipped (Windows only)');
  process.exit(0);
}
if (!fs.existsSync(exe)) {
  console.error(`built app not found: ${exe} (run scripts/package-test-build.ps1 -NoPublish first)`);
  process.exit(1);
}
if (expectedNames.length < 3) {
  console.error(`fixture ${rollImage} has no expected augment names in the manifest/bundle`);
  process.exit(1);
}

// ---- fake League window --------------------------------------------------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-mayhem-e2e-'));
const fakeExe = path.join(work, 'League of Legends.exe');
const control = path.join(work, 'control.txt');
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const compile = spawnSync(
  csc,
  ['/nologo', '/target:winexe', `/out:${fakeExe}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', path.join(root, 'scripts', 'smoke', 'fake-league-window.cs')],
  { encoding: 'utf8' }
);
if (compile.status !== 0) {
  console.error('could not compile the fake League window:', compile.stdout, compile.stderr);
  process.exit(1);
}

const children = [];
const cleanup = () => {
  try {
    fs.writeFileSync(control, 'exit');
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
};
process.on('exit', cleanup);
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

async function evaluate(target, expression) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  try {
    const reply = new Promise((resolve) => {
      ws.onmessage = (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id === 1) resolve(msg.result?.result?.value);
      };
    });
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    return await Promise.race([reply, sleep(5000).then(() => undefined)]);
  } finally {
    ws.close();
  }
}

const READ_HUD = `(() => {
  const text = Array.from(document.querySelectorAll('.hud-chrome-title, ol li, .hud-chrome-meta')).map((el) => (el.textContent || '').trim()).join(' | ');
  return { text, skin: !!document.querySelector('.game-hud-skin'), hud: !!document.querySelector('[data-ov-hud-root]') };
})()`;

async function waitFor(label, timeoutMs, test) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeoutMs) {
    const target = await overlayTarget();
    if (target) {
      last = await evaluate(target, READ_HUD).catch(() => null);
      if (last && test(last)) return { ms: Date.now() - started, state: last };
    }
    await sleep(500);
  }
  console.log(`  last overlay state while waiting for ${label}: ${JSON.stringify(last)}`);
  return null;
}

// ---- run ------------------------------------------------------------------
const runStartedIso = new Date().toISOString();
console.log(`app: ${exe}`);
console.log(`roll: ${path.basename(rollImage)} -> ${expectedNames.join(', ')}`);

// A roll left on disk by a process that died mid-match (the state a crash or a
// kill leaves). It must never show as the new match's panel.
const staleNames = bundle.augments
  .filter((a) => !(fixture?.expectedIds || []).includes(a.id))
  .slice(0, 3);
const stateFile = path.join(process.env.APPDATA || '', 'One Trick', 'mayhem-owned.json');
fs.mkdirSync(path.dirname(stateFile), { recursive: true });
fs.writeFileSync(stateFile, JSON.stringify({ roll: staleNames.map((a) => a.id), picksTaken: 0, owned: [] }));

const mock = spawn(process.execPath, [path.join(root, 'scripts/perf/mock-live-client.mjs'), '--mode', 'mayhem', '--start-time', '5', '--out', path.join(work, 'mock.json')], { stdio: 'ignore' });
children.push(mock);
await sleep(2500);

const app = spawn(exe, [`--remote-debugging-port=${CDP_PORT}`], { stdio: 'ignore', detached: false });
children.push(app);

const inMatch = await waitFor('the in-match HUD', 45000, (s) => s.hud);
ok(!!inMatch, `the app entered the mock Mayhem match and mounted the HUD${inMatch ? ` (${inMatch.ms} ms)` : ''}`);
if (inMatch) ok(inMatch.state.skin, 'the bottom-centre HUD skin is drawn in the live match');

// Before any roll is on screen: watch for 3 s that no augment panel appears.
let staleSeen = null;
for (let i = 0; i < 6; i++) {
  const target = await overlayTarget();
  const s = target ? await evaluate(target, READ_HUD).catch(() => null) : null;
  if (s && /Augments ·/.test(s.text)) staleSeen = s.text;
  await sleep(500);
}
ok(!staleSeen, `no augment panel before a roll is on screen (a stale roll from disk never shows)${staleSeen ? `: ${staleSeen.slice(0, 120)}` : ''}`);

fs.writeFileSync(control, '');
const fake = spawn(fakeExe, [rollImage, control, '120'], { stdio: 'ignore' });
children.push(fake);

const rolled = await waitFor('the augment panel', 20000, (s) => expectedNames.every((name) => s.text.includes(name)));
ok(!!rolled, `the augment panel names the on-screen roll with no key press${rolled ? ` (${rolled.ms} ms)` : ''}`);
if (rolled) console.log(`  panel: ${rolled.state.text.slice(0, 160)}`);

fs.writeFileSync(control, plainImage);
const cleared = await waitFor('the panel to clear', 15000, (s) => !expectedNames.some((name) => s.text.includes(name)));
ok(!!cleared, `the panel clears once the cards are gone${cleared ? ` (${cleared.ms} ms)` : ''}`);

const log = path.join(process.env.APPDATA || '', 'One Trick', 'logs', 'overlay.log');
if (fs.existsSync(log)) {
  const lines = fs.readFileSync(log, 'utf8').split(/\r?\n/).filter((l) => l >= runStartedIso);
  ok(
    lines.some((l) => /ocr-target .*exe=League of Legends .*owner=true/.test(l)),
    'the capture saw the game window as the trusted foreground (owner=true)'
  );
  ok(
    lines.some((l) => /mayhem-frame reason=cards-matched .*decision=accept/.test(l)),
    'this run read the roll from the screen (an accepted OCR frame is logged)'
  );
  ok(lines.some((l) => /mayhem-augment-pick /.test(l)), 'the pick was recorded when the cards closed');
  const tail = lines.filter((l) => /mayhem-(frame|cards|augment|scan)|ocr-target|mode-detect/.test(l)).slice(-12);
  console.log('  overlay.log (mayhem lines):');
  for (const line of tail) console.log(`    ${line.slice(0, 220)}`);
}

cleanup();
if (failures) {
  console.error(`smoke:mayhem-e2e FAILED (${failures} check(s))`);
  process.exit(1);
}
console.log('smoke:mayhem-e2e ok');
