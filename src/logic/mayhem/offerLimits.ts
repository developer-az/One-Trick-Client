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
