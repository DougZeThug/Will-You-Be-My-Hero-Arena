import type { CharacterProfile } from './CharacterProfile';
import type { PuppetAsset } from '../../puppet-geometry';
import type { PuppetPose } from '../../puppet-motion';
import type {
  ControllableEntity,
  ActionPayload,
  EntityState,
} from '../controllers/ControllableEntity';
import type { Vector } from '../input/InputActions';
import { AnimationComponent } from './components/AnimationComponent';
import { PersonalityComponent } from './components/PersonalityComponent';
import { CharacterStats } from './components/CharacterStats';
import {
  AbilityComponent,
  defaultAbilities,
} from './components/AbilityComponent';
import type { ClipMarker } from '../animation/AnimationEvents';
import type { CharacterSubstate } from './CharacterStates';
/** Contact of a precision (cornhole) throw: hole, board or miss. */
export type ThrowContact = 'hole' | 'board' | 'miss';
export interface CharacterComponent {
  can(action: string): boolean;
  perform(action: string, payload: ActionPayload): boolean;
  update?(delta: number): void;
  marker?(marker: ClipMarker): void;
  cleanup?(): void;
}
export class ArenaCharacter implements ControllableEntity {
  body = { x: 200, y: 620, z: 0, vx: 0, vy: 0, vz: 0, facing: 1, scale: 0.83 };
  health = 100;
  stamina = 100;
  score = 0;
  state: EntityState = 'idle';
  substate: CharacterSubstate = 'ready';
  moveIntent: Vector = { x: 0, y: 0 };
  aimIntent: Vector = { x: 0, y: 0 };
  animation: AnimationComponent;
  personality: PersonalityComponent;
  stats: CharacterStats;
  abilities: AbilityComponent;
  private components: CharacterComponent[] = [];
  private presentedHand?: () => { x: number; y: number };
  private lastX?: number;
  /** Ground speed from actual displacement (px/s). Fighters move by intent,
   * not velocity, and aiming shuffles have no velocity at all; driving the
   * gait from `vx` left feet sliding under a slow or frozen cycle. */
  groundSpeed = 0;
  /** Body and pose at the start of the latest fixed step (render interpolation). */
  previous?: { body: ArenaCharacter['body']; pose: PuppetPose };
  /** Session times of the latest physical beats. Rules record them; only
   * presentation reads them (squash, dust), so they never affect results. */
  beats: Partial<Record<'takeoff' | 'land' | 'hit', number>> = {};
  /** Result of this character's latest precision throw. Rules record it; only
   * presentation reads it, so it never affects results. */
  lastThrow?: { contact: ThrowContact };
  /** A presentation that times its own live throw (the cornhole performance
   * rig) plans the release here. Called once at the release action, it
   * returns the whole fixed steps until the drawn hand lets go, counting the
   * character's next update as 1. Rules only count those steps to fire the
   * throw; power, landing and scoring never read them. Absent or undefined
   * (puppet rigs, headless sessions): the throw clip's `release` marker fires
   * the throw. */
  planThrowRelease?: () => number | undefined;
  /** The same presentation's drawn throwing hand velocity on the step it let
   * go (stage px per fixed step). Display only: the rules pace the bag's
   * first steps along its already decided path with it. */
  throwHandVelocity?: () => { x: number; y: number } | undefined;
  constructor(
    readonly id: string,
    readonly profile: CharacterProfile,
    random: () => number,
    geometry?: PuppetAsset,
  ) {
    this.animation = new AnimationComponent(profile, geometry);
    this.personality = new PersonalityComponent(profile, random);
    this.stats = new CharacterStats(profile);
    this.abilities = new AbilityComponent(
      profile.gameplay?.abilities ?? defaultAbilities(),
    );
    this.animation.idle = this.personality.choose('idle');
  }
  capturePrevious() {
    this.previous = { body: { ...this.body }, pose: { ...this.animation.pose } };
  }
  attach(component: CharacterComponent) {
    this.components.push(component);
  }
  move(direction: Vector) {
    this.moveIntent = direction;
  }
  aim(direction: Vector) {
    this.aimIntent = direction;
    this.animation.headAim = direction.y * 4;
  }
  canPerform(action: string) {
    if (this.state === 'disabled') return false;
    return (
      action === 'move' ||
      action === 'aim' ||
      action === 'celebrate' ||
      this.components.some((c) => c.can(action))
    );
  }
  performAction(action: string, payload: ActionPayload = {}) {
    if (!this.canPerform(action)) return false;
    if (action === 'move' || action === 'aim') {
      const v = payload.value;
      if (v && typeof v !== 'number') this[action](v);
      return true;
    }
    if (action === 'celebrate') {
      if (this.animation.timeline.active) return false;
      this.celebrate();
      // A player's celebration or taunt never locks the character: the next
      // move cuts it short.
      this.animation.timeline.canCancel = true;
      return true;
    }
    return this.components.some(
      (c) => c.can(action) && c.perform(action, payload),
    );
  }
  startAction(clip: string, duration?: number) {
    this.state = 'action';
    this.animation.start(clip, duration);
  }
  cancelAction() {
    this.animation.cancel();
    this.moveIntent = { x: 0, y: 0 };
    if (this.state !== 'disabled') this.state = 'idle';
  }
  react(clip: string) {
    this.state = 'reaction';
    this.animation.start(clip);
  }
  celebrate(importance = 0.3) {
    this.state = 'celebrating';
    this.animation.start(this.personality.choose('celebration', importance));
  }
  beat(name: keyof ArenaCharacter['beats'], time: number) {
    this.beats[name] = time;
  }
  applyImpulse(x: number, y = 0) {
    this.body.vx += x;
    this.body.vz += y;
  }
  takeHit(damage: number, impulse: number) {
    this.health = Math.max(0, this.health - damage);
    this.applyImpulse(impulse);
    this.react(
      this.health <= 0
        ? 'combat.defeat'
        : damage >= 15
          ? 'combat.heavyHit'
          : 'combat.hit',
    );
    this.substate = this.health <= 0 ? 'defeated' : 'hitstun';
    if (this.health <= 0) this.state = 'disabled';
  }
  update(dt: number, time: number, emit: (marker: ClipMarker) => void) {
    if (this.lastX !== undefined && dt > 0)
      this.groundSpeed = Math.abs(this.body.x - this.lastX) / dt;
    this.lastX = this.body.x;
    for (const c of this.components) c.update?.(dt);
    this.animation.update(dt, time, this.groundSpeed, (m) => {
      const revision = this.animation.timeline.revision;
      for (const c of this.components) c.marker?.(m);
      emit(m);
      if (
        m.name === 'animationComplete' &&
        this.state !== 'disabled' &&
        revision === this.animation.timeline.revision
      ) {
        this.state = 'idle';
        // Blend out of the finished action instead of snapping to idle.
        this.animation.cancel();
      }
    });
  }
  hand(time: number) {
    if (this.presentedHand) return this.presentedHand();
    const p = this.animation.handAt(time),
      b = this.body;
    return { x: b.x + p.x * b.scale * b.facing, y: b.y - b.z + p.y * b.scale };
  }
  setPresentedHand(provider?: () => { x: number; y: number }) {
    this.presentedHand = provider;
  }
  controlState() {
    return this.substate;
  }
  canCancel() {
    return this.animation.timeline.canCancel;
  }
  getFacing() {
    return this.body.facing;
  }
  cleanup() {
    this.components.forEach((c) => c.cleanup?.());
    this.components = [];
  }
}
