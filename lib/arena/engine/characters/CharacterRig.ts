import type * as Phaser from 'phaser';
import type { PuppetPose } from '../../puppet-motion';
import type { XY } from '../events/ArenaEvent';
import type { ReleaseFrame } from '../events/ArenaEvent';
import type { Attempt, MotionPersonality } from '../../model';
import type { LoadedCharacter } from '../scenes/CharacterAssetLoader';
import type { CharacterProfile } from './CharacterProfile';
import type { CharacterPerformanceController } from '../performance/CharacterPerformanceController';
export type SocketName =
  | 'throwingHand'
  | 'offHand'
  | 'head'
  | 'chest'
  | 'waist'
  | 'footL'
  | 'footR'
  | 'effect';
/** Simulated body state for a rig that animates and places itself from it
 * (a side-view motion rig). Presentation skips its root transform. */
export interface RigDriveFrame {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  facing: number;
  /** Body scale (lane depth). */
  scale: number;
  /** Presented session time and the time since the previous drive. */
  time: number;
  dt: number;
  /** Current simulation action clip and its start revision. */
  clip: string;
  clipRevision: number;
  /** Seconds the simulation scheduled for that clip (e.g. a jump's airtime). */
  clipDuration: number;
  /** Entity state (e.g. 'celebrating') and the event's substate. */
  state: string;
  substate: string;
  reduced: boolean;
  /** Presentation-only whole-figure squash (volume-preserving scales). */
  squash: { x: number; y: number };
  /** Session time of the latest blow this character caught on its guard
   * (presentation cue; the rules start no clip for a blocked hit). */
  guardHit?: number;
}
/** What a performance rig offers live Play beyond recorded playback. The
 * host implements it; Watch never calls it. */
export interface LiveRigSeam {
  /** World upper-arm swing of the rig's throw take at a clip time (degrees,
   * + = back), for the live throw clock's early-release re-entry. */
  readonly throwSwing?: (clipTime: number) => number;
  /** Footwork: the stance x of each ankle target from the root, in rig-local
   * stage px (+ = the way the rig faces). */
  readonly stance?: Readonly<Record<'L' | 'R', number>>;
  /** Footwork: displace each ankle target from its stance (rig-local stage
   * px; `lift` is up). Null restores the stance. `present` re-poses the
   * evaluated rig now, for a root drawn between two fixed steps. */
  readonly setFeet?: (
    feet: Record<'L' | 'R', { x: number; lift: number }> | null,
    present?: boolean,
  ) => void;
  /** Turn the rig's recorded-playback swoosh ribbon behind the throwing hand
   * on or off. */
  readonly setSwoosh?: (on: boolean) => void;
}
export interface CharacterRig {
  readonly root: Phaser.GameObjects.Container;
  drive?(frame: RigDriveFrame): void;
  /** Horizontal draw width during a view turn (1 = open, 0 = edge-on). */
  setViewWidth?(width: number): void;
  /** Where the drawn body lies on the ground when it is down (a slide, a
   * knockdown): the centre and length of that contact in world px, and how
   * far down it is (0 = standing, 1 = on the ground). The presentation moves
   * and stretches the ground shadow by it. */
  groundContact?(): { x: number; width: number; weight: number } | undefined;
  readonly backend?: string;
  /** Legacy rig family, for rigs that declare no `backend`: the connected
   * paper mesh or the installed pose-pack frames. */
  readonly family?: 'paper' | 'frames';
  /** The rig has authored timelines (see AuthoredCharacterRig). */
  readonly authored?: boolean;
  /** Sockets the rig can answer; absent means all of them. */
  readonly sockets?: readonly SocketName[];
  /** The rig already draws itself at the court lane depth (feet, shadow,
   * sockets), so the controller must not scale its root by it again. */
  readonly laneDepthApplied?: boolean;
  readonly performance?: CharacterPerformanceController;
  readonly live?: LiveRigSeam;
  readonly heldObjectLayer?: Phaser.GameObjects.Container;
  debugInfo?(): Record<string, unknown>;
  /** The rig draws its own ground shadow; hides it when the presentation
   * draws one instead. */
  hideShadow?(): void;
  /** The rig plays a whole throw from the attempt itself (pose-pack frames). */
  perform?(
    a: Attempt,
    time: number,
    personality: MotionPersonality,
    reduced: boolean,
  ): void;
  /** Where that rig puts the release, in unscaled world space. */
  releasePoint?(a: Attempt): XY;
  apply(pose: PuppetPose, clip?: string, progress?: number): void;
  socket(name: SocketName): XY;
  socketTransform?(name: SocketName): XY & { angle: number };
  destroy(): void;
}
/** Authored timelines expose semantic markers and deterministic socket sampling.
 * The host owns the implementation; the engine never imports an editor runtime. */
export interface AuthoredCharacterRig extends CharacterRig {
  readonly authored: true;
  readonly continuousThrow?: boolean;
  applyBlend?(
    from: string,
    fromProgress: number,
    to: string,
    toProgress: number,
    weight: number,
  ): void;
  duration(clip: string): number;
  marker(clip: string, name: string): number;
  sampleSocket(name: SocketName, clip: string, progress: number): XY;
  releaseMotion?(clip: string): ReleaseFrame;
}
export function isAuthoredRig(rig: CharacterRig): rig is AuthoredCharacterRig {
  return rig.authored === true;
}
/** Per-game injection avoids global rig registrations leaking between Lab runs. */
export interface CharacterRigProvider {
  preload(scene: Phaser.Scene): void;
  create(
    scene: Phaser.Scene,
    character: LoadedCharacter,
    profile: CharacterProfile,
    placement: { lane: number; scale?: number },
  ): CharacterRig | undefined;
}
