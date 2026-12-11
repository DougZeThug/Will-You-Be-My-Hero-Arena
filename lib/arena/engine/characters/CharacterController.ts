import * as Phaser from 'phaser';
import { resolvePersonality } from '../../personality';
import { project } from '../../simulation';
import { laneZ } from '../../board-geometry';
import type { Attempt, MotionPersonality } from '../../model';
import { animation } from '../animation/AnimationRegistry';
import {
  sampleClip,
  idlePose,
  actionPose,
  ritualDuration,
} from '../animation/AnimationController';
import { scoreTime } from '../../match-timeline';
import { clamp01 } from '../../math';
import { characterProfile } from './CharacterRegistry';
import {
  rigHand,
  type CharacterRig,
  type PuppetRig,
  type SocketName,
  type CharacterRigProvider,
} from './CharacterRig';
import type { LoadedCharacter } from '../scenes/CharacterAssetLoader';
import type { DirectedAction } from '../core/BattlePlan';
import type { CharacterProfile } from './CharacterProfile';
import { puppetJoints } from '../../puppet-geometry';
import { createCharacterRig } from './createCharacterRig';
import { mixPuppet, type PuppetPose } from '../../puppet-motion';
import { handFrame } from '../../hand-geometry';
import { sportRelease } from '../animation/SportMechanics';
import type { ReleaseFrame } from '../events/ArenaEvent';
import { smooth } from '../../math';
import { squashScale } from '../motion/SquashStretch';
export class CharacterController {
  readonly rig: CharacterRig;
  readonly base: { x: number; y: number };
  readonly personality: MotionPersonality;
  profile: CharacterProfile;
  /** Lane depth scale of the whole figure (feet, shadow, sockets). Watch sets
   * it per sport/lane; the release and hand offsets below follow it. */
  depth = 1;
  private renderedAnimation: {
    clip: string;
    progress: number;
    pose: PuppetPose | null;
  } = { clip: '', progress: 0, pose: null };
  constructor(
    scene: Phaser.Scene,
    readonly actor: 0 | 1,
    readonly loaded: LoadedCharacter,
    profile?: CharacterProfile,
    provider?: CharacterRigProvider,
  ) {
    this.base = project({ x: 1, y: 0, z: laneZ(actor) });
    this.profile =
      profile ?? characterProfile(loaded.asset.cardId, loaded.asset);
    this.personality = resolvePersonality(loaded.asset, loaded.asset.cardId);
    this.rig =
      provider?.create(scene, loaded, this.profile, { lane: actor }) ??
      createCharacterRig(scene, loaded);
    this.rig.root
      .setPosition(this.base.x, this.base.y)
      .setDepth(actor ? 30 : 40);
  }
  idle(id: string, time: number, waiting: boolean, reduced: boolean) {
    const duration = animation(id).duration;
    const pose = idlePose(id, time, this.profile, waiting, reduced),
      progress = (time / duration) % 1;
    this.observe(pose, id, progress);
    this.puppet().apply(pose);
  }
  /** Plays the finale at its authored speed, then settles into the idle
   * (it was stretched to 1.7 s whatever its length, then froze at rest). */
  finale(
    id: string,
    elapsed: number,
    idle: string,
    time: number,
    reduced: boolean,
  ) {
    const duration = animation(id).duration;
    if (elapsed >= duration) {
      this.idle(idle, time, true, reduced);
      return;
    }
    const tail = smooth((elapsed - (duration - 0.3)) / 0.3);
    if (tail <= 0) {
      this.clip(id, elapsed / duration, reduced);
      return;
    }
    const pose = mixPuppet(
      sampleClip(id, elapsed / duration, this.profile, reduced),
      idlePose(idle, time, this.profile, true, reduced),
      tail,
    );
    this.observe(pose, id, elapsed / duration);
    this.puppet().apply(pose);
  }
  clip(id: string, progress: number, reduced: boolean) {
    const pose = sampleClip(id, progress, this.profile, reduced);
    this.observe(pose, id, progress);
    this.puppet().apply(pose);
  }
  throw(
    a: Attempt,
    d: DirectedAction,
    time: number,
    reduced: boolean,
    legacy = this.personality,
    idleBefore?: string,
  ) {
    if (this.rig.kind === 'frames') {
      this.renderedAnimation = {
        clip: 'frame:' + a.sport,
        progress: clamp01((time - a.start) / (a.end - a.start)),
        pose: null,
      };
      this.rig.perform(a, time, legacy, reduced);
      return;
    }
    const pose = actionPose(
      a,
      d,
      time,
      this.profile,
      reduced,
      idleBefore,
    );
    const ritual = ritualDuration(a, d),
      result = scoreTime(a) + d.reactionDelay;
    const clip =
      d.ritual && time < a.start + ritual
        ? d.ritual
        : time >= result
          ? d.reaction
          : 'throw_' + d.shot;
    const progress =
      d.ritual && time < a.start + ritual
        ? clamp01((time - a.start) / ritual)
        : time >= result
          ? clamp01((time - result) / Math.max(0.1, a.end - result))
          : clamp01(
              (time - a.start - ritual) /
                Math.max(0.1, scoreTime(a) - a.start - ritual),
            );
    this.observe(pose, clip, progress);
    this.puppet().apply(pose);
  }
  releaseWorld(a: Attempt, d: DirectedAction): ReleaseFrame {
    const desired = sportRelease(a.sport, d.shot);
    // Local hand offsets grow from the foot base, so scale them with the root.
    const at = (x: number, y: number) => ({
      x: this.base.x + x * this.depth,
      y: this.base.y + y * this.depth,
    });
    // The released object starts at the figure's own depth, matching hold().
    const scale = this.depth;
    if (this.rig.kind === 'frames') {
      const r = this.rig.releasePoint(a);
      return this.depth === 1
        ? { ...r, scale }
        : { ...at(r.x - this.base.x, r.y - this.base.y), scale };
    }
    if (this.loaded.puppet) {
      const pose = actionPose(
          a,
          d,
          a.releaseAt,
          this.profile,
        ),
        hand = handFrame(
          puppetJoints(pose, this.loaded.puppet).rightArm,
          pose.wristR,
        ).palm;
      return { ...at(hand.x, hand.y), scale };
    }
    return { ...at(desired.x, desired.y), scale };
  }
  hand() {
    const p = rigHand(this.rig);
    return {
      x: this.rig.root.x + p.x * this.rig.root.scaleX,
      y: this.rig.root.y + p.y * this.rig.root.scaleY,
      angle: p.angle,
    };
  }
  private observe(pose: PuppetPose, clip: string, progress: number) {
    this.renderedAnimation = {
      clip,
      progress,
      pose: this.rig.kind === 'paper' ? { ...pose } : null,
    };
  }
  debugSnapshot() {
    const rig = this.rig,
      performance =
        rig.kind === 'performance' ? rig.performance.snapshot() : undefined;
    const root = this.rig.root,
      matrix = root.getWorldTransformMatrix();
    const socket = (name: SocketName) => {
      if (rig.kind === 'frames' && name !== 'throwingHand') return null;
      try {
        const local = this.rig.socket(name),
          world = matrix.transformPoint(local.x, local.y);
        return { x: world.x, y: world.y };
      } catch {
        return null;
      }
    };
    return structuredClone({
      actor: this.actor,
      cardId: this.loaded.asset.cardId,
      name: this.profile.name,
      rig:
        rig.kind === 'paper'
          ? 'connected-paper'
          : rig.kind === 'frames'
            ? 'frame-pack'
            : rig.backend,
      rigDetails:
        rig.kind === 'performance' || rig.kind === 'motion'
          ? rig.debugInfo()
          : null,
      root: {
        x: root.x,
        y: root.y,
        scaleX: root.scaleX,
        scaleY: root.scaleY,
        rotation: root.rotation,
        alpha: root.alpha,
        visible: root.visible,
      },
      animation: performance
        ? {
            clip: performance.action ?? 'idle',
            progress: performance.segmentTime,
            pose: null,
            phase: performance.state,
          }
        : this.renderedAnimation,
      sockets: {
        coordinateSpace: 'render-world' as const,
        throwingHand: socket('throwingHand'),
        offHand: socket('offHand'),
        footL: socket('footL'),
        footR: socket('footR'),
        head: socket('head'),
        chest: socket('chest'),
        waist: socket('waist'),
      },
    });
  }
  /** Pose-driven rigs only; the performance rig plays semantic actions. */
  private puppet(): PuppetRig {
    if (this.rig.kind === 'paper' || this.rig.kind === 'frames') return this.rig;
    throw Error('Performance rig requires semantic action playback');
  }
  /** `squash` is a cartoon vertical offset (see SquashStretch); area is kept. */
  place(x = this.base.x, y = this.base.y, scale = 1, alpha = 1, squash = 0) {
    const s = squashScale(squash);
    this.rig.root
      .setPosition(x, y)
      .setScale(scale * this.depth * s.x, scale * this.depth * s.y)
      .setAlpha(alpha);
  }
  destroy() {
    this.rig.destroy();
  }
}
