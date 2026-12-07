import * as Phaser from 'phaser';
import { NativeAnimator } from './NativeAnimator';
import {
  addPlayFighting,
  addPlayRunning,
  JUMP_FRAMES,
  SLIDE_FRAMES,
  SLIDE_HAND_BACK_PHASE,
  SLIDE_HEAD_TRAIL,
  STEP_PLANT,
} from './authoring/play';
import { MotionPlanner } from './motion/MotionPlanner';
import { MotionContacts } from './motion/MotionContacts';
import {
  gaitStartEvents,
  landingEvents,
} from './motion/GaitEvents';
import { CharacterMotor } from '../../lib/arena/engine/movement/CharacterMotor';
import type { MotionEvent } from '../../lib/arena/engine/motion/MotionTypes';
import { motionProfiles } from '../../lib/arena/engine/motion/MotionProfiles';
import { semanticClip } from '../../lib/arena/engine/animation/LiveClips';
import { AI_BAR_LOOKAHEAD } from '../../lib/arena/engine/events/running/RunningConstants';
import type {
  CharacterRig,
  RigDriveFrame,
  SocketName,
} from '../../lib/arena/engine/characters/CharacterRig';
import {
  ARENA_STANDING_HEIGHT,
  displayScale,
} from '../loongbones/side-rig/anatomy';
import { SIDE_RIG_SOCKETS } from '../loongbones/arena/sideRigSockets';
import type { WeightedRigDefinition } from '../loongbones/arena/RigDefinition';

/** World px per unit body scale of the Play puppet, so a side-view runner
 * stands exactly as tall as the puppet it replaces (both are 5'8"). */
const PLAY_RIG_HEIGHT = 307;
/** The live session's fixed simulation step; body velocities change only on it. */
const SIM_STEP = 1 / 60;
/** Play runs at 1.7-2.7 m/s in body terms. A real run at that speed covers
 * about 1.5 m per stride cycle, twice the Lab proof's short measured-cadence
 * strides, so the stride is doubled instead of stretching the legs to their
 * reach limit. The arms swing back past the hip (the proof kept both hands
 * ahead of the chest). */
const PLAY_GAIT = { strideScale: 2, armBias: 14, armGain: 1.1 };
/** A facing change (a cross-up) turns as a quick paper flip over this many
 * seconds of presented time instead of mirroring in one frame. */
const FLIP_SECONDS = 0.1;
/** The slide's get-up plays at this rate (the authored 18 frames in 12), so
 * the runner is up and running with the simulation instead of still rising
 * well after it. Faster than this pulls the hips backward at running speed. */
const SLIDE_RISE_RATE = 1.5;
/** The head stays at slide height for the first part of the get-up, so the
 * get-up may start this long before the head is past the bar. */
const SLIDE_RISE_LEAD = 0.08;

/**
 * Side-view (profile) character for Play, on the Human Motion native
 * animator: measured-reference gaits, world-space foot locks, touchdown
 * blends and support compression, a complete far arm and the rear-garment
 * view when facing left.
 *
 * The event simulation stays the only authority for position, speed, jumps
 * and results. Each frame its presented body is mirrored into the motor the
 * animator reads, so the gait is fitted to the real ground speed (planted
 * feet do not slide) and actions start from the simulation's own clip starts.
 */
export type PlayMotionEvent = 'running' | 'fighting';
/** Play combat actions → the Human Motion combat vocabulary. The light
 * attacks use the proof's near-arm jab; every bigger attack throws the Play
 * heavy strike (the proof's heavy punch is barely larger than its jab). */
const COMBAT: Record<string, string> = {
  'combat.jab': 'jab',
  'combat.cross': 'jab',
  'combat.heavy': 'play.heavy',
  'combat.uppercut': 'play.heavy',
  'combat.finisher': 'play.heavy',
  'combat.special': 'play.heavy',
  'combat.grapple': 'play.heavy',
  'combat.dodge': 'dodge',
  'combat.block': 'block',
  'combat.hit': 'combat.hit.play',
  'combat.heavyHit': 'combat.heavyHit.play',
  'combat.defeat': 'play.knockdown',
};
export class PlayMotionRig implements CharacterRig {
  readonly root: Phaser.GameObjects.Container;
  readonly backend = 'loongbones-side-motion';
  private animator?: NativeAnimator;
  private planner?: MotionPlanner;
  private motor?: CharacterMotor;
  private contacts = new MotionContacts();
  private revision = -1;
  private airborneSpeed = 0;
  /** Acceleration of the latest simulation step, held between steps. */
  private acceleration = { x: 0, y: 0 };
  private sinceVelocityChange = Infinity;
  private width = 1;
  /** The facing being flipped to, where the flip started (signed width) and
   * when; `drawn` is the signed facing currently drawn. */
  private flip = { to: 0, from: 1, at: 0 };
  private drawn = 1;
  private squash = { x: 1, y: 1 };
  /** Absolute scale of the native actor (source units → world px). */
  private actorScale = 0;
  /** Playback plan of the fitted action in progress: when the rig clip
   * reaches a step's `at` (clip seconds) it plays on at that step's `rate`.
   * A step with `handBack` also re-phases the hidden gait to reach `phase`
   * (default 0, its near-foot contact) that many seconds later. */
  /** Revision of a reaction that is held on its last pose instead of handing
   * back to the stance (the knockdown). */
  private held?: number;
  private guardHit?: number;
  private pace?: {
    revision: number;
    steps: { at: number; rate: number; handBack?: number; phase?: number }[];
  };
  constructor(
    private scene: Phaser.Scene,
    readonly definition: WeightedRigDefinition,
    private scale: number,
    readonly event: PlayMotionEvent = 'running',
  ) {
    // The native actor is placed in world space (its foot locks are world
    // points); the root stays at the origin so socket() is world space too.
    this.root = scene.add.container(0, 0);
  }
  private actorScaleFor(laneScale: number) {
    return (
      (this.definition.scale * PLAY_RIG_HEIGHT * laneScale) /
      ARENA_STANDING_HEIGHT
    );
  }
  private build(frame: RigDriveFrame) {
    const id = this.definition.id;
    const scale = this.actorScaleFor(this.scale);
    this.actorScale = scale;
    this.animator = new NativeAnimator(
      this.scene,
      { ...this.definition, scale },
      {
        directional: true,
        extend: (library, id) => {
          addPlayRunning(library, id);
          addPlayFighting(library, id);
        },
        // Fighters close distance in short guarded steps (the proof's own
        // tuning); only runners need the long Play stride.
        gait: this.event === 'running' ? PLAY_GAIT : undefined,
      },
    );
    // Ratio to the 371 px Lab reference: motor and stride fitting only.
    const display = displayScale(this.definition, scale);
    this.motor = new CharacterMotor(motionProfiles[id], {
      x: frame.x,
      y: frame.y,
    });
    this.motor.verticalScale = display;
    this.planner = new MotionPlanner(
      this.animator.library.metadata,
      this.motor.profile,
      display,
    );
    if (this.event === 'fighting') {
      // Guard stance and guard-carrying gaits; facing follows the opponent.
      this.motor.steerFacing = false;
      this.planner.idle = 'combatNeutral';
      this.planner.locomotionVariants = Object.fromEntries(
        ['walk', 'jog', 'run', 'sprint'].map((id) => [id, 'combat.' + id]),
      );
      this.planner.request('combatNeutral', true);
    }
  }
  /** Start the rig's action for a new simulation clip. */
  private start(
    clip: string,
    substate: string,
    state: string,
    duration: number,
    speed: number,
  ) {
    const planner = this.planner!;
    if (clip === 'athletic.jump') {
      // The simulation leaves the ground on the jump input, so the hurdle
      // stride starts at takeoff and is fitted to the real airtime (one step
      // long, so it never ends before the body is down). From the apex the
      // gait underneath is lined up to make the landing its own contact.
      const jump = planner.clips.get('play.jump');
      if (jump && planner.graph.request(jump, true, 0)) {
        const state = planner.graph.get('action')!,
          air = JUMP_FRAMES / 60,
          rate = duration > 0 ? air / (duration + SIM_STEP) : 1;
        state.rate = rate;
        this.pace = {
          revision: state.revision,
          steps: [
            { at: air / 2, rate, handBack: air / 2 / rate - 2 * SIM_STEP },
          ],
        };
      }
    } else if (clip === 'running.slide') {
      // Drop at authored speed, hold the slide at least as long as the
      // simulation slides and until the head is past the bar, then get up.
      if (planner.request('slide', true)) {
        const state = planner.graph.get('action')!,
          { hold, exit, end } = SLIDE_FRAMES,
          // A bar is 60 px wide and is met about AI_BAR_LOOKAHEAD after the
          // input (the AI's timing, and the latest a player can leave it):
          // the head has to be past its far edge before it comes up.
          clear = 42 + SLIDE_HEAD_TRAIL * this.actorScale,
          past = AI_BAR_LOOKAHEAD + clear / Math.max(120, Math.abs(speed)),
          // The get-up ends with the simulation's slide when the head is
          // clear of the bar by then; a slow slide that leaves the head
          // under the bar holds on until it is out.
          getUp = (end - exit) / 60 / SLIDE_RISE_RATE,
          rise = Math.min(
            0.8,
            Math.max(duration - getUp, past - SLIDE_RISE_LEAD),
          ),
          held = Math.max(0.1, rise - hold / 60);
        this.pace = {
          revision: state.revision,
          steps: [
            { at: hold / 60, rate: (exit - hold) / 60 / held },
            {
              at: exit / 60,
              rate: SLIDE_RISE_RATE,
              handBack: getUp + SIM_STEP,
              phase: SLIDE_HAND_BACK_PHASE,
            },
          ],
        };
      }
    } else if (clip === 'running.stumble') planner.request('hit', true);
    else if (COMBAT[clip]) {
      const next = planner.clips.get(COMBAT[clip]);
      // A new action supersedes a reaction that is still settling: the
      // reaction layer would otherwise hold the arms over the new strike.
      if (next && next.layer !== 'reaction') planner.graph.remove('reaction');
      if (planner.request(COMBAT[clip], true)) {
        // A knocked-out fighter goes down and stays down.
        if (clip === 'combat.defeat')
          this.held = planner.graph.get('reaction')?.revision;
        else this.fitStrike(clip, duration);
      }
    }
    // Match-end wins finish the event; a mid-match taunt only celebrates.
    else if (substate === 'finished' || state === 'celebrating')
      planner.request('success', true);
  }
  /**
   * Land the rig's extension on the simulation's hit step. The simulation
   * arms the hitbox at its clip's `hitboxOn` marker (a third of the way in),
   * well before the proof's heavy punch extends at its authored speed, so the
   * contact ring used to fire with the fist still at the chin. The wind-up is
   * played faster (or slower) to put the full extension on that step, and the
   * recovery at a second rate to end with the simulation's clip.
   */
  private fitStrike(clip: string, duration: number) {
    const state = this.planner!.graph.get('action'),
      active = state?.clip.phases.find((p) => p.phase === 'active')?.at,
      marker = semanticClip(clip).markers.find((m) => m.name === 'hitboxOn');
    if (!state || !active || !marker || !(duration > 0)) return;
    // The hit is resolved on the last whole step before the marker time (the
    // rig has then been driven that many steps).
    const hit =
      (Math.ceil((marker.at * duration) / SIM_STEP - 1e-6) - 1) * SIM_STEP;
    if (!(hit > 0) || hit >= duration) return;
    state.rate = active / hit;
    this.pace = {
      revision: state.revision,
      steps: [
        {
          at: active,
          rate: (state.clip.duration - active) / (duration - hit),
        },
      ],
    };
  }
  /** Restart the gait hidden under a full-body action so that it reaches
   * `phase` (0 is its near-foot contact) in `seconds`, where the action
   * hands back. */
  private handBackGait(seconds: number, phase = 0) {
    const graph = this.planner!.graph,
      base = graph.get('base');
    if (!base?.clip.gait) return;
    const { clip, rate } = base,
      cycles = (seconds * rate) / clip.duration;
    graph.remove('base');
    graph.request(clip, true, (((phase - cycles) % 1) + 1) % 1);
    graph.get('base')!.rate = rate;
  }
  drive(frame: RigDriveFrame) {
    if (!this.animator) {
      this.build(frame);
      this.flip = { to: frame.facing, from: frame.facing, at: frame.time };
    }
    this.squash = frame.squash;
    // A blow caught on the guard: a short recoil over the held block (the
    // simulation starts no clip for it).
    if (frame.guardHit !== this.guardHit) {
      this.guardHit = frame.guardHit;
      if (
        frame.guardHit !== undefined &&
        frame.substate === 'blocking' &&
        this.planner!.request('play.blockRecoil', true)
      )
        // A reaction replaces the action under it: put the guard back so
        // the recoil settles into the block, not the open stance.
        this.planner!.request('block', true);
    }
    // A new facing starts a paper flip from whatever is drawn now.
    if (frame.facing !== this.flip.to)
      this.flip = { to: frame.facing, from: this.drawn, at: frame.time };
    // Reduced motion: the new facing is drawn at once, with no paper flip.
    this.drawn = frame.reduced ? frame.facing : this.flipFacing(frame.time);
    // Reduced motion can flip mid-match: re-read it every drive, not just at
    // build, so the organic/secondary layer follows the live setting.
    this.animator!.organicEnabled = !frame.reduced;
    const animator = this.animator!,
      planner = this.planner!,
      motor = this.motor!;
    if (frame.clipRevision !== this.revision) {
      this.revision = frame.clipRevision;
      this.start(
        frame.clip,
        frame.substate,
        frame.state,
        frame.clipDuration,
        frame.vx,
      );
    }
    // A held guard ends when the simulation lets go of the block, not when
    // its short start-up clip ends.
    if (
      planner.graph.get('action')?.clip.id === 'block' &&
      frame.substate !== 'blocking'
    )
      planner.graph.remove('action');
    // Lane depth: a runner changing lane is drawn at the new lane's scale.
    // The IK solves against the animator's scale, so it changes there, not
    // only at the root, and planted feet stay planted.
    if (Math.abs(frame.scale - this.scale) > 1e-4) this.rescale(frame.scale);
    // Paused or held (hit-stop): keep the pose.
    if (!(frame.dt > 0)) return this.applyWidth();
    const dt = Math.min(0.1, frame.dt),
      wasGrounded = motor.grounded;
    // Velocities come from fixed simulation steps, so differentiate per step,
    // not per render frame: a frame with a new velocity measures the change
    // over at least one step and frames between steps hold it, so lean does
    // not spike and drop at refresh rates above 60 Hz. Once a whole step
    // passes without a change the body is not accelerating. The expiry sits
    // just under one step so the frame after the next step (at any refresh
    // rate) is the first that may clear it; at 60 Hz every frame is a step,
    // as before.
    this.sinceVelocityChange += dt;
    if (frame.vx !== motor.velocity.x || frame.vy !== motor.velocity.y) {
      const span = Math.max(SIM_STEP, dt);
      this.acceleration = {
        x: (frame.vx - motor.velocity.x) / span,
        y: (frame.vy - motor.velocity.y) / span,
      };
      this.sinceVelocityChange = 0;
    } else if (this.sinceVelocityChange >= SIM_STEP * 0.99)
      this.acceleration = { x: 0, y: 0 };
    motor.acceleration = { ...this.acceleration };
    motor.velocity = { x: frame.vx, y: frame.vy };
    motor.position = { x: frame.x, y: frame.y };
    const falling = (motor.height - frame.z) / dt;
    motor.height = frame.z;
    motor.grounded = frame.z <= 0.5;
    if (!motor.grounded) this.airborneSpeed = Math.max(0, falling);
    // The pose mirrors when the flip passes edge-on (its sign changes), so
    // the drawing, garment view and foot locks change side together while
    // the figure is a sliver, never as a one-frame swap.
    motor.facing = motor.facingTarget = Math.sign(this.drawn);
    motor.turning = false;
    // The hurdle stride ends on the landing: the gait takes the contact.
    const landed = !wasGrounded && motor.grounded,
      stride = landed && planner.graph.get('action')?.clip.id === 'play.jump';
    if (stride) planner.graph.remove('action');
    const oldGait = planner.graph.get('base')?.revision;
    planner.locomotion(motor);
    const action = planner.graph.get('action'),
      pace = this.pace;
    if (pace && action?.revision === pace.revision)
      while (pace.steps.length && action.time >= pace.steps[0].at) {
        const step = pace.steps.shift()!;
        action.rate = step.rate;
        if (step.handBack !== undefined)
          this.handBackGait(step.handBack, step.phase);
      }
    // A held reaction plays up to its last pose and stops there, whatever
    // the frame time, so it never completes and hands back.
    const reaction = planner.graph.get('reaction');
    if (reaction && reaction.revision === this.held)
      reaction.rate = Math.min(
        1,
        Math.max(
          0,
          (reaction.clip.duration - SIM_STEP / 2 - reaction.time) / dt,
        ),
      );
    const active = reaction ?? planner.graph.get('action');
    // Full-body actions own contacts; the gait keeps its phase underneath.
    const events: MotionEvent[] = planner.graph
      .advance(dt, frame.time)
      .filter((e) => !e.foot || !active || e.clip === active.clip.id);
    const gait = planner.graph.get('base');
    if (!active && gait?.clip.gait && oldGait !== gait.revision) {
      events.push(
        ...gaitStartEvents(gait, gait.clip.gait.stance, frame.time, 0),
      );
    }
    // An authored step lands: lock that foot where it has just been drawn.
    for (const e of events)
      if (e.name === STEP_PLANT && e.foot && e.clip === active?.clip.id) {
        animator.feet.release(e.foot);
        animator.feet.plant(e.foot, animator.joint(e.foot + 'Ankle'));
      }
    let impact = 0;
    if (landed) {
      impact = this.airborneSpeed;
      // After a hurdle stride the feet plant from the gait, not together.
      events.push(
        ...landingEvents(frame.time, 'land').filter((e) => !stride || !e.foot),
      );
    }
    this.contacts.update(dt, events, impact);
    planner.gaitResponse.update(motor, events, dt);
    animator.advance(
      planner,
      motor,
      dt,
      events,
      frame.time,
      { aim: { x: 0, y: 0 }, landingCompression: this.contacts.compression },
    );
    // Sort with the other lane objects by ground line, as the puppet does.
    animator.actor.setDepth(frame.y + 20);
    this.applyWidth();
  }
  private rescale(scale: number) {
    this.scale = scale;
    this.actorScale = this.actorScaleFor(scale);
    const display = displayScale(this.definition, this.actorScale);
    this.animator!.definition.scale = this.actorScale;
    this.motor!.verticalScale = display;
    this.planner!.displayScale = display;
  }
  /** Signed draw width of the facing flip: it eases from the old side
   * through edge-on to the new one, never quite zero. */
  private flipFacing(time: number) {
    const { to, from, at } = this.flip,
      u = Math.min(1, Math.max(0, (time - at) / FLIP_SECONDS));
    if (u >= 1) return to;
    const f = from + (to - from) * u * u * (3 - 2 * u);
    return Math.sign(f || to) * Math.max(0.04, Math.abs(f));
  }
  setViewWidth(width: number) {
    this.width = width;
    this.applyWidth();
  }
  /** Close the profile toward edge-on during a turn to the front view, and
   * apply the presentation squash. */
  private applyWidth() {
    if (!this.animator || !this.motor) return;
    // Scales about the actor origin on the ground line, so feet stay down.
    this.animator.actor.scaleX =
      this.actorScale *
      this.drawn *
      this.squash.x *
      Math.max(0.001, this.width);
    this.animator.actor.scaleY = this.actorScale * this.squash.y;
    this.animator.actor.setVisible(this.width > 0.01);
  }
  /** Hip height of the standing figure above its ground line, as a fraction
   * of the figure's height. */
  private static readonly HIP_HEIGHT = 0.42;
  groundContact() {
    const animator = this.animator,
      motor = this.motor;
    if (!animator || !motor?.grounded) return undefined;
    const pelvis = animator.joint('pelvis'),
      standing = PLAY_RIG_HEIGHT * this.scale * PlayMotionRig.HIP_HEIGHT,
      height = motor.position.y - pelvis.y,
      // Down from 60% of standing hip height (below any crouch or landing)
      // to 30%.
      u = Math.min(1, Math.max(0, (0.6 * standing - height) / (0.3 * standing)));
    if (!(u > 0)) return undefined;
    const xs = [
        pelvis.x,
        animator.joint('chest').x,
        animator.joint('rightAnkle').x,
        animator.joint('leftAnkle').x,
      ],
      low = Math.min(...xs),
      high = Math.max(...xs);
    return {
      x: (low + high) / 2,
      width: high - low + 50 * this.scale,
      weight: u * u * (3 - 2 * u),
    };
  }
  apply() {
    throw Error('The side-view motion rig is driven by the simulated body');
  }
  socket(name: SocketName) {
    return this.animator
      ? this.animator.joint(SIDE_RIG_SOCKETS[name])
      : { x: 0, y: 0 };
  }
  socketTransform(name: SocketName) {
    const q = this.socket(name);
    return {
      ...q,
      angle: name === 'throwingHand' && this.animator ? this.animator.hand().angle : 0,
    };
  }
  debugInfo() {
    return this.animator
      ? {
          runtimeRevision: 'play-side-motion-v1',
          clip: this.planner?.graph.get('reaction')?.clip.id ??
            this.planner?.graph.get('action')?.clip.id ??
            this.planner?.graph.get('base')?.clip.id,
          strideFit: this.planner?.strideFit,
          rig: this.animator.snapshot(),
        }
      : { runtimeRevision: 'play-side-motion-v1', pending: true };
  }
  destroy() {
    this.animator?.destroy();
    this.root.destroy();
  }
}
