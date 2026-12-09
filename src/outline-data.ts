export type Point = [number, number];
export type Outline = { wing: Point[]; tail: Point[]; body: Point[]; wrist: Point; palm: Point };

export const defaultOutline: Outline = {
  wing: [[0.075, 0.155], [0.24, 0.226], [0.48, 0.275], [0.675, 0.244], [0.84, 0.187], [0.98, 0.073], [0.95, -0.031], [0.81, -0.134], [0.61, -0.199], [0.39, -0.207], [0.18, -0.18], [0.072, -0.13]],
  tail: [[0, -0.19], [0.084, -0.242], [0.19, -0.47], [0.154, -0.535], [0, -0.551]],
  body: [[0, 0.369], [0.075, 0.334], [0.101, 0.255], [0.095, 0.15], [0.115, 0.025], [0.095, -0.146], [0.046, -0.306], [0, -0.352]],
  wrist: [0.555, 0.243],
  palm: [0.795, 0.152],
};

const point = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 2);
export function validOutline(value: unknown): value is Outline {
  if (!value || typeof value !== 'object') return false;
  const o = value as Partial<Outline>;
  return point(o.wrist) && point(o.palm) && [o.wing, o.tail, o.body].every(p => Array.isArray(p) && p.length >= 4 && p.length <= 48 && p.every(point));
}

export function spline(points: Point[], closed: boolean, steps = 12): Point[] {
  const at = (i: number) => points[closed ? (i + points.length) % points.length : Math.max(0, Math.min(points.length - 1, i))];
  const curve: Point[] = [];
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    // Centripetal parameterization keeps acute, unevenly spaced edits from looping back.
    const knot = (p: Point, q: Point) => Math.max(0.001, Math.sqrt(Math.hypot(p[0] - q[0], p[1] - q[1])));
    const t1 = knot(a, b), t2 = t1 + knot(b, c), t3 = t2 + knot(c, d);
    const lerp = (p: Point, q: Point, u: number, v: number, t: number): Point => {
      const w = (t - u) / (v - u);
      return [p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w];
    };
    for (let j = 0; j < steps; j++) {
      const t = t1 + (t2 - t1) * j / steps;
      const ab = lerp(a, b, 0, t1, t), bc = lerp(b, c, t1, t2, t), cd = lerp(c, d, t2, t3, t);
      curve.push(lerp(lerp(ab, bc, 0, t2, t), lerp(bc, cd, t1, t3, t), t1, t2, t));
    }
  }
  curve.push(at(closed ? 0 : points.length - 1));
  return curve;
}

export async function loadOutline(): Promise<Outline> {
  try {
    const data: unknown = await fetch('./bird-outline.json', { cache: 'no-store' }).then(r => r.json());
    if (validOutline(data)) return data;
  } catch { /* The analytic outline also works offline. */ }
  return structuredClone(defaultOutline);
}
