/**
 * Where the augment cards sit on screen, in FULL game-frame fractions.
 *
 * One measured layout feeds every consumer: the OCR row gate (pipeline.ts),
 * the click attribution (selection.ts) and the pixel sampler in
 * electron/scripts/mayhem-ocr.ps1, which mirrors CARD_PITCH_H below.
 *
 * Measured on real 26.23 rolls (user photos at 1080p and 1440p, 16:9, and
 * verify_mayhem_real_layout.ts): titles at x 0.307 / 0.500 / 0.693, y 0.408;
 * card frames x 0.224-0.390 / 0.417-0.583 / 0.610-0.776, y 0.18-0.66; the
 * per-card reroll buttons at y ~0.73; the blue hide button at y ~0.79.
 *
 * League scales its HUD with the screen HEIGHT, so the card pitch is fixed in
 * height units and the column fractions of the width follow the aspect ratio
 * (16:10 deals the same cards further apart: 0.286 / 0.5 / 0.714).
 *
 * Four cards (Maestro headliner): no real capture was available. The deal is
 * modelled as one more card at the same size and pitch, centred like the
 * three-card row; the older compressed guess stays in the OCR gate as a
 * second hypothesis, so either layout reads.
 */

/** Centre-to-centre card distance in screen heights (0.193 W at 16:9). */
export const CARD_PITCH_H = 0.343;
/** Card frame width in screen heights (0.166 W at 16:9). */
export const CARD_WIDTH_H = 0.295;
/** Card frame top and bottom, as fractions of the frame height. */
export const CARD_TOP_Y = 0.18;
export const CARD_BOTTOM_Y = 0.66;
/** The reroll buttons under each card, and the hide button under the row. */
export const REROLL_BUTTON_Y = 0.73;
export const HIDE_BUTTON_Y = 0.79;

export const ASPECT_16_9 = 16 / 9;
export const ASPECT_16_10 = 16 / 10;

/** Column centres (left to right) of a centred row of `count` cards. */
export function mayhemCardCenters(count: number, aspect: number = ASPECT_16_9): number[] {
  const n = Math.max(0, Math.floor(count));
  const pitch = CARD_PITCH_H / aspect;
  return Array.from({ length: n }, (_, i) => round4(0.5 + (i - (n - 1) / 2) * pitch));
}

/** Half a card's width as a fraction of the frame width. */
export function mayhemCardHalfWidth(aspect: number = ASPECT_16_9): number {
  return round4(CARD_WIDTH_H / aspect / 2);
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}
