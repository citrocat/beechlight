import { Vector3, type PerspectiveCamera } from 'three/webgpu';
import { sampleAirWGSL, type Airlight } from './airlight';
import { bind } from './gpu';
import { LOOP, SUN, mod, swayWGSL } from './math';

const QUAD = /* wgsl */`
struct Quad { @builtin(position) clip: vec4f, @location(0) uv: vec2f }
@vertex fn screen(@builtin(vertex_index) i: u32) -> Quad {
  let p = array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i];
  return Quad(vec4f(p,0,1),p*vec2f(0.5,-0.5)+0.5);
}`;

const CAMERA = /* wgsl */`
struct Camera {
  eye: vec4f, forward: vec4f, right: vec4f, up: vec4f,
  controls: vec4f, settings: vec4f,
}
@group(0) @binding(0) var<uniform> cam: Camera;
const solarDir = vec3f(${SUN.x},${SUN.y},${SUN.z});
fn ray(p: vec2f) -> vec3f {
  let xy=p*vec2f(2,-2)+vec2f(-1,1);
  return normalize(cam.forward.xyz+xy.x*cam.right.xyz+xy.y*cam.up.xyz);
}
fn dist(depth: f32, direction: vec3f) -> f32 {
  return cam.right.w*cam.up.w/(cam.up.w-depth*(cam.up.w-cam.right.w))/max(0.12,dot(direction,cam.forward.xyz));
}`;

const DEPTH = /* wgsl */`
@group(0) @binding(1) var sceneDepth: texture_depth_multisampled_2d;
fn visibleDepth(uv: vec2f) -> f32 {
  let size=vec2i(textureDimensions(sceneDepth));
  let p=clamp(vec2i(uv*vec2f(size)),vec2i(0),size-1);
  let a=textureLoad(sceneDepth,p,0); let b=textureLoad(sceneDepth,p,1);
  let c=textureLoad(sceneDepth,p,2); let d=textureLoad(sceneDepth,p,3);
  return min(min(a,b),min(c,d));
}`;

const FOG = /* wgsl */`
${QUAD}
${CAMERA}
${DEPTH}
${swayWGSL}
${sampleAirWGSL}
@group(0) @binding(2) var air: texture_3d<f32>;
@group(0) @binding(3) var lens: sampler;

fn hg(cosine: f32,g: f32) -> f32 {
  let g2=g*g;
  return (1.0-g2)/pow(max(0.005,1.0+g2-2.0*g*cosine),1.5);
}

fn fogNoise(p: vec3f,t: f32) -> f32 {
  let drift=vec3f(cos(t),sin(t*2.0)*0.32,sin(t));
  let q=p+drift*vec3f(1.6,0.56,1.35);
  let z=6.2831853*q.z/18.0;
  let bulk=sin(q.x*0.85+q.y*0.57+z)*cos(q.x*0.31-q.y*0.91+z*2.0);
  let fine=sin(q.y*2.08+q.x*0.61+z*4.0)*sin(q.x*1.92+z*3.0);
  return 0.72+0.35*bulk+0.10*fine;
}

@fragment fn shafts(i: Quad) -> @location(0) vec4f {
  let r=ray(i.uv);
  let depth=visibleDepth(i.uv);
  let stop=min(dist(depth,r),min(57.0,(18.8-cam.eye.y)/max(r.y,0.035)));
  let clear=8.0;
  let start=0.2*clear;
  if (stop<=start || cam.controls.x<0.5) { return vec4f(0,0,0,1); }
  let time=cam.eye.w;
  // Repeating IGN plus a golden-ratio frame offset. The same loop frame gets the same substep.
  let ign=fract(52.9829189*fract(dot(floor(i.clip.xy),vec2f(0.06711056,0.00583715)))+cam.forward.w*0.61803398875);
  let phase=0.69*hg(dot(solarDir,r),0.75)+0.31*hg(dot(solarDir,r),-0.27);
  let ds=(stop-start)/32.0;
  let winter=cam.controls.w;
  let fogColor=mix(vec3f(0.37,1.05,1.18),vec3f(0.58,0.98,1.22),winter);
  let inScatter=mix(vec3f(0.010,0.026,0.032),vec3f(0.029,0.055,0.078),winter);
  var acc=vec3f(0);
  var through=1.0;
  for(var step=0u;step<32u;step++) {
    let d=start+(f32(step)+0.5+(ign-0.5)*0.32)*ds;
    let p=cam.eye.xyz+r*d;
    let gate=smoothstep(clear-0.5,clear+2.0,d)*smoothstep(-0.25,1.5,p.y);
    let rho=gate*fogNoise(p,time*0.34906585)*mix(0.045,0.063,winter);
    if (rho>0.0001) {
      let l=sampleAir(air,lens,p-sway(p,time));
      let transmission=mix(l.rgb,vec3f(0.48),1.0-cam.settings.x);
      let lit=inScatter + fogColor*vec3f(1.35,1.25,1.03)*transmission*phase*0.50;
      let scatter=1.0-exp(-ds*rho);
      acc+=through*scatter*lit;
      through*=1.0-scatter;
    }
  }
  return vec4f(acc,through);
}`;

const COMPOSITE = /* wgsl */`
${QUAD}
${CAMERA}
${DEPTH}
@group(0) @binding(2) var surfaces: texture_2d<f32>;
@group(0) @binding(3) var fog: texture_2d<f32>;
@group(0) @binding(4) var lens: sampler;

fn background(r: vec3f) -> vec3f {
  let sun=max(0.0,dot(r,solarDir));
  let haze=pow(sun,6.8);
  let winter=cam.controls.w;
  let sky=mix(vec3f(0.13,0.34,0.38),vec3f(0.20,0.36,0.48),winter);
  let light=mix(vec3f(0.47,0.82,0.81),vec3f(0.61,0.79,0.97),winter);
  let halo=vec3f(1.50,0.89,0.38)*pow(sun,101.0)*0.74;
  let sunDisk=vec3f(8.2,6.05,3.54)*smoothstep(0.99921,0.99961,sun);
  return mix(sky,light,haze*0.86)+halo+sunDisk;
}

@fragment fn composite(i: Quad) -> @location(0) vec4f {
  let r=ray(i.uv);
  let opaque=textureSampleLevel(surfaces,lens,i.uv,0.0);
  let finalRgb=opaque.rgb+background(r)*clamp(1.0-opaque.a,0.0,1.0);
  if (cam.controls.x<0.5) { return vec4f(finalRgb,1); }
  let d=dist(visibleDepth(i.uv),r);
  let step=1.0/vec2f(textureDimensions(fog));
  let offsets=array<vec2f,5>(vec2f(0),vec2f(1,0),vec2f(-1,0),vec2f(0,1),vec2f(0,-1));
  var sum=vec4f(0); var weights=0.0;
  for(var j=0u;j<5u;j++) {
    let uv=clamp(i.uv+offsets[j]*step*0.75,vec2f(0),vec2f(1));
    let range=dist(visibleDepth(uv),ray(uv));
    let delta=abs(min(range,48.0)-min(d,48.0));
    let weight=select(0.85,1.0,j==0u)*exp(-delta*(0.28+2.1/(1.0+d)));
    sum+=textureSampleLevel(fog,lens,uv,0.0)*weight;
    weights+=weight;
  }
  let a=sum/max(weights,0.000001);
  // The first eight metres stay clear, including the backlit feather silhouette.
  let t=smoothstep(7.35,8.75,d);
  return vec4f(finalRgb*mix(1.0,a.a,t)+a.rgb*t,1);
}`;

const BLOOM = /* wgsl */`
${QUAD}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var lens: sampler;
fn blur(uv: vec2f, d: vec2f, threshold: bool) -> vec3f {
  var sum=vec3f(0);
  let weights=array<f32,7>(0.066,0.112,0.186,0.272,0.186,0.112,0.066);
  for(var j=0u;j<7u;j++) {
    let c=textureSampleLevel(source,lens,uv+f32(i32(j)-3)*d,0.0).rgb;
    let l=max(c.r,max(c.g,c.b));
    let response=select(1.0,smoothstep(0.52,2.4,l),threshold);
    sum+=c*response*weights[j];
  }
  return sum;
}
@fragment fn horizontal(i: Quad) -> @location(0) vec4f { return vec4f(blur(i.uv,vec2f(4.8/f32(textureDimensions(source).x),0),true),1); }
@fragment fn vertical(i: Quad) -> @location(0) vec4f { return vec4f(blur(i.uv,vec2f(0,1.50/f32(textureDimensions(source).y)),false),1); }
`;

const GRADE = /* wgsl */`
${QUAD}
${CAMERA}
@group(0) @binding(1) var hdr: texture_2d<f32>;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var lens: sampler;

fn agx(v: vec3f) -> vec3f {
  let to2020=mat3x3f(vec3f(0.627404,0.069097,0.016391),vec3f(0.329283,0.919540,0.088013),vec3f(0.043313,0.011362,0.895595));
  let from2020=mat3x3f(vec3f(1.660491,-0.124550,-0.018151),vec3f(-0.587641,1.132900,-0.100579),vec3f(-0.072850,-0.008349,1.118730));
  let inset=mat3x3f(vec3f(0.856627,0.137319,0.111898),vec3f(0.095121,0.761242,0.076799),vec3f(0.048252,0.101439,0.811303));
  let outset=mat3x3f(vec3f(1.127100,-0.110607,-0.110899),vec3f(-0.141329,1.157824,-0.062288),vec3f(-0.032137,-0.082733,1.226120));
  let logV=clamp((log2(max(vec3f(0.00000001),inset*(to2020*v)))+12.47393)/16.5,vec3f(0),vec3f(1));
  let x=logV; let x2=x*x; let x4=x2*x2;
  let response=15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+0.4298*x2+0.1191*x-0.00232;
  return clamp(from2020*(outset*response),vec3f(0),vec3f(1));
}

@fragment fn grade(i: Quad) -> @location(0) vec4f {
  let h=textureSampleLevel(hdr,lens,i.uv,0.0).rgb;
  let b=textureSampleLevel(bloom,lens,i.uv,0.0).rgb*cam.controls.y*0.34;
  let l=dot(h,vec3f(0.2126,0.7152,0.0722));
  let shadows=vec3f(0.74,1.01,1.05);
  let highs=vec3f(1.10,1.025,0.88);
  let split=mix(shadows,highs,smoothstep(0.042,0.79,l));
  let q=(i.uv-0.5)*vec2f(1.18,0.86);
  let vignette=1.0-0.31*smoothstep(0.11,0.73,dot(q,q));
  let color=agx((h+b)*split*vignette*1.16);
  let toe=max(vec3f(0),color-vec3f(0.034,0.024,0.023)) * 1.04;
  let grain=(fract(dot(floor(i.clip.xy),vec2f(0.75487766,0.56984029)))-0.5)*0.0021;
  return vec4f(clamp(toe+grain,vec3f(0),vec3f(1)),1);
}`;

export class Shafts {
  readonly uniform: GPUBuffer;
  readonly format = navigator.gpu.getPreferredCanvasFormat();
  readonly context: GPUCanvasContext;
  private readonly pipes: GPURenderPipeline[];
  private readonly filter: GPUSampler;
  private readonly airFilter: GPUSampler;
  private readonly direction = new Vector3();
  private outputs: GPUTexture[] = [];
  private groups: GPUBindGroup[] = [];
  private previous?: GPUTexture;
  private previousAir?: GPUTexture;
  private timestamps?: { querySet: GPUQuerySet; resolve: GPUBuffer; read: GPUBuffer };
  private readBuffer?: GPUBuffer;
  private readBufferSize = 0;
  private width = 0;
  private height = 0;

  constructor(private readonly device: GPUDevice, canvas: HTMLCanvasElement) {
    this.context = canvas.getContext('webgpu')!;
    this.context.configure({ device, format: this.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST, alphaMode: 'opaque' });
    this.uniform = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.filter = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    this.airFilter = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    if (device.features.has('timestamp-query')) {
      this.timestamps = {
        querySet: device.createQuerySet({ type: 'timestamp', count: 2 }),
        resolve: device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
        read: device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
      };
    }
    this.pipes = [[FOG, 'shafts'], [COMPOSITE, 'composite'], [BLOOM, 'horizontal'], [BLOOM, 'vertical'], [GRADE, 'grade']].map(([code, entryPoint], i) => {
      const module = device.createShaderModule({ label: entryPoint, code });
      return device.createRenderPipeline({ label: entryPoint, layout: 'auto', vertex: { module, entryPoint: 'screen' }, fragment: { module, entryPoint, targets: [{ format: i === 4 ? this.format : 'rgba16float' }] } });
    });
  }

  private resize(width: number, height: number) {
    const size = (scale: number) => [Math.max(1, Math.ceil(width*scale)), Math.max(1, Math.ceil(height*scale))];
    this.outputs.forEach(t => t.destroy());
    this.outputs = [0.4,1,0.25,0.25,1].map((scale, i) => this.device.createTexture({
      label: ['Raymarch 40%', 'HDR composite', 'Bloom X', 'Bloom Y', 'AgX output'][i], size: size(scale),
      format: i === 4 ? this.format : 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    }));
    this.width = width; this.height = height;
  }

  draw(color: GPUTexture, depth: GPUTexture, air: Airlight, camera: PerspectiveCamera, time: number, flags: { fog: boolean; bloom: boolean; shadow: boolean }, winter: number, freezingJitter: boolean, timed: boolean, jitterStep?: number) {
    if (color !== this.previous || this.previousAir !== air.native) {
      if (this.width !== color.width || this.height !== color.height || !this.outputs.length) this.resize(color.width, color.height);
      this.previous = color; this.previousAir = air.native;
      const [fog, hdr, bloomX, bloomY] = this.outputs.map(t => t.createView());
      const u = { buffer: this.uniform }, d = depth.createView(), a = air.native.createView();
      this.groups = [
        bind(this.device, this.pipes[0], [u, d, a, this.airFilter]),
        bind(this.device, this.pipes[1], [u, d, color.createView(), fog, this.filter]),
        bind(this.device, this.pipes[2], [hdr, this.filter]),
        bind(this.device, this.pipes[3], [bloomX, this.filter]),
        bind(this.device, this.pipes[4], [u, hdr, bloomY, this.filter]),
      ];
    }
    const forward = camera.getWorldDirection(this.direction), e = camera.matrixWorld.elements, f = Math.tan(camera.fov * Math.PI / 360);
    const t = mod(time, LOOP);
    this.device.queue.writeBuffer(this.uniform, 0, new Float32Array([
      camera.position.x, camera.position.y, camera.position.z, t,
      forward.x, forward.y, forward.z, freezingJitter ? 0 : (jitterStep ?? Math.floor(t * 30 + 0.000001)),
      e[0]*f*camera.aspect, e[1]*f*camera.aspect, e[2]*f*camera.aspect, camera.near,
      e[4]*f, e[5]*f, e[6]*f, camera.far,
      +flags.fog, +flags.bloom, 0, winter,
      +flags.shadow, 0, 0, 0,
    ]));
    const commands = this.device.createCommandEncoder({ label: 'Forest post-processing' });
    const timing = timed ? this.timestamps : undefined;
    this.pipes.forEach((pipeline, i) => {
      if ((i === 0 && !flags.fog) || ((i === 2 || i === 3) && !flags.bloom)) return;
      const first = i === (flags.fog ? 0 : 1), last = i === 4;
      const timestampWrites = timing && (first || last) ? { querySet: timing.querySet, ...(first ? { beginningOfPassWriteIndex: 0 } : { endOfPassWriteIndex: 1 }) } : undefined;
      const pass = commands.beginRenderPass({ timestampWrites, colorAttachments: [{ view: this.outputs[i].createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0,0,0,0] }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, this.groups[i]);
      pass.draw(3);
      pass.end();
    });
    commands.copyTextureToTexture({ texture: this.outputs[4] }, { texture: this.context.getCurrentTexture() }, [this.width, this.height]);
    if (timing) {
      commands.resolveQuerySet(timing.querySet, 0, 2, timing.resolve, 0);
      commands.copyBufferToBuffer(timing.resolve, 0, timing.read, 0, 16);
    }
    this.device.queue.submit([commands.finish()]);
  }

  async gpuTime() {
    const buffer = this.timestamps?.read;
    if (!buffer) return 0;
    await buffer.mapAsync(GPUMapMode.READ);
    const times = new BigUint64Array(buffer.getMappedRange());
    const elapsed = Number(times[1]-times[0])/1e6;
    buffer.unmap();
    return elapsed;
  }

  async read() {
    const stride = Math.ceil(this.width * 4 / 256) * 256;
    const needed = stride * this.height;
    if (!this.readBuffer || this.readBufferSize !== needed) {
      this.readBuffer?.destroy();
      this.readBuffer = this.device.createBuffer({ size: needed, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      this.readBufferSize = needed;
    }
    const buffer = this.readBuffer;
    const cmd = this.device.createCommandEncoder();
    cmd.copyTextureToBuffer({ texture: this.outputs[4] }, { buffer, bytesPerRow: stride }, [this.width,this.height]);
    this.device.queue.submit([cmd.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const source = new Uint8Array(buffer.getMappedRange());
    const result = new Uint8Array(this.width*this.height*4);
    for (let y=0;y<this.height;y++) result.set(source.subarray(y*stride,y*stride+this.width*4),y*this.width*4);
    buffer.unmap();
    return result;
  }
}
