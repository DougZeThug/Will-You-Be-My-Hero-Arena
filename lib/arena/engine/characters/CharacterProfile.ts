import '../animation/LiveClips';
import { resolveGameplayClip } from '../animation/LiveClips';
import {
  ANIMATION_CATEGORIES,
  type AnimationCategory,
  type ShotStyle,
} from '../animation/AnimationTypes';
import type { Choreography } from '../../puppet-motion';
import { failures, int, isRecord, num, text, type Check } from '../../validate';
import {
  animations,
  animation,
  SHOT_STYLES,
} from '../animation/AnimationRegistry';
export interface GameplayProfile {
  core?: Record<string, number>;
  events?: Record<string, Record<string, number>>;
  abilities?: string[];
  animations?: Record<string, string>;
}
export const PERSONALITY_KEYS = [
  'confidence',
  'showmanship',
  'intensity',
  'calmness',
  'humor',
  'patience',
  'resilience',
  'sociability',
] as const;
export interface CharacterProfile {
  id: string;
  version: 1;
  name: string;
  personality: Record<(typeof PERSONALITY_KEYS)[number], number>;
  throwingStyle: {
    speed: number;
    flatness: number;
    accuracy: number;
    tendencies: Partial<Record<ShotStyle, number>>;
  };
  pools: Partial<Record<AnimationCategory, string[]>>;
  signatures: {
    id: string;
    chance: number;
    cooldown: number;
    tags: string[];
  }[];
  overrides?: Record<string, Choreography>;
  /** Rejected by portable-pack validation; Spine rigs are not supported. */
  rig?: unknown;
  gameplay?: GameplayProfile;
}
const OVERRIDE_BOUNDS: Record<string, [number, number]> = {
  hipX: [-40, 40],
  hipY: [-215, -135],
  body: [-25, 25],
  head: [-25, 25],
  shrug: [-12, 12],
  handLX: [-160, 160],
  handLY: [-400, -70],
  handRX: [-160, 160],
  handRY: [-400, -70],
  wristL: [-100, 100],
  wristR: [-100, 100],
  palmL: [0.5, 1],
  palmR: [0.5, 1],
  footLX: [-80, 20],
  footLY: [-70, -22],
  footRX: [-20, 80],
  footRY: [-70, -22],
  footL: [-25, 25],
  footR: [-25, 25],
  turn: [0.65, 1.1],
};
const unit = (v: unknown) => num(v, 0, 1);
export function validateProfile(input: unknown): string[] {
  if (!isRecord(input))
    return ['performance must be a character profile object.'];
  const p = input as unknown as CharacterProfile,
    ids = new Set(animations().map((c) => c.id));
  const tendencies = Object.entries(p.throwingStyle?.tendencies ?? {});
  const errors = failures([
    [!!p.id && p.version === 1, 'A version 1 character id is required.'],
    [
      text(p.name, 80),
      'name must be a non-empty string of at most 80 characters.',
    ],
    ...PERSONALITY_KEYS.map(
      (name): Check => [
        unit(p.personality?.[name]),
        `${name} must be between 0 and 1.`,
      ],
    ),
    ...(['speed', 'flatness', 'accuracy'] as const).map(
      (name): Check => [
        unit(p.throwingStyle?.[name]),
        `throwingStyle.${name} must be between 0 and 1.`,
      ],
    ),
    [
      tendencies.some(([, w]) => w !== undefined && w > 0),
      'At least one positive shot tendency is required.',
    ],
    [
      tendencies.every(
        ([id, w]) => SHOT_STYLES.includes(id as ShotStyle) && num(w, 0, 100),
      ),
      'Unknown or invalid shot tendency.',
    ],
    ...Object.entries(p.pools ?? {}).map(
      ([category, pool]): Check => [
        (ANIMATION_CATEGORIES as readonly string[]).includes(category) &&
          Array.isArray(pool) &&
          pool.length > 0 &&
          pool.every((id) => typeof id === 'string' && ids.has(id)),
        'Invalid animation pool: ' + category,
      ],
    ),
    ...signatureChecks(p.signatures, ids),
    ...Object.entries(p.overrides ?? {}).map(
      ([id, clip]): Check => [
        ids.has(id) && overrideOk(clip),
        'Invalid authored animation override: ' + id,
      ],
    ),
  ]);
  return p.gameplay ? [...errors, ...gameplayErrors(p)] : errors;
}
function signatureChecks(
  signatures: CharacterProfile['signatures'],
  ids: Set<string>,
): Check[] {
  if (!Array.isArray(signatures))
    return [[false, 'signatures must be an array.']];
  return Array.from(
    signatures,
    (s): Check => [
      !!s &&
        ids.has(s.id) &&
        unit(s.chance) &&
        int(s.cooldown, 1, 99) &&
        Array.isArray(s.tags),
      'Invalid signature animation.',
    ],
  );
}
function overrideOk(clip: Choreography | undefined) {
  const keys = clip?.keys;
  return (
    Array.isArray(keys) &&
    keys.length >= 2 &&
    keys.length <= 24 &&
    keys[0]?.at === 0 &&
    keys.at(-1)?.at === 1 &&
    keys.every(
      (k, i) =>
        num(k.at, 0, 1) &&
        !(i > 0 && k.at <= (keys[i - 1]?.at ?? -Infinity)) &&
        !!k.pose &&
        Object.entries(k.pose).every(([key, v]) => {
          const range = OVERRIDE_BOUNDS[key];
          return !!range && num(v, range[0], range[1]);
        }),
    )
  );
}
function gameplayErrors(p: CharacterProfile): string[] {
  const g: unknown = p.gameplay;
  if (!isRecord(g)) return ['Gameplay must be an object.'];
  const { core, events, abilities, animations: aliases } = g as GameplayProfile;
  const traits = [core ?? {}, ...Object.values(events ?? {})];
  return [
    ...failures([
      [!events || isRecord(events), 'Gameplay events must be named objects.'],
      ...traits.map(
        (values): Check => [
          isRecord(values) &&
            Object.entries(values).every(([key, v]) => !!key && unit(v)),
          'Gameplay traits must be named numbers between 0 and 1.',
        ],
      ),
      [
        !abilities ||
          (Array.isArray(abilities) &&
            abilities.every((v) => typeof v === 'string')),
        'Gameplay abilities must be named IDs.',
      ],
      [
        !aliases || Object.values(aliases).every((v) => typeof v === 'string'),
        'Gameplay animation overrides must be named clips.',
      ],
    ]),
    ...(aliases ? markerErrors(p, aliases) : []),
  ];
}
/** Aliases that drop a marker the engine depends on would wedge the event
 * relying on it (cornhole's `throwing` state waits for `release`; see
 * `REQUIRED_CLIP_MARKERS`). Reject them at install time so a bad character
 * pack fails fast with a clear error instead of soft-locking a match.
 * Unknown targets are caught at runtime by `AnimationComponent.resolve`,
 * which falls back to the canonical clip, so only marker-lacking registered
 * clips are errors here. */
function markerErrors(p: CharacterProfile, aliases: Record<string, string>) {
  const bad = Object.entries(aliases)
    .filter(([id]) => resolveGameplayClip(p, id, animation).rejected)
    .map(([id, target]) => `${id} -> ${target}`);
  return bad.length
    ? [
        'Gameplay animation overrides must keep required markers: ' +
          bad.join(', '),
      ]
    : [];
}
