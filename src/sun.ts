import { Vector3 } from 'three';
import { branchRadius, droopPoint, treePoint, type Tree } from './beechgen';
import { shadowCard } from './droop';
import { bind, upload } from './gpu';
import { SUN, P, swayAt } from './math';

export const SHADOW_SIZE = 4096;
export const SOLAR_HALF_WIDTH = 40;
export const SOLAR_HEIGHT = 20;
export const SUN_X = SUN.x / SUN.y, SUN_Z = SUN.z / SUN.y;
export const projectSunWGSL = /* wgsl */`
fn solar(p: vec3f) -> vec3f {
  let z = p.z - (${SUN_Z}) * p.y;
  return vec3f((p.x - (${SUN_X}) * p.y + ${SOLAR_HALF_WIDTH}.0) / ${2 * SOLAR_HALF_WIDTH}.0, fract(z / ${P}.0), p.y / ${SOLAR_HEIGHT}.0);
}`;

const shaders = /* wgsl */`
${projectSunWGSL}
struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) cut: vec3f,
}
struct Season { winter: f32, band: f32, _a: f32, _b: f32 }
@group(0) @binding(0) var<uniform> season: Season;
@group(0) @binding(1) var leaf: texture_2d<f32>;
@group(0) @binding(2) var twig: texture_2d<f32>;
@group(0) @binding(3) var lens: sampler;
@group(0) @binding(4) var first: texture_depth_2d;

fn coords(p: vec3f, strip: f32) -> vec4f {
  let x = (p.x - (${SUN_X}) * p.y) / ${SOLAR_HALF_WIDTH}.0;
  let z = (p.z - (${SUN_Z}) * p.y) / ${P}.0 + strip;
  return vec4f(x, 1.0 - 2.0 * z, 1.0 - p.y / ${SOLAR_HEIGHT}.0, 1.0);
}
@vertex fn wood(@location(0) p: vec3f, @builtin(instance_index) tile: u32) -> @builtin(position) vec4f {
  return coords(p, f32(tile)-1.0);
}
@vertex fn card(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32,
  @location(0) p: vec4f, @location(1) basis: vec4f, @location(2) state: vec4f) -> Vertex {
  let corners = array<vec2f,6>(vec2f(-0.5,-0.5),vec2f(0.5,-0.5),vec2f(-0.5,0.5),vec2f(-0.5,0.5),vec2f(0.5,-0.5),vec2f(0.5,0.5));
  let q = corners[vertex];
  let anchor = p.xyz;
  let u = vec3f(basis.x,0,basis.y);
  let v = vec3f(-basis.y*basis.z,basis.w,basis.x*basis.z);
  var out: Vertex;
  let z = (anchor.z - (${SUN_Z})*anchor.y)/${P}.0;
  let tile = f32(instance % 3u)-1.0-floor(z);
  out.clip = coords(anchor + p.w*(q.x*u + q.y*v), tile);
  out.uv = vec2f(q.x+0.5, 0.5-q.y);
  out.cut = state.xyz;
  return out;
}
fn covered(in: Vertex) -> bool {
  let a = textureSample(leaf,lens,in.uv).a;
  let b = textureSample(twig,lens,in.uv).a;
  let winter = !bool(in.cut.y) && season.winter >= in.cut.x;
  return select(a>0.42, b>0.39 && bool(in.cut.z), winter);
}
@fragment fn leafDepth(in: Vertex) {
  if (!covered(in)) { discard; }
}
@fragment fn accumulate(in: Vertex) -> @location(0) vec4f {
  if (!covered(in)) { discard; }
  let delta = max(0.0,(in.clip.z-textureLoad(first,vec2i(in.clip.xy),0))*${SOLAR_HEIGHT}.0);
  let layer = select(7u, 6u, delta<3.80);
  let midway = select(layer, select(5u, 4u, delta<1.36), delta<2.25);
  let low = select(midway,select(3u,2u,delta<0.50),delta<0.82);
  let index = select(low,select(1u,0u,delta<0.14),delta<0.27);
  let local = i32(index)-i32(season.band)*4;
  let bits = select(vec4f(0),vec4f(1.0/255.0), vec4i(local)==vec4i(0,1,2,3));
  return bits;
}`;

function atlas(device: GPUDevice, image: ImageData) {
  const size = [image.width, image.height];
  const result = device.createTexture({ size, format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: 'Procedural shadow atlas' });
  device.queue.writeTexture({ texture: result }, new Uint8Array(image.data), { bytesPerRow: image.width * 4 }, size);
  return result;
}

export class SunMaps {
  readonly depth: GPUTexture;
  readonly trunks: GPUTexture;
  readonly layers: [GPUTexture, GPUTexture];
  private readonly depthPipe: GPURenderPipeline;
  private readonly woodPipe: GPURenderPipeline;
  private readonly accumulatePipe: GPURenderPipeline;
  private readonly leafBind: GPUBindGroup;
  private readonly accumBind: GPUBindGroup[];
  private readonly seasons: GPUBuffer[];
  private leafBuffer?: GPUBuffer;
  private woodBuffer?: GPUBuffer;
  private cards = 0;
  private vertices = 0;

  constructor(private readonly device: GPUDevice, leafImage: ImageData, twigImage: ImageData) {
    const size = [SHADOW_SIZE, SHADOW_SIZE];
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    this.depth = device.createTexture({ label: 'First leaf depth', size, format: 'depth32float', usage });
    this.trunks = device.createTexture({ label: 'Trunk depth', size, format: 'depth32float', usage });
    this.layers = [0, 1].map(i => device.createTexture({ label: `Deep opacity layers ${i * 4}–${i * 4 + 3}`, size, format: 'rgba8unorm', usage })) as [GPUTexture, GPUTexture];
    const module = device.createShaderModule({ code: shaders, label: 'Periodic solar rasterization' });
    const attrs: GPUVertexBufferLayout = { arrayStride: 48, stepMode: 'instance', attributes: [0, 1, 2].map(i => ({ shaderLocation: i, offset: i * 16, format: 'float32x4' })) };
    const depthStencil: GPUDepthStencilState = { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' };
    this.woodPipe = device.createRenderPipeline({ label: 'Trunk depth', layout: 'auto', vertex: { module, entryPoint: 'wood', buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] }, depthStencil });
    this.depthPipe = device.createRenderPipeline({ label: 'First leaf depth', layout: 'auto', vertex: { module, entryPoint: 'card', buffers: [attrs] }, fragment: { module, entryPoint: 'leafDepth', targets: [] }, depthStencil });
    const add: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one', operation: 'add' };
    this.accumulatePipe = device.createRenderPipeline({ label: 'Deep opacity accumulation', layout: 'auto', vertex: { module, entryPoint: 'card', buffers: [attrs] }, fragment: { module, entryPoint: 'accumulate', targets: [{ format: 'rgba8unorm', blend: { color: add, alpha: add } }] } });
    const textures = [atlas(device, leafImage).createView(), atlas(device, twigImage).createView(), device.createSampler({ minFilter: 'linear', magFilter: 'linear' })];
    this.seasons = [0, 1].map(() => device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    this.leafBind = bind(device, this.depthPipe, [{ buffer: this.seasons[0] }, ...textures]);
    this.accumBind = this.seasons.map(buffer => bind(device, this.accumulatePipe, [{ buffer }, ...textures, this.depth.createView()]));
  }

  updateForest(trees: Tree[]) {
    this.leafBuffer?.destroy();
    this.woodBuffer?.destroy();
    const leaves = new Float32Array(trees.reduce((n, t) => n + t.prototype.cards.length, 0) * 36);
    const p = new Vector3(), scratch = new Vector3();
    let offset = 0;
    const wood: number[] = [];
    for (const tree of trees) {
      for (const card of tree.prototype.cards) {
        if (!shadowCard(tree, card, p, scratch)) continue;
        const [dx, dz] = swayAt(p.x, p.y, p.z, 0);
        const angle = card.angle + tree.angle;
        const threshold = 0.08 + 0.90 * (0.79 * card.seed + 0.21 * tree.seed);
        const h = Math.max(0, Math.min(1, (card.p.y * tree.scale - 1.3) / 3.7));
        const retained = tree.prototype.kind === 2 && card.seed < 0.82 - 0.47 * h * h * (3 - 2 * h);
        const twig = (card.seed * 7.17) % 1 < 0.20;
        for (let i = 0; i < 3; i++) {
          leaves[offset++] = p.x + dx; leaves[offset++] = p.y; leaves[offset++] = p.z + dz; leaves[offset++] = card.size * tree.scale;
          leaves[offset++] = Math.cos(angle); leaves[offset++] = Math.sin(angle); leaves[offset++] = Math.cos(card.tilt); leaves[offset++] = Math.sin(card.tilt);
          leaves[offset++] = threshold; leaves[offset++] = +retained; leaves[offset++] = +twig; leaves[offset++] = 0;
        }
      }
      const a = new Vector3(), b = new Vector3(), v = new Vector3(), w = new Vector3();
      const sides = 5;
      for (const branch of tree.prototype.branches) {
        if (branch.radius * tree.scale < 0.015) continue;
        for (let i = 1; i < branch.points.length; i++) {
          treePoint(droopPoint(branch.points[i - 1], tree, branch.id, scratch), tree, a);
          treePoint(droopPoint(branch.points[i], tree, branch.id, scratch), tree, b);
          v.copy(b).sub(a).normalize();
          w.crossVectors(v, Math.abs(v.y) > 0.95 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)).normalize();
          v.cross(w).normalize();
          const ra = branchRadius(branch, (i - 1) / (branch.points.length - 1)) * tree.scale;
          const rb = branchRadius(branch, i / (branch.points.length - 1)) * tree.scale;
          const tile = Math.floor((a.z - SUN_Z * a.y) / P) * P;
          function vertex(q: Vector3, radius: number, j: number) {
            const t = Math.PI * 2 * j / sides;
            p.copy(q).addScaledVector(v, Math.cos(t) * radius).addScaledVector(w, Math.sin(t) * radius);
            wood.push(p.x, p.y, p.z - tile);
          }
          for (let j = 0; j < sides; j++) {
            vertex(a, ra, j); vertex(a, ra, j + 1); vertex(b, rb, j);
            vertex(b, rb, j); vertex(a, ra, j + 1); vertex(b, rb, j + 1);
          }
        }
      }
    }
    this.cards = offset / 12;
    this.vertices = wood.length / 3;
    this.leafBuffer = upload(this.device, leaves.subarray(0, offset), GPUBufferUsage.VERTEX);
    this.woodBuffer = upload(this.device, new Float32Array(wood), GPUBufferUsage.VERTEX);
  }

  bake(winter: number, trunks = false) {
    const device = this.device;
    this.seasons.forEach((buffer, i) => device.queue.writeBuffer(buffer, 0, new Float32Array([winter, i, 0, 0])));
    const cmd = device.createCommandEncoder({ label: 'Three-pass deep opacity' });
    const depth = (texture: GPUTexture) => cmd.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: texture.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    if (trunks) {
      const pass = depth(this.trunks);
      pass.setPipeline(this.woodPipe);
      pass.setVertexBuffer(0, this.woodBuffer!);
      pass.draw(this.vertices, 3);
      pass.end();
    }
    const first = depth(this.depth);
    first.setPipeline(this.depthPipe);
    first.setBindGroup(0, this.leafBind);
    first.setVertexBuffer(0, this.leafBuffer!);
    first.draw(6, this.cards);
    first.end();
    for (let i = 0; i < 2; i++) {
      const pass = cmd.beginRenderPass({ colorAttachments: [{ view: this.layers[i].createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(this.accumulatePipe);
      pass.setBindGroup(0, this.accumBind[i]);
      pass.setVertexBuffer(0, this.leafBuffer!);
      pass.draw(6, this.cards);
      pass.end();
    }
    device.queue.submit([cmd.finish()]);
  }
}
