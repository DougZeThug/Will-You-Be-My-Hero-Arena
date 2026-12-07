// Matched-view measurement: compares the ready art and the new profile drawing of a
// character at equal standing height (alpha >= 128 bounding boxes).
//   node prototype/character-lab/matched/measure.mjs [doug dan]
// Reads the hand marks in matched/marks.json and the byte-preserved drawings; writes
// rigs/<id>/matched/landmarks.json (root, joints, landmark rows as fractions of height,
// differences between the views in % of height and in px at game scale).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode } from './png.mjs';

const lab = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  marks = JSON.parse(readFileSync(resolve(lab, 'matched/marks.json'), 'utf8')),
  game = marks.gameHeightPx,
  ids = process.argv.slice(2).length ? process.argv.slice(2) : ['doug', 'dan'],
  r = (v, d = 4) => Number(v.toFixed(d));

function silhouette(file) {
  const image = decode(resolve(lab, file)),
    { width, height, data } = image,
    solid = (x, y) => data[(y * width + x) * 4 + 3] >= 128;
  let l = width,
    t = height,
    rt = 0,
    b = 0;
  const rows = [];
  for (let y = 0; y < height; y++) {
    let x0 = -1,
      x1 = -1;
    for (let x = 0; x < width; x++)
      if (solid(x, y)) {
        if (x0 < 0) x0 = x;
        x1 = x;
      }
    rows.push([x0, x1]);
    if (x0 >= 0) {
      l = Math.min(l, x0);
      rt = Math.max(rt, x1 + 1);
      t = Math.min(t, y);
      b = Math.max(b, y + 1);
    }
  }
  return {
    size: [width, height],
    bbox: [l, t, rt, b],
    rows,
    sha256: createHash('sha256').update(readFileSync(resolve(lab, file))).digest('hex'),
  };
}

function view(spec) {
  const s = silhouette(spec.file),
    [, top, , bottom] = s.bbox,
    H = bottom - top,
    feet = Object.values(spec.feet),
    rootX = (Math.min(...feet.map((f) => f.x0)) + Math.max(...feet.map((f) => f.x1))) / 2,
    root = [rootX, bottom - 1],
    frac = (y) => (y - top) / H,
    // widest head row above mid-face (keeps collars and shoulders out of the head width)
    faceMid = Math.round((spec.rows.brow + spec.rows.chin) / 2);
  let headWidth = 0;
  for (let y = top; y <= faceMid; y++) headWidth = Math.max(headWidth, s.rows[y][1] - s.rows[y][0] + 1);
  const joints = {};
  for (const [name, [x, y]] of Object.entries(spec.joints))
    joints[name] = { px: [x, y], x: r((x - rootX) / H), up: r((bottom - y) / H) };
  const length = (a, b) =>
    spec.joints[a] && spec.joints[b]
      ? Math.hypot(spec.joints[a][0] - spec.joints[b][0], spec.joints[a][1] - spec.joints[b][1]) / H
      : undefined;
  return { spec, s, top, bottom, H, root, frac, headWidth, joints, length };
}

for (const id of ids) {
  const m = marks[id],
    ready = view(m.ready),
    profile = view(m.profile),
    rows = {},
    add = (name, a, b, label = name) => {
      const fa = ready.frac(a),
        fb = profile.frac(b);
      rows[name] = {
        label,
        readyPx: a,
        profilePx: b,
        ready: r(fa),
        profile: r(fb),
        diffPercentOfHeight: r((fb - fa) * 100, 2),
        diffGamePx: r((fb - fa) * game, 2),
      };
    };
  const names = {
    headTop: 'head top (ink, inside the cream border)',
    brow: id === 'doug' ? 'glasses top / brow' : 'brow',
    chin: 'chin (beard bottom)',
    shoulder: 'shoulder line (estimated)',
    sleeveHem: 'sleeve hem',
    teeHem: 'tee hem',
    shirtHem: m.shirtLabel,
    shortsHem: 'shorts hem',
    knee: 'knee',
    ankle: m.ankleLabel,
  };
  for (const key of Object.keys(m.ready.rows)) add(key, m.ready.rows[key], m.profile.rows[key], names[key]);
  const rf = m.ready.feet,
    pf = m.profile.feet,
    low = (feet) => Object.values(feet).sort((a, b) => b.sole - a.sole);
  add('soleLow', low(rf)[0].sole, low(pf)[0].sole, 'sole, lower (camera-side) foot');
  add('soleHigh', low(rf)[1].sole, low(pf)[1].sole, 'sole, higher (far) foot');

  const head = (v) => ({
      heightOfBody: r((v.spec.rows.chin - v.spec.rows.headTop) / v.H),
      widthOfBody: r(v.headWidth / v.H),
      widthOverHeight: r(v.headWidth / (v.spec.rows.chin - v.spec.rows.headTop), 3),
      browToChinOfBody: r((v.spec.rows.chin - v.spec.rows.brow) / v.H),
      topToBrowOfBody: r((v.spec.rows.brow - v.spec.rows.headTop) / v.H),
      borderTopOfBody: r((v.spec.rows.headTop - v.top) / v.H),
    }),
    foot = (v, f) => ({
      contactX: [f.x0, f.x1],
      centreFromRootGamePx: r((((f.x0 + f.x1) / 2 - v.root[0]) / v.H) * game, 2),
      innerEdgeFromRootGamePx: undefined,
      soleBelowTopOfBody: r(v.frac(f.sole)),
      soleAboveFloorGamePx: r(((v.bottom - f.sole) / v.H) * game, 2),
    }),
    feet = {
      ready: { left: foot(ready, rf.left), right: foot(ready, rf.right) },
      profile: { near: foot(profile, pf.near), far: foot(profile, pf.far) },
    };
  for (const side of Object.values(feet)) for (const f of Object.values(side)) delete f.innerEdgeFromRootGamePx;
  // Screen-side pairing across the swap. Facing right the near foot is screen-left;
  // mirrored (facing left) the near foot is screen-right.
  const jump = (a, b, mirror) => ({
      dx: r((mirror ? -b.centreFromRootGamePx : b.centreFromRootGamePx) - a.centreFromRootGamePx, 2),
      dy: r(a.soleAboveFloorGamePx - b.soleAboveFloorGamePx, 2),
    }),
    swap = {
      frontToProfileRight: {
        screenLeftFoot: jump(feet.ready.left, feet.profile.near, false),
        screenRightFoot: jump(feet.ready.right, feet.profile.far, false),
      },
      frontToProfileLeftMirrored: {
        screenLeftFoot: jump(feet.ready.left, feet.profile.far, true),
        screenRightFoot: jump(feet.ready.right, feet.profile.near, true),
      },
    },
    seg = (v, pairs) =>
      Object.fromEntries(pairs.map(([name, a, b]) => [name, r(v.length(a, b))]).filter(([, v2]) => !Number.isNaN(v2))),
    segments = {
      ready: seg(ready, [
        ['upperArmL', 'shoulderL', 'elbowL'],
        ['upperArmR', 'shoulderR', 'elbowR'],
        ['forearmL', 'elbowL', 'wristL'],
        ['forearmR', 'elbowR', 'wristR'],
        ['thighL', 'hipL', 'kneeL'],
        ['thighR', 'hipR', 'kneeR'],
        ['shinL', 'kneeL', 'ankleL'],
        ['shinR', 'kneeR', 'ankleR'],
      ]),
      profile: seg(profile, [
        ['upperArmNear', 'shoulderNear', 'elbowNear'],
        ['forearmNear', 'elbowNear', 'wristNear'],
        ['thighNear', 'hip', 'kneeNear'],
        ['thighFar', 'hip', 'kneeFar'],
        ['shinNear', 'kneeNear', 'ankleNear'],
        ['shinFar', 'kneeFar', 'ankleFar'],
      ]),
    },
    describe = (v) => ({
      file: v.spec.file,
      sha256: v.s.sha256,
      sizePx: v.s.size,
      solidAlphaBboxLtrb: v.s.bbox,
      heightPx: v.H,
      scaleToGame: r(game / v.H, 5),
      rootPx: v.root,
      rootNote: 'ground point under the centre of support: midpoint of the two foot contacts, on the bottom row of the solid-alpha box',
      joints: v.joints,
    }),
    out = {
      note: 'Generated by matched/measure.mjs from matched/marks.json. Review proof only; nothing here is used by the shipped game. Rows are fractions of standing height from the top of the solid-alpha (>=128) box, which includes the cream die-cut border in both drawings. Joint x is right of the root and up is above the floor, both in body heights. Joints are estimates marked on the drawing.',
      character: id,
      gameHeightPx: game,
      gameHeightNote: 'Measured from the shipped Play fighting capture (908x511 frames): the ready art stands 218 px tall with its bottom on the floor line y=454.',
      ready: describe(ready),
      profile: describe(profile),
      rows,
      head: { ready: head(ready), profile: head(profile) },
      feet,
      swapFootJumpGamePx: swap,
      segmentsOfBody: segments,
    };
  mkdirSync(resolve(lab, `rigs/${id}/matched`), { recursive: true });
  writeFileSync(resolve(lab, `rigs/${id}/matched/landmarks.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(`\n${id}: ready ${ready.s.bbox} H=${ready.H}  profile ${profile.s.bbox} H=${profile.H}  root ready ${ready.root} profile ${profile.root}`);
  console.log('row'.padEnd(44), 'ready', ' profile', ' diff%H', ' game px');
  for (const v of Object.values(rows))
    console.log(v.label.padEnd(44), v.ready.toFixed(3), ' ', v.profile.toFixed(3), ' ', v.diffPercentOfHeight.toFixed(2).padStart(6), ' ', v.diffGamePx.toFixed(2).padStart(6), Math.abs(v.diffPercentOfHeight) > 3 ? '  > 3%' : '');
  console.log('head', JSON.stringify(out.head));
  console.log('feet', JSON.stringify(feet));
  console.log('swap', JSON.stringify(swap));
  console.log('segments', JSON.stringify(segments));
}
