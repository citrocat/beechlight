import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { ready, run } from './browser.mjs';

await mkdir('renders', { recursive: true });
await run(async (page, inspect, messages) => {
  await ready(page, messages);
  inspect();
  const seam = await page.evaluate(async () => {
    const app = window.__nest;
    const { pixels: zero } = await app.render(0, { pixels: true });
    const { pixels: end } = await app.render(18, { pixels: true });
    const { pixels: translated } = await app.render(18, { pixels: true, unwrapped: true });
    const { pixels: previous } = await app.render(18-1/30, { pixels: true });
    const { pixels: next } = await app.render(1/30, { pixels: true });
    function delta(a,b) {
      let sum=0;
      for(let i=0;i<a.length;i+=4)sum+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);
      return sum*4/(3*a.length);
    }
    return { exact: delta(end,zero), translated: delta(translated,zero), seamStep: delta(previous,zero), firstStep: delta(zero,next), lastStep: delta(previous,end) };
  });
  assert.ok(seam.exact === 0 && seam.translated <= Math.max(seam.firstStep,seam.lastStep) && seam.seamStep <= Math.max(seam.firstStep,seam.lastStep) + 0.01, `Loop seam: ${JSON.stringify(seam)}`);
  console.log('Loop seam', seam);

  // 2000 × 1000 is exactly two million pixels. Compare all four bytes, with no color tolerance.
  const equivalence = await page.evaluate(async () => {
    const app=window.__nest, tests=[];
    for (const t of [0.23,6.75,12.41,17.94]) {
      const a=await app.render(t,{pixels:true,cull:true});
      const b=await app.render(t,{pixels:true,cull:false});
      let changed=0;
      for(let i=0;i<a.pixels.length;i+=4){
        if(a.pixels[i]!==b.pixels[i]||a.pixels[i+1]!==b.pixels[i+1]||a.pixels[i+2]!==b.pixels[i+2]||a.pixels[i+3]!==b.pixels[i+3])changed++;
      }
      tests.push({t,pixels:a.width*a.height,changed,excludedParts:a.stats.culled});
    }
    return tests;
  });
  assert.ok(equivalence.every(r => r.pixels === 2_000_000 && r.changed < 10 && r.excludedParts > 0), `Culling equivalence: ${JSON.stringify(equivalence)}`);
  console.log('Eight-part culling', equivalence);

  await page.setViewportSize({ width: 320, height: 160 });
  const visibility = await page.evaluate(async () => {
    const app=window.__nest;
    let violations=0, transitions=0, min=Infinity, max=0, edgeFrames=0, edgePixels=0;
    let last=new Map();
    for(let i=0;i<=540;i++) {
      const t=i/30;
      const {errors,candidates}=app.audit(t);
      violations+=errors;
      const before=transitions;
      if(i>0){
        for(const key of candidates.keys())if(!last.has(key))transitions++;
        for(const key of last.keys())if(!candidates.has(key))transitions++;
      }
      min=Math.min(min,candidates.size);max=Math.max(max,candidates.size);
      last=candidates;
      // Draw each audited camera pose, including the translated strip at exactly 18 s.
      const compare=before!==transitions;
      const culled=await app.render(t,{unwrapped:true,pixels:compare});
      if(compare){
        const whole=await app.render(t,{unwrapped:true,pixels:true,cull:false});
        edgeFrames++;
        for(let p=0;p<culled.pixels.length;p+=4){
          if(culled.pixels[p]!==whole.pixels[p] || culled.pixels[p+1]!==whole.pixels[p+1] || culled.pixels[p+2]!==whole.pixels[p+2])edgePixels++;
        }
      }
    }
    return { frames:541, fps:30, transitions, violations, edgeFrames, edgePixels, visibleRange:[min,max], gpuErrors:app.gpuErrors.slice() };
  });
  assert.equal(visibility.violations, 0, 'A rejected part overlapped the frustum.');
  assert.ok(visibility.transitions > 0, 'The sweep did not exercise any tree entry or exit.');
  assert.equal(visibility.edgePixels, 0, 'Tree entry or exit changed visible pixels.');
  assert.deepEqual(visibility.gpuErrors, []);
  console.log('Tree visibility', visibility);

  const clearance = await page.evaluate(() => window.__nest.verifyFlight());
  assert.ok(clearance.clearance >= 0.50 && clearance.feathers === 190 && clearance.samples >= 1620, `Clearance: ${JSON.stringify(clearance)}`);
  console.log('Bird clearance', clearance);
  inspect();
  await writeFile('renders/checks.json', `${JSON.stringify({ seam, equivalence, visibility, clearance },null,2)}\n`);
}, { width: 2000, height: 1000 });
