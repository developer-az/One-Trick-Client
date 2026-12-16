// Builds presenter.c + probe.c with MinGW and runs the probe under wine+xvfb.
// Skips cleanly (exit 0, "SKIP") when wine, xvfb-run or the compiler is absent
// or when run on Windows (the probe then runs natively via verify:presenter-live).
// Prints the probe's own RESULT line (recoverMs, pongMaxMs).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => spawnSync('which', [cmd], { stdio: 'ignore' }).status === 0;
const skip = (why) => {
  console.log(`SKIP presenter wine probe: ${why}`);
  process.exit(0);
};
if (process.platform === 'win32') skip('native Windows (use verify:presenter-live)');
for (const tool of ['wine', 'xvfb-run', 'x86_64-w64-mingw32-gcc']) {
  if (!have(tool)) skip(`${tool} not installed`);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'onetrick-presenter-wine-'));
const presenter = path.join(work, 'onetrick-presenter.exe');
const probe = path.join(work, 'presenter-probe.exe');
const log = path.join(work, 'presenter.log');
const cc = 'x86_64-w64-mingw32-gcc';
try {
  // Same flags as scripts/build-presenter.mjs.
  execFileSync(cc, ['-O2', '-s', '-mwindows', '-Wall', '-Wextra', '-o', presenter, path.join(root, 'native/presenter/presenter.c')], { stdio: 'inherit' });
  execFileSync(cc, ['-O2', '-o', probe, path.join(root, 'native/presenter/probe.c')], { stdio: 'inherit' });
} catch (error) {
  console.error('FAIL build', String(error));
  process.exit(1);
}
const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-presenter-'));
const xdg = fs.mkdtempSync(path.join(os.tmpdir(), 'xdg-'));
fs.chmodSync(xdg, 0o700);
const maxRecover = process.env.PRESENTER_MAX_RECOVER_MS || '300';
const result = spawnSync('xvfb-run', ['-a', 'wine', probe, presenter, log, maxRecover], {
  env: { ...process.env, XDG_RUNTIME_DIR: xdg, WINEPREFIX: prefix, WINEDEBUG: '-all' },
  encoding: 'utf8',
  timeout: 240_000,
});
process.stdout.write(result.stdout || '');
if (result.stderr) process.stderr.write(result.stderr);
if (fs.existsSync(log)) console.log('--- presenter log (tail) ---\n' + fs.readFileSync(log, 'utf8').split('\n').slice(-12).join('\n'));
const line = (result.stdout || '').split('\n').find((l) => l.startsWith('RESULT'));
console.log(line ? line : 'no RESULT line');
fs.rmSync(prefix, { recursive: true, force: true });
process.exit(result.status === 0 ? 0 : 1);
