// Matched-view review proof: the ready art and the owner's new profile drawing on one
// floor line at game scale, and a paper-flip turn with one view visible at a time.
// Review only; nothing here is imported by the shipped game. The flip timing and width
// curve are the game's own (lib/arena/engine/characters/CharacterView.ts, read-only).
//   matched.html?mode=floor|turn|overlay|sheet|reach&c=doug|dan|both&zoom=1|3&f=0
import {
  VIEW_TURN_SECONDS,
  viewWidths,
} from '../../../lib/arena/engine/characters/CharacterView';
import { loadReach, type Reach } from './reach';

declare const __REPOSITORY__: string;

/** The shipped Play capture frame (908x511) and its floor line; see landmarks.json. */
export const STAGE = { width: 908, height: 511, floor: 455 };
const FPS = 60;

type Id = 'doug' | 'dan';
type Pose = 'F' | 'R' | 'L';
type Joint = { px: [number, number] };
type ViewData = {
  file: string;
  sizePx: [number, number];
  solidAlphaBboxLtrb: [number, number, number, number];
  heightPx: number;
  rootPx: [number, number];
  joints: Record<string, Joint>;
};
type Row = { label: string; readyPx: number; profilePx: number; ready: number; profile: number; diffPercentOfHeight: number; diffGamePx: number };
export type Landmarks = {
  gameHeightPx: number;
  ready: ViewData;
  profile: ViewData;
  rows: Record<string, Row>;
};
type View = { data: ViewData; image: HTMLImageElement; cache: Map<number, HTMLCanvasElement> };
export type Character = { id: Id; marks: Landmarks; ready: View; profile: View; reach?: Reach };

const image = (src: string) =>
  new Promise<HTMLImageElement>((done, fail) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => fail(new Error(`cannot load ${src}`));
    img.src = src;
  });
const optional = (src: string) => image(src).catch(() => undefined);

async function load(id: Id): Promise<Character> {
  const marks = (await (await fetch(`./rigs/${id}/matched/landmarks.json`)).json()) as Landmarks,
    view = async (data: ViewData): Promise<View> => ({ data, image: await image(`./${data.file}`), cache: new Map() });
  return { id, marks, ready: await view(marks.ready), profile: await view(marks.profile), reach: await loadReach(id) };
}

/** Area-averaged downscale by repeated halving, so an 8x reduction does not alias. */
export function scaled(source: CanvasImageSource, w: number, h: number, scale: number) {
  let current: CanvasImageSource = source,
    cw = w,
    ch = h;
  const step = (nw: number, nh: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(nw);
    canvas.height = Math.ceil(nh);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, cw, ch, 0, 0, nw, nh);
    current = canvas;
    cw = nw;
    ch = nh;
    return canvas;
  };
  while (cw * 0.5 >= w * scale) step(cw * 0.5, ch * 0.5);
  return step(w * scale, h * scale);
}

function bitmap(view: View, scale: number) {
  let hit = view.cache.get(scale);
  if (!hit) {
    hit = scaled(view.image, view.data.sizePx[0], view.data.sizePx[1], scale);
    view.cache.set(scale, hit);
  }
  return hit;
}

/** One view on its root: `width` is the paper-flip factor, `mirror` faces it left. */
function drawView(ctx: CanvasRenderingContext2D, c: Character, front: boolean, x: number, floor: number, zoom: number, width = 1, mirror = false, alpha = 1) {
  if (width <= 0) return;
  const view = front ? c.ready : c.profile,
    scale = (c.marks.gameHeightPx / view.data.heightPx) * zoom,
    bottom = view.data.solidAlphaBboxLtrb[3];
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x * zoom, floor * zoom);
  ctx.scale(width * (mirror ? -1 : 1), 1);
  ctx.drawImage(bitmap(view, scale), -view.data.rootPx[0] * scale, -bottom * scale);
  ctx.restore();
}

function shadow(ctx: CanvasRenderingContext2D, x: number, floor: number, zoom: number, rx = 46) {
  ctx.save();
  ctx.translate(x * zoom, (floor - 3) * zoom);
  ctx.scale(rx * zoom, 7 * zoom);
  const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  fade.addColorStop(0, 'rgba(20,12,8,0.42)');
  fade.addColorStop(0.6, 'rgba(20,12,8,0.26)');
  fade.addColorStop(1, 'rgba(20,12,8,0)');
  ctx.fillStyle = fade;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, zoom: number, size = 9) {
  ctx.save();
  ctx.font = `600 ${size * zoom}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.lineWidth = 2.5 * zoom;
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.fillStyle = '#fff';
  text.split('\n').forEach((line, i) => {
    ctx.strokeText(line, x * zoom, (y + i * (size + 2)) * zoom);
    ctx.fillText(line, x * zoom, (y + i * (size + 2)) * zoom);
  });
  ctx.restore();
}

/** Turn script: a pose, then alternately hold frames and the next pose. */
const SCRIPT: (Pose | number)[] = ['F', 40, 'R', 50, 'F', 40, 'L', 50, 'F', 30, 'R', 30, 'F', 8, 'L', 40, 'R', 40, 'F', 30];
type Frame = { pose: Pose; width: number };
type Turn = { from: Pose; to: Pose; start: number; lastOut: number; firstIn: number; end: number };
function timeline(flip = false) {
  const other = (p: Pose): Pose => (!flip || p === 'F' ? p : p === 'R' ? 'L' : 'R'),
    frames: Frame[] = [],
    turns: Turn[] = [],
    steps = Math.ceil(VIEW_TURN_SECONDS * FPS);
  let pose = other(SCRIPT[0] as Pose);
  for (const item of SCRIPT.slice(1)) {
    if (typeof item === 'number') {
      for (let i = 0; i < item; i++) frames.push({ pose, width: 1 });
      continue;
    }
    const to = other(item),
      turn: Turn = { from: pose, to, start: frames.length - 1, lastOut: -1, firstIn: -1, end: 0 };
    for (let k = 1; k <= steps; k++) {
      // The game's curve: the outgoing view closes to edge-on, then the incoming opens.
      const w = viewWidths(1 - k / FPS / VIEW_TURN_SECONDS);
      if (w.front > 0) {
        turn.lastOut = frames.length;
        frames.push({ pose, width: w.front });
      } else {
        if (turn.firstIn < 0) turn.firstIn = frames.length;
        frames.push({ pose: to, width: w.side });
      }
    }
    turn.end = frames.length - 1;
    turns.push(turn);
    pose = to;
  }
  return { frames, turns };
}

type Scene = { width: number; height: number; frames: number; draw: (f: number) => void; info?: unknown };
type Options = { mode: string; ids: Id[]; zoom: number; turn: number };

function backdrop(ctx: CanvasRenderingContext2D, court: HTMLImageElement | undefined, zoom: number, ox: number, oy: number) {
  ctx.save();
  ctx.setTransform(zoom, 0, 0, zoom, -ox * zoom, -oy * zoom);
  if (court) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(court, 0, 0, STAGE.width, STAGE.height);
  } else {
    ctx.fillStyle = '#6b5a4a';
    ctx.fillRect(0, 0, STAGE.width, STAGE.height);
  }
  ctx.restore();
}

async function build(canvas: HTMLCanvasElement, o: Options): Promise<Scene> {
  const cast = await Promise.all(o.ids.map(load)),
    court = await optional(`/@fs/${__REPOSITORY__}/public/assets/arena-sunset-v2.png`),
    ctx = canvas.getContext('2d')!,
    z = o.zoom,
    floor = STAGE.floor,
    size = (w: number, h: number) => {
      canvas.width = Math.round(w * z);
      canvas.height = Math.round(h * z);
    };

  if (o.mode === 'overlay') return overlay(canvas, cast[0]);

  if (o.mode === 'floor') {
    const shipped = await optional(`/@fs/${__REPOSITORY__}/work/qa/matched/ref/shipped-00085.png`);
    size(STAGE.width, STAGE.height);
    return {
      width: canvas.width,
      height: canvas.height,
      frames: 1,
      draw: () => {
        backdrop(ctx, court, z, 0, 0);
        const slots = cast.length === 1 ? [300, 420, 540, 660, 800] : [205, 300, 395, 520, 615, 710],
          put = (c: Character, x: number, front: boolean, mirror: boolean, text: string) => {
            shadow(ctx, x, floor, z);
            drawView(ctx, c, front, x, floor, z, 1, mirror);
            label(ctx, text, x, floor + 14, z);
          };
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4 * z, 4 * z]);
        for (const y of [floor, floor - 218]) {
          ctx.beginPath();
          ctx.moveTo(0, y * z + 0.5);
          ctx.lineTo(canvas.width, y * z + 0.5);
          ctx.stroke();
        }
        ctx.restore();
        if (cast.length === 1) {
          const c = cast[0];
          if (shipped) {
            // The shipped side rig, cropped from a Play fighting capture at its own place.
            const [sx, sw] = c.id === 'doug' ? [150, 150] : [580, 150];
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(shipped, sx, 225, sw, 245, 60 * z, 225 * z, sw * z, 245 * z);
            ctx.imageSmoothingEnabled = true;
            ctx.strokeStyle = '#fff';
            ctx.strokeRect(60 * z, 225 * z, sw * z, 245 * z);
            label(ctx, 'CURRENT shipped side rig\n(crop of a Play capture,\nfighting stance)', 135, floor + 26, z);
          }
          put(c, slots[0], true, false, 'ready art\n(shipped, unchanged)');
          put(c, slots[1], false, false, 'NEW profile\nfacing right');
          put(c, slots[2], true, false, 'ready art');
          put(c, slots[3], false, true, 'NEW profile mirrored\n(facing left)');
          shadow(ctx, slots[4], floor, z);
          drawView(ctx, c, true, slots[4], floor, z, 1, false, 1);
          drawView(ctx, c, false, slots[4], floor, z, 1, false, 0.5);
          label(ctx, 'overlay on the root\n(review aid only)', slots[4], floor + 14, z);
        } else {
          const [doug, dan] = cast;
          put(doug, slots[0], true, false, 'Doug ready');
          put(doug, slots[1], false, false, 'Doug NEW profile');
          put(dan, slots[2], false, true, 'Dan NEW profile\n(mirrored)');
          put(dan, slots[3], true, false, 'Dan ready');
          put(doug, slots[4], false, true, 'Doug NEW profile\n(mirrored)');
          put(dan, slots[5], false, false, 'Dan NEW profile');
        }
        label(ctx, `${cast.map((c) => c.id).join(' + ')}: same floor line, equal standing height (218 px, the shipped Play scale)${z > 1 ? `, zoom ${z}x` : ''}`, STAGE.width / 2, 16, z, 10);
      },
    };
  }

  if (o.mode === 'rest' || o.mode === 'restalt') {
    // The cut rig at rest against the uncut drawing: side by side with an amplified
    // difference ('rest'), or alternating in place every 20 frames ('restalt').
    const c = cast[0],
      still = o.mode === 'rest',
      w = still ? 330 : 130,
      h = 250,
      probe = (which: number) => {
        const canvas = document.createElement('canvas');
        canvas.width = 130 * z;
        canvas.height = h * z;
        const p = canvas.getContext('2d', { willReadFrequently: true })!;
        if (which) c.reach?.draw(p, -1, 65, 235, z);
        else drawView(p, c, false, 65, 235, z);
        return p;
      },
      a = probe(0).getImageData(0, 0, 130 * z, h * z).data,
      b = probe(1).getImageData(0, 0, 130 * z, h * z).data,
      diff = new ImageData(130 * z, h * z);
    let sum = 0,
      over = 0,
      max = 0,
      count = 0;
    for (let i = 0; i < a.length; i += 4) {
      // compare as seen over a mid grey, so border alpha differences count
      let d = 0;
      for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs((a[i + k] * a[i + 3] + 128 * (255 - a[i + 3])) / 255 - (b[i + k] * b[i + 3] + 128 * (255 - b[i + 3])) / 255));
      if (a[i + 3] > 8 || b[i + 3] > 8) {
        count++;
        sum += d;
        if (d > 24) over++;
        max = Math.max(max, d);
      }
      diff.data.set([Math.min(255, d * 4), Math.min(255, d * 4), Math.min(255, d * 4), 255], i);
    }
    size(w, h);
    return {
      width: canvas.width,
      height: canvas.height,
      frames: still ? 1 : 160,
      info: { id: c.id, zoom: z, pixelsCompared: count, meanAbsDifference: sum / count, pixelsOver24: over, maxDifference: max },
      draw: (f) => {
        backdrop(ctx, court, z, 380, 215);
        const base = 235;
        if (still) {
          shadow(ctx, 55, base, z);
          drawView(ctx, c, false, 55, base, z);
          label(ctx, 'uncut drawing', 55, 12, z, 8);
          shadow(ctx, 160, base, z);
          c.reach?.draw(ctx, -1, 160, base, z);
          label(ctx, 'cut rig at rest\n(derived pieces)', 160, 12, z, 8);
          ctx.putImageData(diff, 205 * z, 0);
          label(ctx, 'difference x4', 270, 12, z, 8);
        } else {
          const rig = Math.floor(f / 20) % 2 === 1;
          shadow(ctx, 65, base, z);
          if (rig) c.reach?.draw(ctx, -1, 65, base, z);
          else drawView(ctx, c, false, 65, base, z);
          label(ctx, rig ? 'cut rig at rest' : 'uncut drawing', 65, 12, z, 8);
        }
      },
    };
  }

  // turn / sheet / reach share the stage framing
  const xs = cast.length === 1 ? [454] : [384, 524],
    crop = z === 1 ? { x: 0, y: 0, w: STAGE.width, h: STAGE.height } : { x: (xs[0] + xs[xs.length - 1]) / 2 - (cast.length === 1 ? 130 : 200), y: 215, w: cast.length === 1 ? 260 : 400, h: 260 },
    lines = cast.map((_, i) => timeline(i === 1)),
    scene = (target: CanvasRenderingContext2D, f: number, dx = 0, dy = 0) => {
      target.save();
      target.translate(dx, dy);
      target.beginPath();
      target.rect(0, 0, crop.w * z, crop.h * z);
      target.clip();
      backdrop(target, court, z, crop.x - dx / z, crop.y - dy / z);
      target.translate(-crop.x * z, -crop.y * z);
      cast.forEach((c, i) => {
        shadow(target, xs[i], floor, z);
        if (o.mode === 'reach' && c.reach) c.reach.draw(target, f, xs[i], floor, z);
        else {
          const frame = lines[i].frames[Math.min(f, lines[i].frames.length - 1)];
          drawView(target, c, frame.pose === 'F', xs[i], floor, z, frame.width, frame.pose === 'L');
        }
      });
      target.restore();
    };

  if (o.mode === 'sheet') {
    // Every frame of one turn, so the swap can be read frame by frame.
    const reach = o.turn < 0 ? cast[0].reach : undefined,
      turn = lines[0].turns[Math.max(0, o.turn)],
      list: number[] = [];
    if (reach) for (let f = 0; f < reach.frames; f += 4) list.push(f);
    else for (let f = turn.start; f <= turn.end + 1; f++) list.push(f);
    const cols = 8,
      rowsCount = Math.ceil(list.length / cols),
      tw = crop.w * z,
      th = crop.h * z;
    canvas.width = cols * tw;
    canvas.height = rowsCount * th;
    const mode = o.mode;
    return {
      width: canvas.width,
      height: canvas.height,
      frames: 1,
      draw: () => {
        ctx.fillStyle = '#111';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (reach) o.mode = 'reach';
        list.forEach((f, i) => {
          const dx = (i % cols) * tw,
            dy = Math.floor(i / cols) * th;
          scene(ctx, f, dx, dy);
          ctx.save();
          ctx.translate(dx, dy);
          const tag = reach ? `f${f}` : f === turn.lastOut ? `f${f} LAST of ${turn.from}` : f === turn.firstIn ? `f${f} FIRST of ${turn.to}` : `f${f}`;
          label(ctx, tag, crop.w / 2, 12, z, 9 / Math.min(z, 2));
          ctx.restore();
        });
        o.mode = mode;
      },
      info: { turn, list },
    };
  }

  size(crop.w, crop.h);
  const frames = o.mode === 'reach' ? (cast[0].reach?.frames ?? 1) : lines[0].frames.length;
  return {
    width: canvas.width,
    height: canvas.height,
    frames,
    draw: (f) => scene(ctx, f),
    info: { turns: lines[0].turns, swaps: o.mode === 'turn' ? swaps(cast, lines) : undefined },
  };
}

/** Pixel bounds (alpha >= 128) of each open view alone at game scale, either side of a swap. */
function swaps(cast: Character[], lines: ReturnType<typeof timeline>[]) {
  const probe = document.createElement('canvas');
  probe.width = 300;
  probe.height = 300;
  const ctx = probe.getContext('2d', { willReadFrequently: true })!,
    bounds = (c: Character, pose: Pose) => {
      ctx.clearRect(0, 0, 300, 300);
      drawView(ctx, c, pose === 'F', 150, 280, 1, 1, pose === 'L');
      const data = ctx.getImageData(0, 0, 300, 300).data;
      let l = 300,
        t = 300,
        r = -1,
        b = -1;
      for (let y = 0; y < 300; y++)
        for (let x = 0; x < 300; x++)
          if (data[(y * 300 + x) * 4 + 3] >= 128) {
            l = Math.min(l, x);
            r = Math.max(r, x);
            t = Math.min(t, y);
            b = Math.max(b, y);
          }
      return { left: l - 150, right: r - 150, top: t - 280, bottom: b - 280 };
    };
  return cast.map((c, i) => ({
    id: c.id,
    turns: lines[i].turns.map((turn) => {
      const a = bounds(c, turn.from),
        b = bounds(c, turn.to);
      return {
        ...turn,
        fromBounds: a,
        toBounds: b,
        jump: { top: b.top - a.top, bottom: b.bottom - a.bottom, left: b.left - a.left, right: b.right - a.right },
      };
    }),
  }));
}

/** Both drawings at equal standing height with the landmark rows, joints and roots. */
function overlay(canvas: HTMLCanvasElement, c: Character): Scene {
  const H = 1000,
    top = 60,
    ctx = canvas.getContext('2d')!;
  canvas.width = 1500;
  canvas.height = H + 130;
  const place = (view: View, x: number) => {
      const s = H / view.data.heightPx,
        [, t] = view.data.solidAlphaBboxLtrb;
      return { s, x0: x - view.data.rootPx[0] * s, y0: top - t * s, to: (p: [number, number]) => [x - view.data.rootPx[0] * s + p[0] * s, top - t * s + p[1] * s] as const };
    },
    bones: [string, string][] = [
      ['neck', 'shoulderL'], ['neck', 'shoulderR'], ['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'],
      ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['ankleL', 'toeL'], ['hipR', 'kneeR'], ['kneeR', 'ankleR'], ['ankleR', 'toeR'], ['hipL', 'hipR'],
      ['neck', 'shoulderNear'], ['shoulderNear', 'elbowNear'], ['elbowNear', 'wristNear'], ['wristNear', 'handTipNear'], ['wristFar', 'handTipFar'],
      ['hip', 'kneeNear'], ['kneeNear', 'ankleNear'], ['ankleNear', 'toeNear'], ['ankleNear', 'heelNear'],
      ['hip', 'kneeFar'], ['kneeFar', 'ankleFar'], ['ankleFar', 'toeFar'], ['ankleFar', 'heelFar'], ['neck', 'hip'],
    ];
  return {
    width: canvas.width,
    height: canvas.height,
    frames: 1,
    draw: () => {
      ctx.fillStyle = '#5a6e8c';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const views: [View, number, 'ready' | 'profile'][] = [
        [c.ready, 330, 'ready'],
        [c.profile, 1010, 'profile'],
      ];
      for (const [view, x, key] of views) {
        const p = place(view, x);
        ctx.drawImage(view.image, p.x0, p.y0, view.data.sizePx[0] * p.s, view.data.sizePx[1] * p.s);
        ctx.lineWidth = 1;
        for (const row of Object.values(c.marks.rows)) {
          const y = top + row[key] * H;
          ctx.strokeStyle = key === 'ready' ? '#ffe14a' : '#5cf2ff';
          ctx.beginPath();
          ctx.moveTo(x - 300, y);
          ctx.lineTo(x + 300, y);
          ctx.stroke();
        }
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#ff2fd0';
        for (const [a, b] of bones) {
          const ja = view.data.joints[a],
            jb = view.data.joints[b];
          if (!ja || !jb) continue;
          ctx.beginPath();
          ctx.moveTo(...p.to(ja.px));
          ctx.lineTo(...p.to(jb.px));
          ctx.stroke();
        }
        for (const [name, joint] of Object.entries(view.data.joints)) {
          const [jx, jy] = p.to(joint.px);
          ctx.fillStyle = '#fff';
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(jx, jy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.font = '11px system-ui';
          ctx.fillStyle = '#fff';
          ctx.strokeStyle = 'rgba(0,0,0,0.8)';
          ctx.lineWidth = 3;
          ctx.strokeText(name, jx + 8, jy + 4);
          ctx.fillText(name, jx + 8, jy + 4);
        }
        // root
        const [rx, ry] = p.to(view.data.rootPx);
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(rx - 16, ry);
        ctx.lineTo(rx + 16, ry);
        ctx.moveTo(rx, ry - 16);
        ctx.lineTo(rx, ry + 16);
        ctx.stroke();
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(rx, top);
        ctx.lineTo(rx, ry);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#fff';
        ctx.font = '600 15px system-ui';
        ctx.textAlign = 'center';
        ctx.fillText(key === 'ready' ? `${c.id}: ready art (shipped, unchanged)` : `${c.id}: NEW profile (candidate)`, x, 28);
        ctx.fillText('root', rx, ry + 34);
        ctx.textAlign = 'left';
      }
      // row table between the views
      ctx.font = '12px system-ui';
      for (const row of Object.values(c.marks.rows)) {
        const ya = top + row.ready * H,
          yb = top + row.profile * H;
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(630, ya);
        ctx.lineTo(710, yb);
        ctx.stroke();
        const far = Math.abs(row.diffPercentOfHeight) > 3;
        ctx.fillStyle = far ? '#ff6b5e' : '#fff';
        ctx.fillText(`${row.label}: ${(row.ready * 100).toFixed(1)}% vs ${(row.profile * 100).toFixed(1)}%  (${row.diffPercentOfHeight > 0 ? '+' : ''}${row.diffPercentOfHeight.toFixed(1)}% H, ${row.diffGamePx.toFixed(1)} px at game scale)`, 1215, yb + 4, 280);
      }
      ctx.fillStyle = '#fff';
      ctx.fillText('yellow: ready rows   cyan: profile rows   magenta: marked joints (estimates)   red cross: root (centre of support on the floor)   red text: beyond 3% of height', 20, H + 110);
    },
  };
}

declare global {
  interface Window {
    __matched?: { ready: boolean; scene?: Scene; error?: string; setup: (o: Partial<Options> & { c?: string }) => Promise<{ width: number; height: number; frames: number; info?: unknown }>; draw: (f: number) => string };
  }
}

const canvas = document.getElementById('stage') as HTMLCanvasElement,
  query = new URLSearchParams(location.search),
  ids = (c: string | null | undefined): Id[] => (c === 'both' ? ['doug', 'dan'] : c === 'dan' ? ['dan'] : ['doug']);
let current: Scene | undefined;
window.__matched = {
  ready: false,
  setup: async (o) => {
    current = await build(canvas, { mode: o.mode ?? 'floor', ids: o.ids ?? ids(o.c), zoom: o.zoom ?? 1, turn: o.turn ?? 0 });
    current.draw(0);
    return { width: current.width, height: current.height, frames: current.frames, info: current.info };
  },
  draw: (f) => {
    current?.draw(f);
    return canvas.toDataURL('image/png');
  },
};
document.getElementById('nav')!.innerHTML = ['floor', 'turn', 'overlay', 'sheet', 'reach', 'rest', 'restalt']
  .flatMap((mode) => ['doug', 'dan', 'both'].map((c) => `<a href="?mode=${mode}&c=${c}&zoom=${mode === 'overlay' ? 1 : 3}">${mode} ${c}</a>`))
  .join('');
window.__matched
  .setup({ mode: query.get('mode') ?? 'floor', c: query.get('c') ?? undefined, zoom: Number(query.get('zoom') ?? 1), turn: Number(query.get('turn') ?? 0) })
  .then((scene) => {
    window.__matched!.ready = true;
    if (scene.frames > 1 && !query.has('f')) {
      // Live preview at the display rate; captures step frames deterministically instead.
      const start = performance.now(),
        tick = () => {
          current?.draw(Math.floor(((performance.now() - start) / 1000) * FPS) % scene.frames);
          requestAnimationFrame(tick);
        };
      tick();
    } else current?.draw(Number(query.get('f') ?? 0));
  })
  .catch((error: Error) => {
    window.__matched!.error = error.message;
    window.__matched!.ready = true;
    document.body.append(error.message);
  });
