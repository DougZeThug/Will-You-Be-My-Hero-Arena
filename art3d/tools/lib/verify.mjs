// `pnpm art3d verify`: runs every tool on a temporary mannequin and checks the results, then
// feeds the tools broken inputs and checks that they say so. Proves the toolchain on this
// computer. It says nothing about how a real character looks or moves.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { GODOT_PROJECT, REPO, ToolError, locate } from './toolchain.mjs';

const OUT = path.join(REPO, 'work/qa/art3d/verify');
const at = (...parts) => path.join(OUT, ...parts);
const RELEASE = 80;
const SIZE = '256';
const POINTER = 'version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n';
// Every fault that mannequin.py builds into the broken model.
const FAULTS = ['unapplied-scale', 'height', 'off-ground', 'inside-out', 'mixed-normals', 'loose-vertices', 'unweighted-vertices', 'groups-without-bone', 'missing-texture'];

function expect(truth, message) {
  if (!truth) throw new Error(message);
}

const codes = (report) => report.problems.map((problem) => problem.code);

function clean(report) {
  const found = codes({ problems: report.problems.filter(({ severity }) => severity !== 'info') });
  expect(!found.length, `unexpected problems: ${found.join(', ')}`);
  return report;
}

/** The step must refuse, or report a problem, with this code. */
function refuses(code, step) {
  let found;
  try {
    found = codes(step());
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    found = [error.code];
  }
  expect(found.includes(code), `expected ${code}, got ${found.join(', ') || 'success'}`);
}

const bodyOf = (meshes) => meshes.find(({ name }) => name === 'mannequin');

function inspectAll(call) {
  const facts = ['blend', 'glb', 'fbx'].map((kind) => clean(call('inspect', [at('model', `mannequin.${kind}`)], { out: at('inspect', kind) })).model);
  for (const { placement, meshes, animation, images } of facts) {
    expect(Math.abs(placement.size_m[2] - 1.727) < 0.002, `height ${placement.size_m[2]}`);
    expect(placement.facing === '-Y', `facing ${placement.facing}`);
    expect(bodyOf(meshes).triangles === bodyOf(facts[0].meshes).triangles, 'triangle count changed between formats');
    const throwing = animation.actions.find(({ name }) => name.endsWith('underhand'));
    expect(throwing?.frames.join() === '0,156', `the throw runs over frames ${throwing?.frames.join('-')}`);
    expect(animation.actions.length === 2, `${animation.actions.length} clips, expected 2`);
    expect(images[0]?.size[0] === 64, 'the texture was lost');
  }
  return '.blend, .glb and .fbx agree';
}

function broken(call) {
  call('mannequin', [], { broken: true, out: at('broken') });
  const found = codes(call('inspect', [at('broken/mannequin_broken.blend')], { out: at('broken/inspect') }));
  const missed = FAULTS.filter((code) => !found.includes(code));
  expect(!missed.length, `not reported: ${missed.join(', ')}`);
  refuses('missing-texture', () => call('export', [at('broken/mannequin_broken.blend')], { out: at('broken/export') }));
  expect(!existsSync(at('broken/export/model/mannequin_broken.glb')), 'a broken model was exported');
  return `${FAULTS.length} planted faults found, export refused`;
}

function badInputs(call) {
  writeFileSync(at('pointer.glb'), POINTER);
  writeFileSync(at('garbage.glb'), 'not a model');
  writeFileSync(at('garbage.fbx'), 'not a model');
  refuses('not-found', () => call('inspect', [at('nothing.glb')]));
  refuses('lfs-pointer', () => call('inspect', [at('pointer.glb')]));
  refuses('import-failed', () => call('inspect', [at('garbage.glb')], { out: at('garbage_glb') }));
  refuses('import-failed', () => call('inspect', [at('garbage.fbx')], { out: at('garbage_fbx') }));
  refuses('unknown-clip', () => call('animate', [at('model/mannequin.glb')], { clip: 'moonwalk', out: at('moonwalk') }));
  refuses('blend-exists', () => call('import', [at('model/mannequin.glb')], { blend: at('import/dummy.blend'), out: at('import/again') }));
  refuses('fit-rigged', () => call('import', [at('model/mannequin.glb')], { blend: at('import/fit.blend'), fit: true, out: at('import/fit') }));
  return 'seven bad requests, seven named errors';
}

function importModel(call) {
  clean(call('import', [at('model/mannequin.glb')], { blend: at('import/dummy.blend'), out: at('import') }));
  const again = clean(call('inspect', [at('import/dummy.blend')], { out: at('import/inspect') }));
  expect(existsSync(at('import/textures/mannequin_checker.png')), 'the texture was not put beside the working file');
  expect(!again.model.images[0].packed, 'the texture is still inside the .blend');
  clean(call('import', [at('import/dummy.blend')], { blend: at('import/copy/dummy.blend'), out: at('import/copied') }));
  expect(existsSync(at('import/copy/textures/mannequin_checker.png')), 'a texture outside the model was left behind');
  writeFileSync(at('import/copy/textures/mannequin_checker.png'), POINTER);
  refuses('missing-texture', () => call('inspect', [at('import/copy/dummy.blend')], { out: at('import/pointer') }));
  refuses('height', () => call('inspect', [at('model/mannequin_unrigged.glb')], { out: at('unrigged/before') }));
  const { placement } = call('import', [at('model/mannequin_unrigged.glb')], { fit: true, blend: at('unrigged/work/body.blend'), out: at('unrigged') }).model;
  expect(Math.abs(placement.size_m[2] - 1.727) < 0.001 && Math.abs(placement.lowest_m) < 0.001, '--fit missed the height or the ground');
  return 'editable .blend with its texture beside it; an unrigged mesh is scaled and grounded';
}

function pictures(call) {
  const around = clean(call('turnaround', [at('model/mannequin.glb')], { size: SIZE, out: at('turnaround') }));
  expect(around.outputs.length === 9, `${around.outputs.length} files`);
  const compare = (other, out) => call('compare', [at('turnaround/view_front.png'), other], { out: at(out) });
  const same = clean(compare(at('turnaround/view_front.png'), 'compare/same'));
  expect(same.difference.rms === 0, 'a picture differs from itself');
  refuses('pictures-differ', () => compare(at('turnaround/view_back.png'), 'compare/different'));
  return 'eight views and a sheet; comparison tells front from back';
}

function motion(call) {
  const report = clean(call('animate', [at('model/mannequin.blend')], { size: SIZE, step: '4', view: 'right', out: at('animate') }));
  expect(report.outputs.length === 42, `${report.outputs.length} files, expected 40 frames, a sheet and a video`);
  expect(report.video.frames === 40 && report.video.fps === 15, `video has ${report.video.frames} frames at ${report.video.fps} fps`);
  const everyFrame = clean(call('animate', [at('model/mannequin.blend')], { size: '64', frames: '70-90', clip: 'underhand', out: at('animate_60fps') }));
  expect(everyFrame.video.fps === 60 && everyFrame.video.frames === 21, `video has ${everyFrame.video.frames} frames at ${everyFrame.video.fps} fps`);
  return 'video plays at normal speed with every frame and with every fourth';
}

function exportModel(call) {
  const report = clean(call('export', [at('model/mannequin.blend')], { out: at('export'), check: at('check.json') }));
  const { clips } = JSON.parse(readFileSync(at('export/clips.json'), 'utf8'));
  expect(Math.abs(clips.underhand.markers.equipmentRelease - RELEASE / 60) < 1e-5, 'the release marker moved');
  expect(clips.underhand.palms['palm.R'].length === 157, 'the palm track is incomplete');
  expect(clips.wave.duration === 0.5 && clips.wave.markers.top === 0.25, 'a clip that starts late was not moved to zero');
  refuses('export-into-sources', () => call('export', [at('model/mannequin.blend')], { out: path.join(REPO, 'art3d/characters/nobody') }));
  return `two clips and a mirrored part re-imported within ${(report.round_trip.worst_joint_error_m * 1000).toFixed(3)} mm`;
}

function runGodot(model, facts, options = []) {
  const needsScreen = process.platform === 'linux' && !process.env.DISPLAY && !options.includes('--headless');
  const command = [locate('godot').program, '--path', GODOT_PROJECT, 'res://probes/gltf3d_probe.tscn', '--audio-driver', 'Dummy',
    '--resolution', `${SIZE}x${SIZE}`, ...options, '--', model, facts, String(RELEASE), at('godot')];
  const [program, ...args] = needsScreen ? ['xvfb-run', '-a', '-s', '-screen 0 512x512x24', ...command] : command;
  const ran = spawnSync(program, args, { encoding: 'utf8', timeout: 180_000, windowsHide: true });
  writeFileSync(at('godot', options.includes('--headless') ? 'headless.log' : 'window.log'), `${ran.stdout}\n${ran.stderr}`);
  return { passed: ran.status === 0 && /^GLTF passed/m.test(ran.stdout), lines: ran.stdout.split(/\r?\n/).filter((line) => line.startsWith('GLTF')).join('\n      ') };
}

function godotMotion(call) {
  mkdirSync(at('godot'), { recursive: true });
  const shot = clean(call('render', [at('model/mannequin.blend')], { frame: String(RELEASE), look: 'silhouette', size: SIZE, out: at('blender_silhouette') }));
  const facts = { ...JSON.parse(readFileSync(at('check.json'), 'utf8')), framing: shot.framing };
  writeFileSync(at('check.json'), JSON.stringify(facts));
  const good = runGodot(at('export/model/mannequin.glb'), at('check.json'), ['--headless']);
  expect(good.passed, good.lines || 'Godot printed no result; read godot/headless.log');
  facts.clips.underhand.poses['hand.R'][100][0][3] += 0.001;
  writeFileSync(at('check_wrong.json'), JSON.stringify(facts));
  expect(!runGodot(at('export/model/mannequin.glb'), at('check_wrong.json'), ['--headless']).passed, 'a 1 mm error went unnoticed');
  return `${good.lines.split('\n')[0].slice(5).trim()}; a planted 1 mm error is caught`;
}

function godotPicture(call) {
  const drawn = runGodot(at('export/model/mannequin.glb'), at('check.json'));
  expect(drawn.passed, drawn.lines || 'Godot printed no result; read godot/window.log');
  const report = clean(call('compare', [at('blender_silhouette', `frame_00${RELEASE}.png`), at('godot/godot_silhouette.png')], { out: at('compare/godot'), limit: '0.05' }));
  return `skinned silhouette matches Blender's, rms ${report.difference.rms}`;
}

function eevee(call) {
  clean(call('render', [at('model/mannequin.blend')], { frame: String(RELEASE), engine: 'eevee', samples: '4', size: SIZE, out: at('eevee') }));
  return 'EEVEE renders here';
}

function build(call) {
  clean(call('mannequin', [], { out: at('model') }));
  return 'rigged .blend, .glb and .fbx, and an unrigged .glb';
}

/** The shared rig rebuilds from source, passes its own motion checks and exports. The checks
 * must also fail a throw with a sliding foot and late hips. */
function sharedThrow(call) {
  const file = at('throw/rig.blend');
  clean(call('throw', [], { blend: file, out: at('throw') }));
  refuses('blend-exists', () => call('throw', [], { blend: file, out: at('throw/again') }));
  const { release } = clean(call('motion', [file], { out: at('throw/motion') })).motion;
  const { round_trip: back } = clean(call('export', [file], { out: at('throw/export'), name: 'neutral' }));
  const faulty = at('throw/fault/rig.blend');
  call('throw', [], { blend: faulty, fault: true, out: at('throw/fault') });
  const found = codes(call('motion', [faulty], { out: at('throw/fault/motion') }));
  expect(found.includes('foot-slides') && found.includes('hips-late'), `planted faults not reported, only: ${found.join(', ')}`);
  return `release at ${release.speed_m_s} m/s, re-imported within ${(back.worst_joint_error_m * 1000).toFixed(3)} mm; two planted faults caught`;
}

const STEPS = [
  { name: 'build the mannequin', run: build },
  { name: 'inspect three formats', run: inspectAll },
  { name: 'import to a working file', run: importModel },
  { name: 'turnaround and compare', run: pictures },
  { name: 'animation and video', run: motion },
  { name: 'export for Godot', run: exportModel },
  { name: 'motion in Godot', run: godotMotion },
  { name: 'shared rig and throw', run: sharedThrow },
  { name: 'report a broken model', run: broken },
  { name: 'refuse bad inputs', run: badInputs },
];
// These two need a graphics context, which a server without a GPU driver may not have.
const GRAPHICS = [{ name: 'picture in Godot', run: godotPicture }, { name: 'EEVEE', run: eevee }];

export function verify(call, { quick }) {
  try {
    rmSync(OUT, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    throw new ToolError('folder-in-use', `Cannot clear ${OUT}: ${String(error.message)}`, 'Close any picture or video from it that is still open.');
  }
  mkdirSync(OUT, { recursive: true });
  let failed = 0;
  for (const { name, run } of quick ? STEPS : [...STEPS, ...GRAPHICS]) {
    const started = Date.now();
    try {
      const result = String(run(call));
      console.log(`ok    ${name}: ${result} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}: ${String(error.message)}${error.fix ? `\n      Fix: ${String(error.fix)}` : ''}`);
    }
  }
  console.log(failed ? `verify: ${failed} step(s) failed` : `verify: passed. Look at ${path.relative(process.cwd(), OUT)}`);
  return failed ? 1 : 0;
}
