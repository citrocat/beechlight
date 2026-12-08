import { type Texture, type WebGPURenderer } from 'three/webgpu';

export function textureAllocation(renderer: WebGPURenderer, texture: Texture) {
  return (renderer.backend as unknown as { get(key: Texture): { texture: GPUTexture; msaaTexture?: GPUTexture } }).get(texture);
}

export function nativeTexture(renderer: WebGPURenderer, texture: Texture) {
  return textureAllocation(renderer, texture).texture;
}

export function upload(device: GPUDevice, array: Float32Array | Uint32Array, usage: number) {
  const buffer = device.createBuffer({ size: Math.max(array.byteLength, 4), usage, mappedAtCreation: true });
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  buffer.unmap();
  return buffer;
}

export function bind(device: GPUDevice, pipe: GPURenderPipeline | GPUComputePipeline, entries: GPUBindingResource[]) {
  return device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries.map((resource, binding) => ({ binding, resource })) });
}

export function nextFrame() {
  return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
}
