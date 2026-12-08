// Usage: [SEASONS=1] [DPR=2] [CRF=16] node tools/film.mjs [out.mp4] [WxH=1920x1080] [fps=60] [seconds=18]
// Streams supersampled Headless Metal WebGPU frames directly into ffmpeg (Lanczos downscale -> H.264 High yuv420p)
// and verifies exact 18-second loop seam closure (t=0 vs t=18 byte match + seam MAD vs ordinary frame step MAD).
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { chrome } from './browser.mjs';

const seasonsMode = process.env.SEASONS === '1' || process.env.SEASONS === 'true';
const defaultOut = seasonsMode
  ? 'renders/under-the-beeches-seasons-18s-60fps.mp4'
  : 'renders/under-the-beeches-summer-18s-60fps.mp4';

const [outFile = defaultOut, sizeArg = '1920x1080', fpsArg = '60', secArg = '18'] = process.argv.slice(2);
const [outW, outH] = sizeArg.split('x').map(Number);
const fps = Number(fpsArg);
const duration = Number(secArg);
const totalFrames = Math.round(duration * fps);
const dpr = Number(process.env.DPR ?? 2);
const crf = String(process.env.CRF ?? 16);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

await mkdir(path.dirname(path.resolve(outFile)), { recursive: true });

let ffmpeg = null;
let frame0 = null;
let frame1 = null;
let frameLast = null;
let frameClosure = null;
let receivedFrames = 0;

function mad(a, b) {
  let sum = 0;
  const pixels = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    sum += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
  }
  return sum / pixels;
}

const distDir = path.resolve('dist');
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'POST' && (url.pathname === '/__frame' || url.pathname === '/__closure')) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (url.pathname === '/__closure') {
        frameClosure = Buffer.from(buf);
        res.writeHead(200).end('ok');
        return;
      }
      const idx = Number(url.searchParams.get('i') ?? receivedFrames);
      if (idx === 0) frame0 = Buffer.from(buf);
      if (idx === 1) frame1 = Buffer.from(buf);
      if (idx === totalFrames - 1) frameLast = Buffer.from(buf);
      receivedFrames++;
      if (!ffmpeg.stdin.write(buf)) {
        await new Promise(resolve => ffmpeg.stdin.once('drain', resolve));
      }
      res.writeHead(200).end('ok');
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const filePath = path.resolve(distDir, '.' + rel);
    if (!filePath.startsWith(distDir)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const data = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404).end('not found');
  }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--ignore-gpu-blocklist'],
});

const t0 = Date.now();
try {
  const context = await browser.newContext({ viewport: { width: outW, height: outH }, deviceScaleFactor: dpr });
  const page = await context.newPage();
  const errors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(`${baseUrl}/?clean&test`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__nest || window.__nestError, null, { timeout: 180_000 });
  const bootErr = await page.evaluate(() => window.__nestError);
  if (bootErr) throw new Error(bootErr);
  await page.locator('#loader').waitFor({ state: 'detached' });

  const meta = await page.evaluate(async () => {
    const app = window.__nest;
    await app.holdSeason(0, 0);
    const r = await app.render(0, { pixels: true, jitterStep: 0 });
    return { width: r.width, height: r.height, format: app.canvasFormat, gpuErrors: app.gpuErrors.slice() };
  });
  if (meta.gpuErrors.length) throw new Error(`WebGPU init errors: ${meta.gpuErrors.join('; ')}`);

  const pixFmt = meta.format === 'rgba8unorm' ? 'rgba' : 'bgra';
  console.log(`Recording ${outFile}: ${totalFrames} frames (${duration}s @ ${fps}fps), render ${meta.width}x${meta.height} (${pixFmt}) -> ${outW}x${outH} Lanczos H.264 CRF ${crf}, seasons=${seasonsMode}`);

  ffmpeg = spawn('ffmpeg', [
    '-y',
    '-loglevel', 'error',
    '-f', 'rawvideo',
    '-pix_fmt', pixFmt,
    '-s', `${meta.width}x${meta.height}`,
    '-r', String(fps),
    '-i', 'pipe:0',
    '-vf', `scale=${outW}:${outH}:flags=lanczos`,
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
    '-crf', crf,
    '-preset', 'slow',
    '-movflags', '+faststart',
    path.resolve(outFile),
  ], { stdio: ['pipe', 'inherit', 'pipe'] });

  let ffErr = '';
  ffmpeg.stderr.on('data', d => { ffErr += d.toString(); });
  const ffDone = new Promise((resolve, reject) => {
    ffmpeg.on('error', reject);
    ffmpeg.on('close', code => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${ffErr}`)));
  });

  // Render frame by frame in batches so we can print progress cleanly without Playwright evaluation timeouts
  const batchSize = 60;
  for (let start = 0; start < totalFrames; start += batchSize) {
    const end = Math.min(totalFrames, start + batchSize);
    const gpuErrs = await page.evaluate(async ({ start, end, totalFrames, fps, seasonsMode }) => {
      const app = window.__nest;
      const ease = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
      const seasonAt = u => {
        if (!seasonsMode) return [0, 0];
        if (u < 0.10) return [0, 0];
        if (u < 0.28) return [ease((u - 0.10) / 0.18), 0];
        if (u < 0.42) return [1, 0];
        if (u < 0.58) return [1, ease((u - 0.42) / 0.16)];
        if (u < 0.74) return [1, 1];
        if (u < 0.92) {
          const k = 1 - ease((u - 0.74) / 0.18);
          return [k, k];
        }
        return [0, 0];
      };
      for (let i = start; i < end; i++) {
        const t = i / fps;
        const [a, w] = seasonAt(i / totalFrames);
        await app.holdSeason(a, w);
        const { pixels } = await app.render(t, { pixels: true, jitterStep: i });
        const resp = await fetch(`/__frame?i=${i}`, { method: 'POST', body: pixels });
        if (!resp.ok) throw new Error(`Frame upload failed at ${i}: ${resp.status}`);
      }
      return app.gpuErrors.slice();
    }, { start, end, totalFrames, fps, seasonsMode });

    if (gpuErrs.length) throw new Error(`WebGPU errors at frame ${end}: ${gpuErrs.join('; ')}`);
    if (errors.length) throw new Error(`Page errors at frame ${end}: ${errors.join('; ')}`);
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`  [${String(end).padStart(4)}/${totalFrames}] ${((end / totalFrames) * 100).toFixed(0)}% (${elapsed}s)`);
  }

  // Exact loop closure probe at t = duration (e.g. t = 18.0s, u = 1.0, jitterStep = 0)
  await page.evaluate(async ({ duration }) => {
    const app = window.__nest;
    await app.holdSeason(0, 0);
    const { pixels } = await app.render(duration, { pixels: true, jitterStep: 0 });
    await fetch('/__closure', { method: 'POST', body: pixels });
  }, { duration });

  ffmpeg.stdin.end();
  await ffDone;

  const exactClosureDiff = frame0 && frameClosure ? Buffer.compare(frame0, frameClosure) : null;
  const closureMad = frame0 && frameClosure ? mad(frame0, frameClosure) : null;
  const firstStepMad = frame0 && frame1 ? mad(frame0, frame1) : null;
  const seamStepMad = frame0 && frameLast ? mad(frameLast, frame0) : null;
  const fileStat = await stat(outFile);

  // Extract first & last encoded video frames via ffmpeg to visually & numerically confirm MP4 output
  const stem = outFile.replace(/\.mp4$/, '');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', outFile, '-vf', 'select=eq(n\\,0)', '-frames:v', '1', `${stem}_first.png`]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-sseof', '-0.05', '-i', outFile, '-update', '1', `${stem}_last.png`]);

  const report = {
    file: outFile,
    bytes: fileStat.size,
    megabytes: +(fileStat.size / (1024 * 1024)).toFixed(2),
    fps,
    durationSec: duration,
    frames: receivedFrames,
    renderResolution: [meta.width, meta.height],
    outputResolution: [outW, outH],
    seasonsTransition: seasonsMode,
    elapsedSec: +((Date.now() - t0) / 1000).toFixed(2),
    seamVerification: {
      t0_vs_t18_exactByteMatch: exactClosureDiff === 0,
      t0_vs_t18_mad: closureMad !== null ? +closureMad.toFixed(6) : null,
      frame0_to_frame1_mad: firstStepMad !== null ? +firstStepMad.toFixed(4) : null,
      frameLast_to_frame0_mad: seamStepMad !== null ? +seamStepMad.toFixed(4) : null,
    },
  };
  await writeFile(`${stem}.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log('Done:', JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  server.close();
}
