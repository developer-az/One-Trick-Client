import type { LeagueMode } from './mode';

export const MODE_REFERENCE: Record<LeagueMode, [string, string]> = {
  KIWI: ['ARAM: Mayhem', 'Augment rounds normally occur at the start and at levels 7, 11 and 15.'],
  KIWI_JADE: ['Mayhem Classic-ish', 'Classic champion roster and a separate augment pool.'],
  CHERRY: ['Arena', 'Arena has its own augment pool.'],
  ARAM: ['ARAM', 'Single lane, including Clash and custom games. Standard ARAM has no augment draft.'],
  JADE: ['Classic Rift', 'Classic Rift uses a separate ruleset from Mayhem Classic-ish.'],
  BRAWL: ['Brawl', 'Team health falls with takedowns and minions reaching the opposing base.'],
  STRAWBERRY: ['Swarm', 'Co-op survival with weapons, passives and evolutions instead of a PvP shop.'],
  URF: ['URF / ARURF', 'Accelerated cooldowns make standard spell timers unreliable.'],
  ONEFORALL: ['One for All', 'Each team shares a champion. Duplicate champions make standard role assignments unreliable.'],
  NEXUSBLITZ: ['Nexus Blitz', 'Timed events and a shared jungle replace the usual Rift objective schedule.'],
  ULTBOOK: ['Ultimate Spellbook', 'An extra ultimate replaces a summoner spell. Standard spell pairs may differ.'],
  CLASSIC: ['Summoner’s Rift', 'Standard lanes, summoner spells and neutral objectives.'],
};

export const AUGMENT_URL = 'https://raw.communitydragon.org/latest/cdragon/augments/en_us.json';

export interface ReferenceAugment {
  id: number;
  name: string;
  rarity: string;
  summary?: string;
  playedIn: string[];
}

export function referenceAugments(data: unknown, mode: LeagueMode): ReferenceAugment[] {
  if (!data || typeof data !== 'object' || !('augments' in data) || !Array.isArray(data.augments)) return [];
  return data.augments.filter((item): item is ReferenceAugment =>
    item && Number.isInteger(item.id) && typeof item.name === 'string' && item.name.trim() &&
    typeof item.rarity === 'string' && (item.summary == null || typeof item.summary === 'string') &&
    Array.isArray(item.playedIn) && item.playedIn.includes(mode)
  ).sort((a, b) => a.name.localeCompare(b.name));
}
