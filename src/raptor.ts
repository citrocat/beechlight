import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshBasicNodeMaterial, Vector3 } from 'three/webgpu';
import { Fn, attribute, cameraPosition, dot, float, normalWorld, positionWorld, select, smoothstep, uv, vec3, vec4 } from 'three/tsl';
import { LOOP, TAU, clamp, hash, mix, mod, smooth } from './math';
import { type Outline, type Point, spline } from './outline-data';

export type Feather = { root: Point; dir: Point; curve: number; length: number; width: number; side: number; kind: number; seed: number };
export type Rig = { feathers: Feather[]; leading: Point[]; body: Point[]; knots: number[] };
const mirrored = (half: Point[]): Point[] => half.concat(half.slice(1, -1).reverse().map(([x, y]) => [-x, y]));

function inside(polygon: Point[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function featherAxis(root: Point, dir: Point, curve: number, length: number): Point {
  return [root[0] + dir[0] * length - dir[1] * curve * length ** 2, root[1] + dir[1] * length + dir[0] * curve * length ** 2];
}

export function fitRaptor(outline: Outline): Rig {
  const wing = spline(outline.wing, true), tail = spline(mirrored(outline.tail), true);
  const leading = outline.wing.slice(0, Math.max(3, outline.wing.findIndex(p => p[0] === Math.max(...outline.wing.map(v => v[0]))) + 1));
  const leadingAt = (x: number) => {
    const throat = wing.filter(p => Math.abs(p[0] - x) < 0.03);
    return throat.length ? Math.max(...throat.map(p => p[1])) : 0.15;
  };
  const feathers: Feather[] = [];
  function fit(root: Point, angle: number, side: number, kind: number, index: number, size: number, boundary: Point[], width: number) {
    const seed = hash(index + 2814), dir: Point = [Math.sin(angle), -Math.cos(angle)];
    const curve = (kind === 0 ? 0.60 : 0.24) * (0.55 + seed);
    let length = 0.015;
    if (inside(boundary, ...root)) {
      while (length < 1.4 && inside(boundary, ...featherAxis(root, dir, curve, length))) length += 0.008;
      let lo = length - 0.008, hi = length;
      for (let i = 0; i < 7; i++) {
        const m = (lo + hi) / 2;
        if (inside(boundary, ...featherAxis(root, dir, curve, m))) lo = m;
        else hi = m;
      }
      length = lo;
    }
    feathers.push({ root, dir, curve, length: Math.max(0.025, length * size), width, side, kind, seed });
  }
  const wrist = clamp(outline.wrist[0], 0.32, 0.76), palm = clamp(outline.palm[0], wrist + 0.05, 0.91);
  const boneFront = spline([[0.075, 0.125], [wrist * 0.53, leadingAt(wrist * 0.53) - 0.066], [wrist, outline.wrist[1]], [palm, outline.palm[1]], leading.at(-1)!], false);
  const spar = (x: number) => boneFront.reduce((best, p) => Math.abs(p[0] - x) < Math.abs(best[0] - x) ? p : best)[1];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 10; i++) {
      const u = i / 9, x = mix(wrist, palm + 0.035, u);
      fit([x, spar(x) - 0.086 - 0.03 * u], mix(0.21, 1.73, u), side, 0, i, 1, wing, mix(0.065, 0.045, u));
    }
    for (let i = 0; i < 14; i++) {
      const x = mix(0.157, wrist + 0.027, i / 13);
      fit([x, spar(x) - 0.099], mix(-0.11, 0.13, i / 13), side, 1, i + 20, 1, wing, 0.058);
    }
    for (let i = 0; i < 4; i++) fit([0.085 + 0.023 * i, spar(0.085 + 0.023 * i) - 0.06], -0.11, side, 2, i + 40, 1, wing, 0.065);
    for (const [layer, count] of [[3, 31], [4, 30]]) {
      for (let i = 0; i < count; i++) {
        const u = i / (count - 1), x = mix(0.09, palm + 0.08, u);
        const row = i % 2;
        fit([x, Math.min(leadingAt(x) - 0.02, spar(x) + 0.022 - 0.075 * row)], 0.10 + 0.95 * u ** 3, side, layer, i + 60 * layer, (row ? 0.60 : 0.42) + 0.13 * hash(i + layer), wing, 0.065 - 0.022 * u);
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const u = 2 * i / 11 - 1;
    fit([u * 0.024, -0.257], u * 0.50, 0, 5, i + 400, 1, tail, 0.055);
  }
  return { feathers, leading, body: spline(mirrored(outline.body), true), knots: [0.06, wrist * 0.52, wrist, palm] };
}

export function flapAt(time: number) {
  const t = mod(time, LOOP);
  const burst = (start: number, end: number, cycles: number) => {
    const local = clamp((t - start) / (end - start));
    const envelope = smooth(0, 0.10, local) * (1 - smooth(0.85, 1, local));
    return [local * cycles * TAU, envelope] as const;
  };
  const first = burst(0.32, 5.72, 7), second = burst(8.1, 13.50, 7);
  return first[1] > 0 ? first : second;
}

export function flightPosition(time: number, out = new Vector3()) {
  const a = TAU * mod(time, LOOP) / LOOP;
  const weave = Math.sin(a);
  return out.set(-0.85 + 1.19 * weave, 6.54 + 0.38 * Math.cos(a) - 0.13 * Math.sin(2 * a), time + 5.47 - 0.42 * weave + 0.26 * Math.cos(a));
}

export function birdPose(time: number) {
  const a = TAU * mod(time, LOOP) / LOOP;
  const frequency = TAU / LOOP;
  const vx = 1.19 * frequency * Math.cos(a), vz = 1 + frequency * (-0.42 * Math.cos(a) - 0.26 * Math.sin(a));
  const ax = -1.19 * frequency ** 2 * Math.sin(a), az = frequency ** 2 * (0.42 * Math.sin(a) - 0.26 * Math.cos(a));
  const curvature = (vz * ax - vx * az) / Math.pow(vx * vx + vz * vz, 1.5);
  const [phase, amp] = flapAt(time);
  const yaw = 0.40 * Math.atan2(vx, vz), bank = 0.40 * Math.tanh(curvature * 5.2);
  return { phase, amp, yaw, bank, position: flightPosition(time) };
}
export type Pose = ReturnType<typeof birdPose>;

export function featherPoint(f: Feather, u: number, v: number, rig: Rig, pose: Pose, out: Vector3) {
  const l = f.length * v, axis = featherAxis(f.root, f.dir, f.curve, l);
  const side = f.side || 1;
  let x = axis[0] - f.dir[1] * f.width * u * 0.5;
  let z = axis[1] + f.dir[0] * f.width * u * 0.5;
  const [k0, k1, k2, k3] = rig.knots;
  const upper = smooth(k0, k1, x), fore = smooth(k1, k2, x), hand = smooth(k2, k3 + 0.19, x);
  const wave = 0.12 + pose.amp * (0.24 * upper * Math.sin(pose.phase) + 0.37 * fore * Math.sin(pose.phase - 0.56) + 0.41 * hand * Math.sin(pose.phase - 1.21));
  let y = f.kind === 3 ? 0.031 : f.kind === 4 ? -0.043 : -0.004;
  y += (0.028 * (1 - u * u) - 0.036 * v * v) + (f.seed - 0.5) * 0.021;
  if (f.side) {
    y += x * Math.sin(wave) - 0.15 * hand * hand;
    const fold = smooth(0.0, 0.85, -Math.cos(pose.phase)) * pose.amp;
    const turn = 0.44 * fold * hand;
    z -= (x - k2) * turn;
    x *= Math.cos(wave) * (1 - 0.15 * hand * fold);
    if (f.kind === 0) {
      const slot = (0.31 + 0.69 * fold) * v * v;
      y += (f.seed - 0.5) * 0.092 * slot + u * 0.024 * slot;
      z += (f.seed - 0.5) * 0.043 * slot;
    }
  } else {
    y += 0.06 * Math.abs(x) + 0.060 * pose.amp * v * Math.sin(pose.phase - 0.50);
  }
  return out.set(side * x, y, z);
}

function featherGeometry(rig: Rig) {
  const positions = new Float32Array(rig.feathers.length * 18 * 3);
  const coords: number[] = [], info: number[] = [], indices: number[] = [];
  for (const f of rig.feathers) {
    const offset = coords.length / 2;
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 3; col++) {
        coords.push(col / 2, row / 5);
        info.push(f.kind, f.seed);
        if (row < 5 && col < 2) {
          const a = offset + row * 3 + col;
          indices.push(a, a + 1, a + 4, a, a + 4, a + 3);
        }
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(positions, 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(coords), 2));
  g.setAttribute('feather', new BufferAttribute(new Float32Array(info), 2));
  g.setIndex(indices);
  return g;
}

function bodyGeometry(rig: Rig) {
  const positions: number[] = [], coords: number[] = [], info: number[] = [], index: number[] = [];
  const min = Math.min(...rig.body.map(p => p[1])), max = Math.max(...rig.body.map(p => p[1]));
  for (let i = 0; i <= 32; i++) {
    const t = i / 32, z = mix(min, max, t), n = rig.body.filter(p => Math.abs(p[1] - z) < 0.016);
    const width = Math.max(0.002, ...n.map(p => p[0])) * Math.sin(Math.PI * clamp(t, 0.025, 0.975)) ** 0.25;
    for (let j = 0; j <= 16; j++) {
      const a = TAU * j / 16;
      positions.push(Math.sin(a) * width, Math.cos(a) * width * (t > 0.76 ? 1.06 : 0.88) + 0.011, z);
      coords.push(j / 16, t);
      info.push(6, 0.5);
      if (i < 32 && j < 16) {
        const p = i * 17 + j;
        index.push(p, p + 17, p + 1, p + 1, p + 17, p + 18);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(coords), 2));
  g.setAttribute('feather', new BufferAttribute(new Float32Array(info), 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function plumage() {
  const m = new MeshBasicNodeMaterial({ side: DoubleSide });
  m.fragmentNode = Fn(() => {
  const f = attribute<'vec2'>('feather', 'vec2'), kind = f.x, seed = f.y, p = uv();
  const axis = p.x.sub(0.5), v = p.y;
  const barb = v.mul(363).add(axis.abs().mul(13)).add(seed.mul(12)).sin().mul(0.5).add(0.5);
  const width = smoothstep(-0.12, 0.17, v).mul(float(1).sub(smoothstep(0.74, 1.015, v.add(axis.mul(0.11))))).mul(0.46);
  const notch = barb.pow(19).mul(smoothstep(0.38, 0.94, v)).mul(0.05);
  axis.abs().greaterThan(width.sub(notch)).and(kind.lessThan(5.5)).discard();
  const band = smoothstep(-0.42, 0.44, v.mul(29).add(seed.mul(2.1)).add(axis.mul(axis).mul(6)).sin());
  const n = normalWorld.normalize(), view = cameraPosition.sub(positionWorld).normalize();
  const grazing = float(1).sub(dot(n, view).abs()).pow(2.1);
  const edge = float(1).sub(smoothstep(0.002, 0.026, width.sub(axis.abs())));
  const exposed = kind.lessThan(2).or(kind.equal(5));
  const glow = select(exposed.and(v.greaterThan(0.37)), float(0.025).add(edge.mul(0.26)).add(grazing.mul(0.10)), float(0.001)).mul(band.mul(0.68).add(0.32));
  const shaft = float(1).sub(smoothstep(0, 0.035, axis.abs())).mul(float(1).sub(v)).mul(0.006);
  const breast = v.mul(73).add(p.x.mul(41)).sin().mul(v.mul(49).sub(p.x.mul(35)).sin()).mul(0.19).add(0.82);
  const cover = vec3(0.014, 0.0095, 0.006).mul(select(kind.greaterThan(5.5), breast, band.mul(0.67).add(barb.mul(0.12)).add(0.39)));
  return vec4(cover.add(vec3(1.33, 0.63, 0.22).mul(glow.add(shaft))).add(vec3(0.010, 0.016, 0.018).mul(grazing)), 1);
  })();
  return m;
}

export class Raptor extends Group {
  rig: Rig;
  flight: Mesh;
  body: Mesh;
  readonly material = plumage();
  private readonly point = new Vector3();

  constructor(outline: Outline) {
    super();
    this.rig = fitRaptor(outline);
    this.flight = new Mesh(featherGeometry(this.rig), this.material);
    this.body = new Mesh(bodyGeometry(this.rig), this.material);
    this.flight.frustumCulled = this.body.frustumCulled = false;
    this.add(this.flight, this.body);
  }

  update(time: number) {
    const pose = birdPose(time);
    this.position.copy(pose.position);
    this.rotation.set(0, pose.yaw, -pose.bank, 'YXZ');
    const pos = this.flight.geometry.getAttribute('position') as BufferAttribute;
    let i = 0;
    for (const f of this.rig.feathers) {
      for (let row = 0; row < 6; row++) {
        for (let col = 0; col < 3; col++) {
          const p = featherPoint(f, col - 1, row / 5, this.rig, pose, this.point);
          pos.setXYZ(i++, p.x, p.y, p.z);
        }
      }
    }
    pos.needsUpdate = true;
    this.flight.geometry.computeVertexNormals();
  }

  setOutline(outline: Outline) {
    this.rig = fitRaptor(outline);
    this.flight.geometry.dispose();
    this.body.geometry.dispose();
    this.flight.geometry = featherGeometry(this.rig);
    this.body.geometry = bodyGeometry(this.rig);
  }
}
