import type * as Phaser from 'phaser';
import { STAGE_HEIGHT, STAGE_WIDTH } from '../events/StageConstants';

/** Where the backdrop's court begins (below the fence), as a fraction of its
 * height, and how far a tile's ground is blended into the next (stage px). */
const GROUND_TOP = 0.588,
  SEAM_BLEND = 300;
/** The tiled backdrop plus the warm tint, spanning `worldWidth` (a multiple of
 * the 1280px background art). The art's ground is lit from one side, so two
 * tiles meet at a hard tonal edge; over each join, the left tile's ground is
 * laid mirrored and faded out, which keeps the court continuous. Mirroring
 * whole tiles would instead put a second sun in the sky. */
export function addBackdrop(scene: Phaser.Scene, worldWidth: number) {
  for (let x = 0; x < worldWidth; x += STAGE_WIDTH) {
    scene.add
      .image(x, 0, 'arena-background')
      .setOrigin(0)
      .setDisplaySize(STAGE_WIDTH, STAGE_HEIGHT);
    if (!x) continue;
    // Drawn right-to-left from the next tile's far edge, so the art's right
    // end meets the join; only its last SEAM_BLEND px of ground are kept.
    const seam = scene.add
        .image(x + STAGE_WIDTH, 0, 'arena-background')
        .setOrigin(0),
      w = seam.width * (SEAM_BLEND / STAGE_WIDTH),
      top = seam.height * GROUND_TOP;
    seam
      .setScale(-STAGE_WIDTH / seam.width, STAGE_HEIGHT / seam.height)
      .setCrop(seam.width - w, top, w, seam.height - top)
      .setAlpha(0, 1, 0, 1);
  }
  scene.add.rectangle(
    worldWidth / 2,
    STAGE_HEIGHT / 2,
    worldWidth,
    STAGE_HEIGHT,
    0x8c5c29,
    0.025,
  );
}

/** Expose the installed character runtime on the canvas for Lab and tests. */
export function tagCharacterRuntime(
  canvas: HTMLCanvasElement,
  runtimeRevision: unknown,
  backends: string[],
) {
  if (typeof runtimeRevision === 'string')
    canvas.dataset.characterRuntime = runtimeRevision;
  canvas.dataset.characterBackends = backends.join(',');
}
