// Cuts DERIVED rig layers from a matched profile drawing (review proof, step E):
//   node prototype/character-lab/matched/cut.mjs [doug dan]
// Reads matched/cut.json and the byte-preserved profile; writes rigs/<id>/matched/pieces/*.png,
// rigs/<id>/matched/pieces.json and a debug ownership map under work/qa/matched/.
// The source PNG is never written. What is taken from the drawing and what is invented:
//  - The cream die-cut border is removed (it is regenerated around the posed silhouette).
//  - Every visible pixel of a piece is a source pixel. Joint overlap caps of one limb are
//    also source pixels (the neighbouring segment's own art).
//  - Where a piece continues under a different piece (shirt under the near arm, shorts under
//    the hand and shirt hem, neck under the collar, far limbs under near ones, thighs under
//    the shorts hem) the pixels are INVENTED: mirrored tiling of a visible strip of the same
//    garment where configured, else the nearest visible pixel of the piece smeared outward.
//  - Outline strokes on invented edges and the hidden elbow / wrist cap arcs are INVENTED ink.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode } from './png.mjs';

const lab = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  repository = resolve(lab, '../..'),
  spec = JSON.parse(readFileSync(resolve(lab, 'matched/cut.json'), 'utf8')),
  ids = process.argv.slice(2).length ? process.argv.slice(2) : ['doug', 'dan'],
  INK = [22, 18, 18];

for (const id of ids) {
  const s = spec[id],
    file = resolve(lab, s.source),
    { width: W, height: H, data } = decode(file),
    N = W * H,
    lum = (i) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2],
    solid0 = (i) => data[i * 4 + 3] >= 128,
    near4 = (i, visit) => {
      const x = i % W;
      if (x > 0) visit(i - 1);
      if (x < W - 1) visit(i + 1);
      if (i >= W) visit(i - W);
      if (i < N - W) visit(i + W);
    },
    near8 = (i, visit) => {
      const x = i % W;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx,
            j = i + dy * W + dx;
          if (nx >= 0 && nx < W && j >= 0 && j < N) visit(j);
        }
    };

  // 1. Remove the cream border: light pixels reachable from outside within its width.
  const ink = new Uint8Array(N); // 1 = part of the drawing inside the border
  {
    const depth = new Int16Array(N).fill(-1);
    let frontier = [];
    for (let i = 0; i < N; i++)
      if (!solid0(i)) {
        depth[i] = 0;
        frontier.push(i);
      }
    for (let d = 1; d <= 26 && frontier.length; d++) {
      const next = [];
      for (const i of frontier)
        near8(i, (j) => {
          if (depth[j] < 0 && lum(j) > 150) {
            depth[j] = d;
            next.push(j);
          }
        });
      frontier = next;
    }
    for (let i = 0; i < N; i++) ink[i] = solid0(i) && depth[i] < 0 ? 1 : 0;
  }

  // 2. Skin-coloured limbs from seeds: flood, fill holes, take the ink outline and a 3 px rim.
  const skin = (i) => {
    if (!ink[i]) return false;
    const r = data[i * 4] / 255,
      g = data[i * 4 + 1] / 255,
      b = data[i * 4 + 2] / 255,
      max = Math.max(r, g, b),
      min = Math.min(r, g, b);
    if (max < 0.3 || max - min < 0.2 * max) return false;
    const hue = max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
    return hue < 0.8 || hue > 5.7; // orange / red-brown
  };
  const limb = ([sx, sy]) => {
    const mask = new Uint8Array(N);
    let frontier = [sy * W + sx];
    if (!skin(frontier[0])) throw new Error(`${id}: seed ${sx},${sy} is not skin`);
    mask[frontier[0]] = 1;
    while (frontier.length) {
      const next = [];
      for (const i of frontier)
        near4(i, (j) => {
          if (!mask[j] && skin(j)) {
            mask[j] = 1;
            next.push(j);
          }
        });
      frontier = next;
    }
    // holes: anything not reachable from the image edge without crossing the limb
    const outside = new Uint8Array(N);
    frontier = [];
    for (let x = 0; x < W; x++) frontier.push(x, (H - 1) * W + x);
    for (let y = 0; y < H; y++) frontier.push(y * W, y * W + W - 1);
    for (const i of frontier) outside[i] = 1;
    while (frontier.length) {
      const next = [];
      for (const i of frontier)
        near4(i, (j) => {
          if (!outside[j] && !mask[j]) {
            outside[j] = 1;
            next.push(j);
          }
        });
      frontier = next;
    }
    for (let i = 0; i < N; i++) if (!outside[i]) mask[i] = 1;
    const grow = (steps, allow) => {
      let edge = [];
      for (let i = 0; i < N; i++) if (mask[i]) edge.push(i);
      for (let d = 0; d < steps; d++) {
        const next = [];
        for (const i of edge)
          near8(i, (j) => {
            if (!mask[j] && ink[j] && allow(j)) {
              mask[j] = 1;
              next.push(j);
            }
          });
        edge = next;
      }
    };
    grow(7, (j) => lum(j) < 60); // its ink outline (not dark cloth beside it)
    grow(2, () => true); // the anti-aliased rim outside the ink
    return mask;
  };

  const poly = (points) => {
      const mask = new Uint8Array(N);
      let y0 = H,
        y1 = 0;
      for (const [, y] of points) {
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++) {
        const xs = [];
        for (let k = 0; k < points.length; k++) {
          const [ax, ay] = points[k],
            [bx, by] = points[(k + 1) % points.length];
          if (ay <= y + 0.5 !== by <= y + 0.5) xs.push(ax + ((y + 0.5 - ay) / (by - ay)) * (bx - ax));
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2)
          for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(W - 1, Math.floor(xs[k + 1] - 0.5)); x++) mask[y * W + x] = 1;
      }
      return mask;
    },
    where = (test) => {
      const mask = new Uint8Array(N);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x, y, y * W + x)) mask[y * W + x] = 1;
      return mask;
    },
    J = s.joints,
    R = s.radii,
    disc = ([cx, cy], r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r,
    // beyond joint `at`, on the side the vector from -> at points to
    beyond = (from, at) => (x, y) => (x - at[0]) * (at[0] - from[0]) + (y - at[1]) * (at[1] - from[1]) > 0;

  const arm = limb(s.seeds.nearArm),
    nearLeg = limb(s.seeds.nearLeg),
    farLeg = limb(s.seeds.farLeg),
    P = Object.fromEntries(Object.entries(s.polys).map(([k, v]) => [k, poly(v)])),
    pastElbow = beyond(J.shoulder, J.elbow),
    elbowDisc = disc(J.elbow, R.elbow),
    pastWrist = beyond(J.elbow, J.wrist),
    wristDisc = disc(J.wrist, R.wrist),
    leg = (mask, knee, ankle, rk, ra, footPoly) => {
      const pastKnee = beyond(J.hip, knee),
        kneeDisc = disc(knee, rk),
        ankleDisc = disc(ankle, ra);
      return {
        thigh: where((x, y, i) => mask[i] && (!pastKnee(x, y) || kneeDisc(x, y))),
        shin: where((x, y, i) => (mask[i] && (pastKnee(x, y) || kneeDisc(x, y)) && !footPoly[i]) || (ankleDisc(x, y) && (mask[i] || footPoly[i]))),
      };
    },
    near = leg(nearLeg, J.kneeNear, J.ankleNear, R.kneeNear, R.ankleNear, P.nearFoot),
    far = leg(farLeg, J.kneeFar, J.ankleFar, R.kneeFar, R.ankleFar, P.farFoot);

  // Pieces in claim order, front to back. `group`: overlap with a piece of the same group is
  // the limb's own art (source pixels); overlap with any other piece in front is invented fill.
  // `must`: pixels need ink of their own unless they lie under a piece in front.
  const pieces = [
    { name: 'nearHand', group: 'arm', pivot: J.wrist, parent: 'nearForearm', mask: where((x, y, i) => arm[i] && (pastWrist(x, y) || wristDisc(x, y))) },
    { name: 'nearForearm', group: 'arm', pivot: J.elbow, parent: 'nearUpperArm', mask: where((x, y, i) => arm[i] && (pastElbow(x, y) || elbowDisc(x, y)) && (!pastWrist(x, y) || wristDisc(x, y))), arcs: [{ at: J.wrist, r: R.wrist, side: pastWrist }] },
    { name: 'nearUpperArm', group: 'arm', pivot: J.shoulder, parent: 'torso', mask: where((x, y, i) => P.sleeve[i] || (arm[i] && (!pastElbow(x, y) || elbowDisc(x, y)))), arcs: [{ at: J.elbow, r: R.elbow, side: pastElbow }] },
    { name: 'torso', pivot: J.hip, parent: 'pelvis', mask: P.torso, tile: s.tile.torso, lines: s.ink.torso },
    { name: 'head', pivot: J.neck, parent: 'torso', mask: P.head },
    { name: 'pelvis', pivot: J.hip, mask: P.pelvis, tile: s.tile.pelvis },
    { name: 'nearThigh', group: 'nearLeg', pivot: J.hip, mask: near.thigh, under: 30 },
    { name: 'nearFoot', group: 'nearLeg', pivot: J.ankleNear, mask: P.nearFoot },
    { name: 'nearShin', group: 'nearLeg', pivot: J.kneeNear, mask: near.shin },
    { name: 'farThigh', group: 'farLeg', pivot: J.hip, mask: far.thigh, under: 30 },
    { name: 'farFoot', group: 'farLeg', pivot: J.ankleFar, mask: P.farFoot },
    { name: 'farShin', group: 'farLeg', pivot: J.kneeFar, mask: far.shin, under: 25 },
    { name: 'farArm', pivot: J.hip, parent: 'torso', mask: P.farArm, under: 30 },
  ];

  const owner = new Int8Array(N).fill(-1),
    out = resolve(lab, `rigs/${id}/matched`),
    report = [];
  rmSync(resolve(out, 'pieces'), { recursive: true, force: true });
  mkdirSync(resolve(out, 'pieces'), { recursive: true });
  // Claims, front to back; then any drawing pixel no piece claimed joins its nearest owner.
  pieces.forEach((piece, k) => {
    for (let i = 0; i < N; i++) if (piece.mask[i] && owner[i] < 0 && ink[i]) owner[i] = k;
  });
  {
    let edge = [];
    for (let i = 0; i < N; i++) if (owner[i] >= 0) edge.push(i);
    while (edge.length) {
      const next = [];
      for (const i of edge)
        near4(i, (j) => {
          if (ink[j] && owner[j] < 0) {
            owner[j] = owner[i];
            next.push(j);
          }
        });
      edge = next;
    }
  }
  pieces.forEach((piece, k) => {
    // 0 none, 1 source, 2 needs fill
    const state = new Uint8Array(N),
      foreign = (i) => owner[i] >= 0 && owner[i] < k && pieces[owner[i]].group !== piece.group;
    for (let i = 0; i < N; i++) {
      if (owner[i] === k) state[i] = 1;
      else if (!piece.mask[i] || owner[i] < 0 || owner[i] > k) continue;
      else if (piece.group && pieces[owner[i]].group === piece.group) {
        if (ink[i]) state[i] = 1;
      } else state[i] = 2;
    }
    if (piece.under) {
      // continue under the pieces in front, so no gap opens when either moves
      let edge = [];
      for (let i = 0; i < N; i++) if (state[i]) edge.push(i);
      for (let d = 0; d < piece.under; d++) {
        const next = [];
        for (const i of edge)
          near8(i, (j) => {
            if (!state[j] && foreign(j)) {
              state[j] = 2;
              next.push(j);
            }
          });
        edge = next;
      }
    }
    const px = new Uint8Array(N * 4),
      copy = (to, from, source) => {
        const buffer = source ? data : px;
        px[to * 4] = buffer[from * 4];
        px[to * 4 + 1] = buffer[from * 4 + 1];
        px[to * 4 + 2] = buffer[from * 4 + 2];
        px[to * 4 + 3] = 255;
      };
    let source = 0,
      tiled = 0,
      smeared = 0,
      inked = 0;
    for (let i = 0; i < N; i++)
      if (state[i] === 1) {
        copy(i, i, true);
        px[i * 4 + 3] = data[i * 4 + 3];
        source++;
      }
    const invented = new Uint8Array(N);
    if (piece.tile) {
      // mirrored tiling of a visible strip of the same garment: columns x0..x1 repeated
      // sideways, or rows y0..y1 repeated up and down
      const { axis, range: [t0, t1] } = piece.tile,
        w = t1 - t0;
      for (let i = 0; i < N; i++) {
        if (state[i] !== 2) continue;
        const x = i % W,
          y = (i - x) / W,
          v = axis === 'y' ? y : x,
          t = (((v - t0) % (2 * w)) + 2 * w) % (2 * w),
          u = t0 + (t < w ? t : 2 * w - 1 - t),
          q = axis === 'y' ? u * W + x : y * W + u;
        if (owner[q] === k && state[q] === 1) {
          copy(i, q, true);
          state[i] = 3;
          invented[i] = 1;
          tiled++;
        }
      }
    }
    {
      let edge = [];
      for (let i = 0; i < N; i++) if (state[i] === 1 || state[i] === 3) edge.push(i);
      while (edge.length) {
        const next = [];
        for (const i of edge)
          near4(i, (j) => {
            if (state[j] === 2) {
              copy(j, i, false);
              state[j] = 4;
              invented[j] = 1;
              smeared++;
              next.push(j);
            }
          });
        edge = next;
      }
    }
    const stroke = (test) => {
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (px[i * 4 + 3] && test(x, y, i)) {
            px[i * 4] = INK[0];
            px[i * 4 + 1] = INK[1];
            px[i * 4 + 2] = INK[2];
            inked++;
          }
        }
    };
    for (const line of piece.lines ?? [])
      for (let n = 0; n + 1 < line.length; n++) {
        const [ax, ay] = line[n],
          [bx, by] = line[n + 1],
          len = (bx - ax) ** 2 + (by - ay) ** 2;
        // only on invented fill: the drawing's own pixels are never repainted
        stroke((x, y, i) => {
          if (!invented[i]) return false;
          const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len));
          return (x - ax - t * (bx - ax)) ** 2 + (y - ay - t * (by - ay)) ** 2 <= 4.5 * 4.5;
        });
      }
    // Hidden cap arc of the segment behind its joint: covered at rest by the next segment,
    // it becomes the outer corner of the joint when that segment swings away.
    for (const arc of piece.arcs ?? [])
      stroke((x, y) => {
        const d = Math.hypot(x - arc.at[0], y - arc.at[1]);
        return arc.side(x, y) && d <= arc.r && d >= arc.r - 8;
      });
    let l = W,
      t = H,
      r = 0,
      b = 0;
    for (let i = 0; i < N; i++)
      if (px[i * 4 + 3]) {
        const x = i % W,
          y = (i - x) / W;
        l = Math.min(l, x);
        r = Math.max(r, x + 1);
        t = Math.min(t, y);
        b = Math.max(b, y + 1);
      }
    const w = r - l,
      h = b - t,
      crop = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) crop.set(px.subarray(((y + t) * W + l) * 4, ((y + t) * W + r) * 4), y * w * 4);
    encode(resolve(out, `pieces/${piece.name}.png`), { width: w, height: h, data: crop });
    report.push({ name: piece.name, file: `pieces/${piece.name}.png`, x: l, y: t, width: w, height: h, pivot: piece.pivot, parent: piece.parent ?? null, sourcePixels: source, inventedTiledPixels: tiled, inventedSmearedPixels: smeared, inventedInkPixels: inked });
  });
  let orphans = 0,
    kept = 0;
  for (let i = 0; i < N; i++)
    if (ink[i]) {
      kept++;
      if (owner[i] < 0) orphans++;
    }
  // debug: ownership map and the border-free drawing
  const colours = [[255, 0, 0], [255, 140, 0], [255, 230, 0], [0, 200, 80], [0, 220, 220], [40, 90, 255], [180, 60, 255], [255, 80, 200], [150, 100, 50], [120, 255, 120], [90, 90, 90], [200, 200, 255], [255, 255, 255]],
    debug = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    if (!ink[i]) {
      if (solid0(i)) debug.set([70, 70, 70, 255], i * 4);
      continue;
    }
    const c = owner[i] < 0 ? [255, 0, 255] : colours[owner[i]],
      g = lum(i) / 255;
    debug.set(owner[i] < 0 ? [255, 0, 255, 255] : [c[0] * (0.35 + 0.65 * g), c[1] * (0.35 + 0.65 * g), c[2] * (0.35 + 0.65 * g), 255], i * 4);
  }
  mkdirSync(resolve(repository, 'work/qa/matched'), { recursive: true });
  encode(resolve(repository, `work/qa/matched/cut-debug-${id}.png`), { width: W, height: H, data: debug });
  writeFileSync(
    resolve(out, 'pieces.json'),
    JSON.stringify(
      {
        note: 'DERIVED rig layers cut by matched/cut.mjs from the byte-preserved profile drawing. Review proof only. See README.md here for what is invented.',
        source: s.source,
        sourceSha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
        sizePx: [W, H],
        drawOrderBackToFront: pieces.map((p) => p.name).reverse(),
        joints: J,
        pieces: report,
        keptDrawingPixels: kept,
        unassignedDrawingPixels: orphans,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`${id}: kept ${kept} px, unassigned ${orphans}`);
  for (const p of report) console.log(`  ${p.name.padEnd(13)} ${p.width}x${p.height} source ${p.sourcePixels} tiled ${p.inventedTiledPixels} smeared ${p.inventedSmearedPixels} ink ${p.inventedInkPixels}`);
}
