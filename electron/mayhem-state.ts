import { userDataDir } from './paths';
import fs from 'fs';
import path from 'path';
import { MAYHEM_MAX_OFFERS, MAYHEM_MIN_FULL_ROLL } from '../src/logic/mayhem/offerLimits';

interface MayhemPersist {
  owned?: string[];
  roll?: string[];
  /** Augment slots consumed this match (when Live Client does not list owned augments). */
  picksTaken?: number;
}

const FILE = (): string => path.join(userDataDir(), 'mayhem-owned.json');

function read(): MayhemPersist {
  try {
    const raw = fs.readFileSync(FILE(), 'utf8');
    return JSON.parse(raw) as MayhemPersist;
  } catch {
    return {};
  }
}

function write(data: MayhemPersist): void {
  try {
    const file = FILE();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data), 'utf8');
  } catch (error) {
    console.warn('[mayhem] failed to save state:', error);
  }
}

export function getOwnedMayhemAugmentIds(): string[] {
  const owned = read().owned;
  return Array.isArray(owned) ? owned.filter((x) => typeof x === 'string') : [];
}

export function setOwnedMayhemAugmentIds(ids: string[]): void {
  const data = read();
  data.owned = ids;
  write(data);
}

export function getMayhemPicksTaken(): number {
  const n = read().picksTaken;
  return typeof n === 'number' && n >= 0 ? Math.min(4, Math.floor(n)) : 0;
}

export function setMayhemPicksTaken(count: number): void {
  const data = read();
  data.picksTaken = Math.max(0, Math.min(4, Math.floor(count)));
  write(data);
}

export function resetMayhemMatchState(): void {
  const data = read();
  data.roll = [];
  data.picksTaken = 0;
  // A finished match's owned augments must never leak into the next match: they
  // inflate the resolved pick count, which ends the augment scan early.
  data.owned = [];
  write(data);
}

export function getMayhemRollIds(): string[] {
  const roll = read().roll;
  return Array.isArray(roll) ? roll.filter((x) => typeof x === 'string') : [];
}

export function setMayhemRollIds(ids: string[]): void {
  const data = read();
  data.roll = ids;
  write(data);
}

export function mergedMayhemOfferIds(ocrIds: string[]): string[] {
  // A whole screen read is the roll: a stale persisted roll must not pad it (a
  // three-card roll after a four-card one would otherwise show a fourth, retired card).
  const fresh = [...new Set(ocrIds.filter(Boolean))];
  if (fresh.length >= MAYHEM_MIN_FULL_ROLL) return fresh.slice(0, MAYHEM_MAX_OFFERS);
  const roll = getMayhemRollIds();
  const out: string[] = [];
  for (const id of [...ocrIds, ...roll]) {
    if (id && !out.includes(id)) out.push(id);
  }
  return out.slice(0, MAYHEM_MAX_OFFERS);
}
