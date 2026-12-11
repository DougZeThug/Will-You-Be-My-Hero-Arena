import type * as Phaser from 'phaser';
/** Lowercase hex SHA-256 of the given bytes. */
export async function sha256Hex(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
}

/** Fetch one asset and require its SHA-256 to equal `expected`. */
export async function verifyAssetHash(
  url: string,
  expected: string | undefined,
  errors: { load: string; mismatch: string },
): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) throw Error(errors.load);
  if ((await sha256Hex(await response.arrayBuffer())) !== expected)
    throw Error(errors.mismatch);
}

export interface RigFiles {
  skeleton: string;
  atlas: string;
  texture: string;
}
interface HashedRig {
  id: string;
  key: string;
  skeleton: string;
  atlas: string;
  texture: string;
  hashes: Record<string, string>;
}

/** Hash-check every bundled rig file against its definition's original. */
export async function verifyRigFiles(
  definitions: readonly HashedRig[],
  files: Record<string, RigFiles>,
  label: string,
): Promise<void> {
  await Promise.all(
    definitions.flatMap((d) =>
      (['skeleton', 'atlas', 'texture'] as const).map((kind) => {
        const url = files[d.id][kind],
          original = d[kind];
        return verifyAssetHash(url, d.hashes[original], {
          load: `Cannot load ${label.toLowerCase()} asset ${url}`,
          mismatch: `${label} asset hash mismatch: ${original}`,
        });
      }),
    ),
  );
}

/** Queue each rig's skeleton, atlas and texture under its definition key. */
export function loadRigFiles(
  scene: Phaser.Scene,
  definitions: readonly HashedRig[],
  files: Record<string, RigFiles>,
): void {
  for (const d of definitions) {
    const urls = files[d.id];
    scene.load.json(d.key + '-skeleton', urls.skeleton);
    scene.load.json(d.key + '-atlas', urls.atlas);
    scene.load.image(d.key + '-texture', urls.texture);
  }
}
