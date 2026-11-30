// Connected body, run time half 1: load rigs/<id>/connected and skin it to a Frame.
// Every bone moves a vertex by p' = origin_now + D (p - origin_bind), D = B_now * B_bind^T.
// The bind bases are the frame source's OWN convention: shot/shot.ts segmentBases() applied to
// the bind joints, so a frame equal to the bind pose is the identity and no limb can twist.
// Bones never scale: a limb's length on screen changes only by projection.
import { add, cross, dot, len, mkBasis, mul, norm, rotate, sub } from '../core/math';
import type { Basis, Frame, JointName, Proportions, SegmentName, Side, Vec3 } from '../core/types';
import { segmentBases } from '../shot/shot';

export interface ConnectedPartData {
  name: string;
  vertexCount: number;
  indexCount: number;
  visibleCount: number;
  positions: number;
  normals: number;
  weights: number;
  bones: number;
  materials: number;
  indices: number;
}
interface Tone {
  light: number[];
  shade: number[];
}
export interface ConnectedRigData {
  id: string;
  bones: string[];
  twist: { arm: number; thigh: number };
  girdleFollow: number;
  neckShare: number;
  bindJoints: Record<string, [number, number, number]>;
  hands: Record<Side, { knuckleA: number[]; knuckleB: number[]; thumbBase: number[]; thumbDir: number[]; palmNormal: number[] }>;
  curl: { fingA: number; fingB: number; thumb: number };
  mesh: { file: string };
  parts: ConnectedPartData[];
  palette: Record<string, Tone>;
  inside: number;
  sockTop: number;
  soleTop: number;
  watch: { origin: number[]; dir: number[]; from: number; to: number; side: number };
  tee: { halfTop: number; halfBottom: number; front: number; top: number; bottom: number };
  decal: { file: string; centre: [number, number]; width: number; height: number };
  leopard: { file: string; size: [number, number]; pxPerMetre: number };
  ink: number[];
  sticker: number[];
  inkWidth: number;
  stickerWidth: number;
  head: { volumes: { dir: string; whole: boolean }[]; keepAbove: number; slant: number; headShare: number };
}
export interface ConnectedPart extends ConnectedPartData {
  bindPositions: Float32Array;
  bindNormals: Float32Array;
  skinWeights: Float32Array;
  skinBones: Uint8Array;
  material: Uint8Array;
  index: Uint32Array;
}
export interface ConnectedRig {
  data: ConnectedRigData;
  parts: ConnectedPart[];
  leopard: HTMLImageElement;
  decal: HTMLImageElement;
  bind: Record<JointName, Vec3>;
}

export async function loadConnectedRig(base: string): Promise<ConnectedRig> {
  const data = (await (await fetch(`${base}/rig.json`)).json()) as ConnectedRigData,
    buffer = await (await fetch(`${base}/${data.mesh.file}`)).arrayBuffer(),
    image = async (file: string) => {
      const img = new Image();
      img.src = `${base}/${file}`;
      await img.decode();
      return img;
    },
    parts = data.parts.map((p) => ({
      ...p,
      bindPositions: new Float32Array(buffer, p.positions, p.vertexCount * 3),
      bindNormals: new Float32Array(buffer, p.normals, p.vertexCount * 3),
      skinWeights: new Float32Array(buffer, p.weights, p.vertexCount * 4),
      skinBones: new Uint8Array(buffer, p.bones, p.vertexCount * 4),
      material: new Uint8Array(buffer, p.materials, p.vertexCount),
      index: new Uint32Array(buffer, p.indices, p.indexCount),
    })),
    bind = Object.fromEntries(Object.entries(data.bindJoints).map(([name, [x, y, z]]) => [name, { x, y, z }])) as Record<JointName, Vec3>;
  return { data, parts, leopard: await image(data.leopard.file), decal: await image(data.decal.file), bind };
}

type M3 = Basis;
const IDENTITY: M3 = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } };
const apply = (m: M3, v: Vec3): Vec3 => ({
  x: m.x.x * v.x + m.y.x * v.y + m.z.x * v.z,
  y: m.x.y * v.x + m.y.y * v.y + m.z.y * v.z,
  z: m.x.z * v.x + m.y.z * v.y + m.z.z * v.z,
});
const matMul = (a: M3, b: M3): M3 => ({ x: apply(a, b.x), y: apply(a, b.y), z: apply(a, b.z) });
const transpose = (m: M3): M3 => ({ x: { x: m.x.x, y: m.y.x, z: m.z.x }, y: { x: m.x.y, y: m.y.y, z: m.z.y }, z: { x: m.x.z, y: m.y.z, z: m.z.z } });
const rotation = (axis: Vec3, angle: number): M3 => ({ x: rotate(IDENTITY.x, axis, angle), y: rotate(IDENTITY.y, axis, angle), z: rotate(IDENTITY.z, axis, angle) });
const delta = (now: Basis, bind: Basis): M3 => matMul(now, transpose(bind));
function swing(a: Vec3, b: Vec3): M3 | null {
  const c = dot(a, b);
  if (c > 1 - 1e-9) return IDENTITY;
  if (c < -0.985) return null;
  const axis = cross(a, b);
  return rotation(norm(axis), Math.atan2(len(axis), c));
}
function slerp(a: M3, b: M3, t: number): M3 {
  const rel = matMul(b, transpose(a)),
    trace = rel.x.x + rel.y.y + rel.z.z,
    angle = Math.acos(Math.min(1, Math.max(-1, (trace - 1) / 2)));
  if (angle < 1e-6) return a;
  if (angle > Math.PI - 1e-3) return t < 0.5 ? a : b;
  const axis = norm({ x: rel.y.z - rel.z.y, y: rel.z.x - rel.x.z, z: rel.x.y - rel.y.x });
  return matMul(rotation(axis, angle * t), a);
}

export type PoseFrame = Pick<Frame, 'joints' | 'basis' | 'yaw'> & { hands?: Frame['hands']; curl?: { L: number; R: number }; squash?: number };
const CURL = { open: 0.1, relaxed: 0.35, grip: 0.9 };
const vec = (a: number[]): Vec3 => ({ x: a[0], y: a[1], z: a[2] });

export function createConnectedSolver(rig: ConnectedRig, P: Proportions) {
  const { data, bind } = rig,
    index = Object.fromEntries(data.bones.map((name, i) => [name, i])),
    bindBasis = segmentBases(bind, { pelvis: 0, chest: 0, head: 0 }, P, { L: vec(data.hands.L.palmNormal), R: vec(data.hands.R.palmNormal) }),
    matrices = new Float32Array(data.bones.length * 12);
  function put(name: string, m: M3, originBind: Vec3, originNow: Vec3): void {
    const i = index[name],
      t = sub(originNow, apply(m, originBind));
    matrices.set([m.x.x, m.x.y, m.x.z, m.y.x, m.y.y, m.y.z, m.z.x, m.z.y, m.z.z, t.x, t.y, t.z], i * 12);
  }
  /** Twist chain: bone 0 swings with the parent and takes no roll, the last has the full basis. */
  function chain(prefix: string, segment: SegmentName, origin: JointName, parent: M3, frame: PoseFrame, steps: number): M3 {
    const now = frame.basis[segment],
      bindB = bindBasis[segment],
      full = delta(now, bindB),
      carried = norm(apply(parent, bindB.x)),
      sw = swing(carried, now.x),
      base = sw ? matMul(sw, parent) : full,
      rolled = apply(base, bindB.y),
      roll = sw ? Math.atan2(dot(cross(rolled, now.y), now.x), dot(rolled, now.y)) : 0;
    for (let k = 0; k < steps; k++) put(`${prefix}${k}`, matMul(rotation(now.x, (roll * k) / (steps - 1)), base), bind[origin], frame.joints[origin]);
    return full;
  }
  function solve(frame: PoseFrame): Float32Array {
    const D = (segment: SegmentName) => delta(frame.basis[segment], bindBasis[segment]),
      pelvis = D('pelvis'),
      chest = D('chest'),
      head = D('head');
    put('pelvis', pelvis, bind.pelvis, frame.joints.pelvis);
    put('spine', D('spine'), bind.spine, frame.joints.spine);
    put('chest', chest, bind.chest, frame.joints.chest);
    put('head', head, bind.head, frame.joints.head);
    put('neck', slerp(chest, head, data.neckShare), bind.neck, frame.joints.neck);
    for (const s of ['L', 'R'] as const) {
      const upperNow = frame.basis[`upperArm${s}`],
        carried = norm(apply(chest, bindBasis[`upperArm${s}`].x)),
        sw = swing(carried, upperNow.x),
        armSwing = sw ? matMul(sw, chest) : chest;
      put(`girdle${s}`, slerp(chest, armSwing, data.girdleFollow), bind[`shoulder${s}`], frame.joints[`shoulder${s}`]);
      const upper = chain(`upper${s}`, `upperArm${s}`, `shoulder${s}`, chest, frame, data.twist.arm);
      chain(`fore${s}`, `forearm${s}`, `elbow${s}`, upper, frame, data.twist.arm);
      // Hand and fingers: one parameter, curl 0 (flat) .. 1 (closed).
      const hand = D(`hand${s}`),
        hb = frame.basis[`hand${s}`],
        H = data.hands[s],
        curl = frame.curl ? frame.curl[s] : CURL[frame.hands?.[s] ?? 'relaxed'],
        wristBind = bind[`wrist${s}`],
        wristNow = frame.joints[`wrist${s}`],
        at = (p: Vec3) => add(wristNow, apply(hand, sub(p, wristBind))),
        axis = mul(hb.y, -1), // fingers (x) fold toward the palm normal (z)
        kA = vec(H.knuckleA),
        kB = vec(H.knuckleB),
        mA = matMul(rotation(axis, curl * data.curl.fingA), hand),
        mB = matMul(rotation(axis, curl * (data.curl.fingA + data.curl.fingB)), hand),
        kANow = at(kA),
        kBNow = add(kANow, apply(mA, sub(kB, kA))),
        thumbSide = Math.sign(dot(apply(hand, vec(H.thumbDir)), hb.y)) || 1,
        mT = matMul(rotation(hb.x, thumbSide * curl * data.curl.thumb), hand);
      put(`hand${s}`, hand, wristBind, wristNow);
      put(`fingA${s}`, mA, kA, kANow);
      put(`fingB${s}`, mB, kB, kBNow);
      put(`thumb${s}`, mT, vec(H.thumbBase), at(vec(H.thumbBase)));
      chain(`thigh${s}`, `thigh${s}`, `hip${s}`, pelvis, frame, data.twist.thigh);
      put(`shin${s}`, D(`shin${s}`), bind[`knee${s}`], frame.joints[`knee${s}`]);
      put(`foot${s}`, D(`foot${s}`), bind[`ankle${s}`], frame.joints[`ankle${s}`]);
      // Toes: from the ball of the foot (70% of the sole from the heel, as segmentBases has it)
      // to the toe joint, so a lifted heel leaves the planted toes where they are.
      const ball = (heel: Vec3, foot: Basis) => add(heel, mul(foot.x, 0.7 * P.footLen)),
        ballBind = ball(bind[`heel${s}`], bindBasis[`foot${s}`]),
        ballNow = ball(frame.joints[`heel${s}`], frame.basis[`foot${s}`]),
        UP = { x: 0, y: 1, z: 0 };
      put(`toe${s}`, delta(mkBasis(sub(frame.joints[`toe${s}`], ballNow), UP), mkBasis(sub(bind[`toe${s}`], ballBind), UP)), ballBind, ballNow);
    }
    return matrices;
  }
  const bindFrame = (): PoseFrame => ({ joints: bind, basis: bindBasis, yaw: { pelvis: 0, chest: 0, head: 0 }, hands: { L: 'relaxed', R: 'relaxed' }, curl: { L: 0, R: 0 } });
  return { solve, bindFrame, bindBasis };
}

/** Linear blend skinning of positions and normals. */
export function skinConnected(part: ConnectedPart, m: Float32Array, outP: Float32Array, outN: Float32Array): void {
  const { bindPositions: P, bindNormals: N, skinWeights: W, skinBones: B, vertexCount } = part;
  for (let v = 0; v < vertexCount; v++) {
    const px = P[v * 3],
      py = P[v * 3 + 1],
      pz = P[v * 3 + 2],
      nx = N[v * 3],
      ny = N[v * 3 + 1],
      nz = N[v * 3 + 2];
    let x = 0,
      y = 0,
      z = 0,
      a = 0,
      b = 0,
      c = 0;
    for (let k = 0; k < 4; k++) {
      const w = W[v * 4 + k];
      if (w === 0) continue;
      const i = B[v * 4 + k] * 12;
      x += w * (m[i] * px + m[i + 3] * py + m[i + 6] * pz + m[i + 9]);
      y += w * (m[i + 1] * px + m[i + 4] * py + m[i + 7] * pz + m[i + 10]);
      z += w * (m[i + 2] * px + m[i + 5] * py + m[i + 8] * pz + m[i + 11]);
      a += w * (m[i] * nx + m[i + 3] * ny + m[i + 6] * nz);
      b += w * (m[i + 1] * nx + m[i + 4] * ny + m[i + 7] * nz);
      c += w * (m[i + 2] * nx + m[i + 5] * ny + m[i + 8] * nz);
    }
    outP[v * 3] = x;
    outP[v * 3 + 1] = y;
    outP[v * 3 + 2] = z;
    outN[v * 3] = a;
    outN[v * 3 + 1] = b;
    outN[v * 3 + 2] = c;
  }
}
