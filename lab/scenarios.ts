import { DEFAULT_POLICY, type Sport } from '../lib/arena/model';
import { manifest } from '../lib/arena/assets';
import { RULES_VERSION, simulate, hash } from '../lib/arena/simulation';
import { attemptBeats, completionTime } from '../lib/arena/match-timeline';
import { bindingsFor } from '../lib/arena/engine/input/InputBindings';
import type { LiveConfig } from '../lib/arena/engine/core/LiveTypes';

export interface Scenario {
  id: string;
  version: number;
  label: string;
  description: string;
  kind: 'recorded' | 'live';
  sport: Sport | 'running' | 'fighting';
  seed: string;
}
export interface ScenarioOptions {
  seed?: string;
  checkpoint?: string;
}
export interface Checkpoint {
  name: string;
  time: number;
}
const define = (
  id: string,
  label: string,
  kind: Scenario['kind'],
  sport: Scenario['sport'],
  description: string,
  extra: Partial<Scenario> = {},
): Scenario => ({
  id,
  version: 1,
  label,
  kind,
  sport,
  description,
  seed: `arena-lab:${id}:v1`,
  ...extra,
});
export const SCENARIOS: readonly Scenario[] = [
  define(
    'cornhole-performance',
    'Cornhole · current Watch performance',
    'recorded',
    'cornhole',
    'Current recorded-cornhole Watch path in ArenaScene: shared performance provider, controller, native adapter, side-view-v3 assets, and immutable recorded timing.',
    { seed: 'arena-lab:cornhole-recorded:v1' },
  ),
  define(
    'basketball-recorded',
    'Basketball · recorded',
    'recorded',
    'basketball',
    'Existing recorded shooting, hoop contact and score reveal.',
  ),
  define(
    'football-recorded',
    'Football throwing · recorded',
    'recorded',
    'football',
    'Existing recorded football release, flight and target resolution.',
  ),
  define(
    'beer-pong-recorded',
    'Beer pong · recorded',
    'recorded',
    'pong',
    'Existing recorded ball flight, cup contact and score reveal.',
  ),
  define(
    'keyboard-cornhole',
    'Keyboard · live cornhole',
    'live',
    'cornhole',
    'P0 keyboard, P1 AI. Focus the canvas; WASD move, arrows aim, Space charge/release, J/K/L/E shot selection.',
  ),
  define(
    'controller-cornhole',
    'Controller · live cornhole',
    'live',
    'cornhole',
    'P0 browser gamepad slot 0, P1 AI. Real hardware by default. Virtual input is explicitly opt-in.',
  ),
  define(
    'running-live',
    'Running · live',
    'live',
    'running',
    'P0 keyboard, P1 AI. Continuous movement, obstacles, stamina and finish conditions.',
  ),
  define(
    'fighting-live',
    'Fighting · live',
    'live',
    'fighting',
    'P0 keyboard, P1 AI. Movement, attacks, blocking, hit reactions and buffered commands.',
  ),
];
export function resolveScenario(
  id: string,
  options: ScenarioOptions = {},
): Scenario {
  const found = SCENARIOS.find((s) => s.id === id);
  if (!found) throw Error(`Unknown scenario: ${id}`);
  const seed = options.seed ?? found.seed;
  if (typeof seed !== 'string' || !seed.trim() || seed.length > 120)
    throw Error('Seed must contain 1–120 characters.');
  return { ...found, seed };
}
export function createRecording(s: Scenario) {
  const recording = simulate({
    id: `lab:${s.id}:${s.seed}`,
    seed: s.seed,
    sport: s.sport as Sport,
    participants: [
      {
        userId: 'user-dan',
        cardId: 'card-dan',
        copyId: 'lab-dan',
        strategy: 'steady',
      },
      {
        userId: 'user-doug',
        cardId: 'card-doug',
        copyId: 'lab-doug',
        strategy: 'steady',
      },
    ],
    mode: 'exhibition',
    tie: 'draw',
    secret: false,
    showcase: false,
    policy: { ...DEFAULT_POLICY },
    rulesVersion: RULES_VERSION,
    createdAt: '2026-09-11T00:00:00.000Z',
    characterAssets: [
      manifest('card-dan', 'dan', 'human'),
      manifest('card-doug', 'doug', 'human'),
    ],
  });
  const first = recording.attempts[0],
    beats = attemptBeats(first);
  const doug = recording.attempts.find((a) => a.actor === 1)!;
  return {
    recording,
    recordingHash: hash(JSON.stringify(recording)),
    checkpoints: [
      { name: 'intro', time: 0 },
      { name: 'anticipation', time: beats.anticipation },
      { name: 'release', time: first.releaseAt },
      { name: 'pre-release', time: first.releaseAt - 1 / 120 },
      { name: 'flight', time: (first.releaseAt + first.contactAt) / 2 },
      { name: 'landing', time: first.contactAt },
      { name: 'result', time: beats.result + 1 / 60 },
      { name: 'recovery', time: beats.reset },
      ...(s.id === 'cornhole-performance'
        ? [
            {
              name: 'doug-anticipation',
              time: attemptBeats(doug).anticipation,
            },
            { name: 'doug-release', time: doug.releaseAt },
            { name: 'doug-pre-release', time: doug.releaseAt - 1 / 120 },
            { name: 'doug-follow', time: doug.releaseAt + 0.25 },
            { name: 'doug-recovery', time: attemptBeats(doug).reset },
          ]
        : []),
      { name: 'finish', time: completionTime(recording) + 1.7 },
    ],
  };
}
export function liveConfig(s: Scenario): LiveConfig {
  return {
    event: s.sport,
    seed: s.seed,
    players: [
      {
        id: 'p0',
        cardId: 'card-doug',
        device: s.id === 'controller-cornhole' ? 'gamepad:0' : 'keyboard',
        bindings: bindingsFor(0),
      },
      { id: 'p1', cardId: 'card-dan', device: 'ai', bindings: bindingsFor(1) },
    ],
  };
}
