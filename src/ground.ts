import { AdditiveBlending, BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { attribute, cameraPosition, cameraWorldMatrix, positionWorld, uv, vec2, wgslFn } from 'three/tsl';
import { random } from './math';
import { type forestMaterials } from './forest';

const earth = wgslFn(/* wgsl */`
fn earth(p: vec3f, autumn: f32, winter: f32) -> vec4f {
  let z=fract(p.z/18.0)*6.2831853;
  let edge=smoothstep(1.05,2.62,abs(p.x+0.26*sin(z)+0.12*cos(2.0*z)));
  let stone=fract(sin(dot(floor(vec2f(p.x,z)*vec2f(83,250)),vec2f(13.173,77.16)))*43758.5453);
  let mottling=sin(p.x*7.3+z*19.0)*cos(z*13.0-p.x*6.0)*0.5+0.5;
  let trail=mix(vec3f(0.095,0.087,0.054),vec3f(0.138,0.147,0.15),winter*0.65);
  let moss=mix(vec3f(0.031,0.073,0.041),vec3f(0.14,0.062,0.028),autumn);
  let hoar=mix(moss,vec3f(0.37,0.47,0.53),winter*smoothstep(0.31,0.73,mottling+0.16*stone));
  return vec4f(mix(trail,hoar,edge)*(0.70+0.45*stone+0.20*mottling),1);
}`);

export function makeGround(materials: ReturnType<typeof forestMaterials>) {
  const geometry = new PlaneGeometry(150, 224);
  geometry.rotateX(-Math.PI/2);
  const ground = new Mesh(geometry, new MeshBasicNodeMaterial());
  ground.material.fragmentNode = earth({ p: positionWorld, autumn: materials.autumn, winter: materials.winter });
  ground.position.z = 19;
  return ground;
}

const dustPosition = wgslFn(/* wgsl */`
fn dustPosition(a: vec4f, tile: f32, q: vec2f, time: f32, winter: f32, right: vec3f, up: vec3f, eye: vec3f) -> vec3f {
  let cycle=time/18.0;
  let phase=6.2831853*(cycle+a.w+a.z/18.0);
  let fall=fract(a.y-cycle);
  let y=mix(0.54+a.y*15.0+0.40*sin(phase*2.0),fall*15.0,winter);
  let p=vec3f(a.x+sin(phase)*mix(0.24,0.64,winter),y,a.z+tile*18.0+0.61*cos(phase));
  let gate=smoothstep(0.0,0.055,fall)*(1.0-smoothstep(0.95,1.0,fall));
  let sparkle=pow(0.5+0.5*sin(phase*4.0+a.w*11.0),3.1);
  let size=mix(0.009+0.014*sparkle,0.022+0.032*a.w,winter)*mix(1.0,gate,winter);
  let close=smoothstep(2.2,4.5,length(p-eye));
  return p+(right*q.x+up*q.y)*size*close;
}`);
const dustColor = wgslFn(/* wgsl */`
fn dustColor(q: vec2f, p: vec3f, a: vec4f, time: f32, winter: f32, eye: vec3f) -> vec4f {
  let r=length(q*2.0);
  if (r > 1.0) { discard; }
  let phase=6.2831853*(time/18.0 + a.w + a.z/18.0);
  let twinkle=0.10+0.90*pow(0.5+0.5*sin(phase*5.0),3.0);
  let light=0.18+1.30*pow(max(0.0,cos((p.x+p.y*0.34)*0.88)),7.0);
  let intensity=mix(0.64*twinkle*light,0.82,winter)*(1.0-smoothstep(22.0,38.0,length(p-eye)));
  let chroma=mix(vec3f(1.15,1.06,0.72),vec3f(0.78,0.98,1.35),winter);
  return vec4f(chroma, intensity*pow(max(0.0,1.0-r),mix(1.50,0.58,winter)));
}`);

export function makeDust(materials: ReturnType<typeof forestMaterials>) {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0,0,1,0,1,1,0,1]), 2));
  g.setIndex([0,1,2,0,2,3]);
  const rand = random(38501), data: number[] = [], tiles: number[] = [];
  const count = 1750;
  for (let i=0;i<count;i++) {
    const a = [(rand()-0.5)*39, rand(), rand()*18, rand()];
    for (let tile=-1;tile<=4;tile++) { data.push(...a); tiles.push(tile); }
  }
  g.setAttribute('speck', new InstancedBufferAttribute(new Float32Array(data), 4));
  g.setAttribute('tile', new InstancedBufferAttribute(new Float32Array(tiles), 1));
  g.instanceCount = tiles.length;
  const m = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending });
  const a = attribute<'vec4'>('speck','vec4'), q = uv().sub(vec2(0.5));
  const cameraRight = wgslFn('fn cameraRight(m: mat4x4f) -> vec3f { return m[0].xyz; }');
  const cameraUp = wgslFn('fn cameraUp(m: mat4x4f) -> vec3f { return m[1].xyz; }');
  m.positionNode = dustPosition({ a, tile: attribute<'float'>('tile','float'), q, time: materials.time, winter: materials.winter, right: cameraRight({ m: cameraWorldMatrix }), up: cameraUp({ m: cameraWorldMatrix }), eye: cameraPosition });
  m.fragmentNode = dustColor({ q, p: positionWorld, a: a.toVarying(), time: materials.time, winter: materials.winter, eye: cameraPosition });
  const mesh = new Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10000;
  return mesh;
}
