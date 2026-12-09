import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { chrome } from './browser.mjs';

const execFileAsync = promisify(execFile);

async function toOgJpeg(inputPng, outputJpg, quality = '3') {
  await execFileAsync('ffmpeg', [
    '-y',
    '-i', inputPng,
    '-vf', 'scale=2400:1260:flags=lanczos',
    '-frames:v', '1',
    '-q:v', quality,
    '-pix_fmt', 'yuvj420p',
    outputJpg,
  ]);
  const info = await stat(outputJpg);
  if (info.size > 550_000 && quality === '3') {
    return toOgJpeg(inputPng, outputJpg, '5');
  }
  return info.size;
}

await mkdir('public', { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'beechlight-og-'));
const server = await createServer({ server: { port: 0 } });
await server.listen();
const baseUrl = server.resolvedUrls.local[0].replace(/\/$/, '');

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--ignore-gpu-blocklist'],
});

try {
  const results = {};

  // 1. Main 3D Forest cover (1400x735 @ 2x DPR = 2800x1470 < 4.2Mpx cap -> Lanczos 2400x1260)
  {
    const context = await browser.newContext({
      viewport: { width: 1400, height: 735 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${baseUrl}/?clean&test`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__nest || window.__nestError, null, { timeout: 180_000 });
    const bootErr = await page.evaluate(() => window.__nestError);
    if (bootErr) throw new Error(bootErr);
    await page.locator('#loader').waitFor({ state: 'detached' });

    const check = await page.evaluate(async () => {
      const app = window.__nest;
      await app.lock('summer');
      const { pixels, width, height } = await app.render(6.75, { pixels: true });
      let sum = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        sum += 0.2126 * pixels[i + 2] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i];
      }
      return {
        width,
        height,
        mean: +(sum / (width * height)).toFixed(2),
        gpuErrors: app.gpuErrors.slice(),
      };
    });
    if (check.mean < 22 || check.gpuErrors.length || errors.length) {
      throw new Error(`og-cover failed check: ${JSON.stringify({ check, errors })}`);
    }
    const rawPng = join(scratch, 'cover.png');
    await page.screenshot({ path: rawPng, timeout: 120_000 });
    const bytes = await toOgJpeg(rawPng, 'public/og-cover.jpg');
    results.cover = { ...check, outWidth: 2400, outHeight: 1260, bytes };
    await context.close();
  }

  // 2. Raptor Outline Workbench cover (1840x966 @ 2x DPR = 3680x1932 -> Lanczos 2400x1260)
  {
    const context = await browser.newContext({
      viewport: { width: 1840, height: 966 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${baseUrl}/outline.html?test`, { waitUntil: 'networkidle' });
    await page.getByText('190 feathers', { exact: true }).waitFor();
    await page.evaluate(() => {
      const flap = document.querySelector('#flap');
      if (flap) {
        flap.value = '3.05';
        flap.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    if (errors.length) throw new Error(`og-outline errors: ${errors.join('; ')}`);
    const rawPng = join(scratch, 'outline.png');
    await page.screenshot({ path: rawPng });
    const bytes = await toOgJpeg(rawPng, 'public/og-outline.jpg');
    results.outline = { outWidth: 2400, outHeight: 1260, bytes };
    await context.close();
  }

  // 3. Illustrated Field Notes cover (1680x882 @ 2x DPR = 3360x1764 -> Lanczos 2400x1260)
  {
    const context = await browser.newContext({
      viewport: { width: 1680, height: 882 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${baseUrl}/notes.html`, { waitUntil: 'networkidle' });
    await page.locator('.notes-hero svg').waitFor({ state: 'visible' });
    if (errors.length) throw new Error(`og-notes errors: ${errors.join('; ')}`);
    const rawPng = join(scratch, 'notes.png');
    await page.screenshot({ path: rawPng });
    const bytes = await toOgJpeg(rawPng, 'public/og-notes.jpg');
    results.notes = { outWidth: 2400, outHeight: 1260, bytes };
    await context.close();
  }

  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
  await server.close();
  await rm(scratch, { recursive: true, force: true });
}
