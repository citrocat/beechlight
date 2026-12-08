import {
  Box3, BufferAttribute, BufferGeometry, DataTexture, DoubleSide, DynamicDrawUsage, FloatType, Frustum,
  Group, IndirectStorageBufferAttribute, InstancedInterleavedBuffer, InstancedBufferGeometry, InterleavedBufferAttribute, Matrix4, Mesh, MeshBasicNodeMaterial,
  NearestFilter, RGBAFormat, Sphere, Vector3, type Node, type PerspectiveCamera,
} from 'three/webgpu';
import {
  attribute, cameraPosition, float, int, ivec2, mix, positionWorld,
  texture, texture3D, textureLoad, uniform, uv, varying, vec4, wgsl, wgslFn,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Airlight } from './airlight';
import { branchRadius, GAPS, MAX_BRANCHES, type Branch, type Card, type Prototype, type Tree } from './beechgen';
import { type makeFoliage } from './foliage';
import { P, SUN, TAU, swayWGSL } from './math';
import { projectSunWGSL, SUN_X, SUN_Z } from './sun';

const PACK = /* wgsl */`
fn treeColor(card: vec4f, tree: vec4f, season: vec2f, height: f32) -> f32 {
  let seed = card.z;
  let keep = tree.z > 1.5 && seed < mix(0.82,0.35,smoothstep(1.3,5.0,height));
  let drop = !keep && season.y >= mix(0.08,0.98,seed*0.79+tree.y*0.21);
  let twig = drop && fract(seed*7.17)<0.20;
  let packed = u32(seed*1023.0) | (u32(tree.y*255.0)<<10u) | (u32(tree.z)<<18u) | (u32(drop)<<20u) | (u32(twig)<<21u);
  return f32(packed);
}`;

const CANOPY = /* wgsl */`
fn cardPosition(p: vec3f, data: vec4f, corner: vec2f, n01: vec4f, n23: vec4f, base: vec4f, tree: vec4f, hinge: vec4f, time: f32, distance: f32, lod: f32, state: f32) -> vec3f {
  let center = worldTree(p,base,tree,hinge);
  let seed = data.z;
  let relative = center.xz - base.xy;
  if (tree.z < 0.5) {
    let neighbors = array<vec2f,4>(n01.xy,n01.zw,n23.xy,n23.zw);
    for (var i=0u; i<4u; i++) {
      let neighbor = neighbors[i];
      let lengthN = length(neighbor);
      if (lengthN > 0.01 && dot(relative,neighbor)/lengthN > 0.5*lengthN-(0.56+0.32*seed)) { return vec3f(0); }
    }
  }
  if (center.y >= 9.0) {
    let projection = center.xz - vec2f(${SUN_X},${SUN_Z})*center.y;
    let gaps = array<vec3f,3>(${GAPS.map((g, i) => `vec3f(${g.x},${g.z.toFixed(2)},${i === 1 ? 0.99 : 0.77})`).join(',')});
    for (var i=0u; i<3u; i++) {
      let g = gaps[i];
      let dz = (fract((projection.y-g.y)/18.0+0.5)-0.5)*18.0;
      if (length(vec2f(projection.x-g.x,dz*0.84)) < g.z+seed*0.26) { return vec3f(0); }
    }
  }
  let packed = u32(round(state));
  if ((packed&1048576u)!=0u && (packed&2097152u)==0u) { return vec3f(0); }
  let amount = smoothstep(15.0,25.0,distance)*lod;
  let density = 1.0-0.6*amount;
  let taper = min(0.14,min((density-0.4)*0.50,(1.0-density)*1.25));
  let shrink = select(select(0.0,1.0,seed<density),1.0-smoothstep(density-max(0.00001,taper),density,seed),taper>0.00001);
  if (shrink<=0.003) { return vec3f(0); }
  let effectiveArea = density-taper*(22.0/35.0);
  let size = data.w*base.z*shrink*inverseSqrt(effectiveArea);
  let flutter = sin(6.2831853*(f32(4u+u32(seed*12.0))*time/18.0+center.z/18.0)+seed*41.7);
  let angle = data.x+base.w;
  let tilt = data.y+0.20*flutter;
  let u = vec3f(cos(angle),0,sin(angle));
  let v = vec3f(-sin(angle)*cos(tilt),sin(tilt),cos(angle)*cos(tilt));
  let position = center+(corner.x*u+corner.y*v)*size;
  return vec3f(position.x, position.y-0.07*size*abs(corner.x), position.z)+sway(center,time);
}`;

const TREE = /* wgsl */`
fn worldTree(p: vec3f, base: vec4f, tree: vec4f, hinge: vec4f) -> vec3f {
  let r = p.xz-hinge.yz;
  let q = p.y-hinge.x*dot(r,r);
  let c = cos(base.w)*base.z;
  let s = sin(base.w)*base.z;
  return vec3f(base.x + p.x*c-p.z*s, q*base.z, base.y+p.x*s+p.z*c);
}
fn barkPosition(p: vec3f, base: vec4f, tree: vec4f, hinge: vec4f, time: f32, branch: vec4f, center: vec3f, distance: f32, lod: f32) -> vec3f {
  let fade = smoothstep(15.0,25.0,distance)*lod*(1.0-smoothstep(0.003,0.021,branch.y));
  let pos = worldTree(mix(p,center,fade),base,tree,hinge);
  return pos+sway(pos,time)*select(1.0,0.18,branch.z<0.5);
}
fn barkNormal(p: vec3f, n: vec3f, base: vec4f, hinge: vec4f) -> vec3f {
  let r = p.xz-hinge.yz;
  let deformed = vec3f(n.x+2.0*hinge.x*r.x*n.y,n.y,n.z+2.0*hinge.x*r.y*n.y);
  let c = cos(base.w); let s = sin(base.w);
  return normalize(vec3f(deformed.x*c-deformed.z*s,deformed.y,deformed.x*s+deformed.z*c));
}
${swayWGSL}`;

const LIGHT = /* wgsl */`
fn sphericalAmbient(n: vec3f) -> vec3f {
  let x=n.x; let y=n.y; let z=n.z;
  return vec3f(0.27,0.40,0.42)+vec3f(-0.033,-0.04,-0.03)*x+vec3f(0.14,0.183,0.193)*y+vec3f(0.04,0.10,0.12)*z
    +vec3f(0.023,0.036,0.04)*x*y+vec3f(0.041,0.062,0.061)*y*z+vec3f(0.022,0.032,0.044)*(3.0*y*y-1.0)
    +vec3f(-0.04,-0.051,-0.051)*x*z+vec3f(0.017,0.022,0.038)*(x*x-z*z);
}
const sunlight = vec3f(${SUN.x},${SUN.y},${SUN.z});
`;

const LEAF = /* wgsl */`
fn leafColor(map: vec4f, buds: vec4f, packedIn: f32, n: vec3f, p: vec3f, eye: vec3f, direct: vec4f, season: vec2f) -> vec4f {
  let packed = u32(round(packedIn));
  let seed = f32(packed&1023u)/1023.0;
  let tree = f32((packed>>10u)&255u)/255.0;
  let twig = (packed&2097152u)!=0u;
  let a = select(map.a,buds.a,twig);
  if (a <= 0.17) { discard; }
  let golden = smoothstep(0.12+tree*0.37,0.57+tree*0.37,season.x);
  let climate = mix(vec3f(0.89,1.17,0.76),mix(vec3f(5.7,2.45,0.64),vec3f(4.9,1.13,0.51),smoothstep(0.37,0.86,tree)),golden);
  let copper = mix(climate,vec3f(2.60,0.83,0.54),season.y*0.91);
  let leaf = select(map.rgb*copper,buds.rgb*vec3f(0.81,0.89,0.96),twig);
  let s = dot(n,sunlight);
  let sunFace = 0.37*abs(s)+0.23;
  let v = normalize(eye-p);
  let scatter = (0.20+0.25*abs(dot(v,sunlight)))*(0.88-0.27*s);
  let sheen = pow(1.0-abs(dot(n,v)),4.0)*(0.20+max(0.0,dot(v,-sunlight))*0.27);
  let ambient = sphericalAmbient(n)*(0.53+0.52*direct.a);
  let illumination = ambient+direct.rgb*vec3f(4.0,3.2,2.15)*(sunFace+scatter+sheen);
  let variation = mix(0.65,1.47,seed);
  let edge = pow(1.0-min(a,1.0),2.0)*sheen;
  return vec4f(leaf*illumination*variation+edge*direct.rgb*vec3f(0.16,0.23,0.068),smoothstep(0.17,0.51,a));
}
${LIGHT}`;

const BARK = /* wgsl */`
fn barkColor(base: vec3f, n: vec3f, p: vec3f, direct: vec4f, season: vec2f) -> vec4f {
  let s = max(0.0,dot(n,sunlight));
  let ground = smoothstep(0.0,2.6,p.y);
  let ambience = sphericalAmbient(n)*(0.65+0.75*direct.a)*mix(vec3f(0.54,0.79,0.69),vec3f(1.0),ground);
  let radial = (0.026+0.025*n.z+0.013*n.y)*vec3f(0.47,0.81,0.91);
  let winters = mix(vec3f(0.94,1.02,1.04),vec3f(1.04,1.10,1.28),season.y);
  let lit = base*winters*(ambience+direct.rgb*vec3f(4.3,3.48,2.55)*(0.11+0.89*s))+radial;
  return vec4f(lit,1);
}
${LIGHT}`;

const bendTree = wgsl(TREE.slice(0, TREE.indexOf('fn barkPosition')) + swayWGSL);
const cardPosition = wgslFn(CANOPY, [bendTree]);
const pack = wgslFn(PACK);
const leafColor = wgslFn(LEAF);
const barkColor = wgslFn(BARK);
const barkPosition = wgslFn(TREE.slice(TREE.indexOf('fn barkPosition'), TREE.indexOf('fn barkNormal')), [bendTree]);
const barkNormal = wgslFn(TREE.slice(TREE.indexOf('fn barkNormal'), TREE.indexOf('fn sway')));
const solarUV = wgslFn(/* wgsl */`
fn solarUV(p: vec3f, time: f32, warp: f32) -> vec3f {
  let q = p - sway(p,time)*warp;
  let s = solar(q);
  return vec3f(s.x,s.y,clamp(s.z,0.5/48.0,47.5/48.0));
}
${projectSunWGSL}
${swayWGSL}`);

const attr4 = (name: string) => attribute<'vec4'>(name,'vec4');
const attr3 = (name: string) => attribute<'vec3'>(name,'vec3');

export function forestMaterials(maps: ReturnType<typeof makeFoliage>, air: Airlight, data: DataTexture) {
  const time = uniform(0);
  const autumn = uniform(0), winter = uniform(0), lod = uniform(1), shadows = uniform(1);
  const state = vec4(autumn, winter, 0, 0).xy;
  const base = attr4('treeBase'), tree = attr4('treeInfo');
  const distance = attribute<'float'>('treeDistance', 'float');
  const mats = { leaf: new MeshBasicNodeMaterial({ side: DoubleSide, alphaToCoverage: true }), bark: new MeshBasicNodeMaterial() };
  const airMap = texture3D(air.texture);
  const sourcePosition = attr3('position');
  const packed = pack({ card: attr4('cardData'), tree, season: state, height: sourcePosition.y.mul(base.z) });
  const hinge = (index: Node<'float'>) => textureLoad(data, ivec2(int(index), int(tree.x)));
  mats.leaf.positionNode = cardPosition({ p: sourcePosition, data: attr4('cardData'), corner: uv().sub(0.5), n01: attr4('near01'), n23: attr4('near23'), base, tree, hinge: hinge(attribute<'float'>('branchID','float')), time, distance, lod, state: packed });
  const pos = positionWorld;
  const solarLookup = (warp: number) => mix(vec4(0.73, 0.76, 0.73, 0.55), vec4(airMap.sample(solarUV({ p: pos, time, warp: float(warp) }))), shadows);
  const leafNormal = wgslFn(/* wgsl */`fn cardNormal(data: vec4f, base: vec4f) -> vec3f {
    let angle=data.x+base.w;
    return vec3f(sin(angle)*sin(data.y),cos(data.y),-cos(angle)*sin(data.y));
  }`);
  mats.leaf.fragmentNode = leafColor({ map: texture(maps.leaf, uv()), buds: texture(maps.twig, uv()), packedIn: varying(packed, 'seasonBits'), n: varying(leafNormal({ data: attr4('cardData'), base })), p: pos, eye: cameraPosition, direct: solarLookup(1), season: state });
  const branch = attr4('branchData'), bent = hinge(branch.x);
  mats.bark.positionNode = barkPosition({ p: sourcePosition, base, tree, hinge: bent, time, branch, center: attr3('branchCenter'), distance, lod });
  mats.bark.fragmentNode = barkColor({ base: texture(maps.bark, uv()).rgb, n: varying(barkNormal({ p: sourcePosition, n: attr3('normal'), base, hinge: bent })), p: pos, direct: solarLookup(0), season: state });
  return { mats, time, autumn, winter, lod, shadows, updateAir: () => { airMap.value = air.texture; } };
}

function leafGeometry(cards: Card[], reduced: boolean) {
  const pos: number[] = [], uv: number[] = [], data: number[] = [], branch: number[] = [], indices: number[] = [];
  for (const c of cards) {
    if (reduced && c.seed >= 0.4) continue;
    const first = pos.length / 3;
    for (const [u, v] of (reduced ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]])) {
      pos.push(c.p.x, c.p.y, c.p.z); uv.push(u, v); data.push(c.angle, c.tilt, c.seed, c.size); branch.push(c.branch);
    }
    const triangles = reduced ? [0, 1, 2, 0, 2, 3] : [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4];
    for (const i of triangles) indices.push(first + i);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('cardData', new BufferAttribute(new Float32Array(data), 4));
  g.setAttribute('branchID', new BufferAttribute(new Float32Array(branch), 1));
  g.setIndex(indices);
  return g;
}

function woodGeometry(branches: Branch[]) {
  const data: number[] = [], positions: number[] = [], normals: number[] = [], uv: number[] = [], centers: number[] = [], indices: number[] = [];
  const tangent = new Vector3(), up = new Vector3(), side = new Vector3(), normal = new Vector3();
  for (const b of branches) {
    const sides = b.level ? b.radius > 0.09 ? 8 : 5 : 13;
    const first = positions.length / 3;
    let extent = b.points[0].y * 0.15;
    for (let row = 0; row < b.points.length; row++) {
      const p = b.points[row], t = row / (b.points.length - 1), radius = branchRadius(b, t);
      if (row) extent += p.distanceTo(b.points[row-1]) * 0.36;
      tangent.copy(b.points[Math.min(row + 1, b.points.length - 1)]).sub(b.points[Math.max(row - 1, 0)]).normalize();
      up.set(Math.abs(tangent.y) > 0.90 ? 1 : 0, Math.abs(tangent.y) > 0.90 ? 0 : 1, 0);
      side.crossVectors(tangent, up).normalize();
      up.crossVectors(side, tangent).normalize();
      for (let col = 0; col <= sides; col++) {
        const a = col * TAU / sides;
        normal.copy(up).multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a));
        const ribs = 1 + 0.035 * Math.sin(a * 3 + b.id) + (b.id === 0 ? 0.12 * Math.cos(5 * a) * Math.exp(-t * 11) : 0);
        positions.push(p.x + normal.x * radius * ribs, p.y + normal.y * radius * ribs, p.z + normal.z * radius * ribs);
        normals.push(normal.x, normal.y, normal.z);
        uv.push(col / sides, extent + b.id * 0.329);
        data.push(b.id, b.radius, b.level, b.parent);
        centers.push(p.x, p.y, p.z);
        if (row < b.points.length - 1 && col < sides) {
          const i = first + row * (sides + 1) + col;
          indices.push(i, i+1, i+sides+1, i+1, i+sides+2, i+sides+1);
        }
      }
    }
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('branchData', new BufferAttribute(new Float32Array(data), 4));
  g.setAttribute('branchCenter', new BufferAttribute(new Float32Array(centers), 3));
  g.setIndex(indices);
  return g;
}

type Batch = { mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>; attrs: InterleavedBufferAttribute[]; instances: InstancedInterleavedBuffer; partitions: PartDraw[]; indirect?: IndirectStorageBufferAttribute };
type PartDraw = { batch: Batch; slot: number; first: number; length: number; offset: number; distance: number; active: number[] };
type Candidate = { tree: Tree; tile: number; distance: number; mask: number; shift: number };
const batchGeometry = (part: Prototype['parts'][number], kind: number) => kind === 0 ? woodGeometry(part.branches) : leafGeometry(part.cards, kind === 2);

export class Forest extends Group {
  readonly data: DataTexture;
  readonly material: ReturnType<typeof forestMaterials>;
  readonly batches: Batch[] = [];
  readonly draws: PartDraw[][] = [];
  readonly candidates: Candidate[] = [];
  readonly frustum = new Frustum();
  private readonly testSphere = new Sphere();
  private readonly projectionView = new Matrix4();
  private readonly view = new Vector3();
  stats = { visible: 0, parts: 0, culled: 0, cards: 0, draws: 0 };

  constructor(readonly prototypes: Prototype[], readonly trees: Tree[], maps: ReturnType<typeof makeFoliage>, air: Airlight, indirect: boolean) {
    super();
    this.data = new DataTexture(new Float32Array(MAX_BRANCHES * trees.length * 4), MAX_BRANCHES, trees.length, RGBAFormat, FloatType);
    this.data.minFilter = this.data.magFilter = NearestFilter;
    this.updateDroop();
    this.material = forestMaterials(maps, air, this.data);
    for (const proto of prototypes) {
      this.draws[proto.id] = [];
      const count = trees.filter(t => t.prototype === proto).length * 9;
      for (let kind = 0; kind < 3; kind++) {
        const source = proto.parts.map(part => batchGeometry(part, kind));
        const groups = indirect ? [source] : source.map(geometry => [geometry]);
        for (const [groupIndex, group] of groups.entries()) {
          let geom = group[0];
          if (indirect) {
            const merged = mergeGeometries(group)!;
            geom = new InstancedBufferGeometry();
            geom.setIndex(merged.index);
            for (const [key, value] of Object.entries(merged.attributes)) geom.setAttribute(key, value);
          }
          const instances = new InstancedInterleavedBuffer(new Float32Array(count * 17 * group.length), 17).setUsage(DynamicDrawUsage);
          const attrs = [4,4,4,4,1].map((size, slot) => new InterleavedBufferAttribute(instances, size, slot * 4));
          ['treeBase','treeInfo','near01','near23','treeDistance'].forEach((name, i) => geom.setAttribute(name, attrs[i]));
          geom.instanceCount = 0;
          const mesh = new Mesh(geom, kind ? this.material.mats.leaf : this.material.mats.bark);
          mesh.frustumCulled = false;
          mesh.name = `Beech ${proto.id + 1} · ${['wood','leaves','leaves LOD'][kind]}`;
          const commands = indirect ? new IndirectStorageBufferAttribute(new Uint32Array(group.length*count*5), 5).setUsage(DynamicDrawUsage) : undefined;
          if (commands) geom.setIndirect(commands, []);
          const batch: Batch = { mesh, attrs, instances, partitions: [], indirect: commands };
          this.batches.push(batch);
          let first = 0;
          for (const [index, part] of group.entries()) {
            const length = part.index!.count;
            const draw = { batch, slot: count*index, first, length, offset: 0, distance: Infinity, active: [] as number[] };
            first += length;
            this.draws[proto.id][(indirect ? index : groupIndex)*3+kind] = draw;
            batch.partitions.push(draw);
          }
          this.add(mesh);
        }
      }
    }
  }

  updateDroop() {
    const values = this.data.image.data as Float32Array;
    for (const t of this.trees) values.set(t.droop, t.id * MAX_BRANCHES * 4);
    this.data.needsUpdate = true;
  }

  visibility(camera: PerspectiveCamera) {
    this.projectionView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projectionView, camera.coordinateSystem);
    this.candidates.length = 0;
    const start = Math.floor(camera.position.z / P) - 2;
    for (let tile = start; tile < start+9; tile++) {
      const shift = tile * P;
      for (const tree of this.trees) {
        this.testSphere.copy(tree.sphere);
        this.testSphere.center.z += shift;
        if (!this.frustum.intersectsSphere(this.testSphere)) continue;
        const distance = this.view.set(tree.x - camera.position.x, -camera.position.y, tree.z + shift - camera.position.z).length();
        let mask = 0;
        for (let i = 0; i < 8; i++) {
          this.testSphere.copy(tree.spheres[i]);
          this.testSphere.center.z += shift;
          if (this.frustum.intersectsSphere(this.testSphere)) mask |= 1 << i;
        }
        // Parts are the union used for whole-tree visibility. The enclosing sphere is only broad phase.
        if (mask) this.candidates.push({ tree, tile, distance, mask, shift });
      }
    }
    return this.candidates;
  }

  update(camera: PerspectiveCamera, cull: boolean, lod: boolean) {
    const candidates = this.visibility(camera).sort((a,b) => a.distance-b.distance || a.tree.id-b.tree.id || a.tile-b.tile);
    const stats = { visible: candidates.length, parts: 0, culled: 0, cards: 0, draws: 0 };
    for (const batch of this.batches) {
      batch.mesh.renderOrder = 10000;
      for (const group of batch.partitions) { group.offset = 0; group.distance = Infinity; group.active.length = 0; }
    }
    for (const { tree, shift, distance, mask } of candidates) {
      const reduced = lod && distance >= 25;
      for (let part = 0; part < 8; part++) {
        const rejected = cull && !(mask & (1 << part));
        if (rejected) stats.culled++;
        else {
          stats.parts++;
          stats.cards += tree.prototype.parts[part].cards.length * (reduced ? 0.4 : 1);
        }
        for (const kind of [0, reduced ? 2 : 1]) {
          const draw = this.draws[tree.prototype.id][part * 3 + kind], batch = draw.batch;
          const sphere = tree.spheres[part];
          const partDistance = Math.hypot(sphere.center.x-camera.position.x,sphere.center.y-camera.position.y,sphere.center.z+shift-camera.position.z)-sphere.radius;
          draw.distance = Math.min(draw.distance,partDistance);
          batch.mesh.renderOrder = Math.min(batch.mesh.renderOrder,10 + Math.floor(partDistance * 8));
          if (rejected && !batch.indirect) continue;
          const i = draw.slot + draw.offset++;
          if (!rejected) draw.active.push(i);
          const [base, info, near01, near23, dist] = batch.attrs;
          base.setXYZW(i, tree.x, tree.z + shift, tree.scale, tree.angle);
          info.setXYZW(i, tree.id, tree.seed, tree.prototype.kind, 0);
          near01.setXYZW(i, ...tree.neighbors[0], ...tree.neighbors[1]);
          near23.setXYZW(i, ...tree.neighbors[2], ...tree.neighbors[3]);
          dist.setX(i, distance);
        }
      }
    }
    for (const { mesh, partitions, instances, indirect } of this.batches) {
      const visible = partitions.filter(part => part.offset).sort((a,b) => a.distance-b.distance || a.first-b.first);
      mesh.visible = visible.some(p => p.active.length);
      if (!mesh.visible) continue;
      mesh.geometry.instanceCount = visible.reduce((n, p) => n+p.offset,0);
      stats.draws += visible.reduce((n,p) => n+(indirect ? p.active.length : 1),0);
      instances.clearUpdateRanges();
      for (const p of visible) instances.addUpdateRange(p.slot*instances.stride,p.offset*instances.stride);
      instances.needsUpdate = true;
      if (indirect) {
        const data = indirect.array as Uint32Array;
        const offsets: number[] = [];
        for (const p of visible) {
          // Keep first-instance and primitive numbering identical for the surviving trees in both culling modes.
          // Zero-instance calls preserve command order without running their vertex or fragment shaders.
          let keep = 0;
          for (let step=0;step<p.offset;step++) {
            const instance = p.slot+step, enabled = p.active[keep] === instance;
            if (enabled) keep++;
            data.set([p.length,+enabled,p.first,0,instance],offsets.length*5);
            offsets.push(offsets.length*20);
          }
        }
        mesh.geometry.setIndirect(indirect,offsets);
        indirect.clearUpdateRanges();
        indirect.addUpdateRange(0,offsets.length*5);
        indirect.needsUpdate = true;
      }
    }
    this.stats = stats;
  }

  audit(camera: PerspectiveCamera) {
    const candidates = new Map(this.visibility(camera).map(c => [`${c.tree.id}:${c.tile}`, c.mask]));
    // Independent support-plane test against each part's enclosing box.
    const box = new Box3(), p = new Vector3();
    let errors = 0;
    for (let tile = Math.floor(camera.position.z/P)-2; tile < Math.floor(camera.position.z/P)+7; tile++) {
      for (const tree of this.trees) {
        const mask = candidates.get(`${tree.id}:${tile}`) ?? 0;
        for (let i = 0; i < 8; i++) {
          if (mask & (1 << i)) continue;
          const sphere = tree.spheres[i];
          p.copy(sphere.center); p.z += tile*P;
          box.set(p, p);
          const outside = this.frustum.planes.some(plane => plane.distanceToPoint(box.min) < -sphere.radius);
          if (!outside) errors++;
        }
      }
    }
    return { errors, candidates };
  }
}
