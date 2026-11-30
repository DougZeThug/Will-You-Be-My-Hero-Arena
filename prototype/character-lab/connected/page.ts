// The owner's test: a connected reach and recovery, two constructions on the SAME frames and
// the SAME camera, at the original camera angle and about 20 degrees around him.
//   BASELINE  the previous best exactly as delivered: the three-quarter volume + the reach
//             corrective (volume/, driven the way compare.ts drives its right-hand panel).
//             Its corrective on/off frames are mapped onto the same reach keys of this timeline.
//   NEW       ONE connected, skinned body generated from the skeleton (connected/).
// Frames: shot/reach.ts buildReach(proportions). Camera: core/camera.ts project().
//   connected.html                    the comparison
//   connected.html?mode=turntable     the bind pose every 30 degrees (dressed, then skin only)
// window.__CON__ = { ready, frames, seek(i), setCamYaw(rad), zoom(on), ... } for capture.
import { makeCamera, project, viewAngle, type Camera } from '../core/camera';
import { sanitizeProportions } from '../core/proportions';
import type { Frame } from '../core/types';
import { REACH_BEATS, buildReach } from '../shot/reach';
import { SHOT_CAMERA, buildShot } from '../shot/shot';
import { cheatFrame, type CheatSettings } from '../volume/cheat';
import type { RenderItem } from '../volume/renderer';
import { loadVolumeRig } from '../volume/rig';
import { VolumeStage, createVolumeView, type VolumeView } from '../volume/view';
import { CONNECTED_RENDER, ConnectedView, type Placement } from './renderer';
import { loadConnectedRig, type PoseFrame } from './rig';

const BACKGROUND = '#cfc6b4',
  GAME = { width: 964, height: 542, scale: 230 / 1.73, ground: 64 },
  INSPECT = { width: 964, height: 760, scale: 600 / 1.73, ground: 70 },
  DEG = 180 / Math.PI,
  /** buildShot frame of the reach's first key (T.reach) and the reach timeline's frame for it. */
  SHOT_REACH = 76;

interface Api {
  ready: boolean;
  error?: string;
  frames: number;
  beats: typeof REACH_BEATS;
  seek(i: number): Record<string, unknown>;
  setCamYaw(rad: number): void;
  zoom(on: boolean): void;
  [key: string]: unknown;
}
const api: Api = { ready: false, frames: 0, beats: REACH_BEATS, seek: () => ({}), setCamYaw: () => undefined, zoom: () => undefined };
(window as unknown as { __CON__: Api }).__CON__ = api;

interface VolumeEntry {
  name: string;
  view: VolumeView;
  angle: number;
  whole: boolean;
  label: string;
}
const apart = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

async function main(): Promise<void> {
  const query = new URLSearchParams(location.search),
    id = 'doug',
    proportions = sanitizeProportions(await (await fetch(`./rigs/${id}/volume/proportions.json`)).json()),
    frames = buildReach(proportions),
    shot = buildShot(proportions),
    extendFrom = REACH_BEATS.find((b) => b.name === 'extend')!.from,
    camera: Camera = makeCamera(SHOT_CAMERA.camYaw, SHOT_CAMERA.pitch),
    canvasA = document.getElementById('stageA') as HTMLCanvasElement,
    canvasB = document.getElementById('stageB') as HTMLCanvasElement,
    glCanvasA = document.createElement('canvas'),
    glCanvasB = document.createElement('canvas'),
    glA = glCanvasA.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, depth: false }) as WebGLRenderingContext,
    glB = glCanvasB.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, depth: false }) as WebGL2RenderingContext,
    character = (await (await fetch(`./characters/${id}.json`)).json()) as { corrections?: { reach?: { frame: number; cheat: CheatSettings; switch?: { on: number; off: number; ramp: number } } } };
  api.frames = frames.length;

  // ---- NEW: the connected body.
  const connected = new ConnectedView(glB, await loadConnectedRig(`./rigs/${id}/connected`), proportions);
  await connected.loadHeads(`./rigs/${id}`, shot[0]);
  if (query.get('ink') === '0') CONNECTED_RENDER.ink = false;
  if (query.get('flat') === '1') CONNECTED_RENDER.flat = true;
  if (query.get('ss')) CONNECTED_RENDER.supersample = Number(query.get('ss'));

  let layout = GAME,
    now = 0;
  const place = (centre: { x: number; z: number }, x = 0.5): Placement => {
    // Fixed per camera (never per frame): the stance centre of the first frame sits at mid-stage.
    const q = project({ x: centre.x, y: 0, z: centre.z }, camera);
    return { x: layout.width * x - q.x * layout.scale, y: layout.height - layout.ground + q.y * layout.scale, scale: layout.scale };
  };
  const stance = (frame: PoseFrame) => ({ x: (frame.joints.ankleL.x + frame.joints.ankleR.x) / 2, z: (frame.joints.ankleL.z + frame.joints.ankleR.z) / 2 });
  function backdrop(g: CanvasRenderingContext2D, frame: PoseFrame, at: Placement, width: number, height: number, left = 0): void {
    g.fillStyle = BACKGROUND;
    g.fillRect(left, 0, width, height);
    const c = stance(frame),
      mid = project({ x: c.x, y: 0, z: c.z }, camera),
      spread = Math.hypot(frame.joints.ankleL.x - frame.joints.ankleR.x, frame.joints.ankleL.z - frame.joints.ankleR.z),
      y = at.y - mid.y * at.scale;
    g.fillStyle = 'rgba(40,30,20,0.16)';
    g.fillRect(left, y, width, 1);
    g.save();
    g.translate(at.x + mid.x * at.scale, y);
    g.scale((0.24 + spread * 0.5) * at.scale, 0.055 * at.scale);
    const shade = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, 'rgba(30,20,10,0.28)');
    shade.addColorStop(1, 'rgba(30,20,10,0)');
    g.fillStyle = shade;
    g.beginPath();
    g.arc(0, 0, 1, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  function caption(g: CanvasRenderingContext2D, title: string, detail: string): void {
    g.fillStyle = '#111';
    g.font = 'bold 14px system-ui';
    g.fillText(title, 10, 20);
    g.font = '12px system-ui';
    g.fillText(detail, 10, 37);
  }
  function drawConnected(frame: PoseFrame, at: Placement, width: number, height: number): void {
    if (glCanvasB.width !== width || glCanvasB.height !== height) {
      glCanvasB.width = width;
      glCanvasB.height = height;
    }
    glB.bindFramebuffer(glB.FRAMEBUFFER, null);
    glB.viewport(0, 0, width, height);
    glB.clearColor(0, 0, 0, 0);
    glB.clear(glB.COLOR_BUFFER_BIT);
    connected.draw(frame, camera, at, width, height);
  }

  // ---- Turntable: the bind pose from every side.
  if (query.get('mode') === 'turntable') {
    const sheet = document.getElementById('sheet') as HTMLCanvasElement,
      bind = connected.solver.bindFrame(),
      n = query.get('n'),
      frame: PoseFrame = n === null ? bind : frames[Number(n)],
      cell = { width: 250, height: 500, scale: Number(query.get('s') ?? 250) },
      angles = Array.from({ length: 12 }, (_, k) => k * 30),
      rows = ['dressed', 'skin'] as const;
    document.getElementById('stages')!.style.display = 'none';
    document.getElementById('controls')!.style.display = 'none';
    sheet.style.display = 'block';
    sheet.width = cell.width * angles.length;
    sheet.height = cell.height * rows.length;
    layout = { ...GAME, width: cell.width, height: cell.height, scale: cell.scale, ground: 34 };
    const g = sheet.getContext('2d')!;
    rows.forEach((show, r) =>
      angles.forEach((deg, k) => {
        camera.yaw = (deg + 45) / DEG; // column 0 = the three-quarter view of the drawing (bind faces yaw 0)
        CONNECTED_RENDER.show = show;
        const at = place(stance(frame));
        drawConnected(frame, at, cell.width, cell.height);
        g.save();
        g.translate(k * cell.width, r * cell.height);
        backdrop(g, frame, at, cell.width, cell.height);
        g.drawImage(glCanvasB, 0, 0);
        g.fillStyle = '#111';
        g.font = '12px system-ui';
        g.fillText(`${show === 'skin' ? 'skin only' : 'dressed'}  +${deg} deg`, 8, 16);
        g.restore();
      }),
    );
    CONNECTED_RENDER.show = 'dressed';
    api.ready = true;
    return;
  }

  // ---- BASELINE: the previous best, as delivered (see compare.ts, right-hand panel).
  const stage = new VolumeStage(glA),
    reference = shot[0],
    load = async (name: string, whole: boolean, label: string, ref: Frame = reference): Promise<VolumeEntry> => {
      const rig = await loadVolumeRig(`./rigs/${id}/${name}`);
      return { name, view: createVolumeView(stage, rig, ref), angle: rig.data.view.angleDeg, whole, label };
    },
    reachSpec = character.corrections!.reach!,
    baselineCamera = makeCamera(SHOT_CAMERA.camYaw, SHOT_CAMERA.pitch),
    volumes = [await load('volume', true, 'three-quarter drawing'), await load('volumeBack', true, 'back drawing'), await load('volumeSideHead', false, 'profile drawing')],
    reach = await load('corrections/reach', false, 'reach corrective', cheatFrame(shot[reachSpec.frame], baselineCamera, reachSpec.cheat, 1)),
    // The corrective's switch frames are buildShot frames; the reach keys sit at the same
    // spacing after `extend` as they do after buildShot's frame 76.
    shift = extendFrom - SHOT_REACH,
    reachSwitch = { on: (reachSpec.switch?.on ?? 80) + shift, off: (reachSpec.switch?.off ?? 102) + shift, ramp: reachSpec.switch?.ramp ?? 3 },
    reachAmount = (i: number): number | null => (i < reachSwitch.on || i > reachSwitch.off ? null : Math.min(1, (i - reachSwitch.on) / reachSwitch.ramp, (reachSwitch.off - i) / reachSwitch.ramp));
  api.reachSwitch = reachSwitch;
  function baseline(frame: Frame, i: number) {
    const mid = Math.atan2(Math.sin(frame.yaw.pelvis) + Math.sin(frame.yaw.chest), Math.cos(frame.yaw.pelvis) + Math.cos(frame.yaw.chest)),
      bodyAngle = viewAngle(mid, camera.yaw) * DEG,
      headAngle = viewAngle(frame.yaw.head, camera.yaw) * DEG,
      nearest = (from: VolumeEntry[], to: number) => from.reduce((best, v) => (apart(v.angle, to) < apart(best.angle, to) ? v : best)),
      body = nearest(volumes.filter((v) => v.whole), bodyAngle),
      head = nearest(volumes, headAngle),
      amount = reachAmount(i),
      hide = amount !== null ? [`arm${reachSpec.cheat.side}`] : undefined,
      items: RenderItem[] = head === body ? [{ layers: body.view.layers, world: body.view.pose(frame), subset: 'all', hide }] : [{ layers: body.view.layers, world: body.view.pose(frame), subset: 'body', hide }, { layers: head.view.layers, world: head.view.pose(frame), subset: 'head' }];
    if (amount !== null) items.push({ layers: reach.view.layers, world: reach.view.pose(cheatFrame(frame, camera, reachSpec.cheat, amount)), subset: 'all' });
    return { items, detail: (head === body ? `${body.label} on one volume` : `body: ${body.label} | head: ${head.label}`) + (amount !== null ? ' | arm: REACH CORRECTIVE' : ''), amount };
  }

  function resize(): void {
    for (const c of [canvasA, canvasB, glCanvasA]) {
      c.width = layout.width;
      c.height = layout.height;
    }
  }
  const screen = (p: { x: number; y: number; z: number }, at: Placement) => {
    const q = project(p, camera);
    return [+(at.x + q.x * at.scale).toFixed(2), +(at.y - q.y * at.scale).toFixed(2)];
  };
  function draw(i: number): Record<string, unknown> {
    now = Math.max(0, Math.min(frames.length - 1, Math.round(i)));
    const frame = frames[now],
      at = place(stance(frames[0]), layout === GAME ? 0.42 : 0.4),
      beat = `${frame.phase} | frame ${now} | ${(now / 60).toFixed(2)} s | camera ${(camera.yaw * DEG).toFixed(0)} deg`;
    glA.bindFramebuffer(glA.FRAMEBUFFER, null);
    glA.viewport(0, 0, layout.width, layout.height);
    glA.clearColor(0, 0, 0, 0);
    glA.clear(glA.COLOR_BUFFER_BIT);
    const left = baseline(frame, now);
    stage.render(left.items, camera, at, layout.width, layout.height);
    const gA = canvasA.getContext('2d')!;
    backdrop(gA, frame, at, layout.width, layout.height);
    gA.drawImage(glCanvasA, 0, 0);
    caption(gA, 'BASELINE: volume + reach corrective (previous best, as delivered)', `${left.detail} | ${beat}`);
    drawConnected(frame, at, layout.width, layout.height);
    const gB = canvasB.getContext('2d')!;
    backdrop(gB, frame, at, layout.width, layout.height);
    gB.drawImage(glCanvasB, 0, 0);
    caption(gB, 'NEW: one connected skinned body', `generated body + shirt/shorts shells | head: ${connected.lastHead} | ${beat}`);
    (document.getElementById('info') as HTMLElement).textContent = `frame ${now}/${frames.length - 1}  ${frame.phase}  ${(now / 60).toFixed(2)} s  camera ${(camera.yaw * DEG).toFixed(0)} deg`;
    (document.getElementById('scrub') as HTMLInputElement).value = String(now);
    // Planted-foot log: the frame's joints, and the same points carried by the foot BONE of the mesh.
    const m = connected.solver.solve(frame),
      bind = connected.rig.bind,
      feet = Object.fromEntries((['heelL', 'toeL', 'heelR', 'toeR'] as const).map((name) => [name, { joint: screen(frame.joints[name], at), mesh: screen(connected.bonePoint(`${name.startsWith('toe') ? 'toe' : 'foot'}${name.slice(-1)}`, bind[name], m), at) }]));
    return { frame: now, phase: frame.phase, corrective: left.amount, head: connected.lastHead, feet };
  }

  // ---- Controls.
  const scrub = document.getElementById('scrub') as HTMLInputElement,
    playButton = document.getElementById('play')!,
    slowButton = document.getElementById('slow')!,
    zoomButton = document.getElementById('zoom')!,
    yawInput = document.getElementById('yaw') as HTMLInputElement;
  let playing = false,
    speed = 1,
    clock = 0,
    last = 0;
  scrub.max = String(frames.length - 1);
  const tick = (time: number) => {
    if (!playing) return;
    clock += ((time - last) / 1000) * 60 * speed;
    last = time;
    if (clock >= frames.length) clock -= frames.length;
    draw(Math.floor(clock));
    requestAnimationFrame(tick);
  };
  const pause = () => {
    playing = false;
    playButton.textContent = 'Play';
  };
  playButton.onclick = () => {
    playing = !playing;
    playButton.textContent = playing ? 'Pause' : 'Play';
    if (playing) {
      clock = now;
      last = performance.now();
      requestAnimationFrame(tick);
    }
  };
  document.getElementById('back')!.onclick = () => {
    pause();
    draw(now - 1);
  };
  document.getElementById('forward')!.onclick = () => {
    pause();
    draw(now + 1);
  };
  slowButton.onclick = () => {
    speed = speed === 1 ? 0.25 : 1;
    slowButton.classList.toggle('on', speed !== 1);
  };
  const zoom = (on: boolean) => {
    layout = on ? INSPECT : GAME;
    zoomButton.classList.toggle('on', on);
    resize();
    draw(now);
  };
  const setCamYaw = (rad: number) => {
    camera.yaw = rad;
    yawInput.value = String(Math.round(rad * DEG));
    document.getElementById('yawValue')!.textContent = `${Math.round(rad * DEG)} deg`;
    draw(now);
  };
  zoomButton.onclick = () => zoom(layout === GAME);
  scrub.oninput = () => {
    pause();
    draw(Number(scrub.value));
  };
  yawInput.oninput = () => setCamYaw(Number(yawInput.value) / DEG);
  document.getElementById('yaw0')!.onclick = () => setCamYaw(0);
  document.getElementById('yaw20')!.onclick = () => setCamYaw(20 / DEG);
  api.seek = (i) => draw(i);
  api.zoom = zoom;
  api.setCamYaw = setCamYaw;
  api.option = (name: string, value: unknown) => {
    (CONNECTED_RENDER as Record<string, unknown>)[name] = value;
    draw(now);
  };
  api.lengths = () =>
    // Bone lengths over the whole take (m): min and max of each; they must not differ.
    Object.fromEntries(
      ([['upperArmR', 'shoulderR', 'elbowR'], ['forearmR', 'elbowR', 'wristR'], ['upperArmL', 'shoulderL', 'elbowL'], ['forearmL', 'elbowL', 'wristL'], ['thighR', 'hipR', 'kneeR'], ['shinR', 'kneeR', 'ankleR'], ['thighL', 'hipL', 'kneeL'], ['shinL', 'kneeL', 'ankleL']] as const).map(([name, a, b]) => {
        const all = frames.map((f) => Math.hypot(f.joints[a].x - f.joints[b].x, f.joints[a].y - f.joints[b].y, f.joints[a].z - f.joints[b].z));
        return [name, [+Math.min(...all).toFixed(4), +Math.max(...all).toFixed(4)]];
      }),
    );
  resize();
  if (query.get('cam')) camera.yaw = Number(query.get('cam')) / DEG;
  draw(Number(query.get('n') ?? 0));
  if (query.get('zoom') === '1') zoom(true);
  api.ready = true;
}

main().catch((error: unknown) => {
  api.error = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
  document.getElementById('log')!.textContent = api.error;
});
