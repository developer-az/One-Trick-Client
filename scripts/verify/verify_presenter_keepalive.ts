/**
 * The native presenter must keep its layered window alive for a whole match:
 * DWM can drop a layered window's surface without a message (display mode change,
 * GPU reset, leaving exclusive fullscreen), and a static HUD sends no frames, so the
 * last bitmap is re-presented on a timer; a hidden or demoted window is restored; and
 * "D3D fullscreen" (quns==3) never stops the z-order guard. Source-level guards, since
 * the behaviour needs Windows; scripts/verify-presenter-wine.mjs exercises the build.
 */
import fs from 'fs';

let failures = 0;
const ok = (cond: boolean, name: string): void => {
  console.log(`${cond ? 'ok' : 'FAIL'} ${name}`);
  if (!cond) failures += 1;
};

const c = fs.readFileSync('native/presenter/presenter.c', 'utf8').replace(/\r\n/g, '\n');
const repaint = Number((c.match(/#define REPAINT_EVERY_TICKS \(([\d]+) \/ ZGUARD_MS\)/) || [])[1]);
ok(repaint > 0 && repaint <= 5000, `a shown window is re-presented at least every 5 s (REPAINT=${repaint} ms)`);
const timer = c.slice(c.indexOf('case WM_TIMER:'), c.indexOf('default:', c.indexOf('case WM_TIMER:')));
ok(/g_shown && \+\+g_repaintTicks >= REPAINT_EVERY_TICKS[\s\S]*present\(\)/.test(timer), 'the timer re-presents the last bitmap while shown');
ok(/case WM_DISPLAYCHANGE:[\s\S]*?present\(\)/.test(c), 'a display change repaints at once');
const zg = c.slice(c.indexOf('static int zGuard'), c.indexOf('static LRESULT CALLBACK WndProc'));
ok(/foregroundChanged\) present\(\)/.test(zg), 'a foreground change repaints at once');
ok(/!IsWindowVisible\(hwnd\)[\s\S]*SW_SHOWNOACTIVATE/.test(zg), 'a window something hid is shown again');
ok(!/== 3\) return/.test(zg), 'D3D fullscreen (quns==3) never stops the z-order guard');
ok(/FIGHT_LIFTS/.test(zg), 'a z-order fight is still rate limited');
ok(!c.includes('SetWinEventHook') && !c.includes('SetWindowsHookEx'), 'still no hooks (PLAN.md)');

if (failures) {
  console.error(`verify:presenter-keepalive FAILED (${failures})`);
  process.exit(1);
}
console.log('verify:presenter-keepalive ok');
