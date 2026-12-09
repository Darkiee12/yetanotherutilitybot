declare module "node:zlib" {
  interface ZstdDecompress {
    on(event: "data", listener: (chunk: Uint8Array) => void): this;
    on(event: "error", listener: (error: Error) => void): this;
    off(event: "data", listener: (chunk: Uint8Array) => void): this;
    off(event: "error", listener: (error: Error) => void): this;
    write(chunk: Uint8Array): boolean;
    flush(kind?: number, callback?: () => void): void;
    destroy(): this;
  }
}
