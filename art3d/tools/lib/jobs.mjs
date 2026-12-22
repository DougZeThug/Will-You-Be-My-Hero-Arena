// Runs one Blender script as a job and turns whatever happens into a report: a clean result,
// a named problem, or a crash with the end of Blender's log.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { TOOLS, ToolError, locate } from './toolchain.mjs';

const MODELS = ['.blend', '.glb', '.gltf', '.fbx'];

/** Blender prefers forward slashes, and they work on Windows too. */
export const slashes = (file) => path.resolve(file).replaceAll('\\', '/');

export function requireFile(file, kinds = MODELS) {
  if (!file) throw new ToolError('no-input', 'No input file was given.', `Pass a ${kinds.join(', ')} file.`);
  if (!existsSync(file) || !statSync(file).isFile()) throw new ToolError('not-found', `There is no file at ${path.resolve(file)}.`, 'Check the path.');
  if (!kinds.includes(path.extname(file).toLowerCase())) {
    throw new ToolError('wrong-type', `${path.basename(file)} is not a supported type.`, `Use ${kinds.join(', ')}.`);
  }
  const head = readFileSync(file).subarray(0, 60).toString('latin1');
  if (head.startsWith('version https://git-lfs')) {
    throw new ToolError('lfs-pointer', `${file} is a Git LFS pointer, not the real file.`, `Run: git lfs pull --include "${path.relative(process.cwd(), file).replaceAll('\\', '/')}"`);
  }
  if (!head) throw new ToolError('empty-file', `${file} is empty.`, 'Download or export it again.');
  return slashes(file);
}

/** The only place that knows about a computer without a display (the cloud container and CI).
 * EEVEE needs a graphics context there, which only a window can get; Cycles never does. */
function command(blender, job) {
  const windowed = job.engine === 'eevee' && process.platform === 'linux' && !process.env.DISPLAY;
  const args = ['--factory-startup', '--python-exit-code', '1', '-P', path.join(TOOLS, 'blender/main.py'), '--', job.file];
  if (!windowed) return [blender, ['-b', ...args]];
  return ['xvfb-run', ['-a', '-s', '-screen 0 1280x800x24', blender, '--gpu-backend', 'opengl', ...args]];
}

export function runBlender(options) {
  const { program } = locate('blender');
  mkdirSync(options.out, { recursive: true });
  const at = (name) => slashes(path.join(options.reports ?? options.out, name));
  if (options.reports) mkdirSync(options.reports, { recursive: true });
  const job = { ...options, out: slashes(options.out), report: at('report.json'), file: at('job.json') };
  rmSync(job.report, { force: true });
  writeFileSync(job.file, JSON.stringify(job, null, 1));
  const log = openSync(at('blender.log'), 'w');
  const [executable, args] = command(program, job);
  const ran = spawnSync(executable, args, { stdio: ['ignore', log, log], windowsHide: true, timeout: options.timeout * 1000 });
  closeSync(log);
  if (existsSync(job.report)) return { ...JSON.parse(readFileSync(job.report, 'utf8')), report: job.report };
  const tail = readFileSync(at('blender.log'), 'utf8').trim().split('\n').slice(-12).join('\n');
  const timedOut = ran.error?.code === 'ETIMEDOUT';
  throw new ToolError(timedOut ? 'timeout' : 'blender-crashed',
    timedOut ? `Blender did not finish in ${options.timeout} s.` : `Blender stopped without a report (status ${ran.status ?? ran.signal ?? ran.error?.message}).\n${tail}`,
    timedOut ? 'Render fewer frames or a smaller size, or raise --timeout.' : `Read ${at('blender.log')}.`);
}
