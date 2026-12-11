import { NATIVE_LIMITS } from './NativeLimits';
import { isRecord, num } from '../../validate';
/** Shipped performance take contract: `arena-performance-take-v1`.
 *
 * One file per character and technique. Authored takes and future motion
 * capture both land here; see ./takes/README.md for the mapping.
 */
const TAKE_CHANNELS = [
  'weightX',
  'compression',
  'hips',
  'lowerSpine',
  'upperSpine',
  'chest',
  'shoulder',
  'armSwing',
  'elbow',
  'wrist',
  'counterArm',
  'counterElbow',
  'gaze',
] as const;
/** Optional footwork (rig px offsets of the planted IK targets from their
 * stance). Absent = planted. Captured steps, hops and heel-to-toe transfer
 * arrive here; the adapter then checks feet against their moving targets. */
const TAKE_FOOT_CHANNELS = [
  'frontFootX',
  'frontFootY',
  'backFootX',
  'backFootY',
] as const;
export type TakeChannel = (typeof TAKE_CHANNELS)[number];
export type TakeFootChannel = (typeof TAKE_FOOT_CHANNELS)[number];
const TAKE_MARKERS = [
  'anticipate',
  'windup',
  'windupPeak',
  'equipmentRelease',
  'finish',
  'holdEnd',
] as const;
export type TakeMarker = (typeof TAKE_MARKERS)[number];
export interface PerformanceTake {
  schema: 'arena-performance-take-v1';
  id: string;
  character: string;
  technique: 'underhand';
  provenance: {
    kind: 'authored' | 'retargeted' | 'captured';
    source: string;
    notes?: string;
  };
  /** Human-readable unit notes carried with the data. */
  units?: Record<string, string>;
  duration: number;
  markers: Record<TakeMarker, number>;
  times: number[];
  channels: Record<TakeChannel, number[]> &
    Partial<Record<TakeFootChannel, number[]>>;
}
/** Authored pre-overlap hand intent. The compiler adds wrist/chest lag, then
 * enforces the native hand_L limit on every baked frame. */
/** The wrist (hand) range the rig's own native limits allow. */
const TAKE_WRIST_LIMITS = NATIVE_LIMITS.hand_L;
const FRAME = 1 / 60;

const onFrame = (s: number) =>
  Math.abs(s / FRAME - Math.round(s / FRAME)) < 1e-3;
const grid = (values: unknown, length: number): values is number[] =>
  Array.isArray(values) && values.length === length;

export function validateTake(input: unknown): PerformanceTake {
  const t = input as PerformanceTake;
  const need: (ok: boolean, message: string) => asserts ok = (ok, message) => {
    if (!ok)
      throw Error(`Invalid performance take ${t?.id ?? '?'}: ${message}`);
  };
  need(isRecord(t), 'not an object');
  need(t.schema === 'arena-performance-take-v1', 'unknown schema');
  need(
    typeof t.id === 'string' && typeof t.character === 'string',
    'missing id or character',
  );
  need(t.technique === 'underhand', 'unsupported technique');
  need(
    ['authored', 'retargeted', 'captured'].includes(t.provenance?.kind) &&
      typeof t.provenance.source === 'string',
    'provenance must declare kind and source',
  );
  need(num(t.duration, 0.5, 6), 'duration must be 0.5–6 s');
  const times = t.times;
  need(
    Array.isArray(times) &&
      times.length >= 4 &&
      times[0] === 0 &&
      Math.abs((times.at(-1) ?? NaN) - t.duration) <= 1e-6,
    'times must start at 0 and end at duration',
  );
  times.forEach((time, i) => {
    need(num(time) && onFrame(time), `time ${time} is not on a 60 Hz frame`);
    need(
      !i || time - (times[i - 1] ?? 0) >= FRAME - 1e-6,
      'times must increase by at least one frame',
    );
  });
  for (const name of TAKE_CHANNELS) {
    const values = t.channels?.[name];
    need(
      grid(values, times.length),
      `channel ${name} must match the time grid`,
    );
    need(values.every(Number.isFinite), `channel ${name} is not finite`);
  }
  for (const name of TAKE_FOOT_CHANNELS) {
    const values = t.channels[name];
    if (values === undefined) continue;
    need(
      grid(values, times.length),
      `foot channel ${name} must match the time grid`,
    );
    need(values.every(Number.isFinite), `foot channel ${name} is not finite`);
  }
  for (const w of t.channels.wrist)
    need(
      num(w, TAKE_WRIST_LIMITS[0], TAKE_WRIST_LIMITS[1]),
      `wrist ${w} outside native hand limits`,
    );
  let previous = 0;
  for (const name of TAKE_MARKERS) {
    const at = t.markers?.[name];
    need(
      num(at, previous, t.duration),
      `marker ${name} must be ordered within the take`,
    );
    previous = at;
  }
  need(
    onFrame(t.markers.equipmentRelease),
    'release must land on a 60 Hz frame',
  );
  return t;
}
