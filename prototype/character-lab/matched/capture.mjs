// Deterministic captures of the matched-view proof (one canvas frame per 60 Hz step):
//   node prototype/character-lab/matched/capture.mjs [overlay floor turn sheet reach] [--c=doug,dan,both]
// Starts the lab's Vite server on its own port and cache, and writes to the git-ignored
// work/qa/matched/. Videos are encoded with ffmpeg at -framerate 60.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url)),
  repository = resolve(here, '../../..'),
  out = resolve(repository, 'work/qa/matched'),
  args = process.argv.slice(2),
  jobs = args.filter((a) => !a.startsWith('--')),
  want = (job) => !jobs.length || jobs.includes(job),
  cast = (args.find((a) => a.startsWith('--c='))?.slice(4) ?? 'doug,dan,both').split(',');

const server = await createServer({
  configFile: resolve(here, '../vite.config.ts'),
  cacheDir: resolve(repository, 'work/qa/matched/.vite'),
  server: { port: 3044, strictPort: false },
  logLevel: 'error',
});
await server.listen();
const base = server.resolvedUrls.local[0],
  browser = await chromium.launch({
    executablePath: process.env.PROTO_CHROMIUM ?? '/opt/pw-browsers/chromium',
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
  });
mkdirSync(out, { recursive: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('pageerror', (error) => console.error(`pageerror: ${error.message}`));
page.on('console', (message) => message.type() === 'error' && console.error(message.text()));
await page.goto(`${base}matched.html?f=0`);
await page.waitForFunction(() => window.__matched?.ready, null, { timeout: 120000 });

const png = (data) => Buffer.from(data.split(',')[1], 'base64'),
  setup = (options) => page.evaluate((o) => window.__matched.setup(o), options),
  still = async (options, file) => {
    await setup(options);
    writeFileSync(resolve(out, file), png(await page.evaluate(() => window.__matched.draw(0))));
    console.log(resolve(out, file));
  },
  video = async (options, name, keep = true) => {
    const scene = await setup(options),
      dir = resolve(out, `frames/${name}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (let f = 0; f < scene.frames; f++)
      writeFileSync(resolve(dir, `${String(f).padStart(5, '0')}.png`), png(await page.evaluate((n) => window.__matched.draw(n), f)));
    // even dimensions for yuv420p
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '60', '-i', resolve(dir, '%05d.png'), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', resolve(out, `${name}.mp4`)]);
    if (!keep) rmSync(dir, { recursive: true, force: true });
    console.log(resolve(out, `${name}.mp4`), `${scene.frames} frames`);
    return scene;
  };

try {
  for (const c of cast) {
    const tag = c === 'doug' ? '' : `-${c}`;
    if (want('overlay') && c !== 'both') await still({ mode: 'overlay', c }, `landmarks-overlay${tag}.png`);
    if (want('floor')) {
      await still({ mode: 'floor', c, zoom: 1 }, `floor-line${tag}.png`);
      await still({ mode: 'floor', c, zoom: 3 }, `floor-line${tag}-3x.png`);
    }
    if (want('turn')) {
      const scene = await video({ mode: 'turn', c, zoom: 1 }, `turn${tag}`);
      writeFileSync(resolve(out, `turn${tag}-swaps.json`), JSON.stringify(scene.info, null, 2) + '\n');
      await video({ mode: 'turn', c, zoom: 3 }, `turn${tag}-3x`);
    }
    if (want('sheet')) {
      // turn 0: front -> profile right, turn 1: back to front, turn 2: front -> mirrored, turn 6: mirrored -> right
      for (const turn of [0, 1, 2, 6]) await still({ mode: 'sheet', c, zoom: 2, turn }, `turn${tag}-swap-sheet-${turn}.png`);
    }
    if (want('reach') && c !== 'both') {
      const has = await setup({ mode: 'reach', c, zoom: 1 });
      if (has.frames > 1) {
        const rest = [];
        for (const zoom of [1, 3]) {
          const file = `reach${tag}-rest-compare${zoom > 1 ? '-3x' : ''}.png`,
            scene = await setup({ mode: 'rest', c, zoom });
          writeFileSync(resolve(out, file), png(await page.evaluate(() => window.__matched.draw(0))));
          rest.push(scene.info);
        }
        writeFileSync(resolve(out, `reach${tag}-rest-compare.json`), JSON.stringify(rest, null, 2) + '\n');
        console.log(JSON.stringify(rest));
        await video({ mode: 'restalt', c, zoom: 3 }, `reach${tag}-rest-alternate-3x`, false);
        await video({ mode: 'reach', c, zoom: 1 }, `reach${tag}`);
        await video({ mode: 'reach', c, zoom: 3 }, `reach${tag}-3x`, false);
        await still({ mode: 'sheet', c, zoom: 2, turn: -1 }, `reach${tag}-sheet.png`);
      } else console.log(`${c}: no reach rig, skipped`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
