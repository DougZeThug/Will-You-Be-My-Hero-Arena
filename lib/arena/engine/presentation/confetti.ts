import { ARENA_THEME as T } from './ArenaTheme';

/** A win's confetti: flat paper rectangles in the printed palette, thrown up
 * from behind the stamp and gone in CONFETTI.seconds. Every piece is a pure
 * function of the banner's age (no particle state), so pausing, seeking and
 * replaying draw the same frame. Offsets are HUD px from the banner's centre.
 *
 * It is drawn under the HUD's boards (the sign, the nameplates, the stamp),
 * so it never crosses a title or a name, and each piece fades out over the
 * fence, between `fadeFrom` and `fadeTo` below the banner's centre, so none
 * reaches the court: confetti in screen space lying on the playing surface
 * reads as litter at the characters' feet. */
export const CONFETTI = {
  pieces: 40,
  seconds: 1.6,
  gravity: 620,
  drag: 2.4,
  /** HUD px below the banner's centre (the banner hangs at 0.285 of a 720 px
   * canvas, y 205; the court starts at about y 423). */
  fadeFrom: 95,
  fadeTo: 185,
};
const CONFETTI_COLORS = [T.cream, T.gold, T.teal, T.orange];
const noise = (i: number, k: number) => {
  const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return v - Math.floor(v);
};
export function confettiAt(age: number) {
  if (!(age >= 0 && age < CONFETTI.seconds)) return [];
  // Distance covered under drag by a unit launch speed.
  const reach = (1 - Math.exp(-CONFETTI.drag * age)) / CONFETTI.drag,
    alpha = Math.min(1, (CONFETTI.seconds - age) / 0.35);
  return Array.from({ length: CONFETTI.pieces }, (_, i) => {
    const side = noise(i, 1) * 2 - 1,
      flutter = Math.cos(age * (7 + 9 * noise(i, 5)) + 6.28 * noise(i, 6)),
      y =
        -(300 + 420 * noise(i, 3)) * reach +
        0.5 * CONFETTI.gravity * age * age * (0.55 + 0.45 * noise(i, 4)),
      above = Math.min(
        1,
        Math.max(
          0,
          (CONFETTI.fadeTo - y) / (CONFETTI.fadeTo - CONFETTI.fadeFrom),
        ),
      );
    return {
      x: side * 120 + (side * 330 + (noise(i, 2) - 0.5) * 160) * reach,
      y,
      angle: 6.28 * noise(i, 7) + age * (noise(i, 8) - 0.5) * 9,
      // A flat piece turning over: its width swings through edge-on.
      w: (7 + 5 * noise(i, 9)) * Math.max(0.18, Math.abs(flutter)),
      h: 11 + 6 * noise(i, 10),
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      alpha: alpha * above,
    };
  });
}
