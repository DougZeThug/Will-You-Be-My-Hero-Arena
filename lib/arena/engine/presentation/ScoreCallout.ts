import * as Phaser from 'phaser';
import { ARENA_THEME as T } from './ArenaTheme';
import { SCORE_CALLOUT_SECONDS, type ScoreMoment } from './score-moments';
import { placeCallout, reachBox, type Box } from './callout-placement';
import type { CharacterRig } from '../characters/CharacterRig';

/** Where the callout stamps, in every sport: centred under the hanging sign,
 * inside its posts. That patch of backdrop is clear of the scoring target, the
 * other lane's equipment, the fence signs and both players' heads in all four
 * recorded sports and in Play cornhole; the ring and puff mark the contact
 * itself. The stamp is held to the width between the posts. A character who
 * does stand or reach there (a celebration under the sign) is avoided: the
 * callout moves up or aside by the smallest shift that clears them
 * (placeCallout), never above CALLOUT_TOP, the underside of the sign. */
const CALLOUT_AT = { x: 640, y: 262 },
  CALLOUT_MAX_WIDTH = 318,
  CALLOUT_TOP = 148,
  CALLOUT_TILT = 5;
/** The space a drawn character can occupy (see reachBox), from its rig's
 * root and its head and foot sockets as posed this frame; undefined when the rig cannot
 * say or is not shown. */
export function characterReach(rig: CharacterRig): Box | undefined {
  if (!rig.root.visible || rig.root.alpha < 0.05) return undefined;
  if (rig.sockets && !['head', 'footL', 'footR'].every((s) => rig.sockets!.includes(s as never)))
    return undefined;
  try {
    const matrix = rig.root.getWorldTransformMatrix(),
      at = (name: 'head' | 'footL' | 'footR') => {
        const p = rig.socket(name);
        return matrix.transformPoint(p.x, p.y);
      },
      head = at('head'),
      feetY = Math.max(at('footL').y, at('footR').y),
      root = matrix.transformPoint(0, 0);
    // Where the figure stands: its root, which holds still through a hop or
    // a lean. A rig that places itself in world space (root at the origin)
    // stands under its head.
    return reachBox(
      Math.abs(root.x - head.x) < feetY - head.y
        ? { x: root.x, y: Math.max(root.y, feetY) }
        : { x: head.x, y: feetY },
      head.y,
    );
  } catch {
    return undefined;
  }
}
/** The stamped "+3 IN THE HOLE!" for a scoring contact. World space, so it
 * moves with the court when the camera punches in; drawn only from the
 * moment's age, so a seek or replay shows the same frame. */
export class ScoreCallout {
  private text: Phaser.GameObjects.Text;
  constructor(scene: Phaser.Scene) {
    this.text = scene.add
      .text(0, 0, '', {
        fontFamily: T.font,
        fontSize: '40px',
        color: '#fff6df',
        stroke: '#121615',
        strokeThickness: 6,
      })
      .setOrigin(0.5, 1)
      .setShadow(4, 4, '#f05a24', 0, true, true)
      .setAngle(-CALLOUT_TILT)
      .setDepth(1700)
      .setVisible(false);
  }
  /** Reduced motion shows the callout still, for the same time, with no
   * stamp-in, rise or fade. */
  update(moment: ScoreMoment | null, reduced: boolean, avoid: Box[] = []) {
    this.text.setVisible(!!moment);
    if (!moment) return;
    const age = moment.age,
      stampIn = Math.min(1, age / 0.12),
      fade = Math.min(1, (SCORE_CALLOUT_SECONDS - age) / 0.25),
      rise = reduced ? 0 : 16 * Math.min(1, age / SCORE_CALLOUT_SECONDS);
    if (this.text.text !== moment.text) this.text.setText(moment.text);
    // Kept inside the camera's view (a far-lane target sits near the right
    // edge). Read from the camera's own scroll and zoom, which are set from
    // the same time before this runs, not its last rendered view.
    const camera = this.text.scene.cameras.main,
      viewW = camera.width / camera.zoom,
      left = camera.scrollX + (camera.width - viewW) / 2,
      fit = Math.min(1, CALLOUT_MAX_WIDTH / Math.max(1, this.text.width)),
      w = this.text.width * fit,
      // Footprint of the tilted text, with a margin.
      size = {
        w: w + 32,
        h:
          this.text.height * fit +
          w * Math.sin((CALLOUT_TILT * Math.PI) / 180) +
          8,
      },
      place = placeCallout(CALLOUT_AT, size, avoid, {
        left,
        right: left + viewW,
        top: CALLOUT_TOP,
      });
    this.text
      .setPosition(place.x, place.y - rise)
      .setScale(fit * (reduced ? 1 : 1 + 0.5 * (1 - stampIn) ** 2))
      .setAlpha(reduced ? 1 : Math.max(0, fade));
  }
  destroy() {
    this.text.destroy();
  }
}
