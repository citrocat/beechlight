import { mkdir, writeFile } from 'node:fs/promises';
import { ready, run } from './browser.mjs';

const cases = {
  'Full pipeline': {}, 'Whole trees': { cull: false }, 'Full-density leaf cards': { lod: false },
  'Shafts off': { fog: false }, 'Bloom off': { bloom: false }, 'Solar lighting off': { shadow: false }, 'Particles off': { dust: false },
};
const frames = Number(process.env.BEECH_FRAMES ?? 24);
const width = Number(process.env.BEECH_WIDTH ?? 1280), height = Number(process.env.BEECH_HEIGHT ?? 720);
const output = process.env.BEECH_PROFILE ?? 'renders/profile.json';
await mkdir('renders', { recursive: true });

await run(async (page, inspect, messages) => {
  await ready(page, messages);
  inspect();
  const rows = await page.evaluate(async ({ cases, frames }) => {
    const app = window.__nest;
    app.stop();
    if (!app.device.features.has('timestamp-query')) throw new Error('Hardware timestamp queries are unavailable.');
    const quantile = (samples, q) => samples.slice().sort((a,b) => a-b)[Math.floor(q*(samples.length-1))];
    const variants = Object.entries(cases);
    const results = variants.map(([label]) => ({ label, gpu: [], scene: [], post: [], wall: [], draws: 0, cards: 0 }));
    for (let i=0;i<5;i++) {
      for (const [,flags] of variants) await app.render(3.8+i*2.1, flags);
    }
    for (let frame=0;frame<frames;frame++) {
      for (let i=0;i<variants.length;i++) {
        const index=(i+frame)%variants.length;
        const [,flags]=variants[index];
        const r = await app.render((frame+0.5)*18/frames, { ...flags, timed: true });
        if (!(r.gpuMs > 0) || !Number.isFinite(r.gpuMs)) throw new Error('Invalid GPU timestamp.');
        const result=results[index];
        result.gpu.push(r.gpuMs); result.wall.push(r.wallMs);
        result.scene.push(r.gpuPasses[0]); result.post.push(r.gpuPasses[1]);
        result.draws += r.stats.draws; result.cards += r.stats.cards;
      }
    }
    return results.map(({label,gpu,scene,post,wall,draws,cards}) => ({
      label, gpuMedian: quantile(gpu,0.5), gpuP90: quantile(gpu,0.9), wallMedian: quantile(wall,0.5),
      sceneMedian: quantile(scene,0.5), postMedian: quantile(post,0.5), draws: Math.round(draws/frames), cards: Math.round(cards/frames), gpu,
    }));
  }, { cases, frames });
  inspect();
  const { adapter, rendered } = await page.evaluate(() => {
    const { vendor, architecture, device, description } = window.__nest.device.adapterInfo;
    const canvas = document.querySelector('#forest');
    return { adapter: { vendor, architecture, device, description }, rendered: [canvas.width, canvas.height] };
  });
  console.table(rows.map(({gpu, ...row}) => Object.fromEntries(Object.entries(row).map(([key,value]) => [key, typeof value === 'number' ? +value.toFixed(2) : value]))));
  await writeFile(output, `${JSON.stringify({ adapter, width, height, rendered, frames, rows }, null, 2)}\n`);
}, { width, height });
