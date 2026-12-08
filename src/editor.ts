import { Vector3 } from 'three';
import { clamp, mod } from './math';
import { defaultOutline, loadOutline, spline, type Outline, type Point } from './outline-data';
import { birdPose, featherPoint, fitRaptor } from './raptor';
import './pages.css';

const query = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const trace = query<HTMLCanvasElement>('#trace'), preview = query<HTMLCanvasElement>('#preview');
const tc = trace.getContext('2d')!, pc = preview.getContext('2d')!;
const input = query<HTMLInputElement>('#reference'), flap = query<HTMLInputElement>('#flap');
const play = query<HTMLButtonElement>('#play'), status = query<HTMLOutputElement>('#editor-status');
const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-curve]'));
const colors = { wing: '#d4dca7', tail: '#d89b65', body: '#7fbaaf', wrist: '#e8d6a3', palm: '#e8d6a3' };
type Curve = 'wing' | 'tail' | 'body';
type Marker = { key: keyof Outline; index: number };
let outline = await loadOutline();
let rig = fitRaptor(outline), active: Curve = 'wing', selected: Marker | undefined, dragging = false;
let running = !new URLSearchParams(location.search).has('test'), time = 3.0, previous = 0, reference: HTMLImageElement | undefined;
const channel = new BroadcastChannel('under-the-beeches:outline');
const point = new Vector3();
const history: Outline[] = [];
let dirty = true;

play.textContent = running ? 'Pause' : 'Play';
play.setAttribute('aria-label', running ? 'Pause wingbeat' : 'Play wingbeat');
function changed() {
  rig = fitRaptor(outline);
  query('#count').textContent = `${rig.feathers.length} feathers`;
  channel.postMessage(outline);
  status.value = 'Outline synced to open forest tabs.';
  dirty = true;
}
query('#count').textContent = `${rig.feathers.length} feathers`;

function resized(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
    canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
  }
  context.setTransform(dpr,0,0,dpr,0,0);
  return { w, h, cx: w/2, cy: h*0.44, scale: Math.min(w*0.435,h*0.88) };
}

function traceView() { return resized(trace,tc); }
function drawing(context: CanvasRenderingContext2D, array: Point[], centerX: number, centerY: number, scale: number, close = false) {
  context.beginPath();
  array.forEach(([x,y],i) => i ? context.lineTo(centerX+x*scale,centerY-y*scale) : context.moveTo(centerX+x*scale,centerY-y*scale));
  if (close) context.closePath();
}

function drawTrace() {
  const { w,h,cx,cy,scale } = traceView();
  tc.clearRect(0,0,w,h);
  if (reference) {
    const s = Math.min(w/reference.width,h/reference.height);
    tc.globalAlpha = 0.56;
    tc.drawImage(reference,(w-reference.width*s)/2,(h-reference.height*s)/2,reference.width*s,reference.height*s);
    tc.globalAlpha = 1;
  }
  tc.strokeStyle = '#94af9620'; tc.lineWidth = 1;
  const step = Math.max(14,scale*0.10);
  tc.beginPath();
  for (let i=cx%step;i<w;i+=step) { tc.moveTo(i,0); tc.lineTo(i,h); }
  for (let i=cy%step;i<h;i+=step) { tc.moveTo(0,i); tc.lineTo(w,i); }
  tc.stroke();
  tc.setLineDash([4,5]);
  tc.strokeStyle = '#95c0b071';
  drawing(tc,[[0,h/scale],[0,-h/scale],[-w/scale,0],[w/scale,0]],cx,cy,scale);
  tc.stroke();
  tc.setLineDash([]);
  for (const key of ['tail','body','wing'] as const) {
    const points = outline[key];
    for (const side of [-1,1]) {
      const line = spline(points,key==='wing');
      const closed = key==='wing';
      drawing(tc,line.map(([x,y]) => [side*x,y]),cx,cy,scale,closed);
      tc.strokeStyle = `${colors[key]}${active===key ? (side>0?'ff':'c0') : '8c'}`;
      tc.lineWidth = active===key ? 2 : 1.3;
      if (closed || Math.abs(line[0][0])<0.001) { tc.fillStyle = `${colors[key]}12`; tc.fill(); }
      tc.stroke();
    }
    for (let i=0;i<points.length;i++) {
      const [x,y]=points[i];
      const picked = selected?.key===key && selected.index===i;
      tc.beginPath(); tc.arc(cx+x*scale,cy-y*scale,picked?6:active===key?4.2:3.1,0,Math.PI*2);
      tc.fillStyle = picked?colors[key]:'#142821'; tc.fill(); tc.strokeStyle=colors[key]; tc.stroke();
    }
  }
  for (const key of ['wrist','palm'] as const) {
    const [x,y] = outline[key], px=cx+x*scale,py=cy-y*scale;
    tc.save(); tc.translate(px,py); tc.rotate(Math.PI/4);
    tc.fillStyle = '#b48f55'; tc.fillRect(-4.8,-4.8,9.6,9.6); tc.restore();
    tc.font = '11px system-ui'; tc.fillStyle = '#f2d3a5';
    tc.fillText(key === 'wrist' ? 'Wrist' : 'Palm',px+5,py-12);
  }
}

function drawPreview() {
  const { w,h }=resized(preview,pc);
  const scale=Math.min(w*0.45,h*0.79), cx=w/2, cy=h*0.46;
  pc.clearRect(0,0,w,h);
  const vignette=pc.createRadialGradient(cx,cy,4,cx,cy,w*0.57);
  vignette.addColorStop(0,'#3c4f3b'); vignette.addColorStop(1,'#182a24'); pc.fillStyle=vignette;pc.fillRect(0,0,w,h);
  pc.strokeStyle='#adb18824'; pc.lineWidth=1;
  for(const r of [0.44,0.77,1.08]){pc.beginPath();pc.ellipse(cx,cy,r*scale,r*scale*0.73,0,0,Math.PI*2);pc.stroke();}
  pc.setLineDash([4,6]); drawing(pc,[[-1.12,0],[1.12,0]],cx,cy,scale);pc.stroke();pc.setLineDash([]);
  const pose=birdPose(time);
  const feathers=rig.feathers.slice().sort((a,b)=> (b.kind===5 ? -1 : b.kind)-(a.kind===5 ? -1 : a.kind));
  for(const f of feathers){
    const vertices:Point[]=[];
    for(const side of [-1,1]) for(let i=0;i<=12;i++){
      const v=side<0?i/12:1-i/12;
      const width=Math.sin(Math.PI*clamp(v*0.90+0.06))**0.50*(1-0.88*v**13);
      const p=featherPoint(f,side*width,v,rig,pose,point);
      vertices.push([p.x,p.z+p.y*0.51]);
    }
    drawing(pc,vertices,cx,cy,scale,true);
    const shade= f.kind===0?39:f.kind===1?41:f.kind===5?36:29;
    pc.fillStyle=`hsl(${shade+f.seed*8} ${30+f.seed*32}% ${31+f.seed*22+(f.kind>=3?1:8)}%)`;
    pc.fill(); pc.strokeStyle=f.kind<=1?'#ead29e80':'#dbc2914f';pc.lineWidth=0.75;pc.stroke();
    const axis = Array.from({length:8},(_,i)=>{const p=featherPoint(f,0,i/8,rig,pose,point);return [p.x,p.z+p.y*0.51] as Point;});
    drawing(pc,axis,cx,cy,scale); pc.strokeStyle='#f0dbac50';pc.lineWidth=0.55;pc.stroke();
  }
  drawing(pc,rig.body,cx,cy,scale,true);
  const chest=pc.createLinearGradient(cx-scale*0.10,cy,cx+scale*0.1,cy);chest.addColorStop(0,'#605644');chest.addColorStop(0.5,'#948265');chest.addColorStop(1,'#4b4233');pc.fillStyle=chest;pc.fill();pc.strokeStyle='#d6bea3b0';pc.lineWidth=1;pc.stroke();
}

function nearest(event: PointerEvent | MouseEvent, limit = 15): Marker | undefined {
  const {left,top}=trace.getBoundingClientRect(), {cx,cy,scale}=traceView();
  let result: Marker | undefined;
  for(const key of ['wrist','palm','wing','tail','body'] as const){
    const points = key==='wrist'||key==='palm' ? [outline[key]] : outline[key];
    points.forEach(([x,y],index)=>{const d=Math.hypot(cx+x*scale-(event.clientX-left),cy-y*scale-(event.clientY-top));if(d<limit){limit=d;result={key,index};}});
  }
  return result;
}

function remember(){history.push(structuredClone(outline));if(history.length>40)history.shift();}
trace.addEventListener('pointerdown',event=>{
  selected=nearest(event);dirty=true;
  if(!selected)return;
  dragging=true;remember();trace.setPointerCapture(event.pointerId);
  if(selected.key!=='wrist'&&selected.key!=='palm') setActive(selected.key);
});
trace.addEventListener('pointermove',event=>{
  trace.style.cursor=dragging?'grabbing':nearest(event)?'grab':'crosshair';
  if(!dragging||!selected)return;
  const {left,top}=trace.getBoundingClientRect(),{cx,cy,scale}=traceView();
  const p:Point=[clamp((event.clientX-left-cx)/scale,0,1.30),clamp((cy-event.clientY+top)/scale,-0.87,0.63)];
  const {key,index}=selected;
  if(key==='wrist'||key==='palm')outline[key]=p;
  else{
    if(key!=='wing'&&(index===0||index===outline[key].length-1))p[0]=0;
    outline[key][index]=p;
  }
  changed();
});
for(const name of ['pointerup','pointercancel'])trace.addEventListener(name,()=>{dragging=false;});
trace.addEventListener('dblclick',event=>{
  if(nearest(event,8)||outline[active].length>=48)return;
  const {left,top}=trace.getBoundingClientRect(),{cx,cy,scale}=traceView();
  const p:Point=[clamp((event.clientX-left-cx)/scale,0,1.30),clamp((cy-event.clientY+top)/scale,-0.87,0.63)];
  const loop=outline[active],samples=spline(loop,active==='wing',12);
  let best=-1,distance=18/scale;
  samples.forEach(([x,y],i)=>{const d=Math.hypot(x-p[0],y-p[1]);if(d<distance){distance=d;best=i;}});
  if(best<0)return;
  remember();const index=Math.min(loop.length,Math.floor(best/12)+1);loop.splice(index,0,p);selected={key:active,index};changed();
});
window.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&history.length){event.preventDefault();outline=history.pop()!;selected=undefined;changed();}
  if((event.key==='Delete'||event.key==='Backspace')&&selected&&selected.key!=='wrist'&&selected.key!=='palm'){
    const loop=outline[selected.key];
    if(loop.length<=4 || (selected.key!=='wing' && (selected.index===0 || selected.index===loop.length-1)))return;
    event.preventDefault();remember();loop.splice(selected.index,1);selected=undefined;changed();
  }
});
function setActive(key:Curve){active=key;buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.curve===key)));dirty=true;}
buttons.forEach(b=>b.addEventListener('click',()=>setActive(b.dataset.curve as Curve)));
query('#reset').addEventListener('click',()=>{remember();outline=structuredClone(defaultOutline);selected=undefined;changed();});
play.addEventListener('click',()=>{running=!running;play.textContent=running?'Pause':'Play';play.setAttribute('aria-label',running?'Pause wingbeat':'Play wingbeat');});
flap.addEventListener('input',()=>{time=Number(flap.value);drawPreview();});

const db = new Promise<IDBDatabase>((resolve,reject)=>{
  const r=indexedDB.open('under-the-beeches',1);
  r.onupgradeneeded=()=>r.result.createObjectStore('reference');
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
});
async function showImage(blob:Blob){
  const url=URL.createObjectURL(blob), image=new Image();image.src=url;
  try { await image.decode(); reference=image; query('#image-hint').hidden=true; dirty=true; }
  finally { URL.revokeObjectURL(url); }
}
try {
  const load=(await db).transaction('reference').objectStore('reference').get('underside');
  load.onsuccess=()=>{if(load.result instanceof Blob) void showImage(load.result).catch(()=>undefined);};
} catch { /* The editor works with in-memory references if storage is unavailable. */ }
async function importReference(file?:File){
  if(!file||!file.type.startsWith('image/'))return;
  try{
    await showImage(file);
    try{(await db).transaction('reference','readwrite').objectStore('reference').put(file,'underside');}
    catch{status.value='Reference loaded for this tab.';return;}
    status.value='Reference saved in this browser.';
  }catch{status.value='This image could not be opened.';}
}
input.addEventListener('change',()=>void importReference(input.files?.[0]));
query('.trace-area').addEventListener('dragover',event=>{event.preventDefault();(event.currentTarget as HTMLElement).classList.add('dropping');});
query('.trace-area').addEventListener('dragleave',event=>(event.currentTarget as HTMLElement).classList.remove('dropping'));
query('.trace-area').addEventListener('drop',event=>{event.preventDefault();(event.currentTarget as HTMLElement).classList.remove('dropping');void importReference(event.dataTransfer?.files[0]);});
query('#save').addEventListener('click',async()=>{
  try{
    const result=await fetch('/api/outline',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(outline)});
    if(result.ok&&(await result.json()).saved){status.value='Saved to bird-outline.json.';return;}
  }catch{ /* Static builds offer the same JSON as a download. */ }
  const url=URL.createObjectURL(new Blob([`${JSON.stringify(outline,null,2)}\n`],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='bird-outline.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  status.value='Downloaded bird-outline.json.';
});
new ResizeObserver(()=>{dirty=true;drawPreview();}).observe(trace);
function frame(now:number){
  if(dirty){drawTrace();drawPreview();dirty=false;}
  if(running){time=mod(time+Math.min(0.07,(now-previous)/1000));flap.value=String(time);drawPreview();}
  previous=now;requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
