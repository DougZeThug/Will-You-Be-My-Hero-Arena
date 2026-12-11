/** Predicates for validating untrusted JSON (character packs, imported
 * assets, motion takes). Each one is a type guard, so a validator reads as a
 * list of named checks instead of a chain of `||` conditions. */

export type Check = readonly [ok: boolean, message: string];

/** The messages of the checks that failed, in order. */
export const failures = (checks: readonly Check[]): string[] =>
  checks.filter(([ok]) => !ok).map(([, message]) => message);

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** A finite number within [lo, hi]. */
export const num = (v: unknown, lo = -Infinity, hi = Infinity): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** An integer within [lo, hi]. */
export const int = (v: unknown, lo = -Infinity, hi = Infinity): v is number =>
  Number.isInteger(v) && num(v, lo, hi);

/** An array of exactly `n` finite numbers, each within [lo, hi]. */
export const nums = (
  v: unknown,
  n: number,
  lo = -Infinity,
  hi = Infinity,
): v is number[] =>
  Array.isArray(v) && v.length === n && v.every((x) => num(x, lo, hi));

/** An integer [x, y, w, h] rectangle that lies inside a width × height atlas. */
export const atlasRect = (
  r: unknown,
  width: number,
  height: number,
): r is [number, number, number, number] =>
  Array.isArray(r) &&
  r.length === 4 &&
  r.every((x) => int(x)) &&
  r[0] >= 0 &&
  r[1] >= 0 &&
  r[2] >= 1 &&
  r[3] >= 1 &&
  !(r[0] + r[2] > width) &&
  !(r[1] + r[3] > height);

/** A non-blank string of at most `max` characters. */
export const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= max;

/** Absent, or passes `check`. */
export const optional = <T>(v: T | undefined, check: (v: T) => boolean) =>
  v === undefined || check(v);

/** Throw `message` unless `ok`: for validators that stop at the first problem. */
export function need(ok: boolean, message: string): asserts ok {
  if (!ok) throw Error(message);
}
