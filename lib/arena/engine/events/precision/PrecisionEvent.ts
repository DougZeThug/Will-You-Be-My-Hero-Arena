import type {
  PlayableArenaEvent,
  EventContext,
  LiveView,
} from '../../core/LiveTypes';
import type { PrecisionPhase } from '../../characters/CharacterStates';
import type {
  ArenaCharacter,
  ThrowContact,
} from '../../characters/ArenaCharacter';
import type { ActionPayload } from '../../controllers/ControllableEntity';
import type { ClipMarker } from '../../animation/AnimationEvents';
import { clamp } from '../../../math';
import type { InputFrame } from '../../input/InputActions';
import {
  placement,
  boardDepthScale,
  BAG_REST_FLATTEN,
} from '../../../equipment-geometry';
import { HOLE_HALF } from '../../../board-geometry';
import { timingGrade } from '../../input/TimingWindow';
import { PrecisionActionMap } from './PrecisionActionMap';
import {
  SHOTS,
  BAGS_PER_PLAYER,
  CLUTCH_AFTER_BAGS,
  HOLE_POINTS,
  BOARD_POINTS,
  shotOfCommand,
  type ShotId,
} from './PrecisionConstants';
import { SINGLE_SCREEN_WORLD_WIDTH } from '../StageConstants';
/** Where each thrower stands: inside the throwing line, one depth row each. */
const START_X = [215, 345, 280, 190];
/** Landing drift per unit of power error outside the release window's blend (stage px). */
const MISS_X = 490,
  MISS_Y = 60,
  /**
   * The AI's timing error per throw, in units of AI_SCALE (the release window
   * of a 0.6 shot skill): uniform from AI_EARLY early to AI_LATE late. A fixed
   * scale lets a card with a wider window land more of them; misses lean
   * short, where the board is long, rather than long off its back edge.
   */
  AI_SCALE = 0.04,
  AI_EARLY = 4,
  AI_LATE = 1.6,
  /**
   * A watchdog for `throwing`: the throw clip's `release` marker fires at
   * 0.44 s of a 0.78 s clip (0.702 s with the `quickRelease` ability). If a
   * `gameplay.animations` alias replaces the clip with a markerless one, the
   * marker never fires and the event would wedge forever. Sibling transient
   * states already have hard caps (`entrance` 1.45 s, `charging` 2.2 s,
   * `result` 1.2 s; FightingEvent 60 s; RunningEvent 40 s); this synthesizes
   * the release once the clip has had time to play, so any alias still
   * progresses the match instead of soft-locking the session.
   */
  THROW_TIMEOUT = 1.0;
import {
  precisionTarget,
  flightPosition,
  launchPace,
  resolvePrecisionLanding,
  type PrecisionBag,
  type PrecisionFlight,
} from './PrecisionPhysics';
export class PrecisionEvent implements PlayableArenaEvent {
  id = 'cornhole';
  private ctx!: EventContext;
  private turn = 0;
  private throws = 0;
  private state: PrecisionPhase = 'entrance';
  private phaseAt = 0;
  private chargeAt = 0;
  private throwAt = 0;
  private shot: ShotId = 'flat';
  private aim = { x: 0, y: 0 };
  private flight?: PrecisionFlight;
  private bags: PrecisionBag[] = [];
  private message = 'Cards to court';
  private complete = false;
  private perfect = false;
  private releasePower = 0;
  private releaseWindow = 0;
  /** Precision mode at the release action (it narrows the scatter). Latched
   * with the window, so the throw does not depend on when the bag leaves. */
  private releasePrecision = false;
  /** The AI's seeded timing error for the throw in progress (drawn once per throw). */
  private aiError?: { throw: number; value: number };
  /** Fixed steps until a counted throw fires (a character whose presentation
   * times its own release); undefined while the clip marker fires it. */
  private launchIn?: number;
  private serial = 0;
  initialize(context: EventContext) {
    this.ctx = context;
  }
  registerControls() {
    return PrecisionActionMap;
  }
  createParticipants() {
    this.ctx.characters.forEach((c, i) => {
      c.body.x = START_X[i] ?? 215;
      c.body.y = 650 - i * 72;
      c.body.scale = i === 0 ? 0.84 : 0.74;
      c.substate = 'waiting';
      c.attach({
        can: (a) => this.can(c, a),
        perform: (a, p) => this.action(c, a, p),
      });
    });
  }
  start() {
    this.phaseAt = this.ctx.time();
    this.ctx.characters.forEach((c) =>
      c.startAction(c.personality.choose('entrance')),
    );
  }
  private active() {
    return this.ctx.characters[this.turn];
  }
  private can(c: ArenaCharacter, a: string) {
    if (c !== this.active() || this.complete) return false;
    if (shotOfCommand(a) || a === 'precision')
      return ['aiming', 'charging'].includes(this.state);
    if (a === 'charge') return this.state === 'aiming';
    if (a === 'release') return this.state === 'charging';
    return false;
  }
  private action(c: ArenaCharacter, a: string, _p: ActionPayload) {
    const selected = shotOfCommand(a);
    if (selected) {
      this.shot = selected;
      this.message =
        this.state === 'charging' ? this.chargeMessage() : this.aimMessage();
      return true;
    }
    if (a === 'precision') {
      const ability = c.abilities.activate(
        'precisionMode',
        this.ctx.time(),
        c.stamina,
      );
      if (!ability) return false;
      c.stamina -= ability.cost;
      this.message = 'Precision mode';
      return true;
    }
    if (a === 'charge') {
      this.state = c.substate = 'charging';
      this.chargeAt = this.ctx.time();
      c.startAction(c.personality.choose('ritual'));
      this.message = this.chargeMessage();
      return true;
    }
    if (a === 'release') {
      this.releasePower = this.power();
      this.releaseWindow = this.window();
      this.releasePrecision = c.abilities.enabled(
        'precisionMode',
        this.ctx.time(),
      );
      this.perfect =
        timingGrade(this.releasePower, this.ideal(), this.releaseWindow)
          .grade === 'perfect';
      this.state = c.substate = 'throwing';
      this.throwAt = this.ctx.time();
      c.startAction(SHOTS[this.shot].clip);
      // WHEN the bag leaves only: a rig that times its own swing reports the
      // step its hand lets go. Power, window and precision are fixed above;
      // the scatter is drawn at the launch, in the same RNG order as ever.
      // The count never outlasts the watchdog.
      const steps = c.planThrowRelease?.();
      this.launchIn =
        steps === undefined || !Number.isFinite(steps)
          ? undefined
          : Math.min(
              Math.ceil(THROW_TIMEOUT * 60),
              Math.max(1, Math.round(steps)),
            );
      this.message = this.perfect
        ? 'Perfect release'
        : this.releasePower < this.ideal()
          ? 'Early release'
          : 'Late release';
      if (this.perfect)
        this.ctx.emit({ kind: 'haptic', name: 'perfectRelease', player: c.id });
      return true;
    }
    return false;
  }
  private shotName() {
    return SHOTS[this.shot].label;
  }
  private aimMessage() {
    return `${this.active().profile.name}: aim, hold charge, then release · Shot: ${this.shotName()}`;
  }
  private chargeMessage() {
    return `Release in the teal window · Shot: ${this.shotName()}`;
  }
  private ideal() {
    return 0.7 + (215 - this.active().body.x) / 1400;
  }
  /** Half-width of the teal release band in power units: ±0.040 (±60 ms) for a 0.6 shot skill, ±0.050 at 0.9, plus precision mode and clutch. */
  private window() {
    const c = this.active();
    return (
      0.02 +
      c.stats.event('cornhole', SHOTS[this.shot].skill, 0.6) / 30 +
      (c.abilities.enabled('precisionMode', this.ctx.time()) ? 0.015 : 0) +
      (this.throws >= this.ctx.characters.length * CLUTCH_AFTER_BAGS &&
      c.abilities.has('clutchPerformer')
        ? 0.01
        : 0)
    );
  }
  private power() {
    return clamp((this.ctx.time() - this.chargeAt) / 1.5, 0, 1.2);
  }
  /** Fire the throw (from the `release` marker, the counted release step of a
   * rig that times its own swing, or the THROW_TIMEOUT watchdog). */
  private releaseBag(c: ArenaCharacter, counted = false) {
    const target = precisionTarget(),
      error = this.releasePower - this.ideal(),
      accuracy = c.stats.event(
        'cornhole',
        'accuracy',
        c.profile.throwingStyle.accuracy,
      ),
      spread =
        (1 - accuracy) *
        22 *
        (this.releasePrecision ? 0.4 : 1),
      // Inside the window the miss grows linearly to an edge offset that still
      // lands in the hole after the widest scatter, with a pixel to spare.
      // The hole is the drawn ellipse, so drift and scatter are measured in
      // its units (half-axes less the pixel): by the triangle inequality the
      // landing stays inside when the drift's normalised length plus the
      // scatter's worst normalised length (a half-spread on each axis) is
      // under 1. Between one and two windows it blends back to the full drift,
      // and beyond two windows a miss lands exactly where it always has.
      w = this.releaseWindow,
      miss = Math.abs(error),
      hx = (HOLE_HALF.x - 1) * boardDepthScale(0),
      hy = (HOLE_HALF.y - 1) * boardDepthScale(0),
      edge = Math.max(
        0,
        (1 - (spread / 2) * Math.hypot(1 / hx, 1 / hy)) /
          Math.hypot(1 / hx, MISS_Y / MISS_X / hy),
      ),
      blend = Math.min(1, Math.max(0, (miss - w) / w)),
      drift =
        miss > 2 * w
          ? { x: miss * MISS_X, y: miss * MISS_Y }
          : miss <= w
            ? { x: (miss / w) * edge, y: ((miss / w) * edge * MISS_Y) / MISS_X }
            : {
                x: edge + blend * (2 * w * MISS_X - edge),
                y:
                  (edge * MISS_Y) / MISS_X +
                  blend * (2 * w * MISS_Y - (edge * MISS_Y) / MISS_X),
              };
    this.flight = {
      id: 'live-bag-' + this.serial++,
      owner: c.id,
      origin: c.hand(this.ctx.time()),
      target: {
        x:
          target.x +
          this.aim.x * 115 +
          Math.sign(error) * drift.x +
          (this.ctx.random() - 0.5) * spread,
        y:
          target.y +
          this.aim.y * 48 +
          drift.y +
          (this.ctx.random() - 0.5) * spread,
      },
      age: 0,
      duration: SHOTS[this.shot].duration,
      arc: SHOTS[this.shot].arc,
      spin: SHOTS[this.shot].spin,
    };
    // Display only: a counted throw leaves at the drawn hand's pace and is
    // shown in the hand on its launch step (see `update`).
    const hand = counted ? c.throwHandVelocity?.() : undefined;
    if (hand) this.flight.launch = launchPace(this.flight, hand);
    this.state = c.substate = 'flight';
    this.launchIn = undefined;
    this.ctx.emit({ kind: 'audio', name: 'release', player: c.id });
  }
  onCharacterEvent(c: ArenaCharacter, m: ClipMarker) {
    if (
      m.name !== 'release' ||
      c !== this.active() ||
      this.state !== 'throwing' ||
      // A counted throw fires on its step, not on the clip marker.
      this.launchIn !== undefined
    )
      return;
    this.releaseBag(c);
  }
  update(dt: number) {
    const c = this.active(),
      time = this.ctx.time();
    if (this.state === 'entrance' && time - this.phaseAt > 1.45)
      this.nextPlayer();
    // A counted throw fires on its step: this runs after the characters'
    // update, so the rig has just reached its release pose. Otherwise the
    // watchdog covers a markerless throw clip; see THROW_TIMEOUT.
    // A counted bag is still in the hand on its launch step and flies from
    // the next one (every counted flight lands one step later, consistently);
    // a marker-fired bag keeps its first step, as it always had.
    let inHand = false;
    if (this.state === 'throwing') {
      if (this.launchIn !== undefined) {
        if (--this.launchIn <= 0) {
          this.releaseBag(c, true);
          inHand = true;
        }
      } else if (time - this.throwAt > THROW_TIMEOUT) this.releaseBag(c);
    }
    if (['aiming', 'charging'].includes(this.state)) {
      c.body.x = clamp(c.body.x + c.moveIntent.x * dt * 35, 165, 350);
      this.aim.x = clamp(this.aim.x + c.aimIntent.x * dt * 0.65, -1, 1);
      this.aim.y = clamp(this.aim.y + c.aimIntent.y * dt * 0.65, -1, 1);
      if (this.state === 'charging' && time - this.chargeAt > 2.2)
        this.action(c, 'release', {});
    }
    if (this.flight && !inHand) {
      this.flight.age += dt;
      if (this.flight.age >= this.flight.duration) {
        const bag = resolvePrecisionLanding(this.flight, this.bags, this.shot);
        for (const p of this.ctx.characters)
          p.score = this.bags
            .filter((b) => b.owner === p.id)
            .reduce((n, b) => n + b.points, 0);
        this.flight = undefined;
        const contact: ThrowContact =
          bag.points === HOLE_POINTS
            ? 'hole'
            : bag.points === BOARD_POINTS
              ? 'board'
              : 'miss';
        c.lastThrow = { contact };
        this.state = c.substate = 'result';
        this.phaseAt = time;
        this.throws++;
        this.message = `${c.profile.name}: ${bag.points === HOLE_POINTS ? 'in the hole — three points' : bag.points === BOARD_POINTS ? 'on the board — one point' : 'off the board'}`;
        c.react(
          c.personality.choose(
            bag.points ? 'celebration' : 'reaction',
            this.perfect ? 0.8 : 0.2,
          ),
        );
        this.ctx.emit({
          kind: 'audio',
          name: bag.points === HOLE_POINTS ? 'hole' : 'boardImpact',
          player: c.id,
        });
        this.ctx.emit({
          kind: 'effect',
          name:
            bag.points === HOLE_POINTS ? 'hole' : bag.points ? 'impact' : 'miss',
          x: bag.x,
          y: bag.y,
          intensity: 0.3,
        });
        if (bag.points === HOLE_POINTS)
          this.ctx.emit({ kind: 'camera', name: 'hole', intensity: 0.5 });
      }
    }
    if (this.state === 'result' && time - this.phaseAt > 1.2) {
      if (this.throws >= this.ctx.characters.length * BAGS_PER_PLAYER) {
        this.complete = true;
        this.state = 'finished';
        this.finish();
      } else {
        this.turn = (this.turn + 1) % this.ctx.characters.length;
        this.nextPlayer();
      }
    }
  }
  private nextPlayer() {
    this.state = 'aiming';
    this.phaseAt = this.ctx.time();
    this.aim = { x: 0, y: 0 };
    this.ctx.characters.forEach((c) => {
      c.substate = c === this.active() ? 'aiming' : 'waiting';
      c.animation.idle = c.personality.choose('idle');
    });
    // Start on the character's favourite of the shots the player can select,
    // so the default can always be chosen again.
    const favourite = Object.entries(
      this.active().profile.throwingStyle.tendencies,
    )
      .filter(([shot]) => shot in SHOTS)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0] as ShotId | undefined;
    this.shot = favourite ?? 'flat';
    this.message = this.aimMessage();
  }
  ai(c: ArenaCharacter, time: number): InputFrame {
    const values: InputFrame['values'] = {
      move: { x: 0, y: 0 },
      aim: { x: 0, y: 0 },
    };
    if (c === this.active()) {
      if (this.state === 'aiming' && time - this.phaseAt > 0.4)
        values.charge = 1;
      if (this.state === 'charging') {
        // One seeded timing error per throw, on the same scale for every
        // thrower, so a card with a wider window is perfect more often.
        if (this.aiError?.throw !== this.throws)
          this.aiError = {
            throw: this.throws,
            value: this.ctx.random() * (AI_EARLY + AI_LATE) - AI_EARLY,
          };
        values.charge =
          this.power() < this.ideal() + this.aiError.value * AI_SCALE ? 1 : 0;
      }
    }
    return { values, family: 'ai', connected: true };
  }
  onPause() {
    if (this.state === 'charging') {
      this.state = this.active().substate = 'aiming';
      this.active().cancelAction();
      this.message = this.aimMessage();
    }
  }
  resolveOutcome() {
    const high = Math.max(...this.ctx.characters.map((c) => c.score));
    return {
      finished: this.complete,
      winners: this.complete
        ? this.ctx.characters.filter((c) => c.score === high).map((c) => c.id)
        : [],
    };
  }
  finish() {
    this.message = 'Final score';
    const winners = this.resolveOutcome().winners;
    this.ctx.characters.forEach((c) => {
      c.substate = 'finished';
      if (winners.includes(c.id)) c.celebrate(1);
    });
  }
  cleanup() {
    this.flight = undefined;
    this.bags = [];
  }
  view(): LiveView {
    const c = this.active(),
      target = precisionTarget();
    return {
      title: 'Cornhole',
      stage: { equipment: [placement('cornhole', 0)] },
      phase: this.state,
      message: this.message,
      time: this.ctx.time(),
      ...this.resolveOutcome(),
      scores: Object.fromEntries(
        this.ctx.characters.map((c) => [c.id, c.score]),
      ),
      attempts: Object.fromEntries(
        this.ctx.characters.map((player, index) => [
          player.id,
          {
            total: BAGS_PER_PLAYER,
            remaining: Math.max(
              0,
              BAGS_PER_PLAYER -
                Math.floor(this.throws / this.ctx.characters.length) -
                (index < this.throws % this.ctx.characters.length ? 1 : 0),
            ),
          },
        ]),
      ),
      camera: 'static',
      worldWidth: SINGLE_SCREEN_WORLD_WIDTH,
      active: c.id,
      target: ['aiming', 'charging'].includes(this.state)
        ? { x: target.x + this.aim.x * 115, y: target.y + this.aim.y * 48 }
        : undefined,
      meters:
        this.state === 'charging'
          ? {
              label: 'Release timing',
              value: this.power() / 1.2,
              target: this.ideal() / 1.2,
              window: this.window() / 1.2,
            }
          : undefined,
      objects: [
        ...this.bags
          .filter((b) => b.points === BOARD_POINTS)
          .map((b) => ({ ...b, flatten: BAG_REST_FLATTEN, kind: 'bag' as const })),
        ...(this.flight
          ? [
              {
                id: this.flight.id,
                owner: this.flight.owner,
                kind: 'bag' as const,
                ...flightPosition(this.flight),
              },
            ]
          : ['aiming', 'charging', 'throwing'].includes(this.state)
            ? [
                {
                  id: 'held',
                  owner: c.id,
                  kind: 'bag' as const,
                  ...c.hand(this.ctx.time()),
                },
              ]
            : []),
      ],
    };
  }
}
