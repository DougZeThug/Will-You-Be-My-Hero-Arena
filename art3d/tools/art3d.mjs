// Command line for the 3D character pipeline. Run `pnpm art3d help`; the guide is in
// art3d/README.md. Works on Windows and Linux with nothing but Node and what `setup` installs.
import path from 'node:path';
import { parseArgs } from 'node:util';

import { requireFile, runBlender, slashes } from './lib/jobs.mjs';
import { REPO, ToolError, install, locate } from './lib/toolchain.mjs';
import { verify } from './lib/verify.mjs';

const HELP = `pnpm art3d <command>

  setup                      Install the pinned Blender and Godot into ~/.cache (checksummed)
  doctor                     Show which Blender and Godot are used, and their versions
  verify [--quick]           Run every tool on a temporary mannequin and check the results
  mannequin                  Build that mannequin as .blend, .glb and .fbx

  inspect <model>            Report size, facing, mesh, material, texture, bone and skin problems
  import <model> --blend <file.blend> [--fit]
                             Inspect, then save an editable working file; --fit scales an
                             unrigged model to --height and stands it on the ground
  turnaround <model>         Eight transparent views and a contact sheet
  render <model>             One transparent picture: --view, --frame, --clip
  animate <model>            Transparent frames, contact sheet and MP4: --clip, --frames 0-80,
                             --step 2, --view
  throw [--blend <file>] [--replace]
                             Build the neutral body, shared skeleton and underhand throw;
                             the default file is art3d/shared/rig.blend
  motion <file.blend>        Measure a throw against the motion gate: feet, knees, order of
                             force, release, bag and recovery: --clip
  compare <a.png> <b.png>    Difference numbers and a heat map: --limit
  export <file.blend> --out <character folder> [--name <name>]
                             model/<name>.glb and clips.json for Godot, checked by importing
                             them back before they replace an earlier export

  Models are .blend, .glb, .gltf or .fbx. Common options: --out <folder>, --size <pixels>,
  --look source|clay|silhouette, --engine cycles|eevee, --samples, --height <metres>,
  --influences 4|8, --timeout <seconds>, --json.
  Every command leaves report.json and blender.log in its folder, under work/qa/art3d/ unless
  --out is given. Exit status: 0 done, 1 problems found, 2 could not run.`;

const text = (value) => ({ type: 'string', ...(value === undefined ? {} : { default: value }) });
const OPTIONS = {
  out: text(), name: text(), blend: text(), clip: text(), frame: text(), frames: text(),
  view: text('front'), look: text('source'), engine: text('cycles'), size: text('512'), samples: text('16'), step: text('1'),
  height: text('1.727'), influences: text('4'), limit: text('0.02'), timeout: text('1800'),
  fit: { type: 'boolean', default: false }, replace: { type: 'boolean', default: false }, json: { type: 'boolean', default: false }, quick: { type: 'boolean', default: false },
  help: { type: 'boolean', default: false },
};
const VIEWS = ['front', 'front_left', 'left', 'back_left', 'back', 'back_right', 'right', 'front_right'];

function number(options, name, least = 1) {
  const value = Number(options[name]);
  if (!Number.isFinite(value) || value < least) throw new ToolError('bad-option', `--${name} must be a number of at least ${least}, not '${options[name]}'.`, 'See `pnpm art3d help`.');
  return value;
}

function oneOf(options, name, allowed) {
  if (!allowed.includes(options[name])) throw new ToolError('bad-option', `--${name} must be one of ${allowed.join(', ')}, not '${options[name]}'.`, 'See `pnpm art3d help`.');
  return options[name];
}

function frameRange(value) {
  if (value === undefined) return null;
  const found = /^(\d+)-(\d+)$/.exec(value);
  if (!found) throw new ToolError('bad-option', `--frames must look like 0-80, not '${value}'.`, 'Give the first and last frame.');
  return [Number(found[1]), Number(found[2])];
}

const reviewFolder = (tool, input) => path.join(REPO, 'work/qa/art3d', tool, path.parse(input).name.replaceAll(/[^\w-]/g, '_'));
const shared = (options) => ({ height: number(options, 'height', 0.01), timeout: number(options, 'timeout') });

function renderJob(tool, input, options) {
  return {
    ...shared(options), tool, input: requireFile(input), out: options.out ?? reviewFolder(tool, input),
    view: oneOf(options, 'view', VIEWS), look: oneOf(options, 'look', ['source', 'clay', 'silhouette']),
    engine: oneOf(options, 'engine', ['cycles', 'eevee']), size: number(options, 'size', 16), samples: number(options, 'samples'),
    step: number(options, 'step'), clip: options.clip ?? null, frames: frameRange(options.frames),
    frame: options.frame === undefined ? null : number(options, 'frame', 0),
  };
}

function modelJob(tool, input, options) {
  if (tool === 'import' && !options.blend?.endsWith('.blend')) throw new ToolError('no-target', 'import needs --blend <file.blend>.', 'For example --blend work/art3d/doug/doug.blend');
  return {
    ...shared(options), tool, input: requireFile(input), out: options.out ?? reviewFolder(tool, input),
    fit: options.fit, blend: tool === 'import' ? slashes(options.blend) : null,
  };
}

function exportJob(input, options) {
  if (!options.out) throw new ToolError('no-target', 'export needs --out <folder>.', 'For example --out godot/assets/characters/doug');
  if (!path.relative(path.join(REPO, 'art3d'), path.resolve(options.out)).startsWith('..')) {
    throw new ToolError('export-into-sources', 'Exports never go into art3d/, which holds the sources.', 'For example --out godot/assets/characters/doug');
  }
  return {
    ...shared(options), tool: 'export', input: requireFile(input, ['.blend']), out: options.out, reports: reviewFolder('export', input),
    name: options.name ?? path.parse(input).name, influences: number(options, 'influences'), check: options.check ?? null,
  };
}

function compareJob([first, second], options) {
  const kinds = ['.png', '.jpg', '.jpeg', '.webp', '.exr'];
  return {
    ...shared(options), tool: 'compare', input: requireFile(first, kinds), other: requireFile(second, kinds),
    out: options.out ?? reviewFolder('compare', first), limit: number(options, 'limit', 0),
  };
}

const SHARED = path.join(REPO, 'art3d/shared');

function throwJob(options) {
  requireFile(path.join(SHARED, 'source/cc0_body_male.blend'));
  return {
    ...shared(options), tool: 'throw', folder: slashes(SHARED), blend: slashes(options.blend ?? path.join(SHARED, 'rig.blend')),
    replace: options.replace, fault: options.fault ?? false, out: options.out ?? reviewFolder('throw', 'rig'),
  };
}

const motionJob = (input, options) => ({ ...shared(options), tool: 'motion', input: requireFile(input, ['.blend']), clip: options.clip ?? null, out: options.out ?? reviewFolder('motion', input) });

const COMMANDS = {
  throw: (_, options) => runBlender(throwJob(options)),
  motion: ([input], options) => runBlender(motionJob(input, options)),
  mannequin: (_, options) => runBlender({ ...shared(options), tool: 'mannequin', broken: options.broken ?? false, out: options.out ?? path.join(REPO, 'work/qa/art3d/mannequin') }),
  inspect: ([input], options) => runBlender(modelJob('inspect', input, options)),
  import: ([input], options) => runBlender(modelJob('import', input, options)),
  turnaround: ([input], options) => runBlender(renderJob('turnaround', input, options)),
  render: ([input], options) => runBlender(renderJob('render', input, options)),
  animate: ([input], options) => runBlender(renderJob('animate', input, options)),
  compare: (inputs, options) => runBlender(compareJob(inputs, options)),
  export: ([input], options) => runBlender(exportJob(input, options)),
};

/** Runs one tool command with the same defaults as the command line; `verify` uses it too. */
export function call(command, inputs = [], given = {}) {
  const defaults = Object.fromEntries(Object.entries(OPTIONS).map(([name, option]) => [name, option.default]));
  return COMMANDS[command](inputs, { ...defaults, ...given });
}

function doctor() {
  const found = ['blender', 'godot'].map((name) => {
    try {
      const { program, source, version, exact } = locate(name);
      console.log(`${name} ${version} (${source}${exact ? '' : ', not the pinned patch version'}): ${program}`);
      return true;
    } catch (error) {
      print({ problems: [{ severity: 'error', code: error.code, message: error.message, fix: error.fix }] });
      return false;
    }
  });
  console.log('Pictures and video: OpenImageIO and FFmpeg inside Blender. No other program is needed.');
  return found.every(Boolean) ? 0 : 2;
}

async function setup() {
  for (const name of ['blender', 'godot']) {
    await install(name);
  }
  return doctor();
}

function print(report) {
  for (const { severity, code, message, fix } of report.problems) {
    console.log(`${severity.toUpperCase()} ${code}: ${message}\n    Fix: ${fix}`);
  }
}

function summariseModel({ placement, meshes, skeletons, animation }) {
  console.log(`size ${placement.size_m.join(' x ')} m, lowest point ${placement.lowest_m} m, faces ${placement.facing}`);
  for (const mesh of meshes) console.log(`mesh ${mesh.name}: ${mesh.triangles} triangles, ${mesh.materials.length} material(s), up to ${mesh.skin?.max_influences ?? 0} bones per vertex`);
  for (const rig of skeletons) console.log(`skeleton ${rig.name}: ${rig.bones} bones, root ${rig.roots.join(', ')}`);
  for (const clip of animation.actions) console.log(`clip ${clip.name}: frames ${clip.frames.join('-')}, ${clip.seconds} s`);
}

function summariseMotion({ feet_mm: feet, knees, reverses, peak_speed_frame: peaks, release }) {
  console.log(`planted feet: worst slide ${Math.max(...Object.values(feet).map(({ slide }) => slide))} mm`);
  console.log(`knees: ${Object.entries(knees).map(([side, { bend_degrees: bend }]) => `${side} ${bend.join('-')} degrees`).join(', ')}`);
  console.log(`hips reverse on frame ${reverses.hips}, hand on ${reverses.hand}; fastest: ${Object.entries(peaks).map(([part, frame]) => `${part} ${frame}`).join(', ')}`);
  console.log(`release: ${release.speed_m_s} m/s, ${release.upward_degrees} degrees up, would carry ${release.carries_m} m`);
}

function summarise(report) {
  const { model, motion, difference, round_trip: back, outputs } = report;
  if (motion) summariseMotion(motion);
  if (model) summariseModel(model);
  if (difference) console.log(`difference: rms ${difference.rms}, changed pixels ${(difference.changed_pixels * 100).toFixed(1)}%`);
  if (back) console.log(`re-imported: ${back.triangles} triangles, worst joint error ${((back.worst_joint_error_m ?? 0) * 1000).toFixed(4)} mm`);
  print(report);
  const shown = outputs.filter((file) => !/(frame|view)_\w+\.png$/.test(file) || outputs.length === 1);
  for (const file of shown) console.log(`wrote ${path.relative(process.cwd(), file)}`);
  console.log(`report ${path.relative(process.cwd(), report.report)}`);
}

async function main() {
  const { values: options, positionals: [command = 'help', ...inputs] } = parseArgs({ options: OPTIONS, allowPositionals: true });
  if (command === 'help' || options.help) {
    console.log(HELP);
    return 0;
  }
  if (command === 'setup') return setup();
  if (command === 'doctor') return doctor();
  if (command === 'verify') return verify(call, options);
  if (!COMMANDS[command]) throw new ToolError('unknown-command', `There is no command '${command}'.`, 'See `pnpm art3d help`.');
  const report = COMMANDS[command](inputs, options);
  if (options.json) console.log(JSON.stringify(report));
  else summarise(report);
  return report.problems.some((problem) => problem.severity === 'error') ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (!(error instanceof ToolError) && !error.code?.startsWith?.('ERR_PARSE_ARGS')) throw error;
  print({ problems: [{ severity: 'error', code: error.code, message: error.message, fix: error.fix ?? 'See `pnpm art3d help`.' }] });
  process.exitCode = 2;
}
