/** Live popular build (OP.GG), shared by the main process and the UI. No win rates (D1). */
export type LiveBuildRole = 'Top' | 'Jungle' | 'Mid' | 'Bot' | 'Support';
export type LiveBuildMode = 'ranked' | 'aram';

export interface LiveItemSet {
    ids: number[];
    names: string[];
    pickRate: number | null;
    games: number | null;
}

export interface LiveBuild {
    source: 'OP.GG';
    patch: string;
    champion: string;
    role: LiveBuildRole;
    mode: LiveBuildMode;
    fetchedAt: number;
    core: LiveItemSet | null;
    boots: LiveItemSet | null;
    starter: LiveItemSet | null;
    runes: { primary: string; keystones: string[]; secondary: string; secondaryRunes: string[]; pickRate: number | null } | null;
    skillOrder: string[];
}

/** What to ask OP.GG for in a live match: Data Dragon id, lane, ranked or ARAM. */
export function liveBuildRequestFor(player: {
    championName?: string;
    rawChampionName?: string;
    position?: string;
    aram: boolean;
}): { champion: string; role: LiveBuildRole; mode: LiveBuildMode } | null {
    // rawChampionName carries the Data Dragon id ("..._displayname_MonkeyKing"),
    // which OP.GG needs; the display name ("Wukong", "Kai'Sa") is the fallback.
    const raw = /displayname_([A-Za-z]+)$/.exec(player.rawChampionName || '')?.[1];
    const champion = raw || (player.championName || '').replace(/[^A-Za-z]/g, '');
    if (!champion) return null;
    if (player.aram) return { champion, role: 'Mid', mode: 'aram' }; // OP.GG ignores the lane for ARAM
    const lanes: Record<string, LiveBuildRole> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Support' };
    const role = lanes[(player.position || '').toUpperCase()];
    return role ? { champion, role, mode: 'ranked' } : null;
}

type BuildItem = { id: string; name: string; icon: string; reason?: string };

/**
 * The live match's build with OP.GG's popular items for this champion, patch
 * and mode in place of the catalog's tag-scored guesses. Items the set does not
 * cover keep the base values; situational picks stay, minus duplicates.
 */
export function applyLiveBuild<B extends { starter: BuildItem[]; core: BuildItem[]; situational: BuildItem[]; boots: BuildItem; buildPath: BuildItem[] }>(
    base: B,
    live: LiveBuild
): B {
    const why = `OP.GG popular ${live.mode === 'aram' ? 'ARAM' : 'ranked'} build, patch ${live.patch}`;
    const toItems = (set: LiveItemSet | null): BuildItem[] =>
        (set?.ids || []).map((id, i) => {
            const name = set?.names[i] || `Item ${id}`;
            return { id: String(id), name, icon: name.replace(/[^a-zA-Z0-9]+/g, '_'), reason: why };
        });
    const core = toItems(live.core);
    const starter = toItems(live.starter);
    const boots = toItems(live.boots)[0];
    if (!core.length) return base;
    const next = {
        ...base,
        core,
        starter: starter.length ? starter : base.starter,
        boots: boots ?? base.boots,
    };
    const taken = new Set([...next.core, next.boots].map((item) => item.id));
    next.situational = base.situational.filter((item) => !taken.has(item.id));
    next.buildPath = [...next.starter, next.boots, ...next.core];
    return next;
}
