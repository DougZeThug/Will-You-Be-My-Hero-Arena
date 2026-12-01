import * as Phaser from 'phaser';
import {
  NativeFactory,
  type NativeArmature,
} from '../loongbones/NativeFactory';
import { NativeMesh } from '../loongbones/NativeMesh';
import { dragonBones as db } from '../loongbones/vendor/dragonBones';
import type { WeightedRigDefinition } from '../loongbones/arena/RigDefinition';
import { SIDE_RIG_BONES } from '../../lib/arena/engine/motion/HumanSkeleton';
import { RigIntegrityValidator } from '../../lib/arena/engine/motion/RigIntegrityValidator';
import { NATIVE_LIMITS } from '../../lib/arena/engine/performance/NativeLimits';
import { softReachDrop } from '../../lib/arena/engine/performance/KneeReach';
import {
  squashOffset,
  squashScale,
  type SquashPulse,
} from '../../lib/arena/engine/motion/SquashStretch';
import { chestContactWeight } from '../../lib/arena/engine/motion/ContactEnvelope';
import type { AnimationGraph } from '../../lib/arena/engine/motion/AnimationGraph';
import type {
  MotionClip,
  Vec2,
} from '../../lib/arena/engine/motion/MotionTypes';
import type {
  CharacterAnimationRuntime,
  PerformanceProfile,
} from '../../lib/arena/engine/performance/PerformanceTypes';
import { PERFORMANCE_CLIPS as CLIP } from '../../lib/arena/engine/performance/ClipNames';
import { PERFORMANCE_REVISION } from './compile';
import { clamp01 } from '../../lib/arena/math';
import type { assertInterchangeBudget } from '../loongbones/side-rig/limits';
import {
  boneLocal,
  measureRig,
  prepareRigData,
  segments,
} from './RigMaterialSetup';

const limits = NATIVE_LIMITS;
/** Forward far-arm rotation (degrees below zero) the painted strip supports. */
const FAR_ARM_FORWARD = 1.5;
const farArmReach = (degrees: number) =>
  degrees >= 0
    ? degrees
    : -FAR_ARM_FORWARD * Math.tanh(-degrees / FAR_ARM_FORWARD);

/** The only mutable native-rig boundary for character performances.
 * Native states persist. Game time drives blends and playheads together. All
 * procedural offsets are rewritten from zero, never accumulated. */
export class LoongBonesAdapter implements CharacterAnimationRuntime {
  readonly root: Phaser.GameObjects.Container;
  readonly heldObjectLayer: Phaser.GameObjects.Container;
  readonly clips: ReadonlyMap<string, MotionClip>;
  private actor: NativeArmature;
  private factory: NativeFactory;
  private bones: Map<string, db.Bone>;
  private states = new Map<
    string,
    { revision: number; state: db.AnimationState }
  >();
  private meshes: NativeMesh[];
  private shadow: Phaser.GameObjects.Ellipse;
  private validator = new RigIntegrityValidator();
  private setup: ReturnType<typeof measureRig>['setup'];
  private widths: ReturnType<typeof measureRig>['widths'];
  private planted: ReturnType<typeof measureRig>['planted'];
  /** Bind positions of the planted IK targets; a take's footwork moves them. */
  private plantTargets: ReturnType<typeof measureRig>['plantTargets'];
  private soleSamples: ReturnType<typeof measureRig>['soleSamples'];
  private wristSamples: ReturnType<typeof measureRig>['wristSamples'];
  private gaze = 0;
  private kneeDrop = 0;
  private squash = 0;
  private smear: Phaser.GameObjects.Graphics;
  /** Recent throwing-hand positions (armature space) for the swoosh smear. */
  private trail: { t: number; x: number; y: number; revision: number }[] = [];
  /** Presentation-only: disables squash & stretch (reduced motion). */
  reducedMotion = false;
  setReducedMotion(reduced: boolean) {
    this.reducedMotion = reduced;
  }
  /** The swoosh ribbon behind the throwing hand (drawSmear). Live Play turns
   * it off: there the wide cream wedge, drawn behind the body, reads as a
   * sheet of paper flashing at the hip and under the arm around the release.
   * Recorded playback keeps it. */
  private swoosh = true;
  setSwoosh(on: boolean) {
    this.swoosh = on;
  }
  /** Live footwork (Play only): each ankle IK target's displacement from its
   * bind, in armature units. Rewritten every evaluation like every other
   * procedural offset; Watch never sets it. */
  private liveFeet?: Record<'L' | 'R', Vec2>;
  /** Stance x of each ankle IK target from the root (stage px). */
  get footStance() {
    const at = (side: 'L' | 'R') =>
      this.plantTargets.get(side)!.x * this.definition.scale;
    return { L: at('L'), R: at('R') };
  }
  /**
   * Live footwork (Play only). `feet` displaces each ankle IK target from its
   * stance in stage px (`x` along the rig's facing, `lift` up); null or zeros
   * restore the stance. The next evaluation poses the legs to it (with the
   * same soft knee reach). `present` also re-poses the already evaluated rig
   * now, for a root that is drawn between two fixed steps.
   */
  setLiveFeet(
    feet: Record<'L' | 'R', { x: number; lift: number }> | null,
    present = false,
  ) {
    if (this.destroyed) return;
    const scale = this.definition.scale,
      at = (side: 'L' | 'R') => ({
        x: (feet?.[side].x ?? 0) / scale,
        y: -(feet?.[side].lift ?? 0) / scale,
      }),
      next = { L: at('L'), R: at('R') },
      rest = (f?: Record<'L' | 'R', Vec2>) =>
        !f || [f.L.x, f.L.y, f.R.x, f.R.y].every((v) => Math.abs(v) < 1e-6);
    if (![next.L.x, next.L.y, next.R.x, next.R.y].every(Number.isFinite))
      return;
    const idle = rest(next) && rest(this.liveFeet);
    this.liveFeet = rest(next) ? undefined : next;
    if (!present || idle) return;
    for (const side of ['L', 'R'] as const) {
      const b = this.bones.get('foot_target_' + side)!;
      b.offset.x = next[side].x;
      b.offset.y = next[side].y;
      b.invalidUpdate();
    }
    this.actor.armature.advanceTime(0);
  }
  private warnings = new Set<string>();
  private contactError = 0;
  private starts = 0;
  private ticks = 0;
  private maxDrift = 0;
  private destroyed = false;
  readonly correctedVertices: number;
  readonly armCorrectionRecipe: string | null;
  readonly geometryBudget: ReturnType<typeof assertInterchangeBudget>;
  readonly wristBlendVertices: number;
  readonly repairedFootWeights: number;
  readonly shortsFollowVertices: number;
  constructor(
    scene: Phaser.Scene,
    readonly definition: WeightedRigDefinition,
    readonly profile: PerformanceProfile,
  ) {
    this.root = scene.add.container(0, 0);
    this.shadow = scene.add
      .ellipse(12, 0, 112, 10, 0x201a13, 0.24)
      .setScale(definition.courtDepthScale ?? 1);
    const prepared = prepareRigData(scene, definition, profile);
    const { data, art } = prepared;
    this.clips = prepared.library.clips;
    this.correctedVertices = prepared.correctedVertices;
    this.armCorrectionRecipe = prepared.armCorrectionRecipe;
    this.repairedFootWeights = prepared.repairedFootWeights;
    this.shortsFollowVertices = prepared.shortsFollowVertices;
    this.geometryBudget = prepared.geometryBudget;
    this.factory = new NativeFactory(scene);
    const key = definition.key + '-performance';
    this.factory.parseDragonBonesData(data, key);
    this.factory.parseTextureAtlasData(
      scene.cache.json.get(definition.key + '-atlas'),
      definition.key + '-texture',
      key,
    );
    this.factory.parseTextureAtlasData(
      {
        name: key,
        width: art.width,
        height: art.height,
        SubTexture: [
          {
            name: 'performance-release',
            x: 0,
            y: 0,
            width: art.width,
            height: art.height,
          },
        ],
      },
      definition.id + '-performance-release',
      key,
    );
    this.actor = this.factory.build(definition.armature, key);
    this.actor.setScale(definition.scale);
    this.smear = scene.add.graphics();
    this.root.add([this.shadow, this.smear, this.actor]);
    this.bones = new Map(
      this.actor.armature.getBones().map((b) => [b.name, b]),
    );
    this.meshes = this.actor.list.filter(
      (m): m is NativeMesh => m instanceof NativeMesh,
    );
    // A held bag belongs in front of the torso and behind the fingers, not
    // behind the entire actor. Keep this layer through the first release frames.
    this.heldObjectLayer = scene.add
      .container(0, 0)
      .setDepth(this.meshes.find((m) => m.name === 'grip')!.depth - 0.5);
    this.actor.add(this.heldObjectLayer).sort('depth');
    for (const m of this.meshes) m.setTint(0xfff2df);
    this.actor.armature.advanceTime(0);
    const measured = measureRig(
      scene,
      this.bones,
      this.meshes,
      prepared.wristSamples,
    );
    this.wristBlendVertices = measured.wristBlendVertices;
    this.wristSamples = measured.wristSamples;
    this.setup = measured.setup;
    this.widths = measured.widths;
    this.planted = measured.planted;
    this.plantTargets = measured.plantTargets;
    this.soleSamples = measured.soleSamples;
  }
  private local(name: string) {
    return boneLocal(this.bones, name);
  }
  private world(name: string) {
    const p = this.local(name);
    return this.actor.getWorldTransformMatrix().transformPoint(p.x, p.y);
  }
  attachment(name: 'rightHand' | 'leftHand') {
    const key = name === 'rightHand' ? 'throwing_hand' : 'off_hand',
      b = this.bones.get(key)!;
    const m = b.globalTransformMatrix,
      world = this.actor.getWorldTransformMatrix();
    const p = world.transformPoint(m.tx, m.ty);
    return {
      x: p.x,
      y: p.y,
      scale:
        Math.abs(this.root.scaleX) * (this.definition.courtDepthScale ?? 1),
      angle: Math.atan2(
        world.b * m.a + world.d * m.b,
        world.a * m.a + world.c * m.b,
      ),
      flatten: 0.46,
    };
  }
  private constraint(weight: number) {
    const c = this.actor.armature._constraints.find(
      (c) => c.name === 'performance_chest_hand',
    ) as db.IKConstraint;
    c._weight = weight;
    c.invalidUpdate();
  }
  evaluate(
    graph: AnimationGraph,
    dt: number,
    time: number,
    target: Vec2 | undefined,
    held: boolean,
  ) {
    if (this.destroyed) return;
    const active = graph.active();
    for (const [layer, entry] of this.states)
      if (!active.some((s) => s.clip.layer === layer)) {
        entry.state.fadeOut(0.24, false);
        this.states.delete(layer);
      }
    for (const s of active) {
      let entry = this.states.get(s.clip.layer);
      if (entry?.revision !== s.revision) {
        const state = this.actor.animation.fadeIn(
          s.clip.native,
          s.clip.fade,
          s.clip.loop ? 0 : 1,
          s.clip.layer === 'base' ? 0 : 1,
          s.clip.layer,
          db.AnimationFadeOutMode.SameGroup,
        )!;
        if (!state) throw Error('Missing native animation ' + s.clip.native);
        state.play();
        state.resetToPose = true;
        const sampleTime = Math.max(0, s.time - dt * s.rate);
        state.currentTime = s.clip.loop
          ? sampleTime % s.clip.duration
          : Math.min(sampleTime, s.clip.duration);
        entry = { revision: s.revision, state };
        this.states.set(s.clip.layer, entry);
        this.starts++;
      }
      entry.state.timeScale = s.rate;
    }
    for (const b of this.bones.values()) {
      b.offset.identity();
      b.invalidUpdate();
    }
    if (this.liveFeet)
      for (const side of ['L', 'R'] as const) {
        const b = this.bones.get('foot_target_' + side)!;
        b.offset.x = this.liveFeet[side].x;
        b.offset.y = this.liveFeet[side].y;
      }
    this.constraint(0);
    this.factory.runtime.advanceTime(dt);
    this.ticks++;
    for (const s of active) {
      const native = this.states.get(s.clip.layer)!.state;
      const expected = s.clip.loop
        ? s.time % s.clip.duration
        : Math.min(s.time, s.clip.duration);
      const difference = Math.abs(expected - native.currentTime);
      // The two ends of a loop are the same phase; floating point can place
      // one clock just below duration and the other just above zero.
      const drift = s.clip.loop
        ? Math.min(difference, Math.abs(s.clip.duration - difference))
        : difference;
      this.maxDrift = Math.max(this.maxDrift, drift);
      if (drift > 1 / 120 + 0.0001)
        this.warnings.add('Native/graph time disagreement');
    }
    // Absolute bounded corrections only. Bone lengths and scales never change.
    for (const [name, [min, max]] of Object.entries(limits)) {
      const b = this.bones.get(name)!,
        r = (b.animationPose.rotation * 180) / Math.PI;
      if (!Number.isFinite(r)) throw Error('Non-finite joint ' + name);
      const constrained = Math.max(min, Math.min(max, r));
      if (Math.abs(r - constrained) > 0.01) {
        b.offset.rotation = ((constrained - r) * Math.PI) / 180;
        b.invalidUpdate();
        this.warnings.add('Clamped ' + name);
      }
    }
    // The far (left) arm is painted only as the strip visible along the front
    // of the torso; the rest of it is hidden and unpainted. Swinging it forward
    // pulls that strip off the torso and shows the court where the arm should
    // be. Saturate forward rotation softly (stateless, continuous) so the real
    // left-arm drawing stays attached; swinging back behind the body is free.
    for (const name of ['upper_arm_R', 'forearm_R']) {
      const b = this.bones.get(name)!,
        r = (b.animationPose.rotation * 180) / Math.PI,
        reach = farArmReach(r);
      if (reach !== r) {
        b.offset.rotation = ((reach - r) * Math.PI) / 180;
        b.invalidUpdate();
      }
    }
    // Soft knee reach: lower the pelvis just enough that neither planted leg
    // enters the two-bone singularity near full extension (where a pixel of
    // hip drop swings the knee by ~8°). Feet and IK targets stay fixed.
    const pelvis = this.bones.get('pelvis')!;
    // WorldClock.advanceTime(0) is a no-op, so zero-length evaluations (the
    // release re-evaluation, seeks) would still read last frame's lowered
    // hips. Refresh the skeleton from the reset offsets before measuring.
    this.actor.armature.advanceTime(0);
    this.kneeDrop = softReachDrop(
      (['L', 'R'] as const).map((side) => ({
        hip: this.local('thigh_' + side),
        ankle: this.local('foot_target_' + side),
        length:
          this.bones.get('thigh_' + side)!.boneData.length +
          this.bones.get('shin_' + side)!.boneData.length,
      })),
    );
    if (this.kneeDrop > 0) {
      pelvis.offset.y = this.kneeDrop;
      pelvis.invalidUpdate();
    }
    const head = this.world('skull_center');
    const desire = target
      ? Math.max(
          -0.055,
          Math.min(
            0.055,
            Math.atan2(target.y - head.y, Math.abs(target.x - head.x)),
          ),
        )
      : 0;
    this.gaze += (desire - this.gaze) * (1 - Math.exp(-dt / 0.2));
    const h = this.bones.get('head')!;
    h.offset.rotation += this.gaze;
    h.invalidUpdate();
    this.actor.armature.advanceTime(0);
    const action = graph.get('action');
    // Cartoon squash & stretch on the whole figure (root scale only: bones,
    // limb lengths and the face art are untouched). Stateless in clip time,
    // so seeks and replays reproduce it exactly.
    const pulses: SquashPulse[] = [];
    const markerTime = (name: string) =>
      action?.clip.markers.find((m) => m.name === name)?.at;
    if (action?.clip.id === CLIP.underhand) {
      const release = markerTime('equipmentRelease'),
        finish = markerTime('finish'),
        peak = markerTime('windupPeak');
      if (peak !== undefined)
        pulses.push({ at: peak - 0.12, amount: -0.035, settle: 0.4, frequency: 2.4 });
      if (release !== undefined)
        pulses.push({ at: release - 0.03, amount: 0.055, settle: 0.3 });
      if (finish !== undefined)
        pulses.push({ at: finish - 0.06, amount: -0.05, settle: 0.34 });
    } else if (action?.clip.id === CLIP.chestTap) {
      for (const m of action.clip.markers)
        if (m.name.startsWith('chestTapContact'))
          pulses.push({ at: m.at, amount: -0.03, settle: 0.22 });
    } else if (action?.clip.id === CLIP.nod)
      pulses.push({ at: action.clip.duration * 0.34, amount: -0.03, settle: 0.3 });
    else if (action?.clip.id === CLIP.negative)
      pulses.push({ at: action.clip.duration * 0.35, amount: -0.04, settle: 0.3 });
    this.squash =
      action && !this.reducedMotion ? squashOffset(pulses, action.time) : 0;
    const squash = squashScale(this.squash);
    this.actor.setScale(
      this.definition.scale * squash.x,
      this.definition.scale * squash.y,
    );
    // The held object lives inside the actor for draw order. Undo the squash
    // on its layer (both matrices are pure scales), so the bag keeps its own
    // shape in the hand and leaves it without a size jump.
    this.heldObjectLayer.setScale(1 / squash.x, 1 / squash.y);
    this.contactError = 0;
    if (action?.clip.id === CLIP.chestTap) {
      const influence = chestContactWeight(
        action.time,
        action.clip.markers
          .filter((m) => m.name.startsWith('chestTapContact'))
          .map((m) => m.at),
      );
      if (influence > 0) {
        const contact = this.local('performance_chest_contact'),
          wrist = this.local('hand_L');
        const palm = () => {
          const m = this.bones.get('hand_L')!.globalTransformMatrix;
          return { x: m.tx + m.a * 20, y: m.ty + m.b * 20 };
        };
        let p = palm(),
          x = contact.x - p.x + wrist.x,
          y = contact.y - p.y + wrist.y;
        this.constraint(influence);
        const b = this.bones.get('performance_chest_target')!;
        for (let i = 0; i < 4; i++) {
          b.offset.x = x - b.origin!.x;
          b.offset.y = y - b.origin!.y;
          b.invalidUpdate();
          this.actor.armature.advanceTime(0);
          p = palm();
          x += (contact.x - p.x) * 0.7;
          y += (contact.y - p.y) * 0.7;
        }
        if (influence > 0.98)
          this.contactError =
            Math.hypot(contact.x - p.x, contact.y - p.y) *
            this.definition.scale;
      }
    }
    // Native clip crossfades must never dissolve two finger drawings together.
    const releaseAt = action?.clip.markers.find(
      (m) => m.name === 'equipmentRelease',
    )?.at;
    const exposure =
      action?.clip.id === CLIP.underhand &&
      releaseAt !== undefined &&
      action.time >= releaseAt - 0.07 &&
      action.time < releaseAt + 0.32
        ? 'releaseHand'
        : held
          ? 'grip'
          : action?.clip.id === CLIP.chestTap &&
              action.time > 0.2 &&
              action.time < 0.82
            ? 'open'
            : 'relaxed';
    for (const name of ['grip', 'open', 'relaxed', 'releaseHand']) {
      const slot = this.actor.armature.getSlot(name)!;
      if (
        slot._colorTransform.alphaMultiplier !== (name === exposure ? 1 : 0)
      ) {
        const color = new db.ColorTransform();
        color.copyFrom(slot._colorTransform);
        color.alphaMultiplier = name === exposure ? 1 : 0;
        slot._setColor(color);
      }
    }
    this.actor.armature.advanceTime(0);
    this.drawSmear(action);
    for (const b of this.bones.values())
      if (
        ![b.globalTransformMatrix.tx, b.globalTransformMatrix.ty].every(
          Number.isFinite,
        )
      )
        throw Error('Non-finite evaluated transform ' + b.name);
  }
  inspect() {
    const arm = this.meshes.find((m) => m.name === 'arm')!;
    const limbs = this.validator.inspect(
      segments.map(([id, a, b]) => {
        const m = this.bones.get(a)!.globalTransformMatrix,
          n = this.bones.get(b)!.globalTransformMatrix;
        const dx = n.tx - m.tx,
          dy = n.ty - m.ty,
          length = Math.hypot(dx, dy),
          sample = this.widths.get(id),
          pair = sample?.indices.map((i) => arm.vertices[i]);
        return {
          id,
          length,
          setupLength: this.setup.get(id)!,
          scaleX: Math.hypot(m.a, m.b),
          scaleY: Math.hypot(m.c, m.d),
          width: pair
            ? Math.abs(
                -(pair[1].vx - pair[0].vx) * dy +
                  (pair[1].vy - pair[0].vy) * dx,
              ) / length
            : undefined,
          setupWidth: sample?.width,
        };
      }),
    );
    // A foot is planted relative to its IK target: an authored or captured
    // step moves the target; drift away from it is still a support error.
    const stepped = (side: string) => {
      const bind = this.plantTargets.get(side)!,
        now = this.local('foot_target_' + side);
      return { x: now.x - bind.x, y: now.y - bind.y };
    };
    const feet = [...this.planted].map(([name, bind]) => {
      const p = this.local(name),
        step = stepped(name.slice(-1)),
        anchor = { x: bind.x + step.x, y: bind.y + step.y };
      return {
        name,
        anchor,
        error:
          Math.hypot(p.x - anchor.x, p.y - anchor.y) * this.definition.scale,
        world: this.world(name),
      };
    });
    const soles = ['L', 'R'].map((side) => {
      const samples = this.soleSamples.filter((s) => s.side === side),
        step = stepped(side);
      return {
        side,
        samples: samples.length,
        error: Math.max(
          ...samples.map((s) => {
            const v = s.mesh.vertices[s.index];
            return (
              Math.hypot(
                v.vx - s.anchor.x - step.x,
                v.vy - s.anchor.y - step.y,
              ) * this.definition.scale
            );
          }),
        ),
      };
    });
    const joints = Object.fromEntries(
      Object.entries(SIDE_RIG_BONES).map(([name, native]) => [
        name,
        this.world(native),
      ]),
    );
    const pelvis = joints.pelvis,
      chest = joints.chest;
    // The small painted cuff must occupy the forearm side of the wrist,
    // centered over the forearm. A rigid palm-owned cuff fails this at chest
    // contact even when the anatomical wrist and hand socket are connected.
    const elbow = this.local('forearm_L'),
      wrist = this.local('hand_L');
    const length = Math.hypot(wrist.x - elbow.x, wrist.y - elbow.y);
    const ux = (wrist.x - elbow.x) / length,
      uy = (wrist.y - elbow.y) / length;
    const handJoins = ['grip', 'open', 'relaxed'].map((name) => {
      const samples = this.wristSamples.filter((s) => s.mesh.name === name);
      const center = samples.reduce(
        (sum, s) => {
          const v = s.mesh.vertices[s.index];
          return {
            x: sum.x + v.vx / samples.length,
            y: sum.y + v.vy / samples.length,
          };
        },
        { x: 0, y: 0 },
      );
      const x = center.x - wrist.x,
        y = center.y - wrist.y;
      return {
        name,
        samples: samples.length,
        visible: samples[0].mesh.alpha > 0.99,
        proximalAlong: (x * ux + y * uy) * this.definition.scale,
        centerOffset: Math.abs(-x * uy + y * ux) * this.definition.scale,
      };
    });
    return {
      backend: 'loongbones',
      runtimeRevision: PERFORMANCE_REVISION,
      composition: [
        'whole-body native action over idle',
        'bounded local channels',
        'filtered gaze',
        'chest-relative native IK',
        'soft knee reach',
        'opaque hand exposure',
      ],
      kneeDrop: this.kneeDrop,
      squash: this.squash,
      source: this.definition.provenance,
      derivedRuntimeMotion: true,
      productionInstalled:
        this.definition.provenance.performanceInstalled === true,
      correctedVertices: this.correctedVertices,
      armCorrectionRecipe: this.armCorrectionRecipe,
      geometryBudget: this.geometryBudget,
      wristBlendVertices: this.wristBlendVertices,
      repairedFootWeights: this.repairedFootWeights,
      shortsFollowVertices: this.shortsFollowVertices,
      armSurfaceDepth: arm.depth,
      starts: this.starts,
      ticks: this.ticks,
      maxNativeDrift: this.maxDrift,
      native: this.actor.animation.getStates().map((s) => ({
        name: s.name,
        time: s.currentTime,
        weight: s.weight,
        fade: s._fadeProgress,
      })),
      joints,
      bones: [...this.bones].map(([name, b]) => ({
        name,
        parent: b.parent?.name ?? null,
        rotation: b.global.rotation,
        localRotation: b.animationPose.rotation + b.offset.rotation,
        ...this.world(name),
      })),
      massProxy: {
        x: pelvis.x * 0.65 + chest.x * 0.35,
        y: pelvis.y * 0.65 + chest.y * 0.35,
      },
      bounds: {
        x: this.root.x - 90 * this.root.scaleX,
        y: this.root.y - 371 * this.root.scaleY,
        width: 200 * Math.abs(this.root.scaleX),
        height: 371 * this.root.scaleY,
      },
      limbs,
      feet,
      soles,
      handJoins,
      chestContactError: this.contactError,
      chestTarget: this.world('performance_chest_contact'),
      warnings: [
        ...this.warnings,
        ...limbs.flatMap((l) => l.flags.map((f) => l.id + ': ' + f)),
        ...feet
          .filter((f) => f.error > 2)
          .map((f) => f.name + ': planted support moved'),
        ...soles
          .filter((s) => s.error > 2)
          .map((s) => s.side + ': painted sole moved'),
      ],
      hands: this.meshes
        .filter((m) =>
          ['grip', 'open', 'relaxed', 'releaseHand'].includes(m.name),
        )
        .map((m) => ({ name: m.name, alpha: m.alpha, depth: m.depth })),
    };
  }
  setSilhouette(on: boolean) {
    for (const m of this.meshes) m.setTint(on ? 0 : 0xfff2df);
    this.shadow.setVisible(!on);
  }
  /** Cartoon swoosh: a tapered ribbon traced behind the throwing hand
   * through the fast part of the drive, fading with hand speed. */
  private drawSmear(action: ReturnType<AnimationGraph['get']>) {
    this.smear.clear();
    const peak = action?.clip.markers.find((m) => m.name === 'windupPeak')?.at,
      finish = action?.clip.markers.find((m) => m.name === 'finish')?.at;
    if (
      !action ||
      action.clip.id !== CLIP.underhand ||
      peak === undefined ||
      finish === undefined ||
      this.reducedMotion ||
      !this.swoosh ||
      action.time < peak ||
      action.time > finish + 0.12
    ) {
      this.trail = [];
      return;
    }
    const hand = this.local('throwing_hand'),
      last = this.trail.at(-1);
    if (last && (last.revision !== action.revision || action.time < last.t))
      this.trail = [];
    if (!last || action.time - last.t > 1e-6)
      this.trail.push({ t: action.time, ...hand, revision: action.revision });
    this.trail = this.trail.filter((p) => action.time - p.t <= 0.1);
    if (this.trail.length < 3) return;
    const a = this.trail[0],
      b = this.trail.at(-1)!,
      span = b.t - a.t,
      speed = span > 0 ? Math.hypot(b.x - a.x, b.y - a.y) / span : 0;
    // Armature px/s; the swoosh appears only through the snap.
    const strength = clamp01((speed - 1400) / 1800);
    if (strength <= 0) return;
    // Armature units: the rig is drawn at ~0.2x, so 70 is ~14 screen px.
    const sx = this.actor.scaleX,
      sy = this.actor.scaleY,
      width = 70 * strength;
    const left: { x: number; y: number }[] = [],
      right: { x: number; y: number }[] = [];
    this.trail.forEach((p, i) => {
      const q = this.trail[Math.min(this.trail.length - 1, i + 1)],
        o = this.trail[Math.max(0, i - 1)],
        dx = q.x - o.x,
        dy = q.y - o.y,
        n = Math.hypot(dx, dy) || 1,
        w = (width * i) / (this.trail.length - 1);
      left.push({ x: (p.x - (dy / n) * w) * sx, y: (p.y + (dx / n) * w) * sy });
      right.push({ x: (p.x + (dy / n) * w) * sx, y: (p.y - (dx / n) * w) * sy });
    });
    // Cream ribbon with an ink edge on its outer side, so it reads against the
    // shirt and the sky alike.
    this.smear
      .fillStyle(0xfff1c9, 0.62 * strength)
      .fillPoints([...left, ...[...right].reverse()], true)
      .lineStyle(1.5, 0x3b2616, 0.45 * strength)
      .strokePoints(left, false);
    // Two thin speed lines trailing the ribbon.
    for (const k of [0.45, 0.8]) {
      const i = Math.floor(k * (this.trail.length - 1));
      this.smear
        .lineStyle(2.5, 0xfff1c9, 0.7 * strength)
        .lineBetween(left[i].x, left[i].y, left[0].x, left[0].y);
    }
  }
  reset() {
    this.trail = [];
    this.smear.clear();
    this.actor.animation.reset();
    this.states.clear();
    this.gaze = 0;
    this.warnings.clear();
    this.starts = 0;
    this.ticks = 0;
    this.maxDrift = 0;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.actor.dispose();
    this.factory.runtime.advanceTime(0);
    this.factory.clear();
    this.factory.runtime.advanceTime(0);
    this.root.destroy(true);
  }
}
