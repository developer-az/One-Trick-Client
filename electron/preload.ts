import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
    connectLCU: () => ipcRenderer.invoke('lcu-connect'),
    riotStatus: () => ipcRenderer.invoke('riot-status'),
    riotSetKey: (key: string) => ipcRenderer.invoke('riot-set-key', key),
    riotClearKey: () => ipcRenderer.invoke('riot-clear-key'),
    getLiveBuild:(champion: string, role: string, mode?: string) => ipcRenderer.invoke('live-build-get', champion, role, mode),
    requestLCU: (method: string, endpoint: string, body?: unknown) => ipcRenderer.invoke('lcu-request', method, endpoint, body),
    onUpdate: (callback: (value: unknown) => void) => ipcRenderer.on('main-process-message', (_event, value) => callback(value)),
    exportItemSet: (build: {
        starter: Array<{ id: string }>;
        core: Array<{ id: string }>;
        boots: { id: string };
        situational: Array<{ id: string }>;
        buildPath: Array<{ id: string }>;
        championKey?: number;
        title?: string;
    }) => ipcRenderer.invoke('lcu-export-item-set', build),
    exportRunePage: (runePage: {
        name: string;
        primaryStyleId: number;
        subStyleId: number;
        selectedPerkIds: number[];
        current?: boolean;
    }) => ipcRenderer.invoke('lcu-export-rune-page', runePage),
    clipboardWrite: (text: string) => ipcRenderer.invoke('clipboard-write', text),
    markSummonerSpell: (role: string, spellName: string, opts?: { clear?: boolean }) =>
        ipcRenderer.invoke('summoner-mark', role, spellName, opts),
    toggleSummonerSpell: (role: string, spellName: string) =>
        ipcRenderer.invoke('summoner-toggle', role, spellName),
    windowMinimize: () => ipcRenderer.invoke('window-minimize'),
    windowMaximize: () => ipcRenderer.invoke('window-maximize'),
    windowClose: () => ipcRenderer.invoke('window-close'),

    // Live Client + Overlay
    getLiveClientData: () => ipcRenderer.invoke('live-client-data'),
    toggleOverlay: () => ipcRenderer.invoke('overlay-toggle'),
    setOverlayVisible: (visible: boolean) => ipcRenderer.invoke('overlay-set-visible', visible),
    toggleOverlayClickThrough: () => ipcRenderer.invoke('overlay-toggle-clickthrough'),
    setOverlayAlignMode: (enabled: boolean) => ipcRenderer.invoke('overlay-set-align-mode', enabled),
    setOverlayHudScale: (scale: number) => ipcRenderer.invoke('overlay-set-hud-scale', scale),
    setOverlayMapScale: (scale: number) => ipcRenderer.invoke('overlay-set-map-scale', scale),
    setOverlayChromeColor: (color: string) => ipcRenderer.invoke('overlay-set-chrome-color', color),
    setOverlayTextScale: (scale: number) => ipcRenderer.invoke('overlay-set-text-scale', scale),
    setOverlayHudModules: (modules: unknown) => ipcRenderer.invoke('overlay-set-hud-modules', modules),
    setOverlayHudLayout: (layout: unknown) => ipcRenderer.invoke('overlay-set-hud-layout', layout),
    setOverlayHudSkin: (skin: unknown) => ipcRenderer.invoke('overlay-set-hud-skin', skin),
    getCatalog: () => ipcRenderer.invoke('catalog-get'),
    refreshCatalog: () => ipcRenderer.invoke('catalog-refresh'),
    syncLeagueScales: () => ipcRenderer.invoke('overlay-sync-league-scales'),
    adjustOverlayCalibration: (target: 'ability' | 'minimap', field: 'dx' | 'dy' | 'dw' | 'dh' | 'fit', delta: number) =>
        ipcRenderer.invoke('overlay-adjust-calibration', target, field, delta),
    resetOverlayCalibration: () => ipcRenderer.invoke('overlay-reset-calibration'),
    getOverlayStatus: () => ipcRenderer.invoke('overlay-get-status'),
    onOverlayUpdate: (callback: (payload: unknown) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
        ipcRenderer.on('overlay-update', listener);
        return () => ipcRenderer.removeListener('overlay-update', listener);
    },
    onOverlayMeta: (callback: (payload: unknown) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
        ipcRenderer.on('overlay-meta', listener);
        return () => ipcRenderer.removeListener('overlay-meta', listener);
    },
    onOverlayVisibilityChanged: (callback: (payload: { visible: boolean }) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, payload: { visible: boolean }) => callback(payload);
        ipcRenderer.on('overlay-visibility-changed', listener);
        return () => ipcRenderer.removeListener('overlay-visibility-changed', listener);
    },

    // League client (push-based)
    getLcuStatus: () => ipcRenderer.invoke('lcu-status'),
    onLcuStatus: (callback: (payload: unknown) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
        ipcRenderer.on('lcu-status', listener);
        return () => ipcRenderer.removeListener('lcu-status', listener);
    },
    getChampSelect: () => ipcRenderer.invoke('champ-select-get'),
    getScouting: () => ipcRenderer.invoke('scouting-get'),
    onChampSelect: (callback: (session: unknown) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, session: unknown) => callback(session);
        ipcRenderer.on('champ-select', listener);
        return () => ipcRenderer.removeListener('champ-select', listener);
    },

    // App settings + diagnostics
    getAppSettings: () => ipcRenderer.invoke('app-settings-get'),
    getAppVersion: () => ipcRenderer.invoke('app-get-version'),
    setAppSettings: (patch: unknown) => ipcRenderer.invoke('app-settings-set', patch),
    getMatchHistory: () => ipcRenderer.invoke('match-history-get'),
    getMayhemBundle: () => ipcRenderer.invoke('mayhem-get'),
    onMayhemBundleUpdate: (callback: (bundle: unknown) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, bundle: unknown) => callback(bundle);
        ipcRenderer.on('mayhem-bundle-updated', listener);
        return () => ipcRenderer.removeListener('mayhem-bundle-updated', listener);
    },
    refreshMayhemBundle: () => ipcRenderer.invoke('mayhem-refresh'),
    getMayhemOwned: () => ipcRenderer.invoke('mayhem-get-owned'),
    getMayhemRoll: () => ipcRenderer.invoke('mayhem-get-roll'),
    setMayhemOwned: (ids: string[]) => ipcRenderer.invoke('mayhem-set-owned', ids),
    setMayhemRoll: (ids: string[]) => ipcRenderer.invoke('mayhem-set-roll', ids),
    takeMayhemAugment: (augmentId: string) => ipcRenderer.invoke('mayhem-take-augment', augmentId),
    setSummonerSpells: (spellIds: [number, number]) => ipcRenderer.invoke('lcu-set-summoner-spells', spellIds),
    relaunchApp: () => ipcRenderer.invoke('app-relaunch'),
    getPerfStats: () => ipcRenderer.invoke('perf-stats'),
    getMatchRecap: () => ipcRenderer.invoke('match-recap-get'),
    getClipperStatus: () => ipcRenderer.invoke('clipper-status'),
    revealClip: (target?: string) => ipcRenderer.invoke('clip-reveal', target),
    reportOverlayContent: (hasContent: boolean) => ipcRenderer.send('overlay-slot-content', !!hasContent),
    reportOverlayHud: (summary: string) => ipcRenderer.send('overlay-hud-report', String(summary ?? '').slice(0, 300)),
    reportOverlayHeartbeat: (beat: { frames: boolean; pageVisible: boolean }) =>
        ipcRenderer.send('overlay-heartbeat', { frames: !!beat?.frames, pageVisible: !!beat?.pageVisible }),
});
