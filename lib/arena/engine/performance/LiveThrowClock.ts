/**
 * Live (Play) throw clock. Pure: no Phaser, browser globals or rules.
 *
 * It only decides WHEN the shipped underhand take plays in Play cornhole:
 * which clip time to enter at and how far the clip advances on each fixed
 * step. The clip, rig and performance controller are the shipped ones; Watch
 * never uses this clock.
 *
 * - press:   enter the take inside its windup (the settle and anticipation
 *            beats belong to Watch), where the arm passes its rest angle, so
 *            the arm travels back from the first step with nothing for the
 *            crossfade from idle to cover.
 * - charge:  a front-loaded backswing that reaches `windupPeak` on an exact
 *            step, then a slow creep through the authored hang (the take's
 *            moving hold stays alive for the longest charge the rules allow).
 * - release: the drive lands `equipmentRelease` on an exact counted step after
 *            the release input. `release()` returns that count, and the rules
 *            launch the bag on the same step. From the hang the first step
 *            also spends what is left of the hang (the arm is at rest there,
 *            so nothing jumps) and the drive plays at one rate, so the arm
 *            starts down at once; the rate is continuous through the release
 *            step and eases back to authored speed by `finish`.
 * - early release: with a `swing` sampler the clock re-enters the clip on the
 *            drive side at the arm angle the backswing had reached (after a
 *            minimum depth), so a short charge is a short throw instead of the
 *            whole backswing and drive crammed into a few frames. Without the
 *            sampler it plays through the top and pays a longer, capped delay.
 */
export const LIVE_STEP = 1 / 60;

/** Clip seconds of the take's semantic markers. */
export interface LiveThrowMarkers {
  windup: number;
  windupPeak: number;
  equipmentRelease: number;
  finish: number;
  duration: number;
}

export const LIVE_THROW = {
  /** World arm swing (degrees, + = back) of the resting arm in both shipped
   * rigs' idle. With a `swing` sampler the press enters the take where its
   * arm first passes this after `windup` (at most `entrySpan` clip seconds
   * later), not at the marker itself, where the arm is still ~16° forward of
   * rest and the crossfade flicked the hand forward before the backswing. */
  entrySwing: 5,
  entrySpan: 0.2,
  /** Fixed steps from press to `windupPeak` (0.40 s). */
  backswingSteps: 24,
  /** Front-loading: the backswing rate falls as 1 - u^2 from its first step. */
  backswingShape: 2,
  /** Clip seconds past `windupPeak` where the authored arm stops rising (both
   * shipped takes; `tests/live-throw-tests.mjs` checks it). */
  hangSpan: 5 / 60,
  /** Fixed steps of charge the creep is sized for: the rules release a held
   * charge by themselves after 2.2 s (PrecisionEvent). Past it the arm holds. */
  maxChargeSteps: 132,
  /** Release input to bag release for a charge held into the hang. */
  releaseStepsMin: 12,
  releaseStepsMax: 13,
  /** Mean drive rate the step count is chosen for. */
  driveRate: 1.5,
  /** Early release with re-entry: least backswing (clip seconds past
   * `windup`) before the arm turns round. */
  minBackswing: 0.36,
  /** The crossfade (clip seconds) that joins the turn. The rig blends from
   * the frozen backswing pose to the moving drive pose, so the hand covers
   * the fade at twice the clip's own speed by its end. The plan therefore
   * plays the fade at `turnRate` and the rest of the drive at twice it: the
   * hand accelerates evenly out of the turn and keeps its speed through the
   * end of the fade and the release (with the rig's default 0.16 s fade at
   * one rate, the hand speed halved in the step after the release). */
  turnFade: 0.08,
  turnRate: 0.75,
  /** Fewest steps the drive after the turn may be squeezed to. */
  turnStepsMin: 8,
  /** Early release: mean rate limit of the backswing left before the turn
   * (or through the top without re-entry) and the step cap (0.30 s). */
  playThroughRate: 1.9,
  earlyStepsMax: 18,
  /** Early release without re-entry: steps over which the rate ramps from
   * its value at the release input. */
  rampSteps: 4,
} as const;

export type LiveThrowPhase =
  | 'idle'
  | 'backswing'
  | 'hang'
  | 'drive'
  | 'follow'
  | 'done';

/** One piece of a fixed step, applied in order. `advance` is clip seconds on
 * the forward-only clock; `enter` re-enters the clip at a clip time (the rig's
 * own crossfade joins the two over `fade` clip seconds). */
export type LiveThrowOp = { advance: number } | { enter: number; fade: number };

export interface LiveThrowStep {
  phase: LiveThrowPhase;
  /** Mean clip rate over this step. */
  rate: number;
  ops: LiveThrowOp[];
  /** This step lands exactly on `equipmentRelease`. */
  release: boolean;
}

const smoothstep = (u: number) => {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
};

/** World upper-arm swing (degrees, + = back) of a converted take at a clip
 * time: the sum of the local channels the compiler stacks on the arm. */
export function takeSwing(take: {
  seconds: number;
  times: readonly number[];
  channels: Record<
    'upperArm' | 'hips' | 'lowerSpine' | 'upperSpine' | 'chest' | 'shoulder',
    readonly number[]
  >;
}) {
  const c = take.channels,
    times = take.times.map((t) => t * take.seconds),
    swing = times.map(
      (_, i) =>
        c.upperArm[i] +
        c.hips[i] +
        c.lowerSpine[i] +
        c.upperSpine[i] +
        c.chest[i] +
        c.shoulder[i],
    );
  return (clipTime: number) => {
    const i = times.findIndex((time) => time >= clipTime);
    if (i < 0) return swing.at(-1)!;
    if (i === 0) return swing[0];
    const u = (clipTime - times[i - 1]) / (times[i] - times[i - 1]);
    return swing[i - 1] + (swing[i] - swing[i - 1]) * u;
  };
}

/** Drive-side clip time whose arm swing equals the backswing's at `t`. */
export function mirrorTime(
  swing: (clipTime: number) => number,
  t: number,
  m: LiveThrowMarkers,
  hangSpan: number = LIVE_THROW.hangSpan,
) {
  const wanted = swing(t);
  // The drive falls monotonically from the top of the hang to the release.
  let lo = Math.min(m.windupPeak + hangSpan, m.equipmentRelease),
    hi = m.equipmentRelease;
  if (swing(lo) <= wanted) return lo;
  if (swing(hi) >= wanted) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (swing(mid) > wanted) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export class LiveThrowClock {
  phase: LiveThrowPhase = 'idle';
  /** Clip time of the model (the controller's clip follows it exactly). */
  clip = 0;
  rate = 1;
  /** Fixed steps the charge has been held. */
  chargeSteps = 0;
  /** Fixed steps from the release input to the release (once planned). */
  releaseSteps: number | null = null;
  /** True when the release re-entered the clip on the drive side. */
  mirrored = false;
  /** Clip time the press enters the take at. */
  readonly entry: number;
  /** Clip time where the authored hang ends and the arm starts down. */
  private readonly hangEnd: number;
  private readonly backswing: number[];
  private readonly creep: number;
  private plan?: {
    rates: number[];
    index: number;
    jumpAt?: number;
    jumpTo?: number;
  };
  private releaseRate = 1;
  private turnFade = 0;

  constructor(
    readonly markers: LiveThrowMarkers,
    /** World arm swing of the take at a clip time (degrees, + = back).
     * Omit to disable re-entry on an early release. */
    private swing?: (clipTime: number) => number,
    readonly config: typeof LIVE_THROW = LIVE_THROW,
  ) {
    const c = config,
      m = markers;
    if (
      ![m.windup, m.windupPeak, m.equipmentRelease, m.finish, m.duration].every(
        Number.isFinite,
      ) ||
      !(
        m.windup >= 0 &&
        m.windup < m.windupPeak &&
        m.windupPeak < m.equipmentRelease &&
        m.equipmentRelease < m.finish &&
        m.finish <= m.duration
      )
    )
      throw Error('Live throw markers are out of order');
    let entry = m.windup;
    if (swing)
      for (
        let t = m.windup;
        t <= Math.min(m.windup + c.entrySpan, (m.windup + m.windupPeak) / 2);
        t += 1 / 240
      )
        if (swing(t) >= c.entrySwing) {
          entry = t;
          break;
        }
    this.entry = entry;
    const hang = Math.min(c.hangSpan, (m.equipmentRelease - m.windupPeak) / 2);
    this.hangEnd = m.windupPeak + hang;
    this.creep = hang / ((c.maxChargeSteps - c.backswingSteps) * LIVE_STEP);
    // rate_i = creep + k * w_i with sum(rate_i) * step = windupPeak - entry.
    const weights = Array.from(
        { length: c.backswingSteps },
        (_, i) => 1 - ((i + 0.5) / c.backswingSteps) ** c.backswingShape,
      ),
      total = weights.reduce((a, b) => a + b, 0),
      k =
        ((m.windupPeak - entry) / LIVE_STEP - c.backswingSteps * this.creep) /
        total;
    this.backswing = weights.map((w) => this.creep + k * w);
  }

  /** The clock is timing a throw (from the press to `finish`). */
  get active() {
    return this.phase !== 'idle' && this.phase !== 'done';
  }
  /** The charge is held: the release is not planned yet. */
  get charging() {
    return this.phase === 'backswing' || this.phase === 'hang';
  }
  /** Start a throw. Returns the clip time to enter at on the press step. */
  press() {
    this.phase = 'backswing';
    this.clip = this.entry;
    this.rate = this.backswing[0];
    this.chargeSteps = 0;
    this.releaseSteps = null;
    this.mirrored = false;
    this.plan = undefined;
    this.releaseRate = 1;
    return this.clip;
  }
  reset() {
    this.phase = 'idle';
    this.plan = undefined;
    this.releaseSteps = null;
    this.rate = 1;
  }

  /**
   * Plan the release from where the charge is now. Returns the fixed steps
   * (at least 1) until the step that lands on `equipmentRelease`, counting
   * the next `step()` as 1: the one number both the rig and the bag follow.
   * A second call reports the steps still left; an idle clock reports 0.
   */
  release() {
    if (this.plan) return Math.max(0, this.plan.rates.length - this.plan.index);
    if (!this.charging) return 0;
    const c = this.config,
      m = this.markers,
      r0 = this.rate;
    let steps: number,
      rates: number[],
      jumpAt: number | undefined,
      jumpTo: number | undefined;
    if (this.clip >= m.windupPeak - 1e-9) {
      // From the hang: the arm is at rest, so the rest of the hang goes into
      // the first step and the drive plays at one rate from the top.
      const top = Math.max(this.clip, this.hangEnd),
        drive = m.equipmentRelease - top;
      steps = Math.round(drive / LIVE_STEP / c.driveRate);
      steps = Math.max(c.releaseStepsMin, Math.min(c.releaseStepsMax, steps));
      rates = Array.from({ length: steps }, () => drive / LIVE_STEP / steps);
      this.releaseRate = rates[0];
      rates[0] += (top - this.clip) / LIVE_STEP;
    } else if (this.swing) {
      jumpAt = Math.min(
        Math.max(this.clip, m.windup + c.minBackswing),
        m.windupPeak,
      );
      jumpTo = mirrorTime(this.swing, jumpAt, m, this.hangEnd - m.windupPeak);
      const before = jumpAt - this.clip,
        after = m.equipmentRelease - jumpTo,
        fade = Math.min(c.turnFade, after / 2),
        // Real seconds of drive per unit rate: the fade at one rate, the rest
        // at twice it.
        cost = fade + (after - fade) / 2;
      let a =
          before > 1e-9
            ? Math.ceil(before / LIVE_STEP / c.playThroughRate) + 1
            : 0,
        b = Math.round(cost / LIVE_STEP / c.turnRate);
      steps = Math.max(c.releaseStepsMin, Math.min(c.earlyStepsMax, a + b));
      // The drive gives way first; the backswing only hurries when it must.
      b = Math.max(Math.min(c.turnStepsMin, steps), steps - a);
      a = steps - b;
      if (a === 0 && before > 1e-9) {
        a = 1;
        b = steps - 1;
      }
      // The rest of the backswing slows into the turn over its last steps.
      const weights = Array.from({ length: a }, (_, i) =>
          a - i > 2 ? 1 : (a - i) / 3,
        ),
        total = weights.reduce((x, y) => x + y, 0),
        rate = cost / (b * LIVE_STEP),
        along = (seconds: number) =>
          seconds <= fade / rate
            ? rate * seconds
            : fade + 2 * rate * (seconds - fade / rate);
      rates = [
        ...weights.map((w) => ((before / LIVE_STEP) * w) / total),
        ...Array.from(
          { length: b },
          (_, i) =>
            (along((i + 1) * LIVE_STEP) - along(i * LIVE_STEP)) / LIVE_STEP,
        ),
      ];
      this.turnFade = fade;
      this.releaseRate = 2 * rate;
    } else {
      // No sampler: play through the top, ramping from the rate it has now.
      const distance = m.equipmentRelease - this.clip;
      steps = Math.ceil(distance / LIVE_STEP / c.playThroughRate);
      steps = Math.max(c.releaseStepsMin, Math.min(c.earlyStepsMax, steps));
      const weights = Array.from({ length: steps }, (_, i) =>
          smoothstep((i + 1) / c.rampSteps),
        ),
        total = weights.reduce((x, y) => x + y, 0),
        peak = r0 + (distance / LIVE_STEP - steps * r0) / total;
      rates = weights.map((w) => r0 + (peak - r0) * w);
      this.releaseRate = peak;
    }
    this.plan = { rates, index: 0, jumpAt, jumpTo };
    this.releaseSteps = steps;
    this.mirrored = jumpTo !== undefined;
    this.phase = 'drive';
    return steps;
  }

  /** Advance one fixed step. `clipTime`, when given, is the clip time the
   * controller actually reached; the model follows it. */
  step(clipTime?: number): LiveThrowStep {
    const m = this.markers,
      c = this.config,
      ops: LiveThrowOp[] = [];
    let release = false;
    if (clipTime !== undefined && Number.isFinite(clipTime))
      this.clip = clipTime;
    const advance = (seconds: number) => {
      if (seconds > 0) ops.push({ advance: seconds });
      this.clip += Math.max(0, seconds);
    };
    if (this.phase === 'idle' || this.phase === 'done')
      return { phase: this.phase, rate: 1, ops, release };
    if (this.charging) {
      this.rate =
        this.chargeSteps < c.backswingSteps
          ? this.backswing[this.chargeSteps]
          : this.chargeSteps < c.maxChargeSteps
            ? this.creep
            : 0;
      this.chargeSteps++;
      if (this.chargeSteps === c.backswingSteps) {
        // Land the top of the backswing exactly.
        advance(m.windupPeak - this.clip);
        this.phase = 'hang';
      } else advance(this.rate * LIVE_STEP);
      return { phase: this.phase, rate: this.rate, ops, release };
    }
    if (this.phase === 'drive') {
      const plan = this.plan!,
        last = plan.index === plan.rates.length - 1;
      let left = plan.rates[plan.index++] * LIVE_STEP,
        spent = 0;
      if (plan.jumpAt !== undefined && plan.jumpTo !== undefined) {
        const before = Math.max(0, plan.jumpAt - this.clip);
        if (before <= left + 1e-9 || last) {
          advance(before);
          left -= before;
          spent = before;
          ops.push({ enter: plan.jumpTo, fade: this.turnFade });
          this.clip = plan.jumpTo;
          plan.jumpAt = plan.jumpTo = undefined;
        }
      }
      if (last) {
        // Exact landing; the epsilon only guarantees the marker is crossed.
        left = m.equipmentRelease - this.clip + 1e-7;
        release = true;
        this.phase = 'follow';
      }
      this.rate = (spent + Math.max(0, left)) / LIVE_STEP;
      advance(left);
      return { phase: 'drive', rate: this.rate, ops, release };
    }
    // Follow-through: ease the release rate back to authored speed by the
    // finish marker; the take then plays on at its own speed.
    const u =
      (this.clip - m.equipmentRelease) / (m.finish - m.equipmentRelease);
    this.rate = 1 + (this.releaseRate - 1) * (1 - smoothstep(u));
    advance(this.rate * LIVE_STEP);
    if (this.clip >= m.finish) {
      this.phase = 'done';
      this.plan = undefined;
    }
    return { phase: 'follow', rate: this.rate, ops, release };
  }
}
