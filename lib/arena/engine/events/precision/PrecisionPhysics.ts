import {
  placement,
  artPoint,
  boardDepthScale,
  BAG_FLIGHT_FLATTEN,
} from '../../../equipment-geometry';
import { EQUIPMENT_ART } from '../../../equipment-art';
import { clamp01 } from '../../../math';
import type { Vector } from '../../input/InputActions';
import { overHoleOpening } from '../../../board-geometry';

export interface PrecisionBag {
  id: string;
  owner: string;
  x: number;
  y: number;
  points: number;
  angle: number;
}
export interface PrecisionFlight {
  id: string;
  owner: string;
  origin: Vector;
  target: Vector;
  age: number;
  duration: number;
  arc: number;
  spin: number;
  /** Display only: how fast the bag leaves along its path, as a multiple of
   * the path's even pace (see `launchPace`). Absent: the even pace. */
  launch?: number;
}
/** The bag may leave at up to this many times its path's even pace. */
export const LAUNCH_PACE_MAX = 5;
/** Where a flight's first step points, per unit of progress. */
function flightTangent(f: Pick<PrecisionFlight, 'origin' | 'target' | 'arc'>) {
  return {
    x: f.target.x - f.origin.x,
    y: f.target.y - f.origin.y - Math.PI * f.arc,
  };
}
/**
 * The pace a bag leaves at so that its first step matches the hand that threw
 * it: the hand's velocity (stage px per fixed step) along the path's first
 * direction, over the path's even step. Clamped to 1..LAUNCH_PACE_MAX: a bag
 * never leaves slower than its even pace.
 */
export function launchPace(
  f: Pick<PrecisionFlight, 'origin' | 'target' | 'arc' | 'duration'>,
  hand: Vector,
  step = 1 / 60,
) {
  const t = flightTangent(f),
    length = Math.hypot(t.x, t.y);
  if (!(length > 0) || ![hand.x, hand.y].every(Number.isFinite)) return 1;
  const along = (hand.x * t.x + hand.y * t.y) / length,
    even = (length * step) / f.duration;
  return Math.max(1, Math.min(LAUNCH_PACE_MAX, along / even));
}
/** Fraction of the flight over which the launch pace settles to the cruise. */
const LAUNCH_SETTLE = 0.12;
/**
 * Displayed progress along the path at time fraction `t` for a launch pace.
 * Monotonic from 0 to 1 with slope `pace` at 0: the bag carries the hand's
 * speed out of the release and settles, without ever speeding up again, to a
 * steady cruise a little under the even pace, landing on time. Pace 1 is the
 * even pace, exactly.
 */
export function flightProgress(t: number, pace = 1) {
  const u = clamp01(t);
  if (pace === 1) return u;
  const reach = LAUNCH_SETTLE * (1 - Math.exp(-1 / LAUNCH_SETTLE)),
    cruise = (1 - pace * reach) / (1 - reach);
  return (
    cruise * u +
    (pace - cruise) * LAUNCH_SETTLE * (1 - Math.exp(-u / LAUNCH_SETTLE))
  );
}
export const precisionTarget = () => placement('cornhole', 0).anchor;
export function flightPosition(f: PrecisionFlight) {
  // The landing, its time and the arc are the rules'; only the pace along
  // the path follows the throw. Spin and wobble keep the even clock.
  const time = clamp01(f.age / f.duration),
    t = flightProgress(time, f.launch);
  return {
    x: f.origin.x + (f.target.x - f.origin.x) * t,
    y:
      f.origin.y +
      (f.target.y - f.origin.y) * t -
      Math.sin(Math.PI * t) * f.arc,
    angle: Math.abs(f.spin)>3 ? time*f.spin : Math.sin(time*f.spin*6)*.075,
    flatten: BAG_FLIGHT_FLATTEN + (Math.abs(f.spin)>3 ? .24*Math.abs(Math.sin(time*f.spin)) : .025*Math.sin(time*8)),
  };
}
function onBoard(p: Vector) {
  const polygon = EQUIPMENT_ART.board.plane.map((v) =>
    artPoint('cornhole', 0, v),
  );
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}
/** Is the point over the drawn hole opening (an ellipse around the target)? */
function overHole(p: Vector) {
  const t = precisionTarget(),
    s = boardDepthScale(0);
  return overHoleOpening(p, t, s);
}
export function bagPoints(p: Vector) {
  return overHole(p)
    ? 3
    : onBoard(p)
      ? 1
      : 0;
}
export function resolvePrecisionLanding(
  f: PrecisionFlight,
  bags: PrecisionBag[],
  shot: string,
) {
  const landed: PrecisionBag = {
    id: f.id,
    owner: f.owner,
    ...f.target,
    angle: shot === 'roll' ? -0.2 : 0.08,
    points: bagPoints(f.target),
  };
  let rolledAround = false;
  if (landed.points === 1)
    for (const old of bags) {
      if (
        old.points !== 1 ||
        Math.hypot(old.x - landed.x, old.y - landed.y) > 26
      )
        continue;
      const target = precisionTarget(),
        d = Math.max(1, Math.hypot(target.x - old.x, target.y - old.y)),
        push = shot === 'airmail' ? 18 : shot === 'slide' ? 24 : 12;
      old.x += ((target.x - old.x) / d) * push;
      old.y += ((target.y - old.y) / d) * push;
      old.points = bagPoints(old);
      if (shot === 'roll') rolledAround = true;
    }
  // A roll curls around the bags it meets once, however many there are.
  if (rolledAround) {
    landed.y += 16;
    landed.points = bagPoints(landed);
  }
  bags.push(landed);
  return landed;
}
