// Reach test on the DERIVED cut of a matched profile drawing (step E, review proof).
// Rigid pieces rotate on marked joints with overlap caps; nothing is mesh-bent. The cream
// die-cut border is not part of any piece: every frame it is regenerated around the posed
// silhouette (the composite dilated by the drawing's own border width), so it stays one
// continuous border and never breaks at a joint or sits on top of the body.
export type Reach = {
  frames: number;
  /** `f < 0` draws the rest pose. */
  draw: (ctx: CanvasRenderingContext2D, f: number, x: number, floor: number, zoom: number) => void;
};

type Point = [number, number];
type Piece = { name: string; file: string; x: number; y: number; pivot: Point; parent: string | null };
type Pieces = {
  sizePx: Point;
  drawOrderBackToFront: string[];
  joints: Record<'shoulder' | 'elbow' | 'wrist' | 'neck' | 'hip' | 'kneeNear' | 'kneeFar' | 'ankleNear' | 'ankleFar', Point>;
  pieces: Piece[];
};
type Marks = { gameHeightPx: number; profile: { heightPx: number; rootPx: Point; solidAlphaBboxLtrb: number[] } };

const FRAMES = 150,
  MARGIN = 320, // room in front of the drawing for the raised arm
  BORDER = 12.5, // the profile drawings' own cream border, source px
  CREAM: Record<string, string> = { doug: '#f6ecdf', dan: '#fbf4e4' },
  DEG = Math.PI / 180;

/** Keyframed channel (frame, value) with smoothstep easing between keys. */
function channel(keys: Point[]) {
  return (f: number) => {
    if (f <= keys[0][0]) return keys[0][1];
    for (let k = 1; k < keys.length; k++)
      if (f <= keys[k][0]) {
        const t = (f - keys[k - 1][0]) / (keys[k][0] - keys[k - 1][0]);
        return keys[k - 1][1] + (keys[k][1] - keys[k - 1][1]) * t * t * (3 - 2 * t);
      }
    return keys[keys.length - 1][1];
  };
}

// One reach: settle back, raise the near arm forward to shoulder height leading with the
// elbow, hold, return. Angles in degrees (negative raises forward), shift in source px.
const upper = channel([[20, 0], [32, 9], [56, -86], [62, -82], [84, -82], [110, 4], [122, 0]]),
  elbow = channel([[20, 0], [32, -6], [44, -42], [58, -4], [64, -8], [84, -8], [98, -30], [112, -2], [122, 0]]),
  wrist = channel([[20, 0], [32, 6], [46, 14], [60, -6], [84, -4], [100, 10], [116, 0]]),
  lean = channel([[20, 0], [32, -1.2], [56, 5.5], [62, 5], [84, 5], [110, -0.5], [122, 0]]),
  shift = channel([[20, 0], [32, -5], [56, 28], [84, 26], [112, 0]]);

const about = (m: DOMMatrix, [x, y]: Point, degrees: number) => m.translate(x, y).rotate(degrees).translate(-x, -y);

/** Two-bone leg: hip moved by `dx`, ankle planted. Returns thigh and relative shin rotation. */
function leg(hip: Point, knee: Point, ankle: Point, dx: number) {
  const h: Point = [hip[0] + dx, hip[1]],
    l1 = Math.hypot(knee[0] - hip[0], knee[1] - hip[1]),
    l2 = Math.hypot(ankle[0] - knee[0], ankle[1] - knee[1]),
    d = Math.min(l1 + l2 - 0.01, Math.hypot(ankle[0] - h[0], ankle[1] - h[1])),
    base = Math.atan2(ankle[1] - h[1], ankle[0] - h[0]),
    inner = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)))),
    // keep the knee on the side it is drawn on
    side = Math.sign((knee[0] - hip[0]) * (ankle[1] - hip[1]) - (knee[1] - hip[1]) * (ankle[0] - hip[0])) || 1,
    thighAngle = base - side * inner,
    k: Point = [h[0] + Math.cos(thighAngle) * l1, h[1] + Math.sin(thighAngle) * l1],
    thigh = (thighAngle - Math.atan2(knee[1] - hip[1], knee[0] - hip[0])) / DEG,
    shin = (Math.atan2(ankle[1] - k[1], ankle[0] - k[0]) - Math.atan2(ankle[1] - knee[1], ankle[0] - knee[0])) / DEG;
  return { thigh, shin: shin - thigh };
}

export async function loadReach(id: string): Promise<Reach | undefined> {
  const response = await fetch(`./rigs/${id}/matched/pieces.json`);
  if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) return undefined;
  const data = (await response.json()) as Pieces,
    marks = (await (await fetch(`./rigs/${id}/matched/landmarks.json`)).json()) as Marks,
    images = new Map<string, HTMLImageElement>();
  await Promise.all(
    data.pieces.map(
      (piece) =>
        new Promise<void>((done, fail) => {
          const img = new Image();
          img.onload = () => {
            images.set(piece.name, img);
            done();
          };
          img.onerror = () => fail(new Error(`cannot load ${piece.file}`));
          img.src = `./rigs/${id}/matched/${piece.file}`;
        }),
    ),
  );
  const [W, H] = data.sizePx,
    J = data.joints,
    by = new Map(data.pieces.map((piece) => [piece.name, piece])),
    make = () => {
      const canvas = document.createElement('canvas');
      canvas.width = W + MARGIN;
      canvas.height = H;
      return canvas;
    },
    body = make(),
    edge = make(),
    posed = make(),
    cache = new Map<string, HTMLCanvasElement>();

  function pose(f: number) {
    const rest = f < 0,
      dx = rest ? 0 : shift(f),
      tilt = rest ? 0 : lean(f),
      pelvis = new DOMMatrix().translate(dx, 0),
      torso = about(pelvis, J.hip, tilt),
      upperArm = about(torso, J.shoulder, rest ? 0 : upper(f)),
      forearm = about(upperArm, J.elbow, rest ? 0 : elbow(f)),
      near = leg(J.hip, J.kneeNear, J.ankleNear, dx),
      far = leg(J.hip, J.kneeFar, J.ankleFar, dx),
      nearThigh = about(pelvis, J.hip, near.thigh),
      farThigh = about(pelvis, J.hip, far.thigh),
      matrices: Record<string, DOMMatrix> = {
        pelvis,
        torso,
        head: about(torso, J.neck, -0.8 * tilt),
        farArm: torso,
        nearUpperArm: upperArm,
        nearForearm: forearm,
        nearHand: about(forearm, J.wrist, rest ? 0 : wrist(f)),
        nearThigh,
        nearShin: about(nearThigh, J.kneeNear, near.shin),
        farThigh,
        farShin: about(farThigh, J.kneeFar, far.shin),
        nearFoot: new DOMMatrix(),
        farFoot: new DOMMatrix(),
      };
    const ctx = body.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, body.width, body.height);
    for (const name of data.drawOrderBackToFront) {
      const piece = by.get(name)!;
      ctx.setTransform(matrices[name]);
      ctx.drawImage(images.get(name)!, piece.x, piece.y);
    }
    // the border: the posed silhouette grown by the border width, in the border's colour
    const e = edge.getContext('2d')!;
    e.globalCompositeOperation = 'source-over';
    e.clearRect(0, 0, edge.width, edge.height);
    for (const [radius, steps] of [[BORDER, 28], [BORDER * 0.5, 12]] as const)
      for (let n = 0; n < steps; n++) e.drawImage(body, Math.cos((n / steps) * Math.PI * 2) * radius, Math.sin((n / steps) * Math.PI * 2) * radius);
    e.globalCompositeOperation = 'source-in';
    e.fillStyle = CREAM[id] ?? '#f8f0e2';
    e.fillRect(0, 0, edge.width, edge.height);
    const p = posed.getContext('2d')!;
    p.clearRect(0, 0, posed.width, posed.height);
    p.drawImage(edge, 0, 0);
    p.drawImage(body, 0, 0);
    return posed;
  }

  function frame(f: number, scale: number) {
    const key = `${f}@${scale}`;
    let hit = cache.get(key);
    if (!hit) {
      const full = pose(f);
      // halve down like the uncut views, so both are filtered the same way
      let current: HTMLCanvasElement = full,
        w = full.width,
        h = full.height;
      const step = (nw: number, nh: number) => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(nw);
        canvas.height = Math.ceil(nh);
        const ctx = canvas.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(current, 0, 0, w, h, 0, 0, nw, nh);
        current = canvas;
        w = nw;
        h = nh;
      };
      while (w * 0.5 >= full.width * scale) step(w * 0.5, h * 0.5);
      step(full.width * scale, full.height * scale);
      hit = current;
      if (cache.size > 400) cache.clear();
      cache.set(key, hit);
    }
    return hit;
  }

  return {
    frames: FRAMES,
    draw: (ctx, f, x, floor, zoom) => {
      const scale = (marks.gameHeightPx / marks.profile.heightPx) * zoom;
      ctx.drawImage(frame(f < 0 ? -1 : Math.min(f, FRAMES - 1), scale), x * zoom - marks.profile.rootPx[0] * scale, floor * zoom - marks.profile.solidAlphaBboxLtrb[3] * scale);
    },
  };
}
