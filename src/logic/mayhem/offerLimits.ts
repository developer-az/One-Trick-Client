/**
 * How many augment cards one Mayhem roll can show.
 *
 * Classic Mayhem deals three. The Maestro headliner (patch 26.23) deals four
 * ("choose from 4 Augments"). Every cap on a roll reads this constant, so a
 * future headliner needs one edit, not a hunt for literals.
 */
export const MAYHEM_MAX_OFFERS = 4;

/** A roll of at least this many cards is a whole shop screen (the classic deal). */
export const MAYHEM_MIN_FULL_ROLL = 3;

/**
 * Augments one player can own in a match. Four come from the level 3/7/11/15
 * screens; headliners add more (Pentakill: an exclusive screen after the first
 * pick and an upgrade at 18; K/DA: a screen after four photocards; Superfans:
 * a screen at level 21). The HUD shows five slots, but the owned list feeds
 * recommendations and must not drop the later picks.
 */
export const MAYHEM_MAX_OWNED = 8;
