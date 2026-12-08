import { HalfFloatType, RepeatWrapping, Storage3DTexture, type WebGPURenderer } from 'three/webgpu';
import { nativeTexture, bind, nextFrame } from './gpu';
import { projectSunWGSL, SHADOW_SIZE, SOLAR_HEIGHT, type SunMaps } from './sun';

export const AIR_XY = 512;
export const AIR_Z = 48;
export const AIR_SLICES = 8;

const compute = /* wgsl */`
@group(0) @binding(0) var<uniform> settings: vec4u;
@group(0) @binding(1) var first: texture_depth_2d;
@group(0) @binding(2) var stems: texture_depth_2d;
@group(0) @binding(3) var low: texture_2d<f32>;
@group(0) @binding(4) var high: texture_2d<f32>;
@group(0) @binding(5) var light: texture_storage_3d<rgba16float,write>;

fn sliceCount(x: f32, begin: f32, end: f32) -> f32 {
  return clamp((x-begin)/(end-begin),0.0,1.0);
}

fn transmit(texel: vec2i, h: f32) -> vec4f {
  let f = textureLoad(first,texel,0);
  let trunk = textureLoad(stems,texel,0);
  let d = (1.0-h-f)*${SOLAR_HEIGHT}.0;
  let hard = select(0.06,1.0,1.0-h <= trunk+0.0028);
  if (d < -0.08) { return vec4f(vec3f(hard), hard); }
  let a = textureLoad(low,texel,0)*255.0;
  let b = textureLoad(high,texel,0)*255.0;
  let wa = vec4f(sliceCount(d,-0.08,0.14),sliceCount(d,0.122,0.27),sliceCount(d,0.24,0.5),sliceCount(d,0.45,0.82));
  let wb = vec4f(sliceCount(d,0.75,1.36),sliceCount(d,1.25,2.25),sliceCount(d,2.10,3.8),sliceCount(d,3.60,7.5));
  let n = dot(a,wa)+dot(b,wb);
  let transmitted = exp(-vec3f(0.31,0.225,0.49)*n);
  return vec4f(hard*transmitted, hard*exp(-0.47*n));
}

@compute @workgroup_size(8,8,1) fn bake(@builtin(global_invocation_id) id: vec3u) {
  let layer = id.z+settings.x;
  let uv = (vec2f(id.xy)+0.5)/${AIR_XY}.0;
  let h = (f32(layer)+0.5)/${AIR_Z}.0;
  var sum = vec4f(0);
  for (var yy = 0u; yy < 4u; yy++) {
    for (var xx = 0u; xx < 4u; xx++) {
      let seed = (id.x*17u+id.y*31u+xx*23u+yy*37u)*1664525u+1013904223u;
      let jitter = vec2f(f32(seed>>24u),f32((seed>>16u)&255u))/255.0-0.5;
      let offset = (vec2f(f32(xx),f32(yy))-1.5+jitter*0.64)*vec2f(0.0325/80.0,0.0325/18.0);
      let pos = vec2f(clamp(uv.x+offset.x,0.0,0.99999),fract(uv.y+offset.y));
      sum += transmit(vec2i(pos*${SHADOW_SIZE}.0),h);
    }
  }
  textureStore(light,vec3i(vec2i(id.xy),i32(layer)),sum/16.0);
}`;

export const sampleAirWGSL = /* wgsl */`
${projectSunWGSL}
fn sampleAir(volume: texture_3d<f32>, lens: sampler, p: vec3f) -> vec4f {
  let uvw = solar(p);
  let floorLayer = clamp(uvw.z,0.5/48.0,47.5/48.0);
  let nearBoundary = min(uvw.y,1.0-uvw.y)*512.0;
  let a = textureSampleLevel(volume,lens,vec3f(uvw.xy,floorLayer),0.0);
  if (nearBoundary >= 0.5) { return a; }
  let farEdge = select(0.5/512.0,511.5/512.0,uvw.y<0.5);
  let b = textureSampleLevel(volume,lens,vec3f(uvw.x,farEdge,floorLayer),0.0);
  return mix(a,b,0.5-nearBoundary);
}`;

export class Airlight {
  private readonly textures: Storage3DTexture[] = [];
  private readonly pipeline: GPUComputePipeline;
  private readonly groups: GPUBindGroup[][] = [];
  private front = 0;
  private back = 0;
  private layer = AIR_Z;

  constructor(private readonly renderer: WebGPURenderer, private readonly device: GPUDevice, maps: SunMaps) {
    const module = device.createShaderModule({ code: compute, label: '4 × 4 solar-transmittance compute' });
    this.pipeline = device.createComputePipeline({ label: 'Airlight volume', layout: 'auto', compute: { module, entryPoint: 'bake' } });
    const source = [maps.depth, maps.trunks, ...maps.layers].map(t => t.createView());
    for (let i = 0; i < 2; i++) {
      const texture = new Storage3DTexture(AIR_XY, AIR_XY, AIR_Z);
      texture.name = `Solar volume ${i + 1}`;
      texture.type = HalfFloatType;
      texture.wrapT = RepeatWrapping;
      texture.generateMipmaps = false;
      renderer.initTexture(texture);
      this.textures.push(texture);
      this.groups.push([]);
      for (let z = 0; z < AIR_Z; z += AIR_SLICES) {
        const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(buffer, 0, new Uint32Array([z, 0, 0, 0]));
        this.groups[i].push(bind(device, this.pipeline, [{ buffer }, ...source, nativeTexture(renderer, texture).createView({ mipLevelCount: 1 })]));
      }
    }
  }

  get texture() { return this.textures[this.front]; }
  get native() { return nativeTexture(this.renderer, this.texture); }
  get busy() { return this.layer < AIR_Z; }

  start() {
    this.back = 1 - this.front;
    this.layer = 0;
  }

  step() {
    if (!this.busy) return false;
    const encoder = this.device.createCommandEncoder({ label: `Airlight ${this.layer}–${this.layer + AIR_SLICES - 1}` });
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.groups[this.back][this.layer / AIR_SLICES]);
    pass.dispatchWorkgroups(AIR_XY / 8, AIR_XY / 8, AIR_SLICES);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
    this.layer += AIR_SLICES;
    if (this.busy) return false;
    this.front = this.back;
    return true;
  }

  finishSync() {
    while (this.busy) this.step();
  }

  async finish() {
    while (this.busy) {
      this.step();
      await this.device.queue.onSubmittedWorkDone();
      await nextFrame();
    }
  }
}
