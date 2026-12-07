/** Where the score callout goes so that it does not sit on a character.
 * Pure geometry (no Phaser): a function of this frame's poses only, so a
 * seek or a replay places the callout the same way. World px throughout. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The figure's height (feet to head centre) is rounded up to this many px,
 * so a crouch, a hop or a breathing idle does not resize the box and move
 * the callout between two places. */
const HEIGHT_STEP = 32;
/**
 * The space a standing character can occupy: a column from where it stands
 * up to a raised hand's reach above the head, an arm's reach either side.
 * It is taken from where the figure stands and its (coarsely rounded)
 * height, not from where the head and hands are now, so the callout does not
 * jump as the figure hops or an arm goes up in a celebration.
 */
export function reachBox(
  stand: { x: number; y: number },
  headY: number,
): Box | undefined {
  if (![stand.x, stand.y, headY].every(Number.isFinite)) return undefined;
  const height =
    Math.ceil((stand.y - headY) / HEIGHT_STEP) * HEIGHT_STEP;
  if (height < HEIGHT_STEP) return undefined;
  return {
    x: stand.x - 0.34 * height,
    y: stand.y - 1.36 * height,
    w: 0.68 * height,
    h: 1.36 * height,
  };
}
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** Offsets tried, nearest first: up to under the sign, and sideways. */
const RISE = [0, -12, -24, -36, -48, -60],
  SIDE = Array.from({ length: 27 }, (_, i) =>
    i % 2 ? 24 * ((i + 1) / 2) : -24 * (i / 2),
  );
/**
 * The callout's place: `at` (its bottom centre) moved by the smallest shift
 * that clears every box in `avoid`, or by the shift that overlaps them least
 * when none clears. `size` is the callout's footprint (its tilt included);
 * `limits` keep it inside the camera's view and under the hanging sign.
 */
export function placeCallout(
  at: { x: number; y: number },
  size: { w: number; h: number },
  avoid: readonly Box[],
  limits: { left: number; right: number; top: number },
) {
  const clampX = (x: number) =>
    Math.min(
      Math.max(x, limits.left + size.w / 2),
      Math.max(limits.left + size.w / 2, limits.right - size.w / 2),
    );
  let best = { x: clampX(at.x), y: at.y },
    bestCost = Infinity;
  for (const dy of RISE)
    for (const dx of SIDE) {
      const x = clampX(at.x + dx),
        y = Math.max(at.y + dy, Math.min(at.y, limits.top + size.h)),
        box = { x: x - size.w / 2, y: y - size.h, w: size.w, h: size.h },
        cost =
          avoid.reduce((sum, b) => sum + overlap(box, b), 0) * 1000 +
          Math.abs(x - at.x) +
          1.5 * Math.abs(y - at.y);
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        best = { x, y };
      }
    }
  return best;
}
