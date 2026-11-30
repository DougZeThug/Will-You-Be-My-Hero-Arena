// Capture tool for connected.html.
//   node prototype/character-lab/connected/capture.mjs turntable [query]      -> turntable.png
//   node prototype/character-lab/connected/capture.mjs still <frame> <camDeg> [zoom] [name] [query]
//   node prototype/character-lab/connected/capture.mjs clips [game|inspect|both] [query]
//        -> frames/cam<deg>-<size>/NNN.png (baseline | new), reach-cam<deg>-<size>.mp4 (60 fps), feet.json
// Output: work/qa/character-lab/connected/ (git-ignored). Sheets: connected/sheets.py.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url)),
  repository = resolve(here, '../../..'),
  out = resolve(repository, process.env.CAPTURE_OUT ?? 'work/qa/character-lab/connected'),
  [command = 'clips', ...rest] = process.argv.slice(2),
  png = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64'),
  CAMERAS = (process.env.CAPTURE_CAMS ?? '0,20').split(',').map(Number);
mkdirSync(out, { recursive: true });
const server = await createServer({ configFile: resolve(here, '../vite.config.ts'), server: { port: 3038, strictPort: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0],
  browser = await chromium.launch({ executablePath: process.env.PROTO_CHROMIUM ?? '/opt/pw-browsers/chromium', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const open = async (query = '') => {
  const page = await browser.newPage({ viewport: { width: 2000, height: 900 } });
  page.on('pageerror', (error) => console.error('pageerror:', error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') console.error('console:', message.text());
  });
  await page.goto(`${base}connected.html${query ? `?${query}` : ''}`);
  await page.waitForFunction(() => window.__CON__?.ready || window.__CON__?.error, null, { timeout: 180000 });
  const error = await page.evaluate(() => window.__CON__.error);
  if (error) throw new Error(error);
  return page;
};
/** Both stages side by side as one PNG (baseline | new). */
const pair = (page) =>
  page.evaluate(() => {
    const stages = [...document.querySelectorAll('#stages canvas')],
      gap = 8,
      sheet = document.createElement('canvas');
    sheet.width = stages.reduce((w, c) => w + c.width, 0) + gap * (stages.length - 1);
    sheet.height = stages[0].height;
    const g = sheet.getContext('2d');
    g.fillStyle = '#26262b';
    g.fillRect(0, 0, sheet.width, sheet.height);
    let x = 0;
    for (const c of stages) {
      g.drawImage(c, x, 0);
      x += c.width + gap;
    }
    return sheet.toDataURL('image/png');
  });
const rad = (deg) => (deg * Math.PI) / 180;

try {
  if (command === 'turntable') {
    const page = await open(`mode=turntable${rest[0] ? `&${rest[0]}` : ''}`);
    writeFileSync(resolve(out, process.env.CAPTURE_NAME ?? 'turntable.png'), png(await page.evaluate(() => document.getElementById('sheet').toDataURL('image/png'))));
  } else if (command === 'still') {
    const [frame = '0', cam = '0', zoom = '0', name = `still-${frame}-cam${cam}${zoom === '1' ? '-inspect' : ''}`, query = ''] = rest,
      page = await open(query);
    await page.evaluate(([c, z]) => {
      window.__CON__.zoom(z);
      window.__CON__.setCamYaw(c);
    }, [rad(Number(cam)), zoom === '1']);
    await page.evaluate((i) => window.__CON__.seek(i), Number(frame));
    writeFileSync(resolve(out, `${name}.png`), png(await pair(page)));
  } else {
    const [sizes = 'both', query = ''] = rest,
      page = await open(query),
      count = await page.evaluate(() => window.__CON__.frames),
      log = { lengths: await page.evaluate(() => window.__CON__.lengths()), reachSwitch: await page.evaluate(() => window.__CON__.reachSwitch), feet: {} };
    for (const size of sizes === 'both' ? ['game', 'inspect'] : [sizes])
      for (const cam of CAMERAS) {
        const dir = resolve(out, `frames/cam${cam}-${size}`);
        if (!process.env.CAPTURE_ONLY) rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        await page.evaluate(([c, z]) => {
          window.__CON__.zoom(z);
          window.__CON__.setCamYaw(c);
        }, [rad(cam), size === 'inspect']);
        const feet = [];
        const only = process.env.CAPTURE_ONLY?.split(',').map(Number);
        for (let i = 0; i < count; i++) {
          if (only && !only.includes(i)) continue;
          feet.push((await page.evaluate((n) => window.__CON__.seek(n), i)).feet);
          writeFileSync(resolve(dir, `${String(i).padStart(3, '0')}.png`), png(await pair(page)));
        }
        if (only) continue;
        if (size === 'game') log.feet[`cam${cam}`] = feet;
        // One take, 60 fps, normal speed, the size it was rendered at.
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '60', '-i', resolve(dir, '%03d.png'), '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '14', '-r', '60', resolve(out, `reach-cam${cam}-${size}.mp4`)]);
        console.log(`cam ${cam} ${size}: ${count} frames`);
      }
    // Planted feet: the spread of every heel/toe screen position over the take, per camera.
    if (process.env.CAPTURE_ONLY) process.exit(0);
    const spread = {};
    for (const [cam, feet] of Object.entries(log.feet))
      spread[cam] = Object.fromEntries(
        Object.keys(feet[0]).flatMap((name) =>
          ['joint', 'mesh'].map((kind) => {
            const xs = feet.map((f) => f[name][kind][0]),
              ys = feet.map((f) => f[name][kind][1]);
            return [`${name}.${kind}`, { x: xs[0], y: ys[0], rangePx: +Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)).toFixed(3) }];
          }),
        ),
      );
    log.feetSpread = spread;
    writeFileSync(resolve(out, 'feet.json'), JSON.stringify(log, null, 1));
    console.log(JSON.stringify({ lengths: log.lengths, reachSwitch: log.reachSwitch, feetSpread: spread }));
  }
} finally {
  await browser.close();
  await server.close();
}
