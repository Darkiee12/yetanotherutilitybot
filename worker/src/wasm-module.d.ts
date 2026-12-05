declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}

declare module "node:zlib" {
  export interface ZstdDecompress extends Inflate {}
  export function createZstdDecompress(): ZstdDecompress;
}
