import { Vector3 } from 'three';

export const LOOP = 18;
export const P = 18;
export const TAU = 2 * Math.PI;
export const SUN_ELEVATION = 55;
export const SUN = new Vector3(-0.303, Math.sin(SUN_ELEVATION * Math.PI / 180), Math.sqrt(Math.cos(SUN_ELEVATION * Math.PI / 180) ** 2 - 0.303 ** 2));
export const mod = (x: number, n = P) => ((x % n) + n) % n;
export const ring = (x: number) => mod(x + P / 2) - P / 2;
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(x, b));
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const hash = (x: number) => {
  x = Math.imul(x ^ 0x68bc21eb, 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};
export function random(seed: number) {
  return () => hash(seed++);
}

export function composition(aspect: number) {
  const portrait = aspect < 1;
  const k = portrait ? clamp((aspect - 9 / 16) / (1 - 9 / 16)) : clamp((aspect - 1) / (16 / 9 - 1));
  return { fov: portrait ? mix(86, 64, k) : mix(64, 50, k), pitch: (portrait ? mix(40, 43, k) : mix(43, 46, k)) * Math.PI / 180 };
}

export function swayAt(x: number, height: number, z: number, time: number) {
  const a0 = TAU * z / P, b0 = 2 * a0 + x * 0.37;
  const a = a0 + TAU * time / LOOP, b = b0 - 2 * TAU * time / LOOP;
  const h = smooth(3, 16, height);
  return [h * (0.105 * (Math.sin(a) - Math.sin(a0)) + 0.055 * (Math.sin(b) - Math.sin(b0))),
    h * (0.065 * (Math.cos(a) - Math.cos(a0)) - 0.035 * (Math.cos(b) - Math.cos(b0)))] as const;
}

export const swayWGSL = `
fn sway(p: vec3f, time: f32) -> vec3f {
  let a0 = 6.283185307 * p.z / 18.0;
  let b0 = 2.0*a0 + p.x * 0.37;
  let a = a0 + 6.283185307 * time / 18.0;
  let b = b0 - 12.566370614 * time / 18.0;
  let h = smoothstep(3.0,16.0,p.y);
  return h * vec3f(0.105*(sin(a)-sin(a0))+0.055*(sin(b)-sin(b0)),0,
    0.065*(cos(a)-cos(a0))-0.035*(cos(b)-cos(b0)));
}`;
