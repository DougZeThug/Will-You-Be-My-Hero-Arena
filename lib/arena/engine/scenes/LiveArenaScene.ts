import * as Phaser from 'phaser';
import { objectKey, type ArenaSession } from '../core/ArenaSession';
import type {
  ArenaCue,
  LiveOptions,
  LiveView,
  VisualObject,
} from '../core/LiveTypes';
import type { LoadedCharacter } from './CharacterAssetLoader';
import { CharacterBootScene } from './BootScene';
import { addBackdrop, tagCharacterRuntime } from './stage';
import {
  CharacterPresentation,
  presentedBody,
} from '../characters/CharacterPresentation';
import { CameraManager } from '../camera/CameraManager';
import { EffectsManager } from '../effects/EffectsManager';
import {
  createVisualObject,
  isProjectileVisual,
  type VisualPresentation,
} from '../objects/VisualObjectRegistry';
import { equipmentSprite } from '../objects/EquipmentSprite';
import { ArenaHud } from '../presentation/ArenaHud';
import { ArenaEnvironment } from '../presentation/ArenaEnvironment';
import {
  CONTACT_CALLOUT,
  type ArenaEventStyle,
} from '../presentation/ArenaTheme';
import { ScoreCallout } from '../presentation/ScoreCallout';
import {
  SCORE_CALLOUT_SECONDS,
  scorePulse,
  type ScoreMoment,
} from '../presentation/score-moments';
/** Landing cues that can score, and the callout words Watch uses for them. */
const LANDING_CALLOUT: Record<string, string | undefined> = {
  hole: CONTACT_CALLOUT.hole,
  impact: CONTACT_CALLOUT.board,
};
/** After the result, two characters on the same ground line are drawn at
 * least this far apart (world px): a front-view cut-out is about a body wide,
 * and the rules let fighters stand closer than that. */
const FINISH_SPACING = 175;
/** A drawn striking hand this far (world px) from the rules' contact point
 * is not the blow's contact (a puppet mid-pose, a view turn). */
const STRIKE_REACH = { x: 110, y: 130 };
export class LiveBootScene extends CharacterBootScene {
  constructor(
    private session: ArenaSession,
    private options: LiveOptions,
  ) {
    super('LiveBoot', 'LiveArena', () => ({
      characterRigs: this.options.characterRigs,
      loadError: (key) =>
        'Could not load ' + key + '. Return to setup and retry.',
      onError: (message) => this.options.onError(message),
      characters: this.session.config.players,
    }));
  }
}
export class LiveArenaScene extends Phaser.Scene {
  private actors: CharacterPresentation[] = [];
  private cameraRig!: CameraManager;
  private effects!: EffectsManager;
  private objects = new Map<string, VisualPresentation>();
  private target!: Phaser.GameObjects.Graphics;
  private lastReport = 0;
  private hud!: ArenaHud;
  private environment!: ArenaEnvironment;
  private callout!: ScoreCallout;
  /** The latest scoring landing, shown as Watch's stamped callout. It is
   * presentation only: it reads the scores the rules already set. */
  private moment: ScoreMoment | null = null;
  /** Whose nameplate score pulses with it. */
  private momentPlayer = -1;
  /** Each character's score at the end of the previous frame. */
  private shownScores: number[] = [];
  /** Seconds since the event finished (the stamp's age); -1 while it runs. */
  private finishedFor = -1;
  private unsubscribe?: () => void;
  /** Hit and block cues of this frame, placed once the rigs are posed. */
  private strikes: ArenaCue[] = [];
  constructor(
    private session: ArenaSession,
    private options: LiveOptions,
  ) {
    super('LiveArena');
  }
  setReduced(reduced: boolean) {
    this.options.reduced = reduced;
    for (const actor of this.actors) actor.setReduced(reduced);
  }
  create({ characters }: { characters: LoadedCharacter[] }) {
    try {
      const view = this.session.event.view();
      addBackdrop(this, view.worldWidth);
      view.stage?.equipment?.forEach((p) => equipmentSprite(this, p, 530));
      if (view.stage?.lanes) {
        const lines = this.add.graphics().setDepth(5);
        view.stage.lanes.forEach((y) =>
          lines
            .lineStyle(2, 0xffedc3, 0.3)
            .lineBetween(0, y, view.worldWidth, y),
        );
      }
      this.environment = new ArenaEnvironment(
        this,
        this.session.config.event as ArenaEventStyle,
        720,
        view.worldWidth,
      );
      this.hud = new ArenaHud(this);
      this.target = this.add.graphics().setDepth(1400);
      this.effects = new EffectsManager(this);
      this.cameraRig = new CameraManager(this.cameras.main);
      this.actors = characters.map(
        (c, i) =>
          new CharacterPresentation(
            this,
            c,
            this.session.characters[i],
            i,
            this.options.characterRigs,
            this.options.reduced,
          ),
      );
      tagCharacterRuntime(
        this.game.canvas,
        this.actors
          .map((actor) => actor.debugInfo()?.runtimeRevision)
          .find((revision) => typeof revision === 'string'),
        this.actors.map((actor) => actor.backend),
      );
      this.callout = new ScoreCallout(this);
      this.shownScores = this.session.characters.map((c) => c.score);
      this.unsubscribe = this.session.onCue((cue) => {
        if (cue.kind === 'effect' && cue.name === 'guard') {
          const actor = this.actorOf(cue.player);
          if (actor) actor.guardHit = this.session.time;
        }
        // A strike's burst waits for this frame's poses (see update).
        if (
          cue.kind === 'effect' &&
          cue.player &&
          (cue.name === 'hit' || cue.name === 'block')
        )
          this.strikes.push(cue);
        else this.effects.cue(cue);
        this.landed(cue);
        if (cue.kind === 'camera' && !this.options.reduced)
          this.cameraRig.cue(cue.intensity);
      });
      this.options.onReady();
      this.options.onSnapshot(this.session.snapshot());
      this.events.once('shutdown', () => {
        this.unsubscribe?.();
        this.actors.forEach((a) => a.destroy());
        this.effects.destroy();
        this.callout.destroy();
        this.hud.destroy();
        this.environment.destroy();
      });
    } catch (e) {
      this.options.onError(String(e));
    }
  }
  private object(o: VisualObject, layer?: Phaser.GameObjects.Container) {
    // Factories bake the owner's team into the presentation (e.g. bag colour),
    // and ids like 'held' pass between owners, so cache per id and owner.
    const team = this.session.characters.findIndex((c) => c.id === o.owner),
      key = o.id + ':' + team;
    let rendered = this.objects.get(key);
    if (!rendered) {
      rendered = createVisualObject(this, o, team);
      this.objects.set(key, rendered);
    }
    rendered.setLayer?.(layer);
    rendered.setVisible(true);
    rendered.update(o);
  }
  /** A landing cue that raised a score becomes the callout over the contact
   * ("+1 ON THE BOARD"), worded from the points the rules just awarded. */
  private landed(cue: ArenaCue) {
    const label = cue.kind === 'effect' ? LANDING_CALLOUT[cue.name] : undefined;
    if (!label || cue.x === undefined || cue.y === undefined) return;
    const gains = this.session.characters.map(
        (c, i) => c.score - (this.shownScores[i] ?? 0),
      ),
      delta = Math.max(...gains);
    if (!(delta > 0)) return;
    this.momentPlayer = gains.indexOf(delta);
    this.moment = {
      actor: (this.momentPlayer % 2) as 0 | 1,
      delta,
      text: `+${delta} ${label}`,
      age: 0,
      x: cue.x,
      y: cue.y,
    };
  }
  /** The printed stamp Watch ends on, for a practice match: the winner's name
   * as the nameplates print it, or DRAW, labelled PRACTICE. */
  private finalStamp(view: LiveView) {
    if (!view.finished) return undefined;
    const winner =
      view.winners.length === 1
        ? this.session.characters.find((c) => c.id === view.winners[0])
        : undefined;
    return {
      text: winner
        ? `${winner.profile.name.split(' ')[0].toUpperCase()} WINS`
        : 'DRAW',
      sub: 'PRACTICE',
      age: Math.max(0, this.finishedFor),
      win: !!winner,
    };
  }
  /** The sign's line under the title. Turn-based events name the turn's phase
   * (AIMING · PRACTICE). The others have one playing phase, named after the
   * event itself, which the title already says, so the line is just PRACTICE.
   * Every event ends on FINAL · PRACTICE, the word Watch uses. */
  private phaseLine(view: LiveView) {
    const word = this.session.paused
      ? 'PAUSED'
      : view.finished
        ? 'FINAL'
        : view.phase === this.session.config.event
          ? ''
          : view.phase;
    return word ? `${word} · PRACTICE` : 'PRACTICE';
  }
  private actorOf(player?: string) {
    return this.actors[
      this.session.characters.findIndex((c) => c.id === player)
    ];
  }
  /** A hit's burst goes on the attacker's drawn striking hand, as posed for
   * this frame (the cue fires during the step, before the rigs are driven).
   * The rules' own point is kept when the hand is not a plausible contact. */
  private placeStrikes() {
    for (const cue of this.strikes.splice(0)) {
      const hand = this.actorOf(cue.player)?.strikePoint(),
        near =
          hand &&
          Math.abs(hand.x - cue.x!) < STRIKE_REACH.x &&
          Math.abs(hand.y - cue.y!) < STRIKE_REACH.y;
      this.effects.cue(near ? { ...cue, x: hand.x, y: hand.y } : cue);
    }
  }
  /** Presentation only: once the event has its result, everyone still
   * standing faces the camera, and characters within a body width of each
   * other are drawn apart. A knocked-out fighter stays where they fell; the
   * one standing gives way. Simulated positions are not touched. */
  private settle(finished: boolean) {
    const cs = this.session.characters,
      nudge = cs.map(() => 0);
    if (finished)
      for (let i = 0; i < cs.length; i++)
        for (let j = i + 1; j < cs.length; j++) {
          const dx = cs[j].body.x - cs[i].body.x,
            gap = FINISH_SPACING - Math.abs(dx),
            down = [cs[i], cs[j]].map((c) => c.state === 'disabled');
          if (
            gap <= 0 ||
            Math.abs(cs[j].body.y - cs[i].body.y) > 30 ||
            (down[0] && down[1])
          )
            continue;
          const sign = Math.sign(dx) || 1,
            share = down[0] ? 0 : down[1] ? 1 : 0.5;
          nudge[i] -= sign * gap * share;
          nudge[j] += sign * gap * (1 - share);
        }
    this.actors.forEach((a, i) => {
      a.finished = finished;
      a.nudge = nudge[i];
    });
  }
  update(_time: number, delta: number) {
    if (!this.cameraRig) return;
    this.session.advance(delta / 1000);
    const view = this.session.event.view(),
      alpha = this.session.alpha;
    this.settle(!!view.finished);
    this.actors.forEach((a) =>
      a.update(this.session.time, alpha, this.session.hitStopSteps),
    );
    this.placeStrikes();
    this.objects.forEach((o) => o.setVisible(false));
    view.objects.forEach((o) => {
      const actor =
        this.actors[this.session.characters.findIndex((c) => c.id === o.owner)];
      const held = o.id === 'held' && actor;
      // Flying objects are drawn between steps like the characters.
      const before = this.session.previousObjects.get(objectKey(o));
      const shown =
        before && alpha < 1
          ? {
              ...o,
              x: before.x + (o.x - before.x) * alpha,
              y: before.y + (o.y - before.y) * alpha,
            }
          : o;
      this.object(
        held ? { ...o, ...actor.hand() } : shown,
        held ? actor.heldObjectLayer : undefined,
      );
    });
    this.target.clear();
    if (view.target)
      this.target
        .lineStyle(2, 0xfff5d8, 0.9)
        .strokeCircle(view.target.x, view.target.y, 13)
        .lineBetween(
          view.target.x - 20,
          view.target.y,
          view.target.x + 20,
          view.target.y,
        )
        .lineBetween(
          view.target.x,
          view.target.y - 20,
          view.target.x,
          view.target.y + 20,
        );
    if (!view.finished) this.finishedFor = -1;
    else if (this.finishedFor < 0) this.finishedFor = 0;
    else if (!this.session.paused) this.finishedFor += delta / 1000;
    if (!this.session.paused) {
      if (this.moment) {
        this.moment.age += delta / 1000;
        if (this.moment.age >= SCORE_CALLOUT_SECONDS) this.moment = null;
      }
      this.effects.update(delta / 1000, this.options.reduced);
      this.cameraRig.update(
        view,
        this.session.characters.map((c) => presentedBody(c, alpha).x),
        delta / 1000,
      );
    }
    this.callout.update(
      this.moment,
      this.options.reduced,
      this.moment ? this.actors.flatMap((a) => a.reach() ?? []) : [],
    );
    this.shownScores = this.session.characters.map((c) => c.score);
    this.hud.update({
      event: this.session.config.event as ArenaEventStyle,
      time: this.session.time,
      protectedPoints: view.objects
        .filter((o) => isProjectileVisual(o.kind))
        .map((o) => ({
          x: o.x,
          y: o.y,
          radius: Math.max(o.width ?? 30, o.height ?? 30) * 0.5,
        })),
      phase: this.phaseLine(view),
      banner: this.finalStamp(view),
      players: this.session.characters.map((c, i) => ({
        name: c.profile.name.split(' ')[0],
        score: view.metric === 'health' ? c.health : c.score,
        pulse:
          this.moment && i === this.momentPlayer
            ? scorePulse(this.moment, this.moment.actor, this.options.reduced)
            : 0,
        active: view.active === c.id,
        // The bar under the name is the health or the stamina; the line under
        // it names the other number a player manages, never an engine state.
        status:
          view.metric === 'health'
            ? `ENERGY ${Math.ceil(c.stamina)}`
            : view.attempts
              ? view.finished
                ? 'FINAL'
                : view.active === c.id
                  ? view.phase
                  : 'WAITING'
              : `STAMINA ${Math.ceil(c.stamina)}`,
        ...view.attempts?.[c.id],
        meter: (view.metric === 'health' ? c.health : c.stamina) / 100,
      })),
      reduced: this.options.reduced,
      action: view.meters,
    });
    if (this.time.now - this.lastReport > 75) {
      this.options.onSnapshot(this.session.snapshot());
      this.lastReport = this.time.now;
    }
  }
}
