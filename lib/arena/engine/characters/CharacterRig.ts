import type * as Phaser from 'phaser';
import type { PuppetPose } from '../../puppet-motion';
import type { XY } from '../events/ArenaEvent';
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
}
interface RigBase {
  readonly root: Phaser.GameObjects.Container;
  socket(name: SocketName): XY;
  destroy(): void;
}
/** The connected-paper puppet: posed from the shared puppet clips. */
export interface PaperRig extends RigBase {
  readonly kind: 'paper';
  apply(pose: PuppetPose): void;
  /** Hides the rig's own foot shadow when the presentation draws one. */
  hideShadow(): void;
}
/** Installed pose-pack frames: plays a whole throw from the attempt itself.
 * Only the throwing hand is a real socket. */
export interface FrameRig extends RigBase {
  readonly kind: 'frames';
  apply(pose: PuppetPose): void;
  perform(
    a: Attempt,
    time: number,
    personality: MotionPersonality,
    reduced: boolean,
  ): void;
  /** Where the throw releases, in unscaled world space. */
  releasePoint(a: Attempt): XY;
}
/** Recorded/live cornhole performance rig: semantic actions only. It draws
 * itself at the court lane depth (feet, shadow, sockets), so hosts never
 * scale its root by it again. */
export interface PerformanceRig extends RigBase {
  readonly kind: 'performance';
  readonly backend: string;
  readonly performance: CharacterPerformanceController;
  readonly heldObjectLayer: Phaser.GameObjects.Container;
  socketTransform(name: SocketName): XY & { angle: number };
  debugInfo(): Record<string, unknown>;
}
/** Side-view motion rig: animates and places itself from the simulated body. */
export interface MotionRig extends RigBase {
  readonly kind: 'motion';
  readonly backend: string;
  drive(frame: RigDriveFrame): void;
  /** Horizontal draw width during a view turn (1 = open, 0 = edge-on). */
  setViewWidth(width: number): void;
  socketTransform(name: SocketName): XY & { angle: number };
  debugInfo(): Record<string, unknown>;
}
export type PuppetRig = PaperRig | FrameRig;
export type CharacterRig = PuppetRig | PerformanceRig | MotionRig;
/** The throwing hand in rig-local space with its angle (0 for puppet rigs). */
export function rigHand(rig: CharacterRig): XY & { angle: number } {
  return rig.kind === 'performance' || rig.kind === 'motion'
    ? rig.socketTransform('throwingHand')
    : { ...rig.socket('throwingHand'), angle: 0 };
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
