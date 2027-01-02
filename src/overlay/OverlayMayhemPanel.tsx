import React from 'react';
import { isUnknownMayhemAugmentId } from '../logic/mayhem/match';

const RARITY_COLOR: Record<string, string> = {
  prismatic: 'var(--ov-teal)',
  gold: 'var(--ov-amber)',
  silver: 'var(--ov-text-2)',
};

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
  ranked: Array<{ augmentId: string; name: string; rarity?: string; tags?: string[] }>;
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
        {ranked.length ? (
          <ol className="space-y-1.5">
            {ranked.map((row) => {
              const unknown = !row.rarity || isUnknownMayhemAugmentId(row.augmentId);
              return (
                <li
                  key={row.augmentId}
                  className="flex items-baseline justify-between gap-2 text-[13px] leading-snug"
                >
                  <span className="min-w-0">
                    {row.name}
                    {!!row.tags?.length && <span className="block truncate text-[11px] text-[var(--ov-text-2)]">
                      {row.tags.join(' · ').replace(/_/g, ' ')}
                    </span>}
                  </span>
                  <span className="shrink-0 text-[11px] uppercase" style={{ color: RARITY_COLOR[row.rarity ?? 'silver'] }}>
                    {unknown ? 'not in database' : row.rarity}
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
        <a href="https://arammayhem.com/data/" target="_blank" rel="noreferrer" className="block text-[11px] text-[var(--ov-text-2)]">
          Data: arammayhem.com
        </a>
      </div>
    </div>
  );
};
