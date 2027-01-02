export { };

declare global {
    /** Structural twin of electron/riot-api.ts RiotStatus. */
    interface RiotStatus {
        state: 'no-key' | 'no-identity' | 'ok' | 'invalid-key' | 'error';
        message: string;
        riotId: string | null;
        region: string | null;
        level: number | null;
        profileIconId: number | null;
        ranks: Array<{ queue: string; tier: string; rank: string; lp: number; games: number }>;
        recentMatchIds: string[];
        recentMatches: Array<{
            id: string;
            champion: string;
            kills: number;
            deaths: number;
            assists: number;
            win: boolean;
            queue: string;
            cs: number;
            durationMin: number;
            endedAt: number;
        }>;
        fetchedAt: number | null;
    }

    interface FrameCalibration {
        fit?: number;
        dx: number;
        dy: number;
        dw: number;
        dh: number;
    }

    interface OverlayCalibration {
        ability: FrameCalibration;
        minimap: FrameCalibration;
    }

    type HudModuleId = 'sums' | 'gank' | 'vision' | 'buy' | 'action' | 'mayhem' | 'frames';
    type HudModules = Record<HudModuleId, boolean>;

    /** Whether the last augment-screen scan was verified from card geometry. */
    type MayhemVerification = 'verified' | 'unverified';

    /** HUD skin pick (Brief I): a named skin, or auto by champion class. */
    type HudSkinChoice = 'auto' | 'gothic' | 'bloodmoon' | 'arcane' | 'ironclad' | 'warden' | 'hunter' | 'vanguard';

    interface HudSkinSettings {
        hudSkin: HudSkinChoice;
        hudSkinOrnaments: boolean;
        /** Panel surface alpha percent, clamped to 80–100. */
        hudSkinOpacity: number;
        /** Ornament size percent, clamped to 75–150. */
        hudSkinScale: number;
        hudSkinUseChampColor: boolean;
    }

    interface LcuStatus {
        state: 'searching' | 'connecting' | 'connected';
        phase: string | null;
        summonerName: string | null;
        /** Riot ID name/tag/puuid — structural twin of electron/lcu-socket.ts LcuSummary. */
        gameName?: string | null;
        tagLine?: string | null;
        puuid?: string | null;
        connectedAt: number | null;
    }

    /** LCU-backed champ-select scouting row (rank, mastery, recent form). */
    interface ScoutingPlayer {
        summonerId: number;
        championId: number;
        teamId: number;
        rankTier?: string | null;
        rankDivision?: string | null;
        masteryLevel?: number | null;
        recentWins?: number;
        recentGames?: number;
    }

    interface AppSettings {
        /** GPU compositing for One Trick's own windows. Off keeps the GPU for League. */
        gpuAcceleration: boolean;
        /** Hide the dashboard to the tray while a match runs. */
        hideDashboardInGame: boolean;
        /** Master switch for the in-game overlay. */
        overlayEnabled: boolean;
        /** Show the overlay only while Tab is held, so nothing covers League otherwise. */
        overlayHoldToShow: boolean;
        /** Keep the overlay out of screenshots, recordings and streams. */
        overlayHideFromCapture: boolean;
        /** Send runes and the item set to the client on lock-in. */
        autoImport: boolean;
        /** Also set summoner spells on lock-in. */
        autoSpells: boolean;
        /** Record the match and save a clip on a kill, death, or Great play. Off by default. */
        autoClip: boolean;
        /** Copy the match log database to OneDrive after each game. Off by default. */
        matchDbOneDrive: boolean;
    /** Dashboard appearance (theme/accent/density/radius/glass/type scale). */
    appearance: AppearanceSettings;
        /** Champions pinned on the orbit rail, in display order (max 6). */
        pinnedChampions: string[];
        /** Dashboard pixel pet (species + color). Persisted like appearance. */
        pet: PetSettings;
    }

    type AppearanceTheme = 'gothic' | 'ember' | 'azure' | 'phantom' | 'ivory';
    type AppearanceAccent = 'chrome' | 'gold' | 'blood' | 'teal' | 'royal' | 'champion';
    type AppearanceDensity = 'compact' | 'comfortable' | 'spacious';
    type AppearanceLayout = 'compact' | 'showcase';
    type OrnamentLevel = 'none' | 'light' | 'full';

    interface AppearanceSettings {
        /** Surface / type / line palette. */
        theme: AppearanceTheme;
        /** Primary ("yours") accent color. */
        accent: AppearanceAccent;
        /** Spacing rhythm. */
        density: AppearanceDensity;
        /** Corner radius for cards, inputs and menus, in px (0-24). */
        radius: number;
        /** Frosted-glass translucency + blur level for surfaces, 0-100. 0 = opaque (off). */
        glass: number;
        /** Dashboard font scale multiplier, 0.85-1.2. */
        fontScale: number;
        /** Main champion (Data Dragon id). Empty = follow your most-played champion. */
        mainChampion: string;
        /** Compact (current shell) or showcase (larger champion hero). */
        layoutPreset: AppearanceLayout;
        /** Ornament intensity, 0-100. 0 = plain chrome, 50 = default, 100 = full filigree. */
        ornament: number;
    }

    type PetSpecies = 'imp' | 'pup' | 'wyrm' | 'blob';
    type PetColor = 'teal' | 'gold' | 'blood' | 'royal' | 'chrome';

    interface PetSettings {
        /** Which creature the dashboard pet is. */
        species: PetSpecies;
        /** Body color choice. */
        color: PetColor;
    }

    interface SavedClipInfo {
        name: string;
        path: string;
        bytes: number;
        mtimeMs: number;
    }

    interface ClipperStatusInfo {
        status: 'disabled' | 'idle' | 'recording' | 'stitching' | 'error';
        detail: string;
        clipsDir: string;
        ffmpeg: 'ready' | 'missing' | 'unknown';
        clips: SavedClipInfo[];
    }

    interface MatchSummary {
        gameId: number;
        at: number;
        durationSec: number;
        queueId: number;
        championId: number;
        win: boolean;
        kills: number;
        deaths: number;
        assists: number;
        cs: number;
        role: 'Top' | 'Jungle' | 'Mid' | 'Bot' | 'Support' | null;
        enemies?: number[];
        laneOpponent?: number | null;
        allies?: number[];
        lanePartner?: number | null;
    }

    interface PlayRecapEntry {
        gameTime: number;
        kind: 'blunder' | 'brilliant' | 'enemy';
        label: string;
        detail: string;
        hint?: string;
        score?: number;
        playLabel?: 'Brilliant' | 'Great' | 'Good' | 'Mistake' | 'Blunder';
        reasons?: string[];
    }

    interface PerfProcessStat {
        type: string;
        name: string;
        cpu: number;
        memoryMb: number;
    }

    interface PerfStats {
        processes: PerfProcessStat[];
        totalCpu: number;
        totalMemoryMb: number;
        overlayWindows: number;
        /** Which engine presents the in-game overlay, and why (explicit / packaged / default / fallback / platform). */
        overlayBackend?: { backend: 'native' | 'electron'; source: string; fallbacks: number; latched: boolean };
        overlayVisible: boolean;
        gpuAcceleration: boolean;
        gpuActive: boolean;
        hotkeys: { mode: string; error: string | null };
        /** Hold-to-show is on and the key helper can see Tab. */
        overlayHold: boolean;
        /** League's display mode and screen recorders running right now. */
        environment: {
            windowMode: 'fullscreen' | 'windowed' | 'borderless' | null;
            recorders: string[];
            mpoOff: boolean | null;
            windowedGameOptimizations: boolean | null;
        };
        lcu: LcuStatus;
        inGame: boolean;
        livePollMs: number | null;
        liveReads: number;
        lastEndReason?: string | null;
    }

    interface Window {
        electronAPI?: {
            connectLCU: () => Promise<{ success: boolean; credentials?: { port: string; token: string; protocol: string }; error?: string }>;
            riotStatus?: () => Promise<RiotStatus>;
            riotSetKey?: (key: string) => Promise<{ ok: boolean; error?: string }>;
            riotClearKey?: () => Promise<void>;
            getLiveBuild?:(champion: string, role: string, mode?: 'ranked' | 'aram') => Promise<import('./logic/liveBuild').LiveBuild | null>;
            requestLCU: (method: string, endpoint: string, body?: unknown) => Promise<{ success: boolean; data?: unknown; error?: string }>;
            exportItemSet: (build: {
                starter: Array<{ id: string }>;
                core: Array<{ id: string }>;
                boots: { id: string };
                situational: Array<{ id: string }>;
                buildPath: Array<{ id: string }>;
                championKey?: number;
                title?: string;
            }) => Promise<{ success: boolean; error?: string }>;
            exportRunePage: (runePage: {
                name: string;
                primaryStyleId: number;
                subStyleId: number;
                selectedPerkIds: number[];
                current?: boolean;
            }) => Promise<{ success: boolean; error?: string }>;
            clipboardWrite: (text: string) => Promise<{ success: boolean; error?: string }>;
            markSummonerSpell: (
                role: 'Bot' | 'Support' | 'Mid',
                spellName: string,
                opts?: { clear?: boolean }
            ) => Promise<{ success: boolean; error?: string }>;
            toggleSummonerSpell: (
                role: 'Bot' | 'Support' | 'Mid',
                spellName: string
            ) => Promise<{ success: boolean; active: boolean; error?: string }>;
            onUpdate: (callback: (value: unknown) => void) => void;
            windowMinimize: () => Promise<void>;
            windowMaximize: () => Promise<void>;
            windowClose: () => Promise<void>;

            getLiveClientData: () => Promise<{ success: boolean; data?: unknown; error?: string }>;
            toggleOverlay: () => Promise<{ success: boolean; visible: boolean }>;
            setOverlayVisible: (visible: boolean) => Promise<{ success: boolean; visible: boolean }>;
            toggleOverlayClickThrough: () => Promise<{ success: boolean; clickThrough: boolean }>;
            setOverlayAlignMode: (enabled: boolean) => Promise<{ success: boolean; alignMode: boolean; clickThrough: boolean }>;
            setOverlayHudScale: (scale: number) => Promise<{ success: boolean; hudScale: number }>;
            setOverlayMapScale: (scale: number) => Promise<{ success: boolean; mapScale: number }>;
            setOverlayChromeColor: (color: string) => Promise<{ success: boolean; chromeColor: string }>;
            setOverlayTextScale: (scale: number) => Promise<{ success: boolean; overlayTextScale: number }>;
            setOverlayHudModules: (modules: Partial<HudModules>) => Promise<{ success: boolean; hudModules: HudModules }>;
            setOverlayHudLayout: (layout: unknown) => Promise<{ success: boolean; hudLayout?: unknown }>;
            setOverlayHudSkin: (skin: Partial<HudSkinSettings>) => Promise<{ success: boolean; hudSkin: HudSkinSettings }>;
            getCatalog: () => Promise<{ success: boolean; catalog?: unknown }>;
            refreshCatalog: () => Promise<{ success: boolean; catalog?: unknown }>;
            syncLeagueScales: () => Promise<{ success: boolean; hudScale: number; mapScale: number; source?: string }>;
            adjustOverlayCalibration: (target: 'ability' | 'minimap', field: keyof FrameCalibration, delta: number) => Promise<{ success: boolean; calibration: OverlayCalibration }>;
            resetOverlayCalibration: () => Promise<{ success: boolean; calibration: OverlayCalibration }>;
            getOverlayStatus: () => Promise<{
                success: boolean;
                visible: boolean;
                clickThrough: boolean;
                alignMode?: boolean;
                inGame: boolean;
                hudScale: number;
                mapScale?: number;
                chromeColor?: string;
                overlayTextScale?: number;
                hudModules?: HudModules;
                hudLayout?: unknown;
                hudSkin?: HudSkinSettings;
                calibration?: OverlayCalibration;
                gameClient?: { x: number; y: number; width: number; height: number } | null;
                displayWidth?: number;
                displayHeight?: number;
                gameWidth?: number;
                gameHeight?: number;
                version?: string;
            }>;
            onOverlayUpdate: (callback: (payload: unknown) => void) => (() => void) | void;
            onOverlayMeta: (callback: (payload: unknown) => void) => (() => void) | void;
            onOverlayVisibilityChanged: (callback: (payload: { visible: boolean }) => void) => (() => void) | void;

            getLcuStatus?: () => Promise<LcuStatus>;
            onLcuStatus?: (callback: (payload: LcuStatus) => void) => () => void;
            getChampSelect?: () => Promise<{ session: unknown | null }>;
            onChampSelect?: (callback: (session: unknown | null) => void) => () => void;
            getScouting?: () => Promise<{ success: boolean; players: ScoutingPlayer[]; error?: string }>;

            getAppSettings?: () => Promise<AppSettings>;
            getAppVersion?: () => Promise<string>;
            setAppSettings?: (patch: Partial<AppSettings>) => Promise<{ settings: AppSettings; restartRequired: boolean }>;
            relaunchApp?: () => Promise<void>;
            getPerfStats?: () => Promise<PerfStats>;
            getMatchRecap?: () => Promise<PlayRecapEntry[]>;
            getClipperStatus?: () => Promise<ClipperStatusInfo>;
            revealClip?: (target?: string) => Promise<{ success: boolean; error?: string }>;
            getMatchHistory?: () => Promise<{ success: boolean; games: MatchSummary[]; error?: string }>;
            getMayhemBundle?: () => Promise<{ success: boolean; bundle?: unknown }>;
            onMayhemBundleUpdate?: (callback: (bundle: unknown) => void) => (() => void) | void;
            refreshMayhemBundle?: () => Promise<{ success: boolean; bundle?: unknown; fromNetwork?: boolean; error?: string }>;
            getMayhemOwned?: () => Promise<{ success: boolean; owned?: string[] }>;
            getMayhemRoll?: () => Promise<{ success: boolean; roll?: string[] }>;
            setMayhemOwned?: (ids: string[]) => Promise<{ success: boolean }>;
            setMayhemRoll?: (ids: string[]) => Promise<{ success: boolean }>;
            takeMayhemAugment?: (augmentId: string) => Promise<{ success: boolean; owned?: string[] }>;
            setSummonerSpells?: (spellIds: [number, number]) => Promise<{ success: boolean; error?: string }>;
            reportOverlayContent?: (hasContent: boolean) => void;
            reportOverlayHud?: (summary: string) => void;
            reportOverlayHeartbeat?: (beat: { frames: boolean; pageVisible: boolean }) => void;
        };
    }
}
