/**
 * Which augment the player clicked.
 *
 * The game gives us no pick event: the selection screen is closed by a left
 * click on one of the cards, and the client only stops drawing the roll. The
 * capture already knows where the card columns are, so the cursor position at
 * the first "cards are gone" frame names the card that was clicked.
 *
 * Pure. Everything here is in FULL game-frame fractions, the same space as the
 * OCR boxes: the parser maps the script's band-relative cursor through the
 * band's frame (ocrOutput.ts). The columns are the cards the accepted frame
 * actually showed when known, else the measured layout (cardLayout.ts).
 * Nothing here guesses when the cursor is outside every card; the caller then
 * records the pick without an augment id instead of inventing one.
 */
import {
  CARD_BOTTOM_Y,
  CARD_TOP_Y,
  mayhemCardCenters,
  mayhemCardHalfWidth,
  REROLL_BUTTON_Y,
} from './cardLayout';
import { MAYHEM_MAX_OFFERS, MAYHEM_MIN_FULL_ROLL } from './offerLimits';

export interface MayhemCardCursor {
  /** Cursor x as a fraction of the game frame width (0..1). */
  x: number;
  /** Cursor y as a fraction of the game frame height (0..1). */
  y: number;
}

/** Three centred cards at 16:9: the measured layout. */
export const MAYHEM_THREE_CARD_COLUMNS: readonly number[] = mayhemCardCenters(3);
/** Four cards (Maestro headliner) at the same size and pitch. */
export const MAYHEM_FOUR_CARD_COLUMNS: readonly number[] = mayhemCardCenters(4);

/** Half a card's width at 16:9: a click this close to a centre is on that card. */
export const MAYHEM_CARD_CLICK_HALF_WIDTH = mayhemCardHalfWidth();
/** Observed columns: cards fill this share of the centre-to-centre pitch (0.166 / 0.193). */
const CARD_SHARE_OF_PITCH = 0.86;

/**
 * Vertical extent of a card in the frame, with a little slack. The reroll
 * buttons (y ~0.73) and the hide button (y ~0.79) sit below it: a click there
 * keeps or hides the screen, and must never read as taking a card.
 */
const CARD_CLICK_MIN_Y = CARD_TOP_Y - 0.01;
const CARD_CLICK_MAX_Y = Math.min(CARD_BOTTOM_Y + 0.02, REROLL_BUTTON_Y - 0.03);

/** The card columns for a roll of `cardCount` cards. */
export function mayhemCardColumns(cardCount: number): readonly number[] {
  return cardCount >= MAYHEM_MAX_OFFERS ? MAYHEM_FOUR_CARD_COLUMNS : MAYHEM_THREE_CARD_COLUMNS;
}

/** Observed columns are usable when there is one per card, left to right, inside the frame. */
function usableColumns(columns: readonly number[] | null | undefined, cardCount: number): readonly number[] | null {
  if (!columns || columns.length !== cardCount || cardCount < 2) return null;
  for (let i = 0; i < columns.length; i += 1) {
    if (!Number.isFinite(columns[i]) || columns[i] < 0 || columns[i] > 1) return null;
    if (i > 0 && columns[i] <= columns[i - 1]) return null;
  }
  return columns;
}

/**
 * Index (left to right) of the card under the cursor, or null when the cursor
 * is outside every card. Used for a 3- or 4-card roll only. `observed` are the
 * full-frame centres of the roll's cards as read, aligned with the roll.
 */
export function mayhemCardIndexAtCursor(
  cursor: MayhemCardCursor | null | undefined,
  cardCount: number,
  observed?: readonly number[] | null
): number | null {
  if (!cursor) return null;
  if (!Number.isFinite(cursor.x) || !Number.isFinite(cursor.y)) return null;
  if (cursor.y < CARD_CLICK_MIN_Y || cursor.y > CARD_CLICK_MAX_Y) return null;
  const seen = usableColumns(observed, cardCount);
  const columns = seen ?? mayhemCardColumns(cardCount).slice(0, Math.max(0, cardCount));
  if (columns.length === 0) return null;
  let halfWidth = MAYHEM_CARD_CLICK_HALF_WIDTH;
  if (seen) {
    let pitch = Number.POSITIVE_INFINITY;
    for (let i = 1; i < seen.length; i += 1) pitch = Math.min(pitch, seen[i] - seen[i - 1]);
    halfWidth = (pitch * CARD_SHARE_OF_PITCH) / 2;
  }
  let bestIndex = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < columns.length; index += 1) {
    const distance = Math.abs(columns[index] - cursor.x);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }
  if (bestIndex < 0 || bestDistance > halfWidth) return null;
  return bestIndex;
}

/**
 * Resolve the clicked augment id from the roll that just vanished. The display
 * roll is left-to-right, exactly like the card columns, so the index maps
 * directly. An unknown placeholder is returned as the id; callers must not
 * persist or score it.
 */
export function pickedMayhemAugment(
  rollIds: readonly string[],
  cursor: MayhemCardCursor | null | undefined,
  observedColumns?: readonly number[] | null
): { id: string; index: number } | null {
  const count = rollIds.length;
  if (count < MAYHEM_MIN_FULL_ROLL || count > MAYHEM_MAX_OFFERS) return null;
  const index = mayhemCardIndexAtCursor(cursor, count, observedColumns);
  if (index == null) return null;
  const id = rollIds[index];
  return id ? { id, index } : null;
}
