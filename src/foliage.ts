import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three';
import { clamp, hash, mix, mod, random, smooth, TAU } from './math';

function canvas(width: number, height: number) {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  return image.getContext('2d', { willReadFrequently: true })!;
}

export function meanTo(image: ImageData, target: readonly number[]) {
  const pixels = image.data;
  for (let channel = 0; channel < 3; channel++) {
    let lo = -255, hi = 255;
    for (let step = 0; step < 15; step++) {
      const offset = (lo + hi) / 2;
      let sum = 0, count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 245) continue;
        sum += Math.round(clamp(pixels[i + channel] + offset, 0, 255));
        count++;
      }
      if (sum < target[channel] * count) lo = offset;
      else hi = offset;
    }
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i + channel] = pixels[i + 3] ? pixels[i + channel] + (lo + hi) / 2 : target[channel];
    }
  }
  return image;
}

function noise(x: number, y: number, width: number, height: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const tx = smooth(0, 1, x - ix), ty = smooth(0, 1, y - iy);
  const left = mod(ix, width), right = (left + 1) % width;
  const a = seed + mod(iy, height) * width, b = seed + mod(iy + 1, height) * width;
  return mix(mix(hash(a + left), hash(a + right), tx), mix(hash(b + left), hash(b + right), tx), ty);
}

function leafCluster() {
  const ctx = canvas(1024, 1024);
  ctx.scale(1024, 1024);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#73784a';
  ctx.lineWidth = 0.013;
  ctx.beginPath();
  ctx.moveTo(0.5, 0.92);
  ctx.quadraticCurveTo(0.49, 0.58, 0.53, 0.43);
  ctx.stroke();
  const leaves = [[0.49, 0.78, -1.03, 0.48, 0.141], [0.51, 0.665, 1.06, 0.51, 0.135], [0.50, 0.53, -0.59, 0.51, 0.13], [0.52, 0.50, 0.53, 0.49, 0.119]];
  for (const [x, y, angle, length, width] of leaves) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(width, length);
    const edge = (t: number) => Math.pow(Math.sin(Math.PI * t), 0.82) * (1.20 - 0.48 * t);
    const shape = new Path2D();
    shape.moveTo(0, 0);
    for (const side of [1, -1]) {
      for (let i = 1; i <= 52; i++) {
        const t = (side > 0 ? i : 52 - i) / 52;
        shape.lineTo(side * edge(t) * (i % 4 === 0 ? 1 : 0.94), -t);
      }
    }
    shape.closePath();
    ctx.clip(shape);
    const lamina = ctx.createLinearGradient(-1, -0.65, 1, -0.35);
    lamina.addColorStop(0, '#465a2a');
    lamina.addColorStop(0.42, '#6b7b43');
    lamina.addColorStop(0.51, '#7f8846');
    lamina.addColorStop(1, '#566536');
    ctx.fillStyle = lamina;
    ctx.fillRect(-1.2, -1, 2.4, 1);
    for (const side of [-1, 1]) {
      for (let rib = 1; rib <= 9; rib++) {
        const t = rib * 0.087;
        const w = edge(t + 0.115) * side;
        const pleat = ctx.createLinearGradient(0, -t + 0.071, 0, -t - 0.055);
        pleat.addColorStop(0, '#293d1720');
        pleat.addColorStop(0.72, '#e8d98539');
        pleat.addColorStop(1, '#d2c67308');
        ctx.fillStyle = pleat;
        ctx.beginPath();
        ctx.moveTo(0, -t + 0.076);
        ctx.quadraticCurveTo(w * 0.65, -t + 0.035, w, -t - 0.04);
        ctx.lineTo(w, -t - 0.115);
        ctx.quadraticCurveTo(w * 0.54, -t - 0.006, 0, -t);
        ctx.fill();
        ctx.strokeStyle = '#ccd38191';
        ctx.lineWidth = 0.006;
        ctx.beginPath();
        ctx.moveTo(0, -t);
        ctx.quadraticCurveTo(w * 0.59, -t - 0.02, w, -t - 0.115);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = '#c6c277bb';
    ctx.lineWidth = 0.024;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(0.075, -0.68, 0, -1);
    ctx.stroke();
    ctx.restore();
  }
  const image = ctx.getImageData(0, 0, 1024, 1024);
  for (let y = 0, i = 0; y < 1024; y++) {
    for (let x = 0; x < 1024; x++, i += 4) {
      if (image.data[i + 3] === 0) continue;
      const stain = (noise(x / 57, y / 67, 19, 16, 870) - 0.5) * 38 + (hash(i) - 0.5) * 10;
      image.data[i] += stain * 1.12;
      image.data[i + 1] += stain;
      image.data[i + 2] += stain * 0.54;
    }
  }
  return meanTo(image, [86, 104, 58]);
}

function bark() {
  const ctx = canvas(512, 2048);
  const image = ctx.createImageData(512, 2048);
  const rand = random(281);
  const scars = Array.from({ length: 12 }, () => [rand(), rand(), 0.018 + rand() * 0.073, 0.007 + rand() * 0.041]);
  for (let y = 0, i = 0; y < 2048; y++) {
    const v = y / 2048;
    const nearby = scars.filter(s => Math.abs(mod(v - s[1] + 0.5, 1) - 0.5) < s[3] * 2.3);
    for (let x = 0; x < 512; x++, i += 4) {
      const u = x / 512;
      const n = noise(u * 13, v * 8, 13, 8, 117) * 48 + noise(u * 36, v * 56, 36, 56, 851) * 27;
      const skin = noise(u * 151, v * 141, 151, 141, 31) * 13 + hash(i) * 10;
      const lenticel = smooth(0.60, 0.88, noise(u * 44, v * 401, 44, 401, 601)) * 24;
      const lichen = smooth(0.58, 0.79, noise(u * 21, v * 51, 21, 51, 912) + skin * 0.009);
      const grain = 30 + n + skin - lenticel;
      let scar = 0;
      for (const [cx, cy, rx, ry] of nearby) {
        const dx = (mod(u - cx + 0.5, 1) - 0.5) / rx, dy = (mod(v - cy + 0.5, 1) - 0.5) / ry;
        const r = Math.hypot(dx, dy + 0.64 * dx * dx);
        scar += 30 * Math.exp(-r * r * 2) + 24 * Math.exp(-((r - 0.88) ** 2) * 96) + 14 * Math.exp(-((r - 1.22) ** 2) * 132);
      }
      image.data[i] = grain - scar + 14 * lichen;
      image.data[i + 1] = grain - scar + 24 * lichen;
      image.data[i + 2] = grain - scar + 10 * lichen;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(meanTo(image, [88, 87, 71]), 0, 0);
  return ctx.canvas;
}

function winterTwigs() {
  const ctx = canvas(512, 512);
  ctx.scale(512, 512);
  ctx.lineCap = 'round';
  const rand = random(4261);
  function twig(x: number, y: number, angle: number, length: number, depth: number) {
    let sign = 1;
    for (let i = 0; i < 4; i++) {
      const tilt = angle + sign * (0.12 + rand() * 0.2);
      const nx = x + Math.sin(tilt) * length / 4, ny = y - Math.cos(tilt) * length / 4;
      ctx.strokeStyle = depth ? '#756357' : '#8d7359';
      ctx.lineWidth = (depth ? 0.012 : 0.005) * (1 - i * 0.17);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(nx, ny);
      ctx.stroke();
      if (depth && i > 0) twig(nx, ny, angle + sign * (0.58 + rand() * 0.39), length * (0.42 - i * 0.061), depth - 1);
      if (!depth || i === 3) {
        ctx.fillStyle = '#ae784d';
        ctx.beginPath();
        ctx.ellipse(nx, ny - 0.010, 0.0045, 0.018 + rand() * 0.009, tilt + sign * 0.21, 0, TAU);
        ctx.fill();
      }
      x = nx; y = ny; sign = -sign;
    }
  }
  twig(0.50, 0.94, -0.04, 0.84, 1);
  twig(0.49, 0.73, -0.81, 0.48, 1);
  twig(0.49, 0.79, 0.91, 0.51, 1);
  const image = ctx.getImageData(0, 0, 512, 512);
  for (let i = 0; i < image.data.length; i += 4) {
    if (!image.data[i + 3]) image.data.set([130, 101, 76], i);
  }
  return image;
}

export function makeFoliage() {
  const leaf = leafCluster(), wood = bark(), twig = winterTwigs();
  const texture = (image: ImageData) => {
    // Upload straight RGBA so fully transparent texels retain their pigment in the mip chain.
    const t = new DataTexture(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength), image.width, image.height);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    t.flipY = true;
    t.generateMipmaps = true;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  const barkMap = new CanvasTexture(wood);
  barkMap.colorSpace = SRGBColorSpace;
  barkMap.anisotropy = 8;
  barkMap.wrapS = barkMap.wrapT = RepeatWrapping;
  return { leaf: texture(leaf), bark: barkMap, twig: texture(twig), leafImage: leaf, twigImage: twig };
}
