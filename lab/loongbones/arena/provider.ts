import type { CharacterRigProvider } from '../../../lib/arena/engine/characters/CharacterRig';
import type { WeightedRigDefinition } from './RigDefinition';
import { verifyAssetHash } from './assetHash';

/** Imported only by the internal Lab, never by the player-facing application. */
export async function verifyRig(definition: WeightedRigDefinition) {
  for (const file of [
    definition.skeleton,
    definition.atlas,
    definition.texture,
  ]) {
    await verifyAssetHash(definition.path + file, definition.hashes[file], {
      load: 'Cannot load ' + file,
      mismatch: `${definition.id === 'dan' ? 'Dan' : 'Doug'} fixture hash mismatch: ${file}`,
    });
  }
}
export function queueRig(
  scene: Parameters<CharacterRigProvider['preload']>[0],
  d: WeightedRigDefinition,
) {
  scene.load.json(d.key + '-skeleton', d.path + d.skeleton);
  scene.load.json(d.key + '-atlas', d.path + d.atlas);
  scene.load.image(d.key + '-texture', d.path + d.texture);
}
