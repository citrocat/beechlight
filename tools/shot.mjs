import { mkdir, writeFile } from 'node:fs/promises';
import { origin, ready, run } from './browser.mjs';

await mkdir('renders', { recursive: true });
await run(async (page, inspect, messages) => {
  await ready(page, messages);
  inspect();
  const report = {};
  const frames = { summer: 6.75, autumn: 9.5, winter: 15.3 };
  for (const [season, t] of Object.entries(frames)) {
    const image = await page.evaluate(async ({ season, t }) => {
      const app = window.__nest;
      await app.lock(season);
      const { pixels, width, height } = await app.render(t, { pixels: true });
      const levels = new Uint32Array(256), colors = new Set();
      let sum = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const b = pixels[i], g = pixels[i+1], r = pixels[i+2];
        const l = Math.round(0.2126*r+0.7152*g+0.0722*b);
        levels[l]++; sum += l;
        colors.add((r>>3)*1024+(g>>3)*32+(b>>3));
      }
      function level(q) {
        let n = q*width*height;
        return levels.findIndex(count => (n -= count) <= 0);
      }
      return { width, height, mean: +(sum/(width*height)).toFixed(2), low: level(0.05), high: level(0.95), colors: colors.size, gpuErrors: app.gpuErrors.slice(), stats: app.stats };
    }, { season, t });
    await page.screenshot({ path: `renders/${season}.png`, timeout: 120_000 });
    if (image.mean < 22 || image.high-image.low < 20 || image.colors < 240 || image.gpuErrors.length) {
      throw new Error(`${season} failed image validation: ${JSON.stringify(image)}`);
    }
    report[season] = { time: t, ...image };
    console.log(season, JSON.stringify(report[season]));
    inspect();
  }
  await page.goto(`${origin}/outline.html?test`, { waitUntil: 'networkidle' });
  await page.getByText('190 feathers', { exact: true }).waitFor();
  await page.screenshot({ path: 'renders/outline.png', fullPage: true });
  await writeFile('renders/shots.json', `${JSON.stringify(report, null, 2)}\n`);
});
