/**
 * Live (Play) footwork for a side rig whose ankles follow two IK targets.
 * Pure: no Phaser, browser globals or rules.
 *
 * The simulation owns the body: in Play cornhole it slides the thrower along
 * the throwing line at a constant speed with no footwork of its own. This
 * planner only watches where the body is on each fixed step and answers where
 * the two ankle targets belong: each foot is either planted at a fixed WORLD
 * x or swinging to its next plant, so a planted foot never slides. The feet
 * shuffle in stance order (they never cross), which keeps the body in its
 * throwing stance; when the body stops, a foot left away from its stance
 * takes one short closing step. Nothing here feeds back into the rules.
 *
 * Reduced motion keeps the stepping on purpose: without it the feet would
 * slide under the moving body, which is the larger motion artifact.
 *
 * Units: stage px along the axis the rig faces; `lift` is px above the ground.
 */
export const LIVE_GAIT = {
  /** Fixed steps a travelling swing takes. */
  swingSteps: 14,
  /** Fixed steps both feet stay down between swings. */
  support: 4,
  /** Fixed steps of a closing step back to the stance. */
  closeSteps: 12,
  /** Peak ankle lift (px) of a swing as long as `liftStride`; shorter swings
   * lift in proportion, never less than `liftFloor` of it. */
  lift: 7,
  liftStride: 21,
  liftFloor: 0.15,
  /** Fastest a swinging foot may travel (px per step). A landing that moves
   * late in a swing (a stop, a reversal) is followed only as far as the foot
   * can reach at this speed; the next step closes what is left. */
  footSpeed: 3.5,
  /** A planted foot further than this from its stance closes once the body
   * stands still (px). */
  tolerance: 1,
  /** Body travel per step below which it counts as standing (px). */
  still: 0.02,
  /** Body travel per step beyond which it was placed, not walked (px): the
   * feet go with it. */
  teleport: 30,
} as const;

export type FootSide = 'L' | 'R';
export interface FootOffset {
  /** Displacement of the ankle target from its stance, along the facing. */
  x: number;
  /** Height above the ground. */
  lift: number;
}
interface Foot {
  /** World x of the ankle target. */
  x: number;
  lift: number;
  swing?: {
    from: number;
    target: number;
    t: number;
    steps: number;
    /** Lift as a fraction of a full swing's. */
    height: number;
    /** A closing step back to the stance (the body is standing). */
    closing: boolean;
  };
}
const SIDES: readonly FootSide[] = ['L', 'R'];
const ease = (u: number) => u * u * (3 - 2 * u);

export class LiveStepGait {
  /** Body travel on the latest step (px per step, signed). */
  v = 0;
  readonly feet: Record<FootSide, Foot>;
  private before: Record<FootSide, { x: number; lift: number }>;
  private dir = 1;
  private support = 0;
  constructor(
    /** Body x on the latest step. */
    public x: number,
    /** Stance x of each ankle target from the body (px). */
    readonly home: Readonly<Record<FootSide, number>>,
  ) {
    this.feet = {
      L: { x: x + home.L, lift: 0 },
      R: { x: x + home.R, lift: 0 },
    };
    this.before = this.copy();
  }
  private copy() {
    return {
      L: { x: this.feet.L.x, lift: this.feet.L.lift },
      R: { x: this.feet.R.x, lift: this.feet.R.lift },
    };
  }
  get walking() {
    return Math.abs(this.v) > LIVE_GAIT.still;
  }
  /** Both feet are down in their stance and the body is standing. */
  get settled() {
    return (
      !this.walking &&
      SIDES.every(
        (side) =>
          !this.feet[side].swing &&
          Math.abs(this.feet[side].x - this.x - this.home[side]) <=
            LIVE_GAIT.tolerance,
      )
    );
  }
  planted(side: FootSide) {
    return !this.feet[side].swing;
  }
  /** Where a foot wants to land `stepsLeft` steps from now. A travelling
   * foot lands ahead of its stance by half of what the body covers while it
   * is down, so its plants straddle the stance. */
  private landing(side: FootSide, stepsLeft: number) {
    const c = LIVE_GAIT;
    if (!this.walking) {
      // Standing: the stance. A foot already in the air is not pulled back
      // behind where it is; it comes down and a short closing step follows.
      const stance = this.x + this.home[side],
        s = this.feet[side].swing,
        at = this.feet[side].x;
      if (!s || s.closing) return stance;
      return s.target >= s.from ? Math.max(stance, at) : Math.min(stance, at);
    }
    return (
      this.x +
      this.v * stepsLeft +
      this.home[side] +
      (this.v * (c.swingSteps + 2 * c.support)) / 2
    );
  }
  /** One fixed step with the body now at `x`. */
  step(x: number) {
    const c = LIVE_GAIT,
      moved = x - this.x;
    this.before = this.copy();
    if (!Number.isFinite(x)) return;
    if (Math.abs(moved) > c.teleport) {
      // Placed somewhere else (a new turn, a reset): stand there.
      for (const side of SIDES)
        this.feet[side] = { x: x + this.home[side], lift: 0 };
      this.before = this.copy();
      this.x = x;
      this.v = 0;
      this.support = 0;
      return;
    }
    this.x = x;
    this.v = moved;
    if (this.walking) this.dir = Math.sign(moved);
    // Swinging feet.
    for (const side of SIDES) {
      const foot = this.feet[side],
        s = foot.swing;
      if (!s) continue;
      s.t++;
      const u = Math.min(1, s.t / s.steps);
      // The landing follows the body (and a stop) until late in the swing,
      // then commits. Re-basing `from` keeps the foot where it is when the
      // landing moves, so a retarget never jumps the foot.
      const done = ease(Math.min(1, (s.t - 1) / s.steps));
      if (u < 0.9 && done < 1) {
        const reach = (c.footSpeed * (1 - done)) / (ease(u) - done),
          target = Math.max(
            foot.x - reach,
            Math.min(foot.x + reach, this.landing(side, s.steps - s.t)),
          );
        s.from = (foot.x - target * done) / (1 - done);
        s.target = target;
      }
      foot.x = s.from + (s.target - s.from) * ease(u);
      foot.lift = c.lift * s.height * Math.sin(Math.PI * u);
      if (u >= 1) {
        foot.x = s.target;
        foot.lift = 0;
        foot.swing = undefined;
        this.support = c.support;
      }
    }
    // Next swing: one foot at a time, after a beat with both down.
    if (this.feet.L.swing || this.feet.R.swing) return;
    if (this.support > 0) {
      this.support--;
      return;
    }
    let pick: FootSide | undefined,
      most = this.walking ? 0 : c.tolerance;
    // The foot that leads the way goes first when both are equally behind.
    const order =
      (this.home.R - this.home.L) * this.dir >= 0
        ? (['R', 'L'] as const)
        : (['L', 'R'] as const);
    for (const side of order) {
      const error = this.walking
        ? this.dir * (this.landing(side, 0) - this.feet[side].x)
        : Math.abs(this.landing(side, 0) - this.feet[side].x);
      if (error > most + 1e-9) {
        most = error;
        pick = side;
      }
    }
    if (!pick) return;
    const steps = this.walking ? c.swingSteps : c.closeSteps,
      from = this.feet[pick].x,
      target = this.landing(pick, steps);
    this.feet[pick].swing = {
      from,
      target,
      t: 0,
      steps,
      closing: !this.walking,
      height: Math.max(
        c.liftFloor,
        Math.min(1, Math.abs(target - from) / c.liftStride),
      ),
    };
  }
  /**
   * Each ankle target's displacement from its stance for a body drawn at
   * `x`. `alpha` (0-1) draws the feet between the previous and the latest
   * step, like the body; a planted foot is at the same world x at both, so
   * it stays put wherever the body is drawn.
   */
  offsets(x = this.x, alpha = 1): Record<FootSide, FootOffset> {
    const at = (side: FootSide) => {
      const now = this.feet[side],
        was = this.before[side],
        a = Math.max(0, Math.min(1, alpha));
      return {
        x: was.x + (now.x - was.x) * a - x - this.home[side],
        lift: was.lift + (now.lift - was.lift) * a,
      };
    };
    return { L: at('L'), R: at('R') };
  }
}
