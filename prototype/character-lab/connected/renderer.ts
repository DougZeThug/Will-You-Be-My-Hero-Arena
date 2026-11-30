// Connected body, run time half 2: WebGL 2, no libraries.
//   pass 1  body, shirt, shorts and the head volume into ONE depth buffer (no draw-order
//           list, no masks), writing colour and (depth, material id) together
//   pass 2  composite: one ink line wherever depth breaks (carried by the nearer surface
//           only, so a contour can never be drawn twice) or the material changes on a
//           continuous surface (carried by the higher id only), then the sticker border
//   pass 3  supersample resolve to the canvas (premultiplied alpha)
// The only projection is core/camera.ts project(); it is linear, so it is applied here as
// the matrix read off project() itself.
import { project, viewAngle, type Camera } from '../core/camera';
import type { Proportions, Vec3 } from '../core/types';
import { createSolver, loadVolumeRig, skinPart, type PoseFrame as VolumePose, type VolumeRig } from '../volume/rig';
import { createConnectedSolver, skinConnected, type ConnectedRig, type PoseFrame } from './rig';

const MESH_VS = `#version 300 es
in vec3 position; // canvas px x, y (down); depth in metres (+ = nearer)
in vec3 normal;   // view space: x right, y up, z toward the viewer
in vec3 bindPos;
in vec3 bindNrm;
in float mat;
in vec2 uv;
uniform vec2 canvas;
out vec3 vN;
out vec3 vBP;
out vec3 vBN;
out vec2 vUv;
flat out float vMat;
out float vDepth;
void main() {
  vN = normal; vBP = bindPos; vBN = bindNrm; vMat = mat; vUv = uv; vDepth = position.z;
  gl_Position = vec4(position.x / canvas.x * 2.0 - 1.0, 1.0 - position.y / canvas.y * 2.0, -position.z * 0.25, 1.0);
}`;
const MESH_FS = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vBP; in vec3 vBN; in vec2 vUv; flat in float vMat; in float vDepth;
uniform vec3 light[8];
uniform vec3 shade[8];
uniform sampler2D leopard;
uniform sampler2D decal;
uniform sampler2D atlas;
uniform float headId;      // > 0: this is the head volume (drawn art), id = headId
uniform vec4 headPlane;    // the head volume is kept above this plane of ITS bind space
uniform vec3 sun;
uniform float sockTop, soleTop, inside;
uniform vec3 watchO, watchD; uniform vec3 watchR; // from, to, side
uniform vec4 tee;          // halfTop, halfBottom, front, top
uniform float teeBottom;
uniform vec4 decalRect;    // centre z, centre y, width, height
uniform vec2 leopardScale; // tiles per metre
uniform float flat_;       // 1 = no pattern/print (structure view)
layout(location = 0) out vec4 colour;
layout(location = 1) out vec4 info;
void main() {
  float d = clamp(vDepth * 0.125 + 0.5, 0.0, 1.0) * 65535.0;
  float hi = floor(d / 256.0);
  if (headId > 0.5) {
    if (dot(vBP, headPlane.xyz) < headPlane.w) discard;
    colour = vec4(texture(atlas, vUv).rgb, 1.0);
    info = vec4(hi / 255.0, (d - hi * 256.0) / 255.0, headId / 255.0, 1.0);
    return;
  }
  int m = int(vMat + 0.5);
  float lit = smoothstep(-0.04, 0.04, dot(normalize(vN), sun));
  int tone = 0; float id = 1.0; float dim = 1.0; bool pattern = false; vec4 print = vec4(0.0);
  if (m == 1) {
    if (vBP.y < sockTop) { tone = 1; id = 3.0; }
    else {
      float t = dot(vBP - watchO, watchD);
      if (vBP.z * watchR.z > 0.0 && t > watchR.x && t < watchR.y && length(cross(vBP - watchO, watchD)) < 0.08) { tone = 7; id = 6.0; }
    }
  } else if (m == 4) {
    if (vBP.y < soleTop) { tone = 3; id = 5.0; } else { tone = 2; id = 4.0; }
  } else if (m == 10 || m == 12) {
    float k = clamp((vBP.y - teeBottom) / (tee.w - teeBottom), 0.0, 1.0);
    if (m == 10 && vBN.x > tee.z && vBP.x > 0.0 && abs(vBP.z) < mix(tee.y, tee.x, k)) {
      tone = 5; id = 11.0;
      vec2 q = vec2(0.5 - (vBP.z - decalRect.x) / decalRect.z, 0.5 + (decalRect.y - vBP.y) / decalRect.w);
      if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) print = texture(decal, q);
    } else { tone = 4; id = 10.0; pattern = true; }
    if (m == 12) { dim = inside; id = 12.0; }
  } else if (m == 20) { tone = 6; id = 20.0; }
  else { tone = 6; id = 21.0; dim = inside; }
  vec3 c = mix(shade[tone], light[tone], lit);
  if (pattern && flat_ < 0.5) {
    vec3 w = abs(normalize(vBN)); w = w * w * w * w; w /= (w.x + w.y + w.z);
    vec3 t = texture(leopard, vBP.zy * leopardScale).rgb * w.x + texture(leopard, vBP.xy * leopardScale).rgb * w.z + texture(leopard, vBP.xz * leopardScale).rgb * w.y;
    c = t * mix(0.8, 1.0, lit);
  }
  if (flat_ < 0.5) c = mix(c, print.rgb * mix(0.86, 1.0, lit), print.a);
  colour = vec4(c * dim, 1.0);
  info = vec4(hi / 255.0, (d - hi * 256.0) / 255.0, id / 255.0, 1.0);
}`;
const QUAD_VS = `#version 300 es
in vec2 position;
out vec2 vUv;
void main() { vUv = position * 0.5 + 0.5; gl_Position = vec4(position, 0.0, 1.0); }`;
const COMPOSITE_FS = `#version 300 es
precision highp float;
uniform sampler2D colour;
uniform sampler2D info;
uniform vec2 texel;
uniform float inkRadius, borderRadius, stepSame, stepOther, inkOn;
uniform vec3 inkColour, borderColour;
in vec2 vUv;
out vec4 result;
float depthOf(vec4 i) { return (i.r * 255.0 * 256.0 + i.g * 255.0) / 65535.0 * 8.0 - 4.0; }
void main() {
  vec4 here = texture(info, vUv);
  if (here.a > 0.5) {
    float d0 = depthOf(here);
    float ink = 0.0;
    for (int k = 0; k < 12; k++) {
      float a = 6.2831853 * (float(k) + 0.5) / 12.0;
      vec2 dir = vec2(cos(a), sin(a)) * texel;
      for (int ring = 1; ring <= 2; ring++) {
        vec2 offset = dir * inkRadius * float(ring) * 0.5;
        vec4 there = texture(info, vUv + offset);
        if (there.a < 0.5) { ink = 1.0; continue; }
        vec4 back = texture(info, vUv - offset);
        // A surface that is simply turning away is not an edge: allow for its slope (read
        // from the opposite side), up to a wall seen almost edge-on.
        float slope = back.a > 0.5 ? clamp(depthOf(back) - d0, 0.0, 0.08) : 0.0;
        bool other = abs(there.b - here.b) > 0.002;
        float gap = d0 - depthOf(there);
        if (gap > (other ? stepOther : stepSame) + 1.5 * slope) ink = 1.0;
        // A material change on one continuous surface: the higher id draws the line.
        // (not where the body's neck enters the drawn head: skin meets skin there)
        else if (other && ring == 1 && here.b > there.b && here.b < 0.15 && abs(gap) <= stepOther + 1.5 * slope) ink = 1.0;
      }
    }
    result = vec4(mix(texture(colour, vUv).rgb, inkColour, ink * inkOn), 1.0);
    return;
  }
  float reach = 0.0;
  for (int k = 0; k < 16; k++) {
    float a = 6.2831853 * float(k) / 16.0;
    vec2 dir = vec2(cos(a), sin(a)) * texel * borderRadius;
    reach = max(reach, max(texture(info, vUv + dir).a, max(texture(info, vUv + dir * 0.66).a, texture(info, vUv + dir * 0.33).a)));
  }
  result = reach > 0.5 ? vec4(borderColour, 1.0) : vec4(0.0);
}`;
const RESOLVE_FS = `#version 300 es
precision mediump float;
uniform sampler2D source;
in vec2 vUv;
out vec4 result;
void main() { result = texture(source, vUv); }`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string, attributes: string[]): WebGLProgram {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
    gl.attachShader(program, shader);
  }
  attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
  return program;
}

export interface Placement {
  x: number;
  y: number;
  scale: number;
}
export const CONNECTED_RENDER = {
  supersample: 2,
  stepSame: 0.03,
  stepOther: 0.012,
  ink: true,
  border: true,
  /** View-space light (x right, y up, z toward the viewer): fixed to the picture, like a printed shade. */
  sun: [-0.42, 0.55, 0.72] as [number, number, number],
  /** 'dressed' = everything; 'skin' = the body alone, covered triangles included. */
  show: 'dressed' as 'dressed' | 'skin',
  flat: false,
};
const TONES = ['skin', 'sock', 'shoe', 'sole', 'tee', 'tee', 'shorts', 'watch'];

interface HeadVolume {
  name: string;
  rig: VolumeRig;
  angle: number;
  solver: ReturnType<typeof createSolver>;
  world: Float32Array;
  projected: Float32Array;
  vao: WebGLVertexArrayObject;
  position: WebGLBuffer;
  atlas: WebGLTexture;
  count: number;
  plane: number[];
}
const apart = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

export class ConnectedView {
  readonly gl: WebGL2RenderingContext;
  readonly rig: ConnectedRig;
  readonly solver: ReturnType<typeof createConnectedSolver>;
  private readonly mesh: WebGLProgram;
  private readonly composite: WebGLProgram;
  private readonly resolve: WebGLProgram;
  private readonly quad: WebGLVertexArrayObject;
  private readonly parts: { vao: WebGLVertexArrayObject; position: WebGLBuffer; normal: WebGLBuffer; world: Float32Array; worldN: Float32Array; projected: Float32Array; viewN: Float32Array }[];
  private readonly leopard: WebGLTexture;
  private readonly decal: WebGLTexture;
  private heads: HeadVolume[] = [];
  private targets: { framebuffer: WebGLFramebuffer; colour: WebGLTexture; info: WebGLTexture; depth: WebGLRenderbuffer; out: WebGLFramebuffer; outTexture: WebGLTexture; size: [number, number] } | null = null;
  /** Which head drawing the last draw used. */
  lastHead = '';

  constructor(gl: WebGL2RenderingContext, rig: ConnectedRig, P: Proportions) {
    this.gl = gl;
    this.rig = rig;
    this.solver = createConnectedSolver(rig, P);
    this.mesh = compile(gl, MESH_VS, MESH_FS, ['position', 'normal', 'bindPos', 'bindNrm', 'mat', 'uv']);
    this.composite = compile(gl, QUAD_VS, COMPOSITE_FS, ['position']);
    this.resolve = compile(gl, QUAD_VS, RESOLVE_FS, ['position']);
    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const fixed = (location: number, data: Float32Array, size: number) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    };
    this.parts = rig.parts.map((part) => {
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const position = gl.createBuffer()!,
        normal = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, position);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, normal);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      fixed(2, part.bindPositions, 3);
      fixed(3, part.bindNormals, 3);
      fixed(4, Float32Array.from(part.material), 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.index, gl.STATIC_DRAW);
      const n = part.vertexCount * 3;
      return { vao, position, normal, world: new Float32Array(n), worldN: new Float32Array(n), projected: new Float32Array(n), viewN: new Float32Array(n) };
    });
    gl.bindVertexArray(null);
    this.leopard = this.texture(rig.leopard, gl.REPEAT);
    this.decal = this.texture(rig.decal, gl.CLAMP_TO_EDGE);
  }

  private texture(image: HTMLImageElement, wrap: number): WebGLTexture {
    const gl = this.gl,
      t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  }

  /**
   * The head stays its own piece so it can lead: the existing inflated head volumes built
   * from the owner's drawings. Only the HEAD is used: triangles weighted to the head bone
   * above `headShare`, cut per pixel by a plane through the head joint (`keepAbove` metres up,
   * tipped by `slant` so the chin and beard stay and the nape is cut higher). The drawn neck
   * and collar are left out, because the neck and the collar belong to the body here. The
   * source volumes are not modified: this is a derived selection at draw time.
   */
  async loadHeads(base: string, reference: VolumePose): Promise<void> {
    const gl = this.gl,
      spec = this.rig.data.head;
    for (const entry of spec.volumes) {
      const rig = await loadVolumeRig(`${base}/${entry.dir}`),
        part = rig.parts.find((p) => p.name === 'trunk')!,
        headBone = rig.data.bones.indexOf('head'),
        yaw = (rig.data.view.yawDeg * Math.PI) / 180,
        nl = Math.hypot(1, spec.slant),
        normal = [(Math.cos(yaw) * spec.slant) / nl, 1 / nl, (-Math.sin(yaw) * spec.slant) / nl],
        plane = [...normal, rig.bind.head.x * normal[0] + rig.bind.head.y * normal[1] + rig.bind.head.z * normal[2] + spec.keepAbove],
        share = (v: number) => {
          let sum = 0;
          for (let k = 0; k < 4; k++) if (part.bones[v * 4 + k] === headBone) sum += part.weights[v * 4 + k];
          return sum;
        },
        keep: number[] = [];
      for (let i = 0; i < part.indexCount; i += 3) {
        const tri = [part.indices[i], part.indices[i + 1], part.indices[i + 2]];
        if (tri.some((v) => share(v) > spec.headShare)) keep.push(...tri);
      }
      const vao = gl.createVertexArray()!,
        position = gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, position);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, part.uvs, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, part.positions, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, part.uvs, gl.STATIC_DRAW);
      gl.vertexAttribPointer(5, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint16Array.from(keep), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      const single = { ...rig, parts: [part] };
      this.heads.push({ name: entry.dir, rig: single, angle: rig.data.view.angleDeg, solver: createSolver(rig, reference), world: new Float32Array(part.vertexCount * 3), projected: new Float32Array(part.vertexCount * 3), vao, position, atlas: this.texture(rig.atlas, gl.CLAMP_TO_EDGE), count: keep.length, plane });
    }
  }

  private ensure(w: number, h: number) {
    const gl = this.gl;
    if (this.targets && this.targets.size[0] === w && this.targets.size[1] === h) return this.targets;
    const make = (filter: number) => {
        const t = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      },
      colour = make(gl.NEAREST),
      info = make(gl.NEAREST),
      outTexture = make(gl.LINEAR),
      framebuffer = gl.createFramebuffer()!,
      depth = gl.createRenderbuffer()!,
      out = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colour, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, info, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('connected renderer: framebuffer incomplete');
    gl.bindFramebuffer(gl.FRAMEBUFFER, out);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outTexture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.targets = { framebuffer, colour, info, depth, out, outTexture, size: [w, h] };
    return this.targets;
  }

  /** World position of a bind-space point of one bone after the last pose (for the foot log). */
  bonePoint(bone: string, p: Vec3, matrices: Float32Array): Vec3 {
    const i = this.rig.data.bones.indexOf(bone) * 12,
      m = matrices;
    return { x: m[i] * p.x + m[i + 3] * p.y + m[i + 6] * p.z + m[i + 9], y: m[i + 1] * p.x + m[i + 4] * p.y + m[i + 7] * p.z + m[i + 10], z: m[i + 2] * p.x + m[i + 5] * p.y + m[i + 8] * p.z + m[i + 11] };
  }

  /** Draws into the default framebuffer (premultiplied alpha; the caller clears). */
  draw(frame: PoseFrame, camera: Camera, place: Placement, width: number, height: number): void {
    const gl = this.gl,
      data = this.rig.data,
      ss = CONNECTED_RENDER.supersample,
      w = width * ss,
      h = height * ss,
      targets = this.ensure(w, h),
      ex = project({ x: 1, y: 0, z: 0 }, camera),
      ey = project({ x: 0, y: 1, z: 0 }, camera),
      ez = project({ x: 0, y: 0, z: 1 }, camera),
      matrices = this.solver.solve(frame),
      squash = frame.squash ?? 1,
      wide = 1 / Math.sqrt(squash),
      cx = frame.joints.pelvis.x,
      cz = frame.joints.pelvis.z,
      toScreen = (world: Float32Array, out: Float32Array, count: number) => {
        for (let v = 0; v < count; v++) {
          // Root-level squash only: about the ground point under the pelvis, volume kept.
          const x = cx + (world[v * 3] - cx) * wide,
            y = world[v * 3 + 1] * squash,
            z = cz + (world[v * 3 + 2] - cz) * wide;
          out[v * 3] = place.x + (ex.x * x + ey.x * y + ez.x * z) * place.scale;
          out[v * 3 + 1] = place.y - (ex.y * x + ey.y * y + ez.y * z) * place.scale;
          out[v * 3 + 2] = ex.depth * x + ey.depth * y + ez.depth * z;
        }
      };
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.framebuffer);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.mesh);
    const U = (name: string) => gl.getUniformLocation(this.mesh, name),
      tones = (key: 'light' | 'shade') => new Float32Array(TONES.flatMap((name) => data.palette[name][key].map((v) => v / 255))),
      sun = CONNECTED_RENDER.sun,
      sunLength = Math.hypot(...sun);
    gl.uniform2f(U('canvas'), width, height);
    gl.uniform3fv(U('light'), tones('light'));
    gl.uniform3fv(U('shade'), tones('shade'));
    gl.uniform3f(U('sun'), sun[0] / sunLength, sun[1] / sunLength, sun[2] / sunLength);
    gl.uniform1f(U('sockTop'), data.sockTop);
    gl.uniform1f(U('soleTop'), data.soleTop);
    gl.uniform1f(U('inside'), data.inside);
    gl.uniform3fv(U('watchO'), data.watch.origin);
    gl.uniform3fv(U('watchD'), data.watch.dir);
    gl.uniform3f(U('watchR'), data.watch.from, data.watch.to, data.watch.side);
    gl.uniform4f(U('tee'), data.tee.halfTop, data.tee.halfBottom, data.tee.front, data.tee.top);
    gl.uniform1f(U('teeBottom'), data.tee.bottom);
    gl.uniform4f(U('decalRect'), data.decal.centre[0], data.decal.centre[1], data.decal.width, data.decal.height);
    gl.uniform2f(U('leopardScale'), data.leopard.pxPerMetre / data.leopard.size[0], data.leopard.pxPerMetre / data.leopard.size[1]);
    gl.uniform1f(U('flat_'), CONNECTED_RENDER.flat ? 1 : 0);
    gl.uniform1f(U('headId'), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.leopard);
    gl.uniform1i(U('leopard'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.decal);
    gl.uniform1i(U('decal'), 1);
    gl.uniform1i(U('atlas'), 2);
    const skinOnly = CONNECTED_RENDER.show === 'skin';
    this.rig.parts.forEach((part, k) => {
      if (skinOnly && part.name !== 'body') return;
      const b = this.parts[k];
      skinConnected(part, matrices, b.world, b.worldN);
      toScreen(b.world, b.projected, part.vertexCount);
      for (let v = 0; v < part.vertexCount; v++) {
        const x = b.worldN[v * 3],
          y = b.worldN[v * 3 + 1],
          z = b.worldN[v * 3 + 2];
        b.viewN[v * 3] = ex.x * x + ey.x * y + ez.x * z;
        b.viewN[v * 3 + 1] = ex.y * x + ey.y * y + ez.y * z;
        b.viewN[v * 3 + 2] = ex.depth * x + ey.depth * y + ez.depth * z;
      }
      gl.bindVertexArray(b.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.position);
      gl.bufferData(gl.ARRAY_BUFFER, b.projected, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.normal);
      gl.bufferData(gl.ARRAY_BUFFER, b.viewN, gl.DYNAMIC_DRAW);
      gl.drawElements(gl.TRIANGLES, skinOnly ? part.indexCount : part.visibleCount, gl.UNSIGNED_INT, 0);
    });
    // The head: its own drawing, chosen by the HEAD's own view angle (hard switch).
    if (this.heads.length) {
      const angle = (viewAngle(frame.yaw.head, camera.yaw) * 180) / Math.PI,
        head = this.heads.reduce((best, v) => (apart(v.angle, angle) < apart(best.angle, angle) ? v : best)),
        solved = head.solver.solve(frame as VolumePose);
      this.lastHead = head.name;
      skinPart(head.rig.parts[0], solved.matrices, head.world);
      toScreen(head.world, head.projected, head.rig.parts[0].vertexCount);
      gl.uniform1f(U('headId'), 40);
      gl.uniform4fv(U('headPlane'), head.plane);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, head.atlas);
      gl.bindVertexArray(head.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, head.position);
      gl.bufferData(gl.ARRAY_BUFFER, head.projected, gl.DYNAMIC_DRAW);
      gl.drawElements(gl.TRIANGLES, head.count, gl.UNSIGNED_SHORT, 0);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.quad);
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.out);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.composite);
    const V = (name: string) => gl.getUniformLocation(this.composite, name);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, targets.colour);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, targets.info);
    gl.uniform1i(V('colour'), 0);
    gl.uniform1i(V('info'), 1);
    gl.uniform2f(V('texel'), 1 / w, 1 / h);
    gl.uniform1f(V('inkRadius'), Math.max(1.2, data.inkWidth * place.scale * ss));
    gl.uniform1f(V('borderRadius'), CONNECTED_RENDER.border ? Math.max(1.5, data.stickerWidth * place.scale * ss) : 0);
    gl.uniform3f(V('inkColour'), data.ink[0] / 255, data.ink[1] / 255, data.ink[2] / 255);
    gl.uniform3f(V('borderColour'), data.sticker[0] / 255, data.sticker[1] / 255, data.sticker[2] / 255);
    gl.uniform1f(V('stepSame'), CONNECTED_RENDER.stepSame);
    gl.uniform1f(V('stepOther'), CONNECTED_RENDER.stepOther);
    gl.uniform1f(V('inkOn'), CONNECTED_RENDER.ink ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.resolve);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, targets.outTexture);
    gl.uniform1i(gl.getUniformLocation(this.resolve, 'source'), 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }
}
