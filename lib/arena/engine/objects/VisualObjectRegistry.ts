import type * as Phaser from 'phaser';
import type { VisualObject } from '../core/LiveTypes';
import { SPORT_STAGE } from '../../sport-stage';
import { placeInLayer } from './placeInLayer';
import { ARENA_THEME as T } from '../presentation/ArenaTheme';

export interface VisualPresentation {
  setVisible(value: boolean): void;
  setLayer?(layer?: Phaser.GameObjects.Container): void;
  update(object: VisualObject): void;
}
type VisualFactory = (
  scene: Phaser.Scene,
  initial: VisualObject,
  team: number,
) => VisualPresentation;
const factories = new Map<string, VisualFactory>();
const projectileKinds = new Set<string>();
/** Event modules register their own equipment renderers without editing the scene.
 * `projectile` marks a thrown object the HUD keeps clear of its overlay. */
export function registerVisualObject(
  kind: string,
  factory: VisualFactory,
  options: { projectile?: boolean } = {},
) {
  if (factories.has(kind))
    throw Error('Visual object already registered: ' + kind);
  factories.set(kind, factory);
  if (options.projectile) projectileKinds.add(kind);
}
export const isProjectileVisual = (kind: string) => projectileKinds.has(kind);
export function createVisualObject(
  scene: Phaser.Scene,
  object: VisualObject,
  team: number,
) {
  const factory = factories.get(object.kind);
  if (!factory)
    throw Error('Register a renderer for visual object: ' + object.kind);
  return factory(scene, object, team);
}

registerVisualObject(
  'bag',
  (scene, _object, team) => {
    const bag = SPORT_STAGE.cornhole.projectile;
    const sprite = scene.add
      .image(
        0,
        0,
        'equipment:' + (team % 2 ? 'bag-teal' : 'bag-yellow'),
        '__BASE',
      )
      .setScale(1)
      .setDepth(1300);
    return {
      setVisible: (visible) => {
        sprite.setVisible(visible);
      },
      setLayer: (layer) => {
        if (sprite.parentContainer === layer) return;
        if (sprite.parentContainer) sprite.parentContainer.remove(sprite);
        if (layer) layer.add(sprite);
        else scene.add.existing(sprite);
      },
      update: (o) => {
        const { x, y, angle, scale } = placeInLayer(sprite, {
          x: o.x,
          y: o.y,
          angle: o.angle ?? 0,
          scale: bag.width / sprite.width,
        });
        sprite
          .setPosition(x, y)
          .setRotation(angle)
          .setScale(scale, scale * (o.flatten ?? bag.flatten));
      },
    };
  },
  { projectile: true },
);
registerVisualObject('finish', (scene) => {
  const g = scene.add.graphics();
  for (let x = 0; x < 2; x++)
    for (let y = 0; y < 12; y++)
      g.fillStyle((x + y) % 2 ? 0x111713 : 0xfff2dc).fillRect(
        x * 14 - 14,
        y * 16 - 95,
        14,
        16,
      );
  return {
    setVisible: (visible) => {
      g.setVisible(visible);
    },
    update: (o) => {
      g.setPosition(o.x, o.y).setDepth(o.y + 4);
    },
  };
});
/** Hurdles and bars are flat printed paper, like the HUD's cards: a hard ink
 * offset shadow, a cream 2 px outer edge, an ink line and a flat colour. */
const PRINT = { edge: 2, line: 2, shadowX: 5, shadowY: 4 };
registerVisualObject('obstacle', (scene, o) => {
  const g = scene.add.graphics(),
    color = o.color ?? T.gold,
    outer = PRINT.edge + PRINT.line;
  if ((o.height ?? 0) > 70) {
    // A bar on two posts. `grow` widens every edge by that many px.
    const posts = (grow: number, dx = 0, dy = 0) => {
        for (const x of [-25, 25])
          g.fillRect(x - 2 - grow + dx, -78 + dy, 4 + grow * 2, 78);
      },
      bar = (grow: number, dx = 0, dy = 0) =>
        g.fillRect(
          -30 - grow + dx,
          -93 - grow + dy,
          60 + grow * 2,
          17 + grow * 2,
        );
    g.fillStyle(T.ink);
    posts(PRINT.edge, PRINT.shadowX, PRINT.shadowY);
    bar(outer, PRINT.shadowX, PRINT.shadowY);
    g.fillStyle(T.cream);
    posts(PRINT.edge);
    bar(outer);
    g.fillStyle(T.ink);
    posts(0);
    bar(PRINT.line);
    g.fillStyle(color);
    bar(0);
  } else {
    // A triangle, grown about its incentre so every edge moves out evenly.
    const h = o.height ?? 42,
      side = Math.hypot(27, h),
      r = (27 * h) / (27 + side),
      tri = (grow: number, dx = 0, dy = 0) => {
        const k = (r + grow) / r,
          at = (x: number, y: number) =>
            [x * k + dx, -r + (y + r) * k + dy] as const,
          [a, b, c] = [at(-27, 0), at(0, -h), at(27, 0)];
        g.fillTriangle(a[0], a[1], b[0], b[1], c[0], c[1]);
      };
    g.fillStyle(T.ink);
    tri(outer, PRINT.shadowX, PRINT.shadowY);
    g.fillStyle(T.cream);
    tri(outer);
    g.fillStyle(T.ink);
    tri(PRINT.line);
    g.fillStyle(color);
    tri(0);
  }
  return {
    setVisible: (visible) => {
      g.setVisible(visible);
    },
    update: (object) => {
      g.setPosition(object.x, object.y).setDepth(object.y + 4);
    },
  };
});
