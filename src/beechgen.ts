import { Box3, Sphere, Vector3 } from 'three';
import { P, SUN, TAU, clamp, hash, mix, mod, random, ring, smooth } from './math';

export type Branch = { id: number; parent: number; level: number; points: Vector3[]; children: number[]; radius: number; tipRadius: number };
export type Card = { p: Vector3; size: number; angle: number; tilt: number; seed: number; branch: number };
export type Part = { sphere: Sphere; cards: Card[]; branches: Branch[] };
export type Prototype = { id: number; height: number; kind: number; branches: Branch[]; cards: Card[]; parts: Part[]; sphere: Sphere };
export type Tree = { id: number; prototype: Prototype; x: number; z: number; scale: number; angle: number; seed: number; neighbors: [number, number][]; droop: Float32Array; spheres: Sphere[]; sphere: Sphere };
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const PIPE = 2.4;
export const MAX_BRANCHES = 2048;
export const GAPS = [new Vector3(-1.72, 0, 3.0), new Vector3(2.93, 0, 8.65), new Vector3(-1.33, 0, 14.8)];

const bend = (a: Vector3, m: Vector3, b: Vector3, t: number) => new Vector3().addScaledVector(a, (1 - t) ** 2).addScaledVector(m, 2 * t * (1 - t)).addScaledVector(b, t * t);

function beech(id: number): Prototype {
  const kind = id < 4 ? 0 : id < 6 ? 1 : 2;
  const height = [16, 13, 12][kind], bare = [0.60, 0.30, 0.22][kind], count = [18_000, 9_000, 5_000][kind];
  const rand = random(75713 + 4353 * id);
  const branches: Branch[] = [], tips: { branch: Branch; across: number; spread: number }[] = [];
  const rootSwing = rand() * TAU;
  const stem = (t: number) => new Vector3(Math.sin(rootSwing + t * 4.8) * t * 0.36, height * t, Math.cos(rootSwing + t * 3.6) * t * 0.37);

  function add(parent: number, level: number, points: Vector3[], tipRadius: number) {
    const branch = { id: branches.length, parent, level, points, children: [], radius: tipRadius, tipRadius };
    branches.push(branch);
    if (parent >= 0) branches[parent].children.push(branch.id);
    return branch;
  }

  function shoots(parent: Branch, a: Vector3, m: Vector3, b: Vector3, azimuth: number, length: number, level: number, layers: number, bareLimb: number) {
    const count = level === 1 ? 6 : level === 2 ? 4 : 3;
    const sections = [0, ...Array.from({ length: count }, (_, i) => mix(bareLimb, 0.92, i / (count - 1))), 1];
    let branch = parent;
    for (let i = 0; i < sections.length - 1; i++) {
      const start = sections[i], end = sections[i + 1];
      const tipRadius = level === 1 ? 0.013 : level === 2 ? 0.009 : 0.0065;
      branch = add(branch.id, level, [bend(a, m, b, start), bend(a, m, b, (start + end) / 2), bend(a, m, b, end)], tipRadius);
      if (i === sections.length - 2 || (level >= 3 && i > 0) || (level === 2 && i >= 2)) tips.push({ branch, across: azimuth, spread: length * (level <= 2 ? 0.19 : 0.51) });
      if (i >= sections.length - 2 || level >= layers) continue;
      const origin = branch.points[2];
      const sign = (i + level + id) % 2 === 0 ? -1 : 1;
      const theta = azimuth + sign * mix(0.42, 1.16, rand());
      const l = length * (0.23 + (1 - end) * 0.47) * mix(0.72, 1.29, rand());
      const lift = (kind === 2 ? 0.026 : 0.12) * l * (rand() - 0.32) + (level === 1 ? 0.28 * rand() : 0);
      const v = new Vector3(Math.cos(theta) * l, lift, Math.sin(theta) * l);
      const mid = origin.clone().addScaledVector(v, 0.46);
      mid.y += l * (kind === 2 ? 0.04 : 0.18);
      const finish = origin.clone().add(v);
      if (level + 1 < layers) {
        shoots(branch, origin, mid, finish, theta, l, level + 1, layers, 0.24);
      } else {
        const terminal = add(branch.id, level + 1, [origin, mid, finish], 0.006);
        tips.push({ branch: terminal, across: theta, spread: l * 0.86 });
      }
    }
  }

  const forks = 7 + id % 2;
  let trunk = -1;
  let previous = 0;
  for (let i = 0; i < forks; i++) {
    const f = mix(bare, 0.94, i / (forks - 1));
    const a = stem(f), angle = rootSwing + i * GOLDEN_ANGLE + (rand() - 0.5) * 0.28;
    const steps = i === 0 ? 8 : 3;
    trunk = add(trunk, 0, Array.from({ length: steps + 1 }, (_, s) => stem(mix(previous, f, s / steps))), 0.033).id;
    const width = [4.22, 4.74, 4.55][kind] * mix(1.04, 0.38, i / (forks - 1)) * mix(0.76, 1.20, rand());
    const v = new Vector3(Math.cos(angle) * width, Math.min(height * (0.98 - f), height * mix(0.064, 0.184, rand())), Math.sin(angle) * width);
    const center = a.clone().addScaledVector(v, 0.40);
    center.y += kind === 2 ? 0.15 : height * (kind === 1 && i < 2 ? 0.018 : 0.076);
    shoots(branches[trunk], a, center, a.clone().add(v), angle, width, 1, i % 3 === 0 ? 3 : 4, mix(0.25, 0.45, rand()));
    previous = f;
  }
  const crown = add(trunk, 0, [stem(previous), stem(0.972), stem(1)], 0.012);
  tips.push({ branch: crown, across: rootSwing, spread: 0.46 });

  for (let i = branches.length - 1; i >= 0; i--) {
    const b = branches[i];
    if (b.children.length) b.tipRadius = Math.pow(b.children.reduce((sum, child) => sum + branches[child].radius ** PIPE, 0), 1 / PIPE);
    b.radius = b.tipRadius * (b.children.length ? 1 : (b.level === 0 ? 1.5 : 1.18));
  }
  const scaleRadii = (kind === 0 ? mix(0.34, 0.56, rand()) : kind === 1 ? 0.31 : 0.33) / branches[0].radius;
  for (const b of branches) {
    b.radius *= scaleRadii;
    b.tipRadius *= scaleRadii;
  }

  const cards: Card[] = [];
  const tipWeights = tips.map(({ branch, spread }) => Math.max(0.22, spread) * (branch.level < 3 ? 1.6 : 1));
  const sum = tipWeights.reduce((a, b) => a + b, 0);
  let shares = 0;
  for (let i = 0; i < tips.length; i++) {
    const { branch, across, spread } = tips[i];
    shares += tipWeights[i];
    const end = i === tips.length - 1 ? count : Math.round(shares / sum * count);
    const tip = branch.points.at(-1)!;
    const radius = (kind === 2 ? 0.55 : 0.43) + spread * (kind === 2 ? 1.42 : 1.28);
    while (cards.length < end) {
      const angle = rand() * TAU, r = Math.sqrt(rand());
      const longitudinal = Math.cos(angle) * r * radius * 1.13;
      const transverse = Math.sin(angle) * r * radius * (kind === 2 ? 0.85 : 0.80);
      const x = tip.x + Math.cos(across) * longitudinal - Math.sin(across) * transverse;
      const z = tip.z + Math.sin(across) * longitudinal + Math.cos(across) * transverse;
      const curl = (rand() + rand() - 1) * radius * (kind === 2 ? 0.22 : 0.57) + 0.16 * transverse;
      cards.push({ p: new Vector3(x, tip.y + curl, z), size: mix(0.125, 0.305, rand()) * (kind === 2 ? 1.47 : 1), angle: rand() * TAU, tilt: (rand() - 0.5) * (kind === 2 ? 0.47 : 1.43), seed: rand(), branch: branch.id });
    }
  }
  const parts = partition(cards, branches);
  const box = new Box3();
  for (const { sphere } of parts) box.expandByPoint(sphere.center.clone().addScalar(sphere.radius)).expandByPoint(sphere.center.clone().addScalar(-sphere.radius));
  return { id, kind, height, branches, cards, parts, sphere: box.getBoundingSphere(new Sphere()) };
}

function partition(cards: Card[], branches: Branch[]) {
  const centroids = Array.from({ length: 8 }, (_, i) => cards[Math.floor(cards.length * (i + 0.5) / 8)].p.clone());
  const nearest = (p: Vector3) => {
    let min = Infinity, index = 0;
    for (let i = 0; i < 8; i++) {
      const d = p.distanceToSquared(centroids[i]);
      if (d < min) { min = d; index = i; }
    }
    return index;
  };
  for (let iteration = 0; iteration < 7; iteration++) {
    const sums = Array.from({ length: 8 }, () => new Vector3()), counts = new Uint32Array(8);
    for (const card of cards) {
      const i = nearest(card.p);
      sums[i].add(card.p);
      counts[i]++;
    }
    for (let i = 0; i < 8; i++) if (counts[i]) centroids[i].copy(sums[i]).divideScalar(counts[i]);
  }
  const parts: Part[] = centroids.map(center => ({ sphere: new Sphere(center), cards: [], branches: [] }));
  for (const c of cards) parts[nearest(c.p)].cards.push(c);
  for (const b of branches) parts[nearest(b.points[Math.floor(b.points.length / 2)])].branches.push(b);
  for (const part of parts) {
    const box = new Box3();
    for (const c of part.cards) {
      const r = c.size * 0.90;
      box.expandByPoint(c.p.clone().addScalar(r)).expandByPoint(c.p.clone().addScalar(-r));
    }
    for (const b of part.branches) {
      for (const p of b.points) box.expandByPoint(p.clone().addScalar(b.radius * 1.8)).expandByPoint(p.clone().addScalar(-b.radius * 1.8));
    }
    box.getBoundingSphere(part.sphere);
  }
  return parts;
}

export function generateForest() {
  const prototypes = Array.from({ length: 8 }, (_, i) => beech(i));
  const rand = random(463718);
  const trees: Tree[] = [];
  function plant(x: number, z: number, type: number, scale: number) {
    const prototype = prototypes[type];
    trees.push({ id: trees.length, prototype, x, z: mod(z), scale, angle: rand() * TAU, seed: rand(), neighbors: [], droop: new Float32Array(MAX_BRANCHES * 4), spheres: [], sphere: new Sphere() });
  }
  const interval = [[-4.48, 2.2], [5.16, 4.8], [-4.1, 8.9], [3.58, 11.0], [-5.32, 15.3], [4.20, 16.7]];
  interval.forEach(([x, z], i) => plant(x, z, i % 3 === 1 ? 4 + i % 2 : i % 4, mix(0.93, 1.08, rand())));
  const distance = (x: number, z: number, t: Tree) => Math.hypot(x - t.x, ring(z - t.z));
  for (let i = interval.length; i < 67; i++) {
    let best = -Infinity, bx = 0, bz = 0;
    for (let j = 0; j < 66; j++) {
      const x = mix(-32, 32, rand()), z = rand() * P;
      if (Math.abs(x) < 4.1) continue;
      const clearance = Math.min(...trees.map(t => distance(x, z, t)));
      const gap = Math.min(...GAPS.map(g => Math.hypot(x - g.x - SUN.x * 15 / SUN.y, ring(z - g.z - SUN.z * 15 / SUN.y))));
      if (gap < 1.35) continue;
      const score = clearance * mix(0.80, 1.11, rand());
      if (score > best) { best = score; bx = x; bz = z; }
    }
    plant(bx, bz, i % 5 < 2 ? 4 + i % 2 : i % 4, mix(0.87, 1.16, rand()));
  }
  GAPS.forEach((gap, i) => {
    const x = gap.x < 0 ? -2.64 - i * 0.13 : 2.72;
    plant(x, gap.z - 1.0, 6 + i % 2, i === 1 ? 0.41 : 0.33);
  });
  for (let i = 0; i < 27; i++) {
    const x = (rand() > 0.5 ? -1 : 1) * mix(2.45, 22, rand()), z = rand() * P;
    if (trees.some(t => distance(x, z, t) < 1.15)) continue;
    plant(x, z, 6 + i % 2, mix(0.30, 0.50, rand()));
  }
  for (const t of trees) {
    t.neighbors = t.prototype.kind !== 0 ? [[0, 0], [0, 0], [0, 0], [0, 0]] : trees.filter(n => n !== t && n.prototype.kind === 0)
      .map(n => [n.x - t.x, ring(n.z - t.z)] as [number, number])
      .sort((a, b) => a[0] * a[0] + a[1] * a[1] - b[0] * b[0] - b[1] * b[1]).slice(0, 4);
  }
  return { prototypes, trees };
}

export function treePoint(p: Vector3, t: Tree, out = new Vector3()) {
  const c = Math.cos(t.angle) * t.scale, s = Math.sin(t.angle) * t.scale;
  return out.set(t.x + p.x * c - p.z * s, p.y * t.scale, t.z + p.x * s + p.z * c);
}

export function droopPoint(p: Vector3, t: Tree, branch: number, out = new Vector3()) {
  const i = branch * 4, k = t.droop[i];
  if (!k) return out.copy(p);
  const dx = p.x - t.droop[i + 1], dz = p.z - t.droop[i + 2];
  return out.set(p.x, p.y - k * (dx * dx + dz * dz), p.z);
}

export function shyness(p: Vector3, t: Tree, seed: number) {
  for (const [dx, dz] of t.neighbors) {
    const len = Math.hypot(dx, dz);
    if (len && ((p.x - t.x) * dx + (p.z - t.z) * dz) / len > len * 0.5 - (0.56 + 0.32 * seed)) return false;
  }
  if (p.y < 9) return true;
  const x = p.x - SUN.x / SUN.y * p.y, z = p.z - SUN.z / SUN.y * p.y;
  return !GAPS.some((g, i) => Math.hypot(x - g.x, ring(z - g.z) * 0.84) < (i === 1 ? 0.99 : 0.77) + seed * 0.26);
}

export function winterState(tree: Tree, card: Card, winter: number) {
  const height = card.p.y * tree.scale;
  const retained = tree.prototype.kind === 2 && card.seed < mix(0.82, 0.35, smooth(1.3, 5.0, height));
  const fallen = !retained && winter >= mix(0.08, 0.98, card.seed * 0.79 + tree.seed * 0.21);
  return fallen ? (card.seed * 7.17 % 1 < 0.20 ? 2 : 0) : 1;
}

export function updateBounds(tree: Tree) {
  const worldPoint = new Vector3(), localPoint = new Vector3();
  const whole = new Box3();
  tree.spheres = tree.prototype.parts.map(part => {
    const box = new Box3();
    for (const card of part.cards) {
      treePoint(droopPoint(card.p, tree, card.branch, localPoint), tree, worldPoint);
      // Maximum LOD enlargement, petiole rotation, moving wind field and rasterization margin.
      const padding = card.size * tree.scale * 1.4 + 0.39;
      box.expandByPoint(worldPoint.addScalar(padding)).expandByPoint(worldPoint.addScalar(-2 * padding));
    }
    for (const b of part.branches) {
      for (const p of b.points) {
        treePoint(droopPoint(p, tree, b.id, localPoint), tree, worldPoint);
        const padding = (b.radius * 1.8 + 0.36) * Math.max(1, tree.scale);
        box.expandByPoint(worldPoint.addScalar(padding)).expandByPoint(worldPoint.addScalar(-2 * padding));
      }
    }
    const sphere = box.getBoundingSphere(new Sphere());
    whole.expandByPoint(worldPoint.copy(sphere.center).addScalar(sphere.radius));
    whole.expandByPoint(worldPoint.copy(sphere.center).addScalar(-sphere.radius));
    return sphere;
  });
  tree.sphere = whole.getBoundingSphere(new Sphere());
}

export function branchRadius(branch: Branch, t: number) {
  const root = branch.id === 0 ? 1 + 0.69 * Math.exp(-t * 20) : 1;
  return root * mix(branch.radius, branch.tipRadius * (branch.children.length ? 1 : 0.64), clamp(t));
}
