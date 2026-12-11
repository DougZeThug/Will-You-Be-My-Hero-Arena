import {
  createLibrary,
  type LibraryBuilder,
  type NativeClip,
} from './authoring/builder';
import { addLocomotion } from './authoring/locomotion';
import type { GaitTuning } from './authoring/gait';
import { addCombat } from './authoring/combat';
import type { MotionMarker } from '../../lib/arena/engine/motion/MotionTypes';
import type { CharacterId } from '../../lib/arena/engine/characters/CharacterIds';
import { motionProfiles } from '../../lib/arena/engine/motion/MotionProfiles';
/** Derived clips preserve the approved atlas; these are authoring proofs, not editor exports. */
export function buildMotionLibrary(
  id: CharacterId,
  original: NativeClip[],
  extend?: (library: LibraryBuilder, id: CharacterId) => void,
  gait?: GaitTuning,
) {
  const library = createLibrary(original);
  const { native, metadata, add } = library;
  const plants: MotionMarker[] = [
    { name: 'footPlant', foot: 'right', at: 0 },
    { name: 'footPlant', foot: 'left', at: 0 },
  ];
  for (const key of ['idle_breathe', 'weight_shift']) {
    const c = native.find((c) => c.name === key)!;
    add(
      key === motionProfiles[id].idle ? 'idle' : 'alternateIdle',
      c,
      [['settle', 0]],
      plants,
      { layer: 'base', priority: 0, moveControl: 1 },
    );
  }
  addLocomotion(library, id, plants, gait);
  addCombat(library, id, plants);
  extend?.(library, id);
  for (const [semantic, name] of [
    ['success', motionProfiles[id].success],
    ['failure', motionProfiles[id].failure],
    ['personality', 'look_target'],
  ] as const) {
    const c = native.find((c) => c.name === name)!;
    add(
      semantic,
      c,
      [
        ['settle', 0],
        ['recovery', (c.duration / 60) * 0.6],
      ],
      [],
      {
        layer: semantic === 'personality' ? 'personality' : 'reaction',
        priority: semantic === 'personality' ? 1 : 5,
        mask: semantic === 'personality' ? ['head', 'neck'] : undefined,
      },
    );
  }
  return { native, metadata };
}
