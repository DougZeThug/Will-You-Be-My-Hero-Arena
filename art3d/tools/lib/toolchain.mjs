// Finds or installs the pinned Blender and Godot on Windows and Linux. A path is looked up in
// this order: environment variable, art3d/tools/local.json (this computer only, ignored by
// Git), the pinned copy in ~/.cache, the usual install folders, then PATH.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = path.resolve(TOOLS, '../..');
export const GODOT_PROJECT = path.join(REPO, 'godot');
const WINDOWS = process.platform === 'win32';

// Change a pin only in its own commit, with the reason. Checksums are the official ones from
// download.blender.org/release/Blender5.2/blender-5.2.6.sha256 and Godot's SHA512-SUMS.txt.
const BLENDER = '5.2.6';
const GODOT = '4.7.2-stable';
const BLENDER_URL = `https://download.blender.org/release/Blender${BLENDER.slice(0, 3)}/`;
const GODOT_URL = `https://github.com/godotengine/godot-builds/releases/download/${GODOT}/`;
const PINS = {
  linux: {
    blender: {
      file: `blender-${BLENDER}-linux-x64.tar.xz`, program: `blender-${BLENDER}-linux-x64/blender`,
      algorithm: 'sha256', hash: 'cb46b4a3f2cb033e4a1813d024ca5b184bd8738194e5aca8e6d313cd8a4cde4e',
    },
    godot: {
      file: `Godot_v${GODOT}_linux.x86_64.zip`, program: `Godot_v${GODOT}_linux.x86_64`, algorithm: 'sha512',
      hash: '9aa00f7a605200940bce3027a567b782f49bd8e940dd06ae9e987bd65aee1b1467edd56ed84fcdcbdd44354bf613bdbb4e5d2913e925850368e150c59ed54c65',
    },
  },
  win32: {
    blender: {
      file: `blender-${BLENDER}-windows-x64.zip`, program: `blender-${BLENDER}-windows-x64/blender.exe`,
      algorithm: 'sha256', hash: '005457c5228eb777adadc3587a8d8eef864cac730b92001f6cffd1918c1f033e',
    },
    godot: {
      file: `Godot_v${GODOT}_win64.exe.zip`, program: `Godot_v${GODOT}_win64_console.exe`, algorithm: 'sha512',
      hash: '83decd58fdf67b9d657958a1ae6bf1929c20785315a81effe245874cdc57acb709bf868e00778a96984338c1b29dafdb453c6847747694621c6ecf5da2259993',
    },
  },
};
const TOOL = {
  blender: { version: BLENDER, url: BLENDER_URL, home: 'arena-blender', variable: 'BLENDER_BIN', pattern: /Blender (\d+\.\d+\.\d+)/ },
  godot: { version: GODOT.split('-')[0], url: GODOT_URL, home: 'arena-godot', variable: 'GODOT_BIN', pattern: /^(\d+\.\d+(?:\.\d+)?)/m },
};

/** An expected failure, with what to do about it. */
export class ToolError extends Error {
  constructor(code, message, fix) {
    super(message);
    this.code = code;
    this.fix = fix;
  }
}

const homeOf = (name) => path.join(homedir(), '.cache', TOOL[name].home);
const pinOf = (name) => PINS[process.platform]?.[name];

function localConfig() {
  const file = path.join(TOOLS, 'local.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ToolError('bad-local-config', `${file} is not valid JSON: ${error.message}`, 'In JSON, write Windows paths with / or \\\\.');
  }
}

function usualPlaces(name) {
  if (!WINDOWS || name !== 'blender') return [];
  const folder = path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Blender Foundation');
  return existsSync(folder) ? readdirSync(folder).sort().reverse().map((entry) => path.join(folder, entry, 'blender.exe')) : [];
}

function onPath(name) {
  const found = spawnSync(WINDOWS ? 'where.exe' : 'which', [name], { encoding: 'utf8', windowsHide: true });
  return found.status === 0 ? found.stdout.split(/\r?\n/)[0] : null;
}

function versionOf(name, program) {
  const asked = spawnSync(program, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  return TOOL[name].pattern.exec(asked.stdout ?? '')?.[1] ?? null;
}

/** `{ name, program, source, version }`. An explicit path that is wrong fails, never falls through. */
export function locate(name) {
  const { variable, version: wanted } = TOOL[name];
  const pin = pinOf(name);
  const explicit = [[process.env[variable], variable], [localConfig()[name], 'local.json']].find(([program]) => program);
  if (explicit && !existsSync(explicit[0])) {
    throw new ToolError(`${name}-path-wrong`, `${explicit[1]} points at ${explicit[0]}, which does not exist.`, 'Correct the path, or remove it to use the pinned copy.');
  }
  const candidates = [
    explicit,
    ...(explicit ? [] : [
      pin && [path.join(homeOf(name), pin.program), 'pinned copy'],
      ...usualPlaces(name).map((program) => [program, 'installed']),
      [onPath(name), 'PATH'],
    ]),
  ].filter((entry) => entry?.[0] && existsSync(entry[0]));
  const series = wanted.split('.').slice(0, 2).join('.');
  const seen = [];
  for (const [program, source] of candidates) {
    const version = versionOf(name, program);
    if (version && `${version}.`.startsWith(`${series}.`)) return { name, program, source, version, exact: version === wanted };
    seen.push(`${program} is ${version ?? 'not answering'}`);
  }
  throw new ToolError(`${name}-not-found`, `No ${name} ${series} was found.${seen.length ? ` ${seen.join('; ')}.` : ''}`,
    `Run \`pnpm art3d setup\` to install ${name} ${wanted} into ${homeOf(name)}, or set ${variable}.`);
}

async function digest(file, algorithm) {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Windows ships curl and a tar that reads zip. Git Bash puts another tar first on PATH.
const system = (name) => (WINDOWS ? path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', `${name}.exe`) : name);

function must(program, args, code, fix) {
  const done = spawnSync(program, args, { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  if (done.status !== 0) throw new ToolError(code, `${path.basename(program)} failed${done.error ? `: ${done.error.message}` : ` with status ${done.status}`}.`, fix);
}

function unpack(archive, folder) {
  const zip = archive.endsWith('.zip') && !WINDOWS;
  must(zip ? 'unzip' : system('tar'), zip ? ['-q', archive, '-d', folder] : ['-xf', archive, '-C', folder],
    'unpack-failed', 'Check free disk space, then run setup again.');
}

/** Installs the pinned copy unless it is there. Nothing is installed system-wide. */
export async function install(name) {
  const pin = pinOf(name);
  if (!pin) throw new ToolError('no-pin', `There is no pinned ${name} for ${process.platform}.`, `Install ${name} ${TOOL[name].version} yourself and set ${TOOL[name].variable}.`);
  const home = homeOf(name);
  const program = path.join(home, pin.program);
  if (existsSync(program)) return program;
  mkdirSync(home, { recursive: true });
  const staging = mkdtempSync(path.join(home, 'unpack-'));
  try {
    const archive = path.join(staging, pin.file);
    console.log(`setup: downloading ${pin.file}`);
    must(system('curl'), ['-sSL', '--fail', '--retry', '3', '-o', archive, TOOL[name].url + pin.file],
      'download-failed', 'Check the connection. A 403 or 407 means a proxy blocks the host: report it, do not work around it.');
    if (await digest(archive, pin.algorithm) !== pin.hash) {
      throw new ToolError('checksum-mismatch', `${pin.file} does not match its official ${pin.algorithm}.`, 'Do not use it. Run setup again; if it repeats, report it.');
    }
    unpack(archive, staging);
    rmSync(archive);
    // Move into place last, so that an interrupted setup never looks finished.
    for (const entry of readdirSync(staging)) {
      rmSync(path.join(home, entry), { recursive: true, force: true });
      renameSync(path.join(staging, entry), path.join(home, entry));
    }
    if (!WINDOWS) chmodSync(program, 0o755);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return program;
}
