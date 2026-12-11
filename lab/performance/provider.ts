import type { CharacterRigProvider } from '../../lib/arena/engine/characters/CharacterRig';
import { CharacterPerformanceController } from '../../lib/arena/engine/performance/CharacterPerformanceController';
import { performanceProfiles } from '../../lib/arena/engine/performance/PerformanceProfiles';
import { boardDepthScale } from '../../lib/arena/equipment-geometry';
import { LoongBonesAdapter } from './LoongBonesAdapter';
import { performanceDefinitions } from './definitions';
import { SIDE_RIG_SOCKETS } from '../loongbones/arena/sideRigSockets';
import { loadRigFiles, verifyRigFiles } from '../loongbones/arena/assetHash';
import { queueReleaseHands } from './ReleaseHands';
import danSkeleton from '../loongbones/assets/cornhole-side-v3/dan_ske.json?url';
import danAtlas from '../loongbones/assets/cornhole-side-v3/dan_tex.json?url';
import danTexture from '../loongbones/assets/cornhole-side-v3/dan_tex.png?url';
import dougSkeleton from '../loongbones/assets/cornhole-side-v3/doug_arm-material-v1_ske.json?url';
import dougAtlas from '../loongbones/assets/cornhole-side-v3/doug_tex.json?url';
import dougTexture from '../loongbones/assets/cornhole-side-v3/doug_tex.png?url';
const files = {
  dan: { skeleton: danSkeleton, atlas: danAtlas, texture: danTexture },
  doug: { skeleton: dougSkeleton, atlas: dougAtlas, texture: dougTexture },
};

/** URL imports bundle the original hash-checked assets into the player build. */
export async function performanceMatchProvider(): Promise<CharacterRigProvider> {
  await verifyRigFiles(performanceDefinitions, files, 'Performance');
  return {
    preload(scene) {
      queueReleaseHands(scene);
      loadRigFiles(scene, performanceDefinitions, files);
    },
    create(scene, character, _profile, placement) {
      const d = performanceDefinitions.find(
        (d) => 'card-' + d.id === character.asset.cardId,
      );
      if (!d) return undefined;
      const depth = boardDepthScale(placement.lane),
        profile = performanceProfiles[d.id];
      const runtime = new LoongBonesAdapter(
        scene,
        {
          ...d,
          scale: d.scale * depth,
          courtDepthScale: depth,
          provenance: { ...d.provenance, performanceInstalled: true },
        },
        profile,
      );
      const performance = new CharacterPerformanceController(runtime, profile);
      return {
        kind: 'performance',
        root: runtime.root,
        backend: 'loongbones-performance',
        performance,
        heldObjectLayer: runtime.heldObjectLayer,
        socket(name) {
          const q = runtime.inspect().joints[SIDE_RIG_SOCKETS[name]];
          return runtime.root.getWorldTransformMatrix().applyInverse(q.x, q.y);
        },
        socketTransform(name) {
          const q = this.socket(name);
          return {
            ...q,
            angle:
              name === 'throwingHand'
                ? runtime.attachment('rightHand').angle
                : 0,
          };
        },
        debugInfo() {
          return { ...runtime.inspect(), performance: performance.snapshot() };
        },
        destroy() {
          performance.destroy();
        },
      };
    },
  };
}
