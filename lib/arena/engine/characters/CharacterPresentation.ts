import * as Phaser from 'phaser';
import type { ArenaCharacter } from './ArenaCharacter';
import type { LoadedCharacter } from '../scenes/CharacterAssetLoader';
import { createCharacterRig } from './createCharacterRig';
import type { CharacterRig } from './CharacterRig';
import type { CharacterRigProvider } from './CharacterRig';
import { clamp, smoothstep } from '../../math';
import { mixPuppet } from '../../puppet-motion';
import { squashOffset, squashScale } from '../motion/SquashStretch';
import { presentedTime } from './PresentationClock';
import { PERFORMANCE_CLIPS } from '../performance/ClipNames';
import { LIVE_THROW, LiveThrowClock } from '../performance/LiveThrowClock';
import { LiveStepGait } from '../performance/LiveStepGait';
import { RECEDE } from '../objects/CardPortal';
import { characterReach } from '../presentation/ScoreCallout';
import {
  chooseView,
  viewWidths,
  VIEW_TURN_SECONDS,
  type CharacterView,
} from './CharacterView';
/** Body transform between the previous and current fixed step. Facing is not
 * interpolated (a flip is a discrete event). */
export function presentedBody(c: ArenaCharacter, alpha: number) {
  const b = c.body,
    p = c.previous?.body;
  if (!p || alpha >= 1) return b;
  const at = (a: number, z: number) => a + (z - a) * alpha;
  return {
    ...b,
    x: at(p.x, b.x),
    y: at(p.y, b.y),
    z: at(p.z, b.z),
    scale: at(p.scale, b.scale),
  };
}
export class CharacterPresentation {
  private rig: CharacterRig;
  private card: Phaser.GameObjects.Container;
  private glow: Phaser.GameObjects.Graphics;
  private shadow: Phaser.GameObjects.Ellipse;
  private performanceAction: number | null = null;
  private resultReported = false;
  /** Times the live cornhole throw; built on first use (null: the rig's
   * throw clip lacks the take markers, so the clip marker fires the throw). */
  private throwClock?: LiveThrowClock | null;
  /** Footwork under a body the rules slide along the throwing line. */
  private gait?: LiveStepGait;
  /** Drawn hand velocity on the latest release step (px per fixed step). */
  private releaseVelocity?: { x: number; y: number };
  /** Where a side-view Play rig's soles sit, from the body's ground line. */
  private shadowDrop = 2;
  private facing?: number;
  private flipFrom = 1;
  private flipAt = -Infinity;
  /** Monotonic presented time (see PresentationClock). */
  private shownAt?: number;
  private driven = false;
  /** The front-view puppet beside a side-view rig (camera-facing beats). */
  private front?: CharacterRig;
  private view?: CharacterView;
  private viewFrom = 0;
  private viewAt = -Infinity;
  /** The event has its result (set by the scene): everyone still standing
   * turns to the camera and stays there (see chooseView). */
  finished = false;
  /** Presentation-only sideways shift (world px) the scene asks for after the
   * result, so two characters standing within a body width are not drawn over
   * each other. `body.x` is never changed; the drawn shift eases in. */
  nudge = 0;
  private shift = 0;
  /** Session time of the latest blocked blow (set by the scene's cue). */
  guardHit?: number;
  constructor(
    scene: Phaser.Scene,
    loaded: LoadedCharacter,
    private character: ArenaCharacter,
    private index: number,
    provider?: CharacterRigProvider,
    /** Reduced motion; the match shell can change it while the match runs. */
    public reduced = false,
  ) {
    this.rig =
      provider?.create(scene, loaded, character.profile, {
        lane: index,
        scale: character.body.scale,
      }) ?? createCharacterRig(scene, loaded, character.profile, true);
    if (this.rig.performance) {
      this.setReduced(this.reduced);
      // Live Play: no swoosh ribbon (behind the body it reads as a sheet of
      // paper flashing at the hand around the release).
      this.rig.live?.setSwoosh?.(false);
      character.setPresentedHand(() => this.hand());
      character.planThrowRelease = () => this.planRelease();
      character.throwHandVelocity = () => this.releaseVelocity;
      character.attach({
        can: () => false,
        perform: () => false,
        update: (dt) => this.updatePerformance(dt),
        cleanup: () => {
          character.setPresentedHand();
          character.planThrowRelease = undefined;
          character.throwHandVelocity = undefined;
        },
      });
    }
    if (this.rig.drive) {
      this.front = createCharacterRig(scene, loaded, character.profile, true);
      this.front.hideShadow?.();
    }
    this.rig.hideShadow?.();
    // A side-view Play rig (running, fighting) gets a ground shadow big and
    // dark enough to read as contact; the puppet path keeps its own.
    this.shadow = this.rig.drive
      ? scene.add.ellipse(0, 0, 120, 18, 0x201a13, 1)
      : scene.add.ellipse(0, 0, 80, 10, 0x201a13, 0.26);
    this.shadow.setVisible(!this.rig.performance);
    this.glow = scene.add.graphics();
    this.card = scene.add.container(0, 0, [
      this.glow,
      scene.add
        .rectangle(0, -68, 96, 140, 0xfff0cc)
        .setStrokeStyle(3, 0xffcc25),
      scene.add.image(0, -68, loaded.cardKey).setDisplaySize(86, 126),
    ]);
  }
  setReduced(reduced: boolean) {
    this.reduced = reduced;
    this.rig.performance?.runtime.setReducedMotion?.(reduced);
  }
  /** Cartoon beats from the simulation: stretch on takeoff, squash on
   * landing, recoil on a hit. Evaluated from the beat times, so it is
   * deterministic and follows pause and hit-stop. */
  private squash(time: number) {
    const beats = this.character.beats,
      pulses = [];
    if (beats.takeoff !== undefined)
      pulses.push({
        at: beats.takeoff,
        amount: 0.12,
        settle: 0.22,
        frequency: 2.4,
      });
    if (beats.land !== undefined)
      pulses.push({ at: beats.land, amount: -0.16, settle: 0.3, frequency: 4 });
    if (beats.hit !== undefined)
      pulses.push({ at: beats.hit, amount: -0.1, settle: 0.26, frequency: 5 });
    return squashScale(squashOffset(pulses, time));
  }
  /** Facing turns as a quick paper flip (~0.1 s) instead of a one-frame
   * mirror. */
  private turn(facing: number, time: number) {
    if (this.facing !== undefined && facing !== this.facing) {
      this.flipFrom = this.shownFacing(time);
      this.flipAt = time;
    }
    this.facing = facing;
    return this.shownFacing(time);
  }
  private shownFacing(time: number) {
    const facing = this.facing ?? 1,
      // Reduced motion: the facing changes at once, with no paper flip.
      u = this.reduced ? 1 : clamp((time - this.flipAt) / 0.1),
      f = this.flipFrom + (facing - this.flipFrom) * smoothstep(u);
    return u >= 1
      ? facing
      : Math.sign(f || facing) * Math.max(0.04, Math.abs(f));
  }
  /** `alpha` is the session's fraction into the next fixed step: body and
   * pose are drawn between the previous and current step. `hold` is the
   * remaining hit-stop; the fighter who was just hit shivers through it. */
  update(time: number, alpha = 1, hold = 0) {
    const clock = presentedTime(this.shownAt, time, alpha, hold);
    this.shownAt = clock.time;
    this.shift = this.reduced
      ? this.nudge
      : this.shift + (this.nudge - this.shift) * (1 - Math.exp(-clock.dt * 9));
    if (!this.rig.drive)
      return this.puppet(this.rig, time, alpha, hold, clock.time);
    const widths = viewWidths(this.frontness(clock.time));
    this.drive(time, alpha, widths.side, hold, clock);
    if (this.front)
      this.puppet(this.front, time, alpha, hold, clock.time, widths.front);
  }
  /** 0 = profile, 1 = front, turning over VIEW_TURN_SECONDS of session time. */
  private frontness(time: number) {
    const view = chooseView(this.character, this.finished),
      value = () => {
        const to = this.view === 'front' ? 1 : 0,
          // Reduced motion: the view switches at once, with no paper flip.
          u = this.reduced
            ? 1
            : clamp((time - this.viewAt) / VIEW_TURN_SECONDS);
        return this.viewFrom + (to - this.viewFrom) * u;
      };
    if (this.view === undefined) {
      this.view = view;
      this.viewFrom = view === 'front' ? 1 : 0;
    } else if (view !== this.view) {
      this.viewFrom = value();
      this.viewAt = time;
      this.view = view;
    }
    return value();
  }
  private shifted<T extends { x: number }>(b: T): T {
    return this.shift ? { ...b, x: b.x + this.shift } : b;
  }
  /** The front-view cut-out puppet, drawn `width` wide (1 = fully open, 0 =
   * edge-on during a view turn). */
  private puppet(
    rig: CharacterRig,
    time: number,
    alpha: number,
    hold: number,
    shown: number,
    width = 1,
  ) {
    const c = this.character,
      b = this.shifted(presentedBody(c, alpha)),
      u = clamp((time - this.index * 0.2) / 1.05),
      ease = smoothstep(u),
      offset = (1 - ease) * -55,
      lift = Math.sin(ease * Math.PI) * 26,
      q =
        this.rig.performance || this.reduced
          ? { x: 1, y: 1 }
          : this.squash(shown),
      // The front cut-out beside a side-view rig faces the camera: it is
      // never mirrored (a mirrored front view reads its shirt print backward).
      facing = this.rig.performance
        ? b.facing
        : rig === this.front
          ? 1
          : this.turn(b.facing, shown),
      shiver = hold > 0 && c.beats.hit === time ? (hold % 2 ? 3 : -3) : 0;
    rig.root
      .setPosition(b.x + offset + shiver, b.y - b.z - lift)
      .setScale(
        (rig.performance ? 1 : b.scale) *
          (0.45 + 0.55 * ease) *
          facing *
          q.x *
          Math.max(0.001, width),
        (rig.performance ? 1 : b.scale) * (0.45 + 0.55 * ease) * q.y,
      )
      .setDepth(b.y + 20)
      .setAlpha(clamp(u * 4))
      .setVisible(width > 0.01);
    if (width <= 0.01) return;
    const clip =
      c.animation.timeline.clip || c.animation.locomotion || c.animation.idle;
    if (!rig.performance)
      rig.apply(
        alpha < 1 && c.previous
          ? mixPuppet(c.previous.pose, c.animation.pose, alpha)
          : c.animation.pose,
        clip,
        c.animation.timeline.clip
          ? c.animation.timeline.progress
          : (time / 2) % 1,
      );
    // Alongside a side-view rig, drive() owns the shadow and card.
    if (rig !== this.rig) return;
    // Planted feet stay where they are in the world wherever the body is
    // drawn between two fixed steps.
    if (this.gait)
      rig.live?.setFeet?.(this.gait.offsets(b.x * b.facing, alpha), true);
    this.shadow
      .setPosition(b.x, b.y + 2)
      .setScale(b.scale * (1 - b.z / 600) * q.x, b.scale)
      .setDepth(b.y - 2)
      .setAlpha(0.27 * Math.max(0.2, 1 - b.z / 150));
    this.placeCard(b, b.y - 1, time);
    this.entranceGlow(u);
  }
  /** The collectible card behind its character: it stands on the court for
   * the entrance, then steps back and fades out as Watch's does (CardPortal
   * RECEDE), so it does not stand on the playing surface under the action.
   * Reduced motion steps straight back without the ease. */
  private placeCard(b: { x: number; y: number }, depth: number, time: number) {
    const since = time - this.index * 0.2 - 1.05,
      k =
        since <= 0
          ? 0
          : this.reduced
            ? 1
            : smoothstep(clamp(since / RECEDE.seconds));
    this.card
      .setPosition(b.x - 83 + RECEDE.dx * k, b.y - 8)
      .setDepth(depth)
      .setScale(0.74 * (1 - (1 - RECEDE.scale) * k))
      .setAlpha(0.8 * (1 - (1 - RECEDE.alpha) * k))
      .setVisible(k < 1);
  }
  private entranceGlow(u: number) {
    this.glow.clear();
    if (u < 1)
      this.glow
        .lineStyle(6, 0xffcf25, Math.sin(u * Math.PI) * 0.65)
        .strokeRect(-54, -143, 108, 153);
  }
  /** A side-view motion rig animates and places itself from the presented
   * body; its velocity is the simulation's own step displacement. It holds
   * still (dt 0) through a hit-stop at any refresh rate; its first drive
   * steps once so the rig is placed before it is drawn. */
  private drive(
    time: number,
    alpha: number,
    width: number,
    hold: number,
    clock: { time: number; dt: number },
  ) {
    const c = this.character,
      b = this.shifted(presentedBody(c, alpha)),
      p = c.previous?.body ?? c.body,
      shown = clock.time,
      shiver = hold > 0 && c.beats.hit === time ? (hold % 2 ? 3 : -3) : 0;
    this.rig.setViewWidth?.(width);
    this.rig.drive!({
      x: b.x + shiver,
      y: b.y,
      z: b.z,
      vx: (c.body.x - p.x) * 60,
      vy: (c.body.y - p.y) * 60,
      facing: b.facing,
      scale: b.scale,
      time: shown,
      dt: this.driven ? clock.dt : 1 / 60,
      clip: c.animation.timeline.clip,
      clipRevision: c.animation.timeline.revision,
      clipDuration: c.animation.timeline.duration,
      state: c.state,
      substate: c.substate,
      reduced: this.reduced,
      squash: this.reduced ? { x: 1, y: 1 } : this.squash(shown),
      guardHit: this.guardHit,
    });
    this.driven = true;
    // The rig draws its soles above the body's ground line: the shadow goes
    // under the lower ankle (measured while grounded, kept through a jump).
    // A body that is down (a slide, a knockdown) lies along the ground: the
    // shadow goes under it and stretches to its length, and the sole line
    // measured while it stood is kept (a sliding heel is not a planted sole).
    const down = this.rig.groundContact?.(),
      low = down?.weight ?? 0;
    if (b.z <= 0.5 && low < 0.05) {
      const sole =
        Math.max(this.rig.socket('footL').y, this.rig.socket('footR').y) +
        7 * b.scale;
      if (Number.isFinite(sole)) this.shadowDrop = sole - b.y;
    }
    // Smaller and lighter while airborne, never fainter than 0.3.
    const air = clamp(b.z / 160),
      size = b.scale * (1 - 0.35 * air);
    this.shadow
      .setPosition(
        b.x + (down ? (down.x - b.x) * low : 0),
        b.y + this.shadowDrop,
      )
      .setScale(
        down ? size + (down.width / this.shadow.width - size) * low : size,
        size,
      )
      .setDepth(b.y - 2)
      .setAlpha(0.4 - 0.1 * air);
    // The card trails its runner but sorts behind the runner in the next lane
    // up (lanes are 62 px apart), so it never hides a profile stride.
    this.placeCard(b, b.y - 45, time);
    this.entranceGlow(clamp((time - this.index * 0.2) / 1.05));
  }
  /** The live throw clock for this rig's underhand take. */
  private liveClock() {
    if (this.throwClock !== undefined) return this.throwClock;
    const clip = this.rig.performance?.runtime.clips.get(
        PERFORMANCE_CLIPS.underhand,
      ),
      at = (name: string) => clip?.markers.find((m) => m.name === name)?.at,
      windup = at('windup'),
      windupPeak = at('windupPeak'),
      equipmentRelease = at('equipmentRelease'),
      finish = at('finish');
    this.throwClock = null;
    const swing = this.rig.live?.throwSwing;
    if (
      clip &&
      swing &&
      windup !== undefined &&
      windupPeak !== undefined &&
      equipmentRelease !== undefined &&
      finish !== undefined
    )
      try {
        this.throwClock = new LiveThrowClock(
          {
            windup,
            windupPeak,
            equipmentRelease,
            finish,
            duration: clip.duration,
          },
          swing,
        );
      } catch {
        // Markers out of order: keep the marker-fired throw.
      }
    return this.throwClock;
  }
  /** The rules move the thrower along the line with no footwork; the feet
   * step under the body instead of sliding (LiveStepGait). Presentation only:
   * the body stays where the rules put it. */
  private stepFeet() {
    const live = this.rig.live,
      b = this.character.body;
    if (!live?.stance || !live.setFeet) return;
    const x = b.x * b.facing;
    this.gait ??= new LiveStepGait(x, live.stance);
    this.gait.step(x);
    live.setFeet(this.gait.offsets());
  }
  private startThrow() {
    const performance = this.rig.performance!,
      clock = this.liveClock();
    // The previous throw's recovery, reaction or celebration is
    // interruptible; a one-player game starts the next throw within 1.2 s
    // of a hole-in, so cut it rather than lose the new throw's performance.
    if (
      ['recover', 'reactPositive', 'reactNegative', 'celebrate'].includes(
        performance.state,
      )
    )
      performance.cancel();
    const id = performance.perform(
      'liveCornholeThrow',
      { objectId: 'held', queue: false },
      clock?.entry,
    );
    // A refused throw must not drop the reference to the running action.
    if (id === null) return;
    this.performanceAction = id;
    this.resultReported = false;
    this.releaseVelocity = undefined;
    clock?.press();
  }
  /** The rules ask at the release action (ArenaCharacter.planThrowRelease):
   * fixed steps until the drawn hand lets go, counting this character's next
   * update as 1. Undefined leaves the throw to the clip marker. */
  private planRelease() {
    const performance = this.rig.performance,
      clock = this.liveClock();
    if (!performance || !clock) return undefined;
    // A release in the same step as its charge: the swing has not started.
    if (
      !clock.charging &&
      (this.performanceAction === null || performance.released)
    )
      this.startThrow();
    return clock.release() || LIVE_THROW.releaseStepsMin;
  }
  /**
   * Live cornhole clock (LiveThrowClock). The charge press enters the take at
   * its windup, so the arm travels from the first step, and creeps through
   * the hang at the top. The release input plans a drive whose release marker
   * lands on the counted step the rules launch the bag on (planRelease); the
   * playback rate is continuous throughout. An early release turns the
   * backswing round on the drive side instead of cramming the whole swing.
   */
  private updatePerformance(dt: number) {
    const performance = this.rig.performance;
    if (!performance) return;
    const c = this.character,
      clock = this.liveClock();
    this.stepFeet();
    // A new charge starts a new throw; the previous throw's action may still
    // be watching, reacting or recovering (started again each step until the
    // controller accepts it).
    if (
      c.substate === 'charging' &&
      (this.performanceAction === null || performance.released)
    )
      this.startThrow();
    // Rules that release without asking (a forced state) still get a drive.
    if (c.substate === 'throwing' && clock?.charging) clock.release();
    // An abandoned charge (pause, blur) lets go of the unreleased swing.
    if (
      this.performanceAction !== null &&
      !performance.released &&
      (clock
        ? clock.charging && c.substate !== 'charging'
        : c.substate === 'aiming' || c.substate === 'waiting')
    ) {
      performance.cancel(this.performanceAction);
      this.performanceAction = null;
      clock?.reset();
    }
    if (
      clock?.active &&
      this.performanceAction !== null &&
      performance.segmentClip === PERFORMANCE_CLIPS.underhand
    ) {
      const step = clock.step(performance.segmentTime),
        before = step.release ? this.hand() : undefined;
      for (const op of step.ops)
        if ('enter' in op)
          performance.reenter(this.performanceAction, op.enter, op.fade);
        else performance.advance(op.advance);
      // The bag leaves on this step: it carries what the hand just did.
      if (before) {
        const after = this.hand();
        this.releaseVelocity = {
          x: after.x - before.x,
          y: after.y - before.y,
        };
      }
    } else {
      // The take plays on at its own speed (and every other clip always).
      if (clock?.active) clock.reset();
      performance.advance(dt);
    }
    if (
      this.performanceAction &&
      !this.resultReported &&
      c.substate === 'result'
    ) {
      this.resultReported = true;
      const contact = c.lastThrow?.contact;
      performance.confirmContact(this.performanceAction);
      performance.confirmResult(
        this.performanceAction,
        contact === 'hole' || contact === 'board',
        contact === 'hole',
      );
    }
    if (this.performanceAction && performance.segmentClip === null)
      this.performanceAction = null;
    if (!this.performanceAction)
      performance.observe({
        mode: c.substate === 'waiting' ? 'prepare' : 'rest',
        elapsed: performance.time,
      });
  }
  get backend() {
    return (
      this.rig.backend ?? (this.rig.family === 'paper' ? 'paper' : 'frames')
    );
  }
  debugInfo() {
    return this.rig.debugInfo?.();
  }
  get heldObjectLayer() {
    return this.rig.heldObjectLayer;
  }
  /** The space the drawn character can occupy (for the score callout). */
  reach() {
    return characterReach(
      this.front && this.view === 'front' ? this.front : this.rig,
    );
  }
  /** Where this character's striking hand is drawn now (world px), for a
   * hit effect placed at the fist; undefined while the view is turning. */
  strikePoint() {
    if (this.rig.drive && this.view !== 'side') return undefined;
    const p = this.hand();
    return Number.isFinite(p.x) && Number.isFinite(p.y) ? p : undefined;
  }
  hand() {
    const local = this.rig.socketTransform?.('throwingHand') ?? {
      ...this.rig.socket('throwingHand'),
      angle: 0,
    };
    const matrix = this.rig.root.getWorldTransformMatrix();
    const world = matrix.transformPoint(local.x, local.y);
    return { x: world.x, y: world.y, angle: local.angle };
  }
  destroy() {
    this.front?.destroy();
    this.rig.destroy();
    this.card.destroy(true);
    this.shadow.destroy();
  }
}
