import React from 'react';
import { isUnknownMayhemAugmentId } from '../logic/mayhem/match';
import type { RankedMayhemChoice } from '../logic/mayhem/types';

/*
 * In-game augment panel.
 *
 * Design rule: the decision is one number ("Pick 2"), the reason is <= 6
 * words, and the three cards read top-to-bottom in rank order (1 best).
 * NOTE: rank is the app's score order, not the on-screen left-to-right card
 * order — the panel says "Pick n" meaning the nth row here.
 */

const RARITY_COLOR: Record<string, string> = {
  prismatic: 'var(--ov-teal)',
  gold: 'var(--ov-amber)',
  silver: 'var(--ov-text-2)',
};

/** Keep the HUD headline short: ranks explain, they don't narrate. */
function shortenReason(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 48) return cleaned;
  const cut = cleaned.slice(0, 48);
  const space = cut.lastIndexOf(' ');
  return `${space > 18 ? cut.slice(0, space) : cut}…`;
}

/** Idle prompt — shown only when no press left a status; a finished scan has its own outcome text. */
const MAYHEM_IDLE_CANNOT_VERIFY =
  'Cannot verify the augment screen — press PageDown to retry (borderless window required in fullscreen)';

/**
 * A PageDown press is live (or just settled with no roll): its hint is the only
 * content on screen, so the empty slot must still wake up instead of looking dead.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function isMayhemManualScanHint(hint?: string): boolean {
  if (!hint) return false;
  return (
    hint.startsWith('Scanning…') ||
    hint.startsWith('Could not verify') ||
    hint.includes('retrying…')
  );
}

/** Panel/slot activation, shared with the verify so the zero-offer press is testable. */
// eslint-disable-next-line react-refresh/only-export-components
export function shouldActivateMayhemSlot(input: {
  mayhemFamily: boolean;
  moduleOn: boolean;
  dismissedRecently: boolean;
  unverified: boolean;
  augmentWindow: boolean;
  offerCount: number;
  ocrHint?: string;
}): boolean {
  if (!input.mayhemFamily || !input.moduleOn || input.dismissedRecently) return false;
  return (
    input.unverified ||
    isMayhemManualScanHint(input.ocrHint) ||
    (input.augmentWindow && input.offerCount > 0)
  );
}

export const OverlayMayhemPanel: React.FC<{
  championName: string;
  ranked: RankedMayhemChoice[];
  /** Augments already taken this match, newest last. */
  owned?: Array<{ id: string; name: string }>;
  detecting?: boolean;
  mode?: 'roll' | 'suggest' | 'reading';
  pickHint?: string;
  waitingForDeath?: boolean;
  verification?: MayhemVerification;
  ocrHint?: string;
}> = ({ championName, ranked, owned, detecting, mode, pickHint, waitingForDeath, verification, ocrHint }) => {
  // Never show stale advice or claim a pick. The hint is either a live Scanning
  // status or a finished scan's explicit outcome; only an idle monitor falls
  // back to the long Cannot-verify prompt.
  if (verification === 'unverified') {
    return (
      <div className="hud-overlay-panel ov-panel--short px-2 py-1.5">
        <div className="hud-chrome-meta !text-[11px]">{ocrHint || MAYHEM_IDLE_CANNOT_VERIFY}</div>
      </div>
    );
  }

  const resolvedMode =
    mode ?? (detecting ? (ranked.length ? 'roll' : 'reading') : ranked.length ? 'roll' : 'suggest');

  // A live PageDown with zero offers has no ranked rows to show; keep the short
  // Scanning chrome visible instead of letting the empty slot go blank.
  if (verification === 'verified' && !ranked.length && isMayhemManualScanHint(ocrHint)) {
    return (
      <div className="hud-overlay-panel ov-panel--short px-2 py-1.5">
        <div className="hud-chrome-meta !text-[11px]">{ocrHint}</div>
      </div>
    );
  }

  if (!ranked.length && resolvedMode !== 'reading' && !waitingForDeath && !pickHint) return null;

  const best = ranked.reduce<RankedMayhemChoice | null>(
    (acc, row) =>
      isUnknownMayhemAugmentId(row.augmentId) ? acc : !acc || row.score > acc.score ? row : acc,
    null
  );

  if (resolvedMode === 'reading') {
    return (
      <div className="hud-overlay-panel ov-panel--short px-2 py-1.5">
        <div className="hud-chrome-meta !text-[11px]">Reading augment cards…</div>
      </div>
    );
  }

  return (
    <div className="hud-overlay-panel pointer-events-none">
      <div className="hud-chrome-header !py-1 !px-2 flex items-center justify-between gap-2">
        <div className="hud-chrome-title !text-[12px] truncate">Augments · {championName}</div>
        {pickHint ? <div className="hud-chrome-meta !text-[12px] shrink-0">{pickHint}</div> : null}
      </div>

      <div className="relative z-10 px-2 py-1.5">
        {best ? (
          <div className="flex items-center gap-1.5 mb-1.5">
            <span
              className="text-[11px] font-bold uppercase tracking-[0.12em] px-2 py-0.5 rounded"
              style={{ background: 'rgba(53,208,186,0.16)', color: 'var(--ov-teal)' }}
            >
              Pick {best.rank}
            </span>
            <span className="text-[14px] font-bold truncate" style={{ color: 'var(--ov-text)' }}>
              {best.name}
            </span>
          </div>
        ) : null}

        {ranked.length ? (
          <ol className="space-y-1.5">
            {ranked.map((row) => {
              const isBest = row.rank === best?.rank;
              const unknown = isUnknownMayhemAugmentId(row.augmentId);
              const verdictTone = unknown
                ? 'var(--ov-text-2)'
                : row.verdict === 'pick'
                  ? 'var(--ov-teal)'
                  : row.verdict === 'alt'
                    ? 'var(--ov-amber)'
                    : 'var(--ov-red)';
              const nameTone = isBest
                ? 'var(--ov-text)'
                : unknown
                  ? 'var(--ov-text-2)'
                  : RARITY_COLOR[row.rarity];
              return (
                <li
                  key={row.augmentId}
                  className="flex items-start gap-2 text-[12px] leading-snug"
                  style={isBest ? { opacity: 1 } : { opacity: 0.8 }}
                >
                  <span
                    className="ot-num font-bold w-4 shrink-0 text-right"
                    style={{ color: isBest ? 'var(--ov-teal)' : 'var(--ov-text-2)' }}
                  >
                    {row.rank}
                  </span>
                  <span className="min-w-0">
                    <span className={isBest ? 'font-bold' : 'font-medium'} style={{ color: nameTone }}>
                      {row.name}
                    </span>
                    <span
                      className="ml-1.5 text-[10px] font-bold uppercase tracking-wider"
                      style={{ color: verdictTone }}
                    >
                      {unknown
                        ? 'not in database'
                        : row.verdict === 'pick'
                          ? 'take'
                          : row.verdict === 'alt'
                            ? 'alt'
                            : 'skip'}
                    </span>
                    <span className="block" style={{ color: 'var(--ov-text-2)' }}>
                      {shortenReason(unknown ? 'New augment — read the card text' : row.headline)}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-[12px]" style={{ color: 'var(--ov-text-2)' }}>
            PageDown scans · PageUp closes
          </p>
        )}

        {owned && owned.length > 0 ? (
          <div
            className="hud-chrome-meta !text-[11px] mt-1.5 truncate"
            title={owned.map((aug) => aug.name).join(', ')}
          >
            Have {owned.length}/{Math.max(4, owned.length)} · {owned.map((aug) => aug.name).join(', ')}
          </div>
        ) : null}

        {waitingForDeath ? (
          <div className="hud-chrome-meta !text-[11px] mt-1.5">Opens again at the next augment</div>
        ) : null}
      </div>
    </div>
  );
};
