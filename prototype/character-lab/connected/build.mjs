// Connected body, build half: ONE watertight skin generated from the skeleton, plus the
// shirt and the shorts as their own connected shells, all skinned to the same bones.
//   node prototype/character-lab/connected/build.mjs [id]
// Reads   characters/<id>.json -> "connected" (every typed number) and the proportions it names.
// Writes  rigs/<id>/connected/{rig.json, mesh.bin, leopard.png, decal.png}   (derived, deterministic)
// Node 22 only, no dependencies: the PNG reader/writer below is zlib + filters.
//
// Body space of the bind pose: x = forward, y = up, z = his RIGHT (a facing yaw of 0 in
// core/camera terms), feet on y = 0. The implicit surface is a smooth union of rounded
// primitives along the bones; it is polygonised with surface nets (one vertex per cell the
// surface crosses), then each vertex is pulled onto the surface and takes the field's gradient
// as its normal. Nothing here is drawn from, or cut out of, a drawing: the drawings only give
// the radii (typed in the config) and the colours/pattern/print sampled at the end.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url)),
  lab = resolve(here, '..'),
  repository = resolve(lab, '../..'),
  id = process.argv[2] ?? 'doug',
  character = JSON.parse(readFileSync(resolve(lab, `characters/${id}.json`), 'utf8')),
  C = character.connected,
  P = JSON.parse(readFileSync(resolve(repository, C.proportions), 'utf8')),
  out = resolve(lab, `rigs/${id}/connected`),
  started = Date.now();
mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------- vectors ([x, y, z])
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len = (a) => Math.hypot(a[0], a[1], a[2]),
  norm = (a) => mul(a, 1 / (len(a) || 1)),
  lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  S = (x, a, b) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  },
  clamp01 = (x) => Math.min(1, Math.max(0, x)),
  DEG = Math.PI / 180,
  SIDES = ['R', 'L'],
  sign = (s) => (s === 'R' ? 1 : -1);

// ---------------------------------------------------------------- bind pose
// The skeleton is the frame source's own (shot/shot.ts solveShot): the same offsets from
// chest to shoulders and from pelvis to hips, the same foot geometry, constant bone lengths.
function bindJoints() {
  const J = {},
    B = C.bind,
    hw = P.hipWidth / 2,
    sc = P.shoulderWidth / 0.4,
    legLen = P.thigh + P.shin,
    hipDrop = Math.max(0, P.pelvisHeight - P.ankleHeight - legLen);
  J.pelvis = [0, P.pelvisHeight - B.pelvisDrop, 0];
  J.spine = add(J.pelvis, [0, P.spine, 0]);
  J.chest = add(J.spine, [0, P.chestLen, 0]);
  J.neck = add(J.chest, [0, P.neck * 0.35, 0]);
  J.head = add(J.chest, [0, P.neck, 0]);
  J.headTop = add(J.head, [0, P.headLen, 0]);
  const palm = {},
    thumb = {};
  for (const s of SIDES) {
    const g = sign(s),
      hip = add(J.pelvis, [0, -hipDrop, g * hw]),
      footZ = g * (hw + B.stance),
      ankle = [0, P.ankleHeight, footZ],
      toAnkle = sub(ankle, hip),
      d = len(toAnkle),
      dir = norm(toAnkle),
      along = (P.thigh * P.thigh - P.shin * P.shin + d * d) / (2 * d),
      h = Math.sqrt(Math.max(0, P.thigh * P.thigh - along * along)),
      forward = norm(sub([1, 0, 0], mul(dir, dir[0])));
    J[`hip${s}`] = hip;
    J[`knee${s}`] = add(hip, add(mul(dir, along), mul(forward, h)));
    J[`ankle${s}`] = ankle;
    J[`heel${s}`] = [-0.25 * P.footLen, 0, footZ];
    J[`toe${s}`] = [0.75 * P.footLen, 0, footZ];
    const a = B.armOutDeg * DEG,
      e = B.elbowBendDeg * DEG,
      shoulder = add(J.chest, [-0.02 * sc, 0, (g * P.shoulderWidth) / 2]),
      dirU = [0, -Math.cos(a), g * Math.sin(a)],
      dirF = norm(add(mul(dirU, Math.cos(e)), [Math.sin(e), 0, 0])),
      inward = [0, 0, -g],
      m = norm(sub(inward, mul(dirF, dot(inward, dirF))));
    J[`shoulder${s}`] = shoulder;
    J[`elbow${s}`] = add(shoulder, mul(dirU, P.upperArm));
    J[`wrist${s}`] = add(J[`elbow${s}`], mul(dirF, P.forearm));
    J[`hand${s}`] = add(J[`wrist${s}`], mul(dirF, P.hand / 2));
    palm[s] = m; // palms in
    let t = cross(m, dirF);
    if (t[0] < 0) t = mul(t, -1); // thumbs forward
    thumb[s] = t;
  }
  return { J, palm, thumb };
}
const { J, palm: PALM, thumb: THUMB } = bindJoints();

// ---------------------------------------------------------------- distance primitives
function sdEllipsoid(p, c, r) {
  const x = (p[0] - c[0]) / r[0],
    y = (p[1] - c[1]) / r[1],
    z = (p[2] - c[2]) / r[2],
    k0 = Math.hypot(x, y, z),
    k1 = Math.hypot(x / r[0], y / r[1], z / r[2]);
  return k1 < 1e-9 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
}
function sdRoundCone(p, a, b, r1, r2) {
  const bax = b[0] - a[0],
    bay = b[1] - a[1],
    baz = b[2] - a[2],
    l2 = bax * bax + bay * bay + baz * baz,
    rr = r1 - r2,
    a2 = l2 - rr * rr,
    il2 = 1 / l2,
    pax = p[0] - a[0],
    pay = p[1] - a[1],
    paz = p[2] - a[2],
    y = pax * bax + pay * bay + paz * baz,
    z = y - l2,
    qx = pax * l2 - bax * y,
    qy = pay * l2 - bay * y,
    qz = paz * l2 - baz * y,
    x2 = qx * qx + qy * qy + qz * qz,
    y2 = y * y * l2,
    z2 = z * z * l2,
    k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
/** Rounded box in a local frame { o, x, y, z }: half sizes h include the rounding. */
function sdBox(p, f, h, round) {
  const d = sub(p, f.o),
    qx = Math.abs(dot(d, f.x)) - (h[0] - round),
    qy = Math.abs(dot(d, f.y)) - (h[1] - round),
    qz = Math.abs(dot(d, f.z)) - (h[2] - round);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - round;
}
function sdTorus(p, f, major, minor, flat) {
  const d = sub(p, f.o),
    x = dot(d, f.x),
    y = dot(d, f.y),
    z = dot(d, f.z);
  return Math.hypot(Math.hypot(x, z) - major, y / flat) - minor;
}
const smin = (a, b, k) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

// ---------------------------------------------------------------- primitives from the config
const joint = (name, s) => J[name.replace(/S$/, s ?? '')],
  offset = (o, s) => (o ? [o[0], o[1], o[2] * sign(s ?? 'R')] : [0, 0, 0]);
/** One configured primitive -> { d(p), k, m }. */
function prim(spec, s) {
  const k = spec.k,
    m = spec.m ?? 'skin';
  if (spec.t === 'ell') {
    const c = add(joint(spec.at, s), offset(spec.o, s));
    return { name: spec.n, k, m, d: (p) => sdEllipsoid(p, c, spec.r) };
  }
  if (spec.t === 'cone') {
    const a = add(joint(spec.a, s), offset(spec.ao, s)),
      b = add(joint(spec.b, s), offset(spec.bo, s));
    return { name: spec.n, k, m, d: (p) => sdRoundCone(p, a, b, spec.r[0], spec.r[1]) };
  }
  if (spec.t === 'box') {
    const at = joint(spec.at, s),
      o = add(spec.ground ? [at[0], 0, at[2]] : at, offset(spec.o, s)),
      f = { o, x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
    return { name: spec.n, k, m, d: (p) => sdBox(p, f, spec.h, spec.round) };
  }
  throw new Error(`unknown primitive ${spec.t}`);
}
/** Trunk primitives: an 'S' joint makes one per side. */
const trunkPrims = (list) => list.flatMap((spec) => (/S$/.test(spec.at ?? spec.a) ? SIDES.map((s) => prim(spec, s)) : [prim(spec)]));

/** Hand-local frame per side: x toward the fingers, y toward the thumb, z out of the palm. */
const handFrame = (s) => {
  const x = norm(sub(J[`hand${s}`], J[`wrist${s}`]));
  return { o: J[`wrist${s}`], x, y: THUMB[s], z: PALM[s] };
};
const handPoint = (f, c) => add(f.o, add(mul(f.x, c[0]), add(mul(f.y, c[1]), mul(f.z, c[2]))));
function handPrims(s) {
  const H = C.body.hand,
    f = handFrame(s),
    box = (name, b) => {
      const frame = { ...f, o: handPoint(f, b.c) };
      return { name, k: H.blend, m: 'skin', d: (p) => sdBox(p, frame, b.h, b.round) };
    },
    ta = handPoint(f, H.thumb.a),
    tb = handPoint(f, H.thumb.b);
  return [box('palm', H.palm), box('fingA', H.fingA), box('fingB', H.fingB), { name: 'thumb', k: H.blend, m: 'skin', d: (p) => sdRoundCone(p, ta, tb, H.thumb.r[0], H.thumb.r[1]) }];
}

/**
 * A layer's field: the trunk primitives fuse softly with each other; every limb fuses with
 * the trunk but never with another limb (two thighs side by side stay two thighs).
 */
function makeField(trunk, trunkBlend, limbs) {
  const field = (p, tag) => {
    let dT = Infinity,
      best = Infinity,
      bestM = 'skin';
    for (const q of trunk) {
      const d = q.d(p);
      if (d < best) {
        best = d;
        bestM = q.m;
      }
      dT = smin(dT, d, q.k ?? trunkBlend);
    }
    let total = dT;
    for (const limb of limbs) {
      let dL = Infinity;
      for (const q of limb.prims) {
        const d = q.d(p);
        if (d < best) {
          best = d;
          bestM = q.m;
        }
        dL = smin(dL, d, q.k);
      }
      total = Math.min(total, smin(dT, dL, limb.blend));
    }
    if (tag) tag.m = bestM;
    return total;
  };
  return field;
}

/** Smooth union of a primitive list (for the weights: whose surface is a point nearer to?). */
const unionOf = (prims, blend) => (p) => {
  let d = Infinity;
  for (const q of prims) d = smin(d, q.d(p), q.k ?? blend);
  return d;
};
const notShoulder = (list) => list.filter((spec) => !/^shoulder/.test(spec.at ?? spec.a));
const OWN = {};

// ---- body
OWN.body = {
  trunk: unionOf(trunkPrims(notShoulder(C.body.trunk)), C.body.trunkBlend),
  arm: Object.fromEntries(SIDES.map((s) => [s, unionOf([...C.body.arm.prims.map((q) => prim(q, s)), ...handPrims(s)], 0.02)])),
};
const bodyField = makeField(trunkPrims(C.body.trunk), C.body.trunkBlend, [
  ...SIDES.map((s) => ({ blend: C.body.arm.blend, prims: [...C.body.arm.prims.map((q) => prim(q, s)), ...handPrims(s)] })),
  ...SIDES.map((s) => ({ blend: C.body.leg.blend, prims: C.body.leg.prims.map((q) => prim(q, s)) })),
]);

// ---- shirt: torso shell + both sleeve tubes as ONE surface, open at hems and neck
const upperDir = (s) => norm(sub(J[`elbow${s}`], J[`shoulder${s}`])),
  thighDir = (s) => norm(sub(J[`knee${s}`], J[`hip${s}`]));
function tube(from, dir, length, r, cavity, depth, blend) {
  const end = add(from, mul(dir, length)),
    cavA = add(from, mul(dir, length - depth)),
    cavB = add(from, mul(dir, length + 0.08));
  return {
    blend,
    prims: [{ name: 'tube', k: 0, m: 'cloth', d: (p) => Math.max(sdRoundCone(p, from, end, r[0], r[1]), dot(sub(p, end), dir)) }],
    cavity: (p) => sdRoundCone(p, cavA, cavB, cavity, cavity),
  };
}
OWN.shirt = {
  trunk: unionOf(trunkPrims(notShoulder(C.shirt.trunk)), C.shirt.trunkBlend),
  arm: Object.fromEntries(SIDES.map((s) => [s, (p) => sdRoundCone(p, J[`shoulder${s}`], add(J[`shoulder${s}`], mul(upperDir(s), P.upperArm)), C.shirt.sleeve.r[0], C.shirt.sleeve.r[1])])),
};
const SH = C.shirt,
  hemY = J.pelvis[1] + SH.hemUp,
  sleeves = SIDES.map((s) => tube(J[`shoulder${s}`], upperDir(s), P.upperArm * SH.sleeve.hemT, SH.sleeve.r, SH.sleeve.cavity, SH.sleeve.cavityDepth, SH.sleeve.blend)),
  shirtOuter = makeField(trunkPrims(SH.trunk), SH.trunkBlend, sleeves),
  neckA = add(joint(SH.neckCut.a), offset(SH.neckCut.ao)),
  neckB = add(joint(SH.neckCut.b), offset(SH.neckCut.bo)),
  bottomC = add(joint(SH.bottomCavity.at), offset(SH.bottomCavity.o)),
  tilt = SH.collar.tiltDeg * DEG,
  collarFrame = { o: add(joint(SH.collar.at), offset(SH.collar.o)), x: [Math.cos(tilt), -Math.sin(tilt), 0], y: [Math.sin(tilt), Math.cos(tilt), 0], z: [0, 0, 1] },
  shirtCavity = (p) => Math.min(sleeves[0].cavity(p), sleeves[1].cavity(p), sdRoundCone(p, neckA, neckB, SH.neckCut.r[0], SH.neckCut.r[1]), sdEllipsoid(p, bottomC, SH.bottomCavity.r)),
  shirtField = (p, tag) => {
    const outer = Math.max(shirtOuter(p), hemY - p[1]),
      cav = -shirtCavity(p),
      shell = Math.max(outer, cav),
      collar = sdTorus(p, collarFrame, SH.collar.major, SH.collar.minor, SH.collar.flat);
    if (tag) tag.m = cav > outer - 0.0015 && collar > 0.004 ? 'inside' : 'cloth';
    return smin(shell, collar, SH.collar.k);
  };

// ---- shorts: pelvis shell + two leg tubes
const SO = C.shorts,
  waistY = J.pelvis[1] + SO.waistUp,
  shortLegs = SIDES.map((s) => tube(add(J[`hip${s}`], [0, -0.02, 0]), thighDir(s), P.thigh * SO.leg.hemT, SO.leg.r, SO.leg.cavity, SO.leg.cavityDepth, SO.leg.blend)),
  shortsOuter = makeField(trunkPrims(SO.trunk), SO.trunkBlend, shortLegs),
  shortsField = (p, tag) => {
    const outer = Math.max(shortsOuter(p), p[1] - waistY),
      cav = -Math.min(shortLegs[0].cavity(p), shortLegs[1].cavity(p));
    if (tag) tag.m = cav > outer - 0.0015 ? 'inside' : 'cloth';
    return Math.max(outer, cav);
  };

// ---------------------------------------------------------------- surface nets
function polygonise(field, box, h) {
  const n = [0, 1, 2].map((a) => Math.ceil((box[1][a] - box[0][a]) / h) + 1),
    [nx, ny, nz] = n,
    at = (i, j, k) => (k * ny + j) * nx + i,
    values = new Float32Array(nx * ny * nz).fill(NaN),
    coarse = 4,
    p = [0, 0, 0],
    sample = (i, j, k) => {
      const q = at(i, j, k);
      if (Number.isNaN(values[q])) {
        p[0] = box[0][0] + i * h;
        p[1] = box[0][1] + j * h;
        p[2] = box[0][2] + k * h;
        values[q] = field(p);
      }
      return values[q];
    };
  // Coarse pass: a block whose centre is farther from the surface than the block can reach is
  // filled with that value (only its sign matters).
  for (let k = 0; k < nz - 1; k += coarse)
    for (let j = 0; j < ny - 1; j += coarse)
      for (let i = 0; i < nx - 1; i += coarse) {
        const ci = Math.min(nx - 1, i + coarse / 2),
          cj = Math.min(ny - 1, j + coarse / 2),
          ck = Math.min(nz - 1, k + coarse / 2);
        p[0] = box[0][0] + ci * h;
        p[1] = box[0][1] + cj * h;
        p[2] = box[0][2] + ck * h;
        const centre = field(p),
          far = Math.abs(centre) > coarse * h * 2.6;
        for (let kk = k; kk <= Math.min(nz - 1, k + coarse); kk++)
          for (let jj = j; jj <= Math.min(ny - 1, j + coarse); jj++)
            for (let ii = i; ii <= Math.min(nx - 1, i + coarse); ii++) {
              if (far) {
                const q = at(ii, jj, kk);
                if (Number.isNaN(values[q])) values[q] = centre;
              } else sample(ii, jj, kk);
            }
      }
  const cell = new Int32Array(nx * ny * nz).fill(-1),
    positions = [],
    corner = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          corner[c] = values[at(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))];
          if (corner[c] < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let x = 0,
          y = 0,
          z = 0,
          count = 0;
        for (let a = 0; a < 8; a++)
          for (const bit of [1, 2, 4]) {
            const b = a | bit;
            if (a & bit || corner[a] < 0 === corner[b] < 0) continue;
            const t = corner[a] / (corner[a] - corner[b]);
            x += (a & 1) + (bit === 1 ? t : 0);
            y += ((a >> 1) & 1) + (bit === 2 ? t : 0);
            z += ((a >> 2) & 1) + (bit === 4 ? t : 0);
            count++;
          }
        cell[at(i, j, k)] = positions.length / 3;
        positions.push(box[0][0] + (i + x / count) * h, box[0][1] + (j + y / count) * h, box[0][2] + (k + z / count) * h);
      }
  const indices = [],
    quad = (a, b, c, d, flip) => {
      if (a < 0 || b < 0 || c < 0 || d < 0) return;
      if (flip) indices.push(a, c, b, a, d, c);
      else indices.push(a, b, c, a, c, d);
    };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const v = values[at(i, j, k)] < 0;
        if (v !== values[at(i + 1, j, k)] < 0) quad(cell[at(i, j - 1, k - 1)], cell[at(i, j, k - 1)], cell[at(i, j, k)], cell[at(i, j - 1, k)], !v);
        if (v !== values[at(i, j + 1, k)] < 0) quad(cell[at(i - 1, j, k - 1)], cell[at(i, j, k - 1)], cell[at(i, j, k)], cell[at(i - 1, j, k)], v);
        if (v !== values[at(i, j, k + 1)] < 0) quad(cell[at(i - 1, j - 1, k)], cell[at(i, j - 1, k)], cell[at(i, j, k)], cell[at(i - 1, j, k)], !v);
      }
  // Pull every vertex onto the surface and read the normal off the field.
  const count = positions.length / 3,
    pos = new Float32Array(positions),
    nrm = new Float32Array(count * 3),
    e = h * 0.4,
    gradient = (q) => {
      const g = [0, 0, 0];
      for (let a = 0; a < 3; a++) {
        const keep = q[a];
        q[a] = keep + e;
        const hi = field(q);
        q[a] = keep - e;
        g[a] = (hi - field(q)) / (2 * e);
        q[a] = keep;
      }
      return g;
    };
  for (let v = 0; v < count; v++) {
    const q = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    let g = gradient(q);
    for (let it = 0; it < 2; it++) {
      const f = field(q),
        g2 = dot(g, g) || 1,
        step = Math.max(-h * 0.5, Math.min(h * 0.5, f / Math.sqrt(g2)));
      for (let a = 0; a < 3; a++) q[a] -= (step * g[a]) / Math.sqrt(g2);
      g = gradient(q);
    }
    const nn = norm(g);
    pos.set(q, v * 3);
    nrm.set(nn, v * 3);
  }
  return { positions: pos, normals: nrm, indices: new Uint32Array(indices), vertexCount: count };
}

// ---------------------------------------------------------------- skin weights
const TW = C.weights.twist,
  BONES = ['pelvis', 'spine', 'chest', 'neck', 'head'];
for (const s of SIDES) {
  BONES.push(`girdle${s}`);
  for (let k = 0; k < TW.arm; k++) BONES.push(`upper${s}${k}`);
  for (let k = 0; k < TW.arm; k++) BONES.push(`fore${s}${k}`);
  BONES.push(`hand${s}`, `fingA${s}`, `fingB${s}`, `thumb${s}`);
  for (let k = 0; k < TW.thigh; k++) BONES.push(`thigh${s}${k}`);
  BONES.push(`shin${s}`, `foot${s}`, `toe${s}`);
}
const BONE = Object.fromEntries(BONES.map((name, i) => [name, i]));
function distanceToSegment(p, a, b) {
  const ab = sub(b, a),
    t = clamp01(dot(sub(p, a), ab) / dot(ab, ab));
  return len(sub(p, add(a, mul(ab, t))));
}
/**
 * Weights from the bones themselves: how far along a bone a point is and how far from its
 * axis, with smooth bands at every joint. `layer` picks the cloth variants.
 */
function weightsAt(p, layer, w) {
  const W = C.weights,
    cloth = layer !== 'body',
    armBand = layer === 'shirt' ? W.shirt.arm : W.arm,
    armRadius = layer === 'shirt' ? W.shirt.armRadius : W.armRadius;
  w.fill(0);
  let limbs = 0;
  for (const s of SIDES) {
    const g = sign(s);
    if (layer !== 'shorts') {
      const sh = J[`shoulder${s}`],
        el = J[`elbow${s}`],
        wr = J[`wrist${s}`],
        dirU = upperDir(s),
        dirF = norm(sub(wr, el)),
        tip = add(wr, mul(dirF, P.hand)),
        tU = dot(sub(p, sh), dirU),
        rho = Math.min(distanceToSegment(p, sh, el), distanceToSegment(p, el, wr), distanceToSegment(p, wr, tip)),
        // Whose surface is this point on? The flank under the arm is the trunk's even though it
        // is within the arm's radius; the sleeve is the arm's even where it touches the chest.
        own = S(OWN[layer].trunk(p) - OWN[layer].arm[s](p), -W.armOwn, W.armOwn),
        m = S(tU, armBand[0], armBand[1]) * (1 - S(rho, armRadius[0], armRadius[1])) * own;
      if (m > 0) {
        limbs += m;
        const e = S(dot(sub(p, el), norm(add(dirU, dirF))), -W.elbowBand, W.elbowBand),
          h = S(dot(sub(p, wr), dirF), W.wristBand[0], W.wristBand[1]),
          spread = (prefix, t, amount) => {
            const x = clamp01(t) * (TW.arm - 1),
              i = Math.min(TW.arm - 2, Math.floor(x));
            w[BONE[`${prefix}${s}${i}`]] += amount * (1 - (x - i));
            w[BONE[`${prefix}${s}${i + 1}`]] += amount * (x - i);
          };
        spread('upper', tU / P.upperArm, m * (1 - e));
        spread('fore', dot(sub(p, el), dirF) / P.forearm, m * e * (1 - h));
        const amount = m * e * h;
        if (amount > 0) {
          const H = C.body.hand,
            f = handFrame(s),
            hx = dot(sub(p, f.o), f.x),
            ta = handPoint(f, H.thumb.a),
            tb = handPoint(f, H.thumb.b),
            dThumb = sdRoundCone(p, ta, tb, H.thumb.r[0], H.thumb.r[1]),
            dOther = Math.min(...['palm', 'fingA', 'fingB'].map((name) => sdBox(p, { ...f, o: handPoint(f, H[name].c) }, H[name].h, H[name].round))),
            th = S(dOther - dThumb, -0.004, 0.004) * S(dot(sub(p, ta), norm(sub(tb, ta))), -0.004, 0.014),
            a = S(hx, H.knuckles[0] - 0.008, H.knuckles[0] + 0.01),
            b = Math.min(a, S(hx, H.knuckles[1] - 0.008, H.knuckles[1] + 0.008));
          w[BONE[`thumb${s}`]] += amount * th;
          w[BONE[`hand${s}`]] += amount * (1 - th) * (1 - a);
          w[BONE[`fingA${s}`]] += amount * (1 - th) * (a - b);
          w[BONE[`fingB${s}`]] += amount * (1 - th) * b;
        }
      }
    }
    if (layer !== 'shirt') {
      const hip = J[`hip${s}`],
        knee = J[`knee${s}`],
        ankle = J[`ankle${s}`],
        dirT = thighDir(s),
        dirS = norm(sub(ankle, knee)),
        tT = dot(sub(p, hip), dirT),
        rhoL = Math.min(distanceToSegment(p, hip, knee), distanceToSegment(p, knee, ankle), distanceToSegment(p, ankle, J[`toe${s}`])),
        m = S(tT, W.leg[0], W.leg[1]) * S(p[2] * g, -0.012, 0.02) * (1 - S(rhoL, W.legRadius[0], W.legRadius[1]));
      if (m > 0) {
        limbs += m;
        const k = S(dot(sub(p, knee), norm(add(dirT, dirS))), -W.kneeBand, W.kneeBand),
          f = cloth ? 0 : S(p[1], ankle[1] + W.ankleBand[0], ankle[1] + W.ankleBand[1]),
          x = clamp01(tT / P.thigh) * (TW.thigh - 1),
          i = Math.min(TW.thigh - 2, Math.floor(x));
        w[BONE[`thigh${s}${i}`]] += m * (1 - k) * (1 - (x - i));
        w[BONE[`thigh${s}${i + 1}`]] += m * (1 - k) * (x - i);
        w[BONE[`shin${s}`]] += m * k * (1 - f);
        // Toes: ahead of the ball of the foot (70% of the sole from the heel).
        const ballX = J[`heel${s}`][0] + 0.7 * P.footLen,
          toes = S(p[0], ballX + W.toeBand[0], ballX + W.toeBand[1]);
        w[BONE[`foot${s}`]] += m * k * f * (1 - toes);
        w[BONE[`toe${s}`]] += m * k * f * toes;
      }
    }
  }
  if (limbs > 1) {
    for (let i = 0; i < w.length; i++) w[i] /= limbs;
    limbs = 1;
  }
  const trunk = 1 - limbs;
  if (trunk > 1e-6) {
    const y = p[1],
      near = 1 - S(Math.hypot(p[0] - J.neck[0], p[2]), W.neckRadius[0], W.neckRadius[1]),
      n1 = S(y, J.chest[1] + W.neck[0], J.chest[1] + W.neck[1]) * near,
      n2 = S(y, J.head[1] + W.neckHead[0], J.head[1] + W.neckHead[1]),
      c = S(y, J.spine[1] + W.chest[0], J.chest[1] + W.chest[1]),
      s0 = S(y, J.pelvis[1] + W.pelvis[0], J.spine[1] + W.pelvis[1]),
      s1 = layer === 'shirt' ? 1 - (1 - s0) * W.shirt.pelvisShare : s0;
    let girdles = 0;
    const gw = {};
    for (const s of SIDES) {
      const d = len(sub(p, J[`shoulder${s}`]));
      gw[s] = S(d, W.girdle.outer, W.girdle.inner) * W.girdle.share * S(p[2] * sign(s), 0, 0.05) * (1 - n1);
      girdles += gw[s];
    }
    const rest = trunk * (1 - girdles);
    for (const s of SIDES) w[BONE[`girdle${s}`]] += trunk * gw[s];
    w[BONE.head] += rest * n1 * n2;
    w[BONE.neck] += rest * n1 * (1 - n2);
    w[BONE.chest] += rest * (1 - n1) * c;
    w[BONE.spine] += rest * (1 - n1) * (1 - c) * s1;
    w[BONE.pelvis] += rest * (1 - n1) * (1 - c) * (1 - s1);
  }
}
function skinWeights(mesh, layer) {
  const nb = BONES.length,
    count = mesh.vertexCount,
    dense = new Float32Array(count * nb),
    w = new Float64Array(nb);
  for (let v = 0; v < count; v++) {
    weightsAt([mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]], layer, w);
    dense.set(w, v * nb);
  }
  // Laplacian smoothing over the surface, so no band ends on a visible edge.
  const degree = new Uint16Array(count),
    edges = new Set();
  for (let i = 0; i < mesh.indices.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = mesh.indices[i + k],
        b = mesh.indices[i + ((k + 1) % 3)];
      edges.add(a < b ? a * count + b : b * count + a);
    }
  const pairs = new Uint32Array(edges.size * 2);
  let n = 0;
  for (const key of edges) {
    const a = Math.floor(key / count),
      b = key - a * count;
    pairs[n++] = a;
    pairs[n++] = b;
    degree[a]++;
    degree[b]++;
  }
  let current = dense,
    next = new Float32Array(dense.length);
  for (let it = 0; it < C.weights.smooth; it++) {
    next.fill(0);
    for (let e = 0; e < pairs.length; e += 2) {
      const a = pairs[e] * nb,
        b = pairs[e + 1] * nb;
      for (let k = 0; k < nb; k++) {
        next[a + k] += current[b + k];
        next[b + k] += current[a + k];
      }
    }
    for (let v = 0; v < count; v++) {
      const d = degree[v] || 1;
      for (let k = 0; k < nb; k++) next[v * nb + k] = 0.5 * current[v * nb + k] + (0.5 * next[v * nb + k]) / d;
    }
    [current, next] = [next, current];
  }
  // Four strongest bones per vertex.
  const weights = new Float32Array(count * 4),
    bones = new Uint8Array(count * 4);
  for (let v = 0; v < count; v++) {
    const row = current.subarray(v * nb, (v + 1) * nb),
      order = [...row.keys()].sort((a, b) => row[b] - row[a]).slice(0, 4);
    let sum = 0;
    for (const k of order) sum += row[k];
    order.forEach((k, slot) => {
      weights[v * 4 + slot] = row[k] / sum;
      bones[v * 4 + slot] = k;
    });
  }
  return { weights, bones };
}

// ---------------------------------------------------------------- build the three surfaces
const MATERIAL = { skin: 1, shoe: 4, shirt: 10, shirtInside: 12, shorts: 20, shortsInside: 21 },
  h = C.grid,
  pad = 0.03,
  tipR = add(J.wristR, mul(norm(sub(J.handR, J.wristR)), P.hand)),
  reach = Math.abs(tipR[2]) + 0.06,
  log = (...a) => console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s]`, ...a);
function layer(name, field, box, material, hidden) {
  const mesh = polygonise(field, box, h),
    tag = {},
    mat = new Uint8Array(mesh.vertexCount),
    covered = new Uint8Array(mesh.vertexCount),
    q = [0, 0, 0];
  for (let v = 0; v < mesh.vertexCount; v++) {
    q[0] = mesh.positions[v * 3];
    q[1] = mesh.positions[v * 3 + 1];
    q[2] = mesh.positions[v * 3 + 2];
    field(q, tag);
    mat[v] = material(tag.m);
    covered[v] = hidden(q) ? 1 : 0;
  }
  // Triangles wholly under cloth go to the back of the index list: they exist (the skin is
  // one closed surface) but are not drawn, so cloth and skin can never fight for a pixel.
  const visible = [],
    under = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i],
      b = mesh.indices[i + 1],
      c = mesh.indices[i + 2];
    (covered[a] && covered[b] && covered[c] ? under : visible).push(a, b, c);
  }
  const { weights, bones } = skinWeights(mesh, name);
  log(name, `${mesh.vertexCount} vertices, ${visible.length / 3} drawn + ${under.length / 3} covered triangles`);
  return { name, ...mesh, indices: new Uint32Array([...visible, ...under]), visibleCount: visible.length, mat, weights, bones };
}
/** Watertight check: every edge is shared by exactly two triangles. */
function openEdges(mesh) {
  const seen = new Map();
  for (let i = 0; i < mesh.indices.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = mesh.indices[i + k],
        b = mesh.indices[i + ((k + 1) % 3)],
        key = a < b ? `${a}_${b}` : `${b}_${a}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  let open = 0;
  for (const n of seen.values()) if (n !== 2) open++;
  return open;
}
const COVER = 0.004,
  shirtSolid = (p) => shirtField(p),
  shortsSolid = (p) => shortsField(p),
  parts = [
    layer('body', bodyField, [[-0.26, -0.02, -reach], [0.36, J.head[1] + 0.12, reach]], (m) => (m === 'shoe' ? MATERIAL.shoe : MATERIAL.skin), (p) => shirtSolid(p) < -COVER || shortsSolid(p) < -COVER),
    layer('shirt', shirtField, [[-0.26, hemY - pad, -0.45], [0.3, J.chest[1] + 0.18, 0.45]], (m) => (m === 'inside' ? MATERIAL.shirtInside : MATERIAL.shirt), () => false),
    layer('shorts', shortsField, [[-0.24, J.kneeR[1] - 0.02, -0.3], [0.26, waistY + pad, 0.3]], (m) => (m === 'inside' ? MATERIAL.shortsInside : MATERIAL.shorts), (p) => shirtSolid(p) < -COVER),
  ];
for (const part of parts) log(part.name, 'open edges:', openEdges(part));

// ---------------------------------------------------------------- PNG (8-bit RGB / RGBA, not interlaced)
function readPng(file) {
  const data = readFileSync(file);
  let at = 8,
    width = 0,
    height = 0,
    channels = 4;
  const idat = [];
  while (at < data.length) {
    const size = data.readUInt32BE(at),
      type = data.toString('latin1', at + 4, at + 8);
    if (type === 'IHDR') {
      width = data.readUInt32BE(at + 8);
      height = data.readUInt32BE(at + 12);
      const depth = data[at + 16],
        colour = data[at + 17];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || data[at + 20] !== 0) throw new Error(`${file}: unsupported PNG`);
      channels = colour === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(idat)),
    stride = width * channels,
    rgba = new Uint8Array(width * height * 4),
    line = new Uint8Array(stride),
    prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)],
      row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0,
        b = prev[x],
        c = x >= channels ? prev[x - channels] : 0;
      let predicted = 0;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else if (filter === 4) {
        const pp = a + b - c,
          pa = Math.abs(pp - a),
          pb = Math.abs(pp - b),
          pc = Math.abs(pp - c);
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = (row[x] + predicted) & 255;
    }
    for (let x = 0; x < width; x++) {
      rgba[(y * width + x) * 4] = line[x * channels];
      rgba[(y * width + x) * 4 + 1] = line[x * channels + 1];
      rgba[(y * width + x) * 4 + 2] = line[x * channels + 2];
      rgba[(y * width + x) * 4 + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    prev.set(line);
  }
  return { width, height, rgba };
}
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function writePng(file, width, height, rgba) {
  const chunk = (type, body) => {
      const buffer = Buffer.alloc(body.length + 12);
      buffer.writeUInt32BE(body.length, 0);
      buffer.write(type, 4, 'latin1');
      body.copy(buffer, 8);
      let c = 0xffffffff;
      for (let i = 4; i < body.length + 8; i++) c = CRC[(c ^ buffer[i]) & 255] ^ (c >>> 8);
      buffer.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 8);
      return buffer;
    },
    header = Buffer.alloc(13),
    raw = Buffer.alloc(height * (width * 4 + 1));
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}
const crop = (image, [x0, y0, w, hh]) => {
  const rgba = new Uint8Array(w * hh * 4);
  for (let y = 0; y < hh; y++) rgba.set(image.rgba.subarray(((y0 + y) * image.width + x0) * 4, ((y0 + y) * image.width + x0 + w) * 4), y * w * 4);
  return { width: w, height: hh, rgba };
};

// ---------------------------------------------------------------- finish from the existing art
const MS = C.materials,
  art = readPng(resolve(repository, MS.sample.source)),
  luminance = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
/** Light and shade of a drawn region: medians of its brighter and darker halves, ink left out. */
function tones(rect) {
  const piece = crop(art, rect),
    pixels = [];
  for (let i = 0; i < piece.rgba.length; i += 4) {
    const l = luminance(piece.rgba[i], piece.rgba[i + 1], piece.rgba[i + 2]);
    if (piece.rgba[i + 3] > 200 && l > MS.sample.inkLuminance) pixels.push([l, piece.rgba[i], piece.rgba[i + 1], piece.rgba[i + 2]]);
  }
  pixels.sort((a, b) => a[0] - b[0]);
  const median = (from, to) => [1, 2, 3].map((c) => pixels.slice(Math.floor(pixels.length * from), Math.ceil(pixels.length * to)).map((q) => q[c]).sort((a, b) => a - b)[Math.floor((pixels.length * (to - from)) / 2)] ?? 0);
  return { light: median(0.45, 1), shade: median(0.05, 0.3) };
}
const palette = {};
for (const name of ['skin', 'shorts', 'shoe', 'tee']) palette[name] = tones(MS.sample[name]);
for (const name of ['sock', 'watch']) {
  // Dark materials: the drawing's ink is part of them, so take the plain median.
  const piece = crop(art, MS.sample[name]),
    px = [];
  for (let i = 0; i < piece.rgba.length; i += 4) if (piece.rgba[i + 3] > 200) px.push([piece.rgba[i], piece.rgba[i + 1], piece.rgba[i + 2]]);
  const med = [0, 1, 2].map((c) => px.map((q) => q[c]).sort((a, b) => a - b)[px.length >> 1]);
  palette[name] = { light: med.map((v) => Math.min(255, v + 18)), shade: med };
}
palette.sole = { light: MS.sole, shade: MS.sole.map((v) => Math.round(v * 0.8)) };
// Leopard: the drawn shirt cloth, tiled by mirrored repeat at its drawn size.
// The crop is `margin` px larger than the tile; the overhang is cross-faded onto the opposite
// edge so the tile repeats without a seam.
const leopardSource = readPng(resolve(repository, SH.leopard.source)),
  patch = crop(leopardSource, SH.leopard.rect),
  margin = SH.leopard.margin,
  leopard = { width: patch.width - margin, height: patch.height - margin, rgba: new Uint8Array((patch.width - margin) * (patch.height - margin) * 4) };
{
  const tw = leopard.width,
    th = leopard.height,
    at = (x, y, c) => patch.rgba[(y * patch.width + x) * 4 + c],
    across = (x, y, c) => (x < margin ? at(x + tw, y, c) + (at(x, y, c) - at(x + tw, y, c)) * (x / margin) : at(x, y, c));
  for (let y = 0; y < th; y++)
    for (let x = 0; x < tw; x++)
      for (let c = 0; c < 4; c++) leopard.rgba[(y * tw + x) * 4 + c] = c === 3 ? 255 : Math.round(y < margin ? across(x, y + th, c) + (across(x, y, c) - across(x, y + th, c)) * (y / margin) : across(x, y, c));
}
writePng(resolve(out, 'leopard.png'), leopard.width, leopard.height, leopard.rgba);
// Tee print: the drawn print, the plain tee cloth around it made transparent.
const decalSource = readPng(resolve(repository, SH.decal.source)),
  decal = crop(decalSource, SH.decal.rect);
for (let i = 0; i < decal.rgba.length; i += 4) {
  const r = decal.rgba[i],
    g = decal.rgba[i + 1],
    b = decal.rgba[i + 2],
    saturation = Math.max(r, g, b) - Math.min(r, g, b);
  if (luminance(r, g, b) > SH.decal.whiteLuminance && saturation < SH.decal.whiteSaturation) decal.rgba[i + 3] = 0;
}
writePng(resolve(out, 'decal.png'), decal.width, decal.height, decal.rgba);

// ---------------------------------------------------------------- write
let bytes = 0;
const align = () => {
    bytes = (bytes + 3) & ~3;
    return bytes;
  },
  chunks = [],
  put = (array) => {
    const start = align();
    chunks.push([start, Buffer.from(array.buffer, array.byteOffset, array.byteLength)]);
    bytes = start + array.byteLength;
    return start;
  },
  partTable = parts.map((part) => ({
    name: part.name,
    vertexCount: part.vertexCount,
    indexCount: part.indices.length,
    visibleCount: part.visibleCount,
    positions: put(part.positions),
    normals: put(part.normals),
    weights: put(part.weights),
    bones: put(part.bones),
    materials: put(part.mat),
    indices: put(part.indices),
  })),
  binary = Buffer.alloc(align());
for (const [start, buffer] of chunks) buffer.copy(binary, start);
writeFileSync(resolve(out, 'mesh.bin'), binary);
const round = (v) => v.map((x) => +x.toFixed(5)),
  hands = Object.fromEntries(
    SIDES.map((s) => {
      const f = handFrame(s),
        H = C.body.hand;
      return [s, { knuckleA: round(handPoint(f, [H.knuckles[0], 0, 0])), knuckleB: round(handPoint(f, [H.knuckles[1], 0, 0])), thumbBase: round(handPoint(f, H.thumb.a)), thumbDir: round(THUMB[s]), palmNormal: round(PALM[s]) }];
    }),
  ),
  watchSide = MS.watch.side,
  rig = {
    generator: 'prototype/character-lab/connected/build.mjs@1',
    id,
    derived: true,
    note: 'Generated body: an implicit surface along the skeleton, polygonised and skinned. No drawing is cut, warped or wrapped; the drawings supply typed radii, sampled colours, the cloth pattern and the tee print.',
    proportions: C.proportions,
    space: 'bind: x forward, y up, z his right (facing yaw 0); metres',
    grid: h,
    bones: BONES,
    twist: TW,
    girdleFollow: C.weights.girdleFollow,
    neckShare: C.weights.neckShare,
    bindJoints: Object.fromEntries(Object.entries(J).map(([name, p]) => [name, round(p)])),
    hands,
    curl: C.body.hand.curl,
    mesh: { file: 'mesh.bin', bytes: binary.length },
    parts: partTable,
    materialIds: MATERIAL,
    palette,
    inside: MS.inside,
    sockTop: MS.sockTop,
    soleTop: MS.soleTop,
    watch: { origin: round(J[`elbow${watchSide}`]), dir: round(norm(sub(J[`wrist${watchSide}`], J[`elbow${watchSide}`]))), from: +(MS.watch.from * P.forearm).toFixed(5), to: +(MS.watch.to * P.forearm).toFixed(5), side: sign(watchSide) },
    tee: { ...SH.tee, top: +(J.chest[1] + 0.08).toFixed(5), bottom: +hemY.toFixed(5) },
    decal: { file: 'decal.png', centre: [0, +(J.chest[1] + SH.decal.centreUp).toFixed(5)], width: SH.decal.width, height: SH.decal.height, source: SH.decal.source, rect: SH.decal.rect },
    leopard: { file: 'leopard.png', size: [leopard.width, leopard.height], pxPerMetre: SH.leopard.pxPerMetre, source: SH.leopard.source, rect: SH.leopard.rect },
    ink: MS.ink,
    sticker: MS.sticker,
    inkWidth: MS.inkWidth,
    stickerWidth: MS.stickerWidth,
    head: C.head,
  };
writeFileSync(resolve(out, 'rig.json'), `${JSON.stringify(rig, null, 1)}\n`);
log(`wrote ${out} (${(binary.length / 1e6).toFixed(1)} MB)`, JSON.stringify(palette));
