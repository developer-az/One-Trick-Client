// presenter-probe.exe — behavioural probe for onetrick-presenter.exe.
//
// Runs the real presenter over its real pipe and checks what matters for the
// "overlay disappears mid-game, then comes back" report:
//   1. handshake and frames work (HELLO -> READY, SHOW, FRAME, BOUNDS);
//   2. PING is answered promptly while full frames flood the pipe (a late PONG
//      makes Electron kill and respawn the presenter);
//   3. after another topmost window covers the HUD (what a fullscreen game
//      does when it is activated), the presenter is back on top quickly;
//   4. HIDE hides, and a closed pipe ends the process.
//
// Build: x86_64-w64-mingw32-gcc -O2 -o presenter-probe.exe probe.c
// Run:   presenter-probe.exe <presenter.exe> <log path> [maxRecoverMs]
// Exit 0 when every check passes. Output is one "ok"/"FAIL" line per check,
// then "RESULT recoverMs=<n> pongMaxMs=<n>".
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

#define PIPE "\\\\.\\pipe\\onetrick-presenter-probe"
#define W 640
#define H 360

static int g_fail = 0;
static void check(int cond, const char *msg) {
    printf("%s %s\n", cond ? "ok" : "FAIL", msg);
    fflush(stdout);
    if (!cond) g_fail++;
}

static int writeAll(HANDLE h, const void *buf, DWORD len) {
    const BYTE *p = (const BYTE *)buf;
    while (len) {
        DWORD n = 0;
        if (!WriteFile(h, p, len, &n, NULL) || !n) return 0;
        p += n;
        len -= n;
    }
    return 1;
}

static int readAll(HANDLE h, void *buf, DWORD len) {
    BYTE *p = (BYTE *)buf;
    while (len) {
        DWORD n = 0;
        if (!ReadFile(h, p, len, &n, NULL) || !n) return 0;
        p += n;
        len -= n;
    }
    return 1;
}

static int sendMsg(HANDLE h, DWORD type, const void *payload, DWORD len) {
    DWORD hdr[2] = { type, len };
    if (!writeAll(h, hdr, sizeof(hdr))) return 0;
    return len ? writeAll(h, payload, len) : 1;
}

// Reads replies until one of `type` arrives (skipping others). 0 on pipe error.
static int waitReply(HANDLE h, DWORD type) {
    for (;;) {
        DWORD hdr[2];
        if (!readAll(h, hdr, sizeof(hdr))) return 0;
        if (hdr[1]) {
            BYTE *tmp = (BYTE *)malloc(hdr[1]);
            if (!tmp || !readAll(h, tmp, hdr[1])) { free(tmp); return 0; }
            free(tmp);
        }
        if (hdr[0] == type) return 1;
    }
}

// Is `cover` above `presenter` in the z-order?
static int coverAbove(HWND presenter, HWND cover) {
    HWND above = GetWindow(presenter, GW_HWNDPREV);
    for (int hops = 0; above && hops < 512; hops++, above = GetWindow(above, GW_HWNDPREV)) {
        if (above == cover) return 1;
    }
    return 0;
}

static LRESULT CALLBACK CoverProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    return DefWindowProcA(hwnd, msg, wp, lp);
}

static void pump(void) {
    MSG msg;
    while (PeekMessageA(&msg, NULL, 0, 0, PM_REMOVE)) {
        TranslateMessage(&msg);
        DispatchMessageA(&msg);
    }
}

// Sleep that keeps this thread's windows responsive. A probe thread that owns
// a window and stops pumping can stall another process's window calls (Wine's
// window manager syncs z-order changes with every window's thread).
static void pumpSleep(DWORD ms) {
    DWORD start = GetTickCount();
    for (;;) {
        pump();
        DWORD dt = GetTickCount() - start;
        if (dt >= ms) return;
        MsgWaitForMultipleObjects(0, NULL, FALSE, ms - dt, QS_ALLINPUT);
    }
}

// Second writer is not allowed on one pipe handle concurrently with PINGs, so
// the flood and the pings share one thread: N frames, then a PING, measured.
int main(int argc, char **argv) {
    if (argc < 3) {
        fprintf(stderr, "usage: presenter-probe <presenter.exe> <log> [maxRecoverMs]\n");
        return 2;
    }
    DWORD maxRecoverMs = argc > 3 ? (DWORD)strtoul(argv[3], NULL, 10) : 300;

    char cmd[2048];
    snprintf(cmd, sizeof(cmd), "\"%s\" --pipe %s --log \"%s\" --connect-timeout-ms 15000", argv[1], PIPE, argv[2]);
    STARTUPINFOA si;
    PROCESS_INFORMATION pi;
    memset(&si, 0, sizeof(si));
    si.cb = sizeof(si);
    memset(&pi, 0, sizeof(pi));
    if (!CreateProcessA(NULL, cmd, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) {
        printf("FAIL spawn presenter err=%lu\n", GetLastError());
        return 1;
    }

    HANDLE pipe = INVALID_HANDLE_VALUE;
    for (int i = 0; i < 200 && pipe == INVALID_HANDLE_VALUE; i++) {
        pipe = CreateFileA(PIPE, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, 0, NULL);
        if (pipe == INVALID_HANDLE_VALUE) Sleep(50);
    }
    check(pipe != INVALID_HANDLE_VALUE, "connects to the presenter pipe");
    if (pipe == INVALID_HANDLE_VALUE) { TerminateProcess(pi.hProcess, 1); return 1; }

    DWORD hello[3] = { 1, W, H };
    check(sendMsg(pipe, 1, hello, sizeof(hello)) && waitReply(pipe, 101), "HELLO is answered with READY");

    BYTE flag0 = 0, flag1 = 1;
    sendMsg(pipe, 7, &flag0, 1);  // CAPTURE off (Wine may not implement affinity)
    sendMsg(pipe, 5, &flag1, 1);  // CLICKTHROUGH on
    int32_t bounds[4] = { 0, 0, W, H };
    sendMsg(pipe, 6, bounds, sizeof(bounds));
    sendMsg(pipe, 3, NULL, 0);    // SHOW

    size_t frameBytes = (size_t)W * H * 4;
    BYTE *frame = (BYTE *)malloc(16 + frameBytes);
    DWORD *rect = (DWORD *)frame;
    rect[0] = 0; rect[1] = 0; rect[2] = W; rect[3] = H;
    for (size_t i = 0; i < frameBytes; i += 4) {
        frame[16 + i + 0] = 40; frame[16 + i + 1] = 30; frame[16 + i + 2] = 20; frame[16 + i + 3] = 200;
    }
    check(sendMsg(pipe, 2, frame, (DWORD)(16 + frameBytes)), "a full frame is accepted");

    // PONG latency while frames flood the pipe.
    DWORD pongMax = 0;
    int pongs = 0;
    for (int round = 0; round < 20; round++) {
        for (int f = 0; f < 10; f++) sendMsg(pipe, 2, frame, (DWORD)(16 + frameBytes));
        DWORD t0 = GetTickCount();
        if (!sendMsg(pipe, 8, NULL, 0) || !waitReply(pipe, 102)) break;
        DWORD dt = GetTickCount() - t0;
        if (dt > pongMax) pongMax = dt;
        pongs++;
    }
    check(pongs == 20, "every PING during a 200-frame flood gets a PONG");
    char line[160];
    snprintf(line, sizeof(line), "PONG behind 10 queued full frames arrives within 1000 ms (max %lu ms)", pongMax);
    check(pongMax < 1000, line);

    HWND presenter = NULL;
    for (int i = 0; i < 100 && !presenter; i++) {
        presenter = FindWindowA("OneTrickPresenter", NULL);
        if (!presenter) Sleep(20);
    }
    check(presenter != NULL, "presenter window exists");
    pumpSleep(200);
    check(presenter && IsWindowVisible(presenter), "SHOW makes the presenter visible");
    check(presenter && (GetWindowLongPtrA(presenter, GWL_EXSTYLE) & WS_EX_TOPMOST), "presenter is topmost");
    check(presenter && (GetWindowLongPtrA(presenter, GWL_EXSTYLE) & WS_EX_TRANSPARENT), "presenter is click-through");
    RECT pr;
    GetWindowRect(presenter, &pr);
    snprintf(line, sizeof(line), "BOUNDS/frames size the window to the surface (%ldx%ld)", pr.right - pr.left, pr.bottom - pr.top);
    check(pr.right - pr.left == W && pr.bottom - pr.top == H, line);

    // A topmost window lands above the HUD, like an activated fullscreen game.
    WNDCLASSA wc;
    memset(&wc, 0, sizeof(wc));
    wc.lpfnWndProc = CoverProc;
    wc.hInstance = GetModuleHandleA(NULL);
    wc.lpszClassName = "ProbeCover";
    RegisterClassA(&wc);
    HWND cover = CreateWindowExA(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, "ProbeCover", "cover", WS_POPUP,
        0, 0, W, H, NULL, NULL, wc.hInstance, NULL);
    ShowWindow(cover, SW_SHOWNOACTIVATE);
    DWORD worst = 0;
    int trials = 5, recovered = 0;
    for (int t = 0; t < trials; t++) {
        SetWindowPos(cover, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        pump();
        if (!coverAbove(presenter, cover)) { recovered++; continue; }
        DWORD t0 = GetTickCount();
        DWORD dt = 0;
        while (coverAbove(presenter, cover) && (dt = GetTickCount() - t0) < 3000) pumpSleep(5);
        dt = GetTickCount() - t0;
        if (!coverAbove(presenter, cover)) recovered++;
        if (dt > worst) worst = dt;
        pumpSleep(120);
    }
    snprintf(line, sizeof(line), "presenter is back above a covering topmost window every time (%d/%d)", recovered, trials);
    check(recovered == trials, line);
    snprintf(line, sizeof(line), "worst recovery %lu ms is within %lu ms", worst, maxRecoverMs);
    check(worst <= maxRecoverMs, line);

    // A window that keeps raising itself: the presenter must not spin.
    DWORD fightStart = GetTickCount();
    int raises = 0;
    while (GetTickCount() - fightStart < 2500) {
        SetWindowPos(cover, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        raises++;
        pumpSleep(10);
    }
    DWORD exitCode = 0;
    GetExitCodeProcess(pi.hProcess, &exitCode);
    check(exitCode == STILL_ACTIVE, "presenter survives a window that fights for the top");
    DestroyWindow(cover);
    pumpSleep(100);

    // PING still answered right after the fight (the pipe thread never waits
    // on the window).
    DWORD p0 = GetTickCount();
    int pong = sendMsg(pipe, 8, NULL, 0) && waitReply(pipe, 102);
    snprintf(line, sizeof(line), "PING after the fight is answered within 250 ms (%lu ms)", GetTickCount() - p0);
    check(pong && GetTickCount() - p0 < 250, line);

    sendMsg(pipe, 4, NULL, 0);    // HIDE
    DWORD h0 = GetTickCount();
    while (IsWindowVisible(presenter) && GetTickCount() - h0 < 2000) pumpSleep(5);
    snprintf(line, sizeof(line), "HIDE hides the presenter within 500 ms (%lu ms)", GetTickCount() - h0);
    check(!IsWindowVisible(presenter) && GetTickCount() - h0 < 500, line);

    CloseHandle(pipe);
    DWORD wait = WAIT_TIMEOUT;
    for (DWORD w0 = GetTickCount(); GetTickCount() - w0 < 3000;) {
        wait = MsgWaitForMultipleObjects(1, &pi.hProcess, FALSE, 50, QS_ALLINPUT);
        if (wait == WAIT_OBJECT_0) break;
        pump();
    }
    check(wait == WAIT_OBJECT_0, "presenter exits within 3 s of the pipe closing");
    if (wait != WAIT_OBJECT_0) TerminateProcess(pi.hProcess, 1);
    printf("RESULT recoverMs=%lu pongMaxMs=%lu raises=%d\n", worst, pongMax, raises);
    free(frame);
    return g_fail ? 1 : 0;
}
