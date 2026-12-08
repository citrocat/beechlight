import { Box3, Euler, Quaternion, Vector3 } from 'three';
import { branchRadius, droopPoint, shyness, treePoint, updateBounds, type Tree } from './beechgen';
import { LOOP, P, mod, ring } from './math';
import { birdPose, featherPoint, type Rig } from './raptor';

type Primitive = { p: Vector3; radius: number; branch: number; leaf?: boolean };
const STEP = 1 / 90;
const SAMPLE_PAD = 0.043;
const TARGET = 0.61;

export function flightEnvelope(rig: Rig) {
  const boxes: Box3[] = [];
  const p = new Vector3(), rotation = new Euler(), quaternion = new Quaternion();
  const bodyWidth = Math.max(0.002, ...rig.body.map(v => Math.abs(v[0])));
  const bodyMin = Math.min(...rig.body.map(v => v[1])), bodyMax = Math.max(...rig.body.map(v => v[1]));
  const bodyBottom = 0.011 - bodyWidth * 1.06, bodyTop = 0.011 + bodyWidth * 1.06;
  for (let i = 0; i <= LOOP / STEP; i++) {
    const pose = birdPose(i * STEP);
    rotation.set(0, pose.yaw, -pose.bank, 'YXZ');
    quaternion.setFromEuler(rotation);
    const box = new Box3();
    for (const f of rig.feathers) {
      // Every corner of the rendered feather strips is included in the envelope.
      for (let row = 0; row < 6; row++) {
        for (const u of [-1, 0, 1]) {
          featherPoint(f, u, row / 5, rig, pose, p);
          box.expandByPoint(p.applyQuaternion(quaternion).add(pose.position));
        }
      }
    }
    for (const x of [-bodyWidth, bodyWidth]) {
      for (const y of [bodyBottom, bodyTop]) {
        for (const z of [bodyMin, bodyMax]) box.expandByPoint(p.set(x,y,z).applyQuaternion(quaternion).add(pose.position));
      }
    }
    boxes.push(box.expandByScalar(SAMPLE_PAD));
  }
  // Union very close poses to keep nearest-neighbor queries cheap and conservative.
  const buckets = Array.from({ length: 72 }, () => [] as Box3[]);
  for (let i = 0; i < boxes.length; i += 7) {
    const box = boxes[i].clone();
    for (let j = i + 1; j < Math.min(boxes.length, i + 7); j++) box.union(boxes[j]);
    const center = (box.min.z + box.max.z) / 2;
    for (let k = 0; k < buckets.length; k++) {
      const coordinate = (k + 0.5) * P / buckets.length;
      const dz = ring(center - coordinate) - (center - coordinate);
      const b = box.clone().translate(p.set(0, 0, dz));
      if (b.min.z <= coordinate + 2.5 && b.max.z >= coordinate - 2.5) buckets[k].push(b);
    }
  }
  return { buckets, samples: boxes.length };
}

function plantPrimitives(tree: Tree) {
  const items: Primitive[] = [];
  for (const b of tree.prototype.branches) {
    for (let i = 1; i < b.points.length; i++) {
      const a = b.points[i - 1], p = b.points[i], count = Math.ceil(a.distanceTo(p) * tree.scale / 0.23);
      for (let j = 0; j < count; j++) {
        const t = (j + 0.5) / count;
        const q = a.clone().lerp(p, t);
        const r = branchRadius(b, (i - 1 + t) / (b.points.length - 1));
        items.push({ p: q, radius: (r + a.distanceTo(p) / (2 * count)) * tree.scale + (b.level ? 0.37 : 0.17), branch: b.id });
      }
    }
  }
  const p = new Vector3();
  for (const c of tree.prototype.cards) {
    treePoint(c.p, tree, p);
    if (Math.abs(p.x + 0.85) > 4 || p.y < 3.2 || p.y > 10.8) continue;
    if (!shyness(p, tree, c.seed) && c.p.y * tree.scale < 9) continue;
    // Include the longest diagonal in the 40% area-conserving LOD and the full wind range.
    items.push({ p: c.p, radius: c.size * tree.scale * 1.13 + 0.39, branch: c.branch, leaf: true });
  }
  return items;
}

export function avoidFlight(trees: Tree[], rig: Rig) {
  const { buckets, samples } = flightEnvelope(rig);
  const world = new Vector3(), local = new Vector3();
  type Nearest = { tree: number; branch: number; leaf: boolean; x: number; height: number; z: number; radius: number };
  const stats = { adjusted: 0, clearance: Infinity, samples, hingeMax: 0, tested: 0, blocked: 0, nearest: undefined as Nearest | undefined };
  function distance(p: Vector3, radius: number) {
    if (p.x < -5 || p.x > 3.5 || p.y > 11.5 || p.y < 2.65) return 2;
    const z = mod(p.z), bucket = buckets[Math.floor(z / P * buckets.length)];
    let d = 4;
    for (const b of bucket) {
      const dx = Math.max(b.min.x - p.x, 0, p.x - b.max.x);
      const dy = Math.max(b.min.y - p.y, 0, p.y - b.max.y);
      const dz = Math.max(b.min.z - z, 0, z - b.max.z);
      d = Math.min(d, Math.hypot(dx, dy, dz) - radius);
    }
    return d;
  }
  for (const tree of trees) {
    tree.droop.fill(0);
    if (Math.abs(tree.x + 0.85) > 11) { updateBounds(tree); continue; }
    const items = plantPrimitives(tree), branches = tree.prototype.branches;
    const at = (item: Primitive) => treePoint(droopPoint(item.p, tree, item.branch, local), tree, world);
    const affected: Primitive[][] = branches.map(() => []);
    const blocked = new Uint8Array(branches.length);
    for (const item of items) {
      const p = at(item);
      if (distance(p, item.radius) < TARGET) blocked[item.branch] = 1;
      if (p.x < -5 || p.x > 3.5 || p.y < 2.65) continue;
      for (let id = item.branch; id >= 0 && branches[id].level > 0; id = branches[id].parent) affected[id].push(item);
    }

    function coefficient(id: number) {
      const hinge = branches[id].points[0];
      const forbidden: [number,number][] = [];
      for (const item of affected[id]) {
        treePoint(item.p, tree, world);
        const z = mod(world.z), bucket = buckets[Math.floor(z / P * buckets.length)];
        const factor = ((item.p.x-hinge.x)**2 + (item.p.z-hinge.z)**2) * tree.scale;
        const radius2 = (item.radius + TARGET + 0.001) ** 2;
        for (const b of bucket) {
          const dx = Math.max(b.min.x-world.x,0,world.x-b.max.x), dz = Math.max(b.min.z-z,0,z-b.max.z);
          const h2 = radius2 - dx*dx - dz*dz;
          if (h2 <= 0) continue;
          const h = Math.sqrt(h2), hi = world.y - b.min.y + h, lo = world.y - b.max.y - h;
          if (hi < 0) continue;
          if (factor < 1e-8) {
            if (lo <= 0) return Infinity;
            continue;
          }
          forbidden.push([lo/factor,hi/factor]);
        }
      }
      forbidden.sort((a,b) => a[0]-b[0]);
      let k = 0;
      for (const [lo,hi] of forbidden) {
        if (lo > k) break;
        if (hi >= k) k = hi + 0.00001;
      }
      return k;
    }

    function solve(id: number, depth: number): [number,number][] | undefined {
      const b = branches[id];
      if (!blocked[id]) {
        const children: [number,number][] = [];
        let safe = true;
        for (const c of b.children) {
          const plan = solve(c, depth+1);
          if (!plan) { safe = false; break; }
          for (const pair of plan) children.push(pair);
        }
        if (safe) return children;
      }
      const k = coefficient(id);
      const limit = depth === 0 ? 1.4 : 0.37;
      return k <= limit ? [[id,k]] : undefined;
    }

    function flex(id: number, k: number, hinge: Vector3) {
      tree.droop.set([k,hinge.x,hinge.z,0],id*4);
      for (const child of branches[id].children) flex(child,k,hinge);
    }
    for (const b of branches) {
      if (b.level !== 1 || branches[b.parent].level !== 0) continue;
      for (const [id,k] of solve(b.id,0) ?? []) {
        flex(id,k,branches[id].points[0]);
        stats.adjusted++;
        stats.hingeMax = Math.max(stats.hingeMax,k);
      }
    }
    for (const item of items) {
      const p = at(item);
      const d = distance(p, item.radius);
      if (d < stats.clearance) {
        stats.clearance = d;
        stats.nearest = { tree: tree.id, branch: item.branch, leaf: !!item.leaf, x: p.x, height: p.y, z: mod(p.z), radius: item.radius };
      }
      if (d < 0.5) stats.blocked++;
      stats.tested++;
    }
    updateBounds(tree);
  }
  return stats;
}

export function shadowCard(tree: Tree, card: Tree['prototype']['cards'][number], out: Vector3, scratch: Vector3) {
  treePoint(droopPoint(card.p, tree, card.branch, scratch), tree, out);
  return shyness(out, tree, card.seed);
}
