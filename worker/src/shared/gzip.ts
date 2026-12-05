import { Data, Effect } from "effect";

const GZIP_ENCODING = "gzip";
const DEFAULT_MAX_INFLATED_BYTES = 2 * 1024 * 1024;

export class GzipError extends Data.TaggedError("GzipError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

export class DecompressionLimitError extends Data.TaggedError("DecompressionLimitError")<{
  readonly maxBytes: number;
}> {}

const compress = (input: Uint8Array): Effect.Effect<Uint8Array, GzipError> =>
  Effect.tryPromise({
    try: async () => {
      const stream = new CompressionStream(GZIP_ENCODING);
      const writer = stream.writable.getWriter();
      const copy = new Uint8Array(input.byteLength);
      copy.set(input);
      const writePromise = writer.write(copy).then(() => writer.close());
      const reader = stream.readable.getReader();
      const chunks: Array<Uint8Array> = [];
      let total = 0;

      for (;;) {
        const step = await reader.read();
        if (step.done) {
          break;
        }
        chunks.push(step.value);
        total += step.value.byteLength;
      }

      await writePromise;
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out;
    },
    catch: (cause) => new GzipError({ reason: "Failed to gzip payload", cause }),
  });

const inflateBounded = (
  input: Uint8Array,
  maxBytes: number = DEFAULT_MAX_INFLATED_BYTES,
): Effect.Effect<Uint8Array, GzipError | DecompressionLimitError> =>
  Effect.tryPromise({
    try: async () => {
      const stream = new DecompressionStream(GZIP_ENCODING);
      const writer = stream.writable.getWriter();
      const copy = new Uint8Array(input.byteLength);
      copy.set(input);
      const writePromise = writer.write(copy).then(() => writer.close());
      const reader = stream.readable.getReader();
      const chunks: Array<Uint8Array> = [];
      let total = 0;

      for (;;) {
        const step = await reader.read();
        if (step.done) {
          break;
        }
        total += step.value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          void writePromise.catch(() => undefined);
          throw new DecompressionLimitError({ maxBytes });
        }
        chunks.push(step.value);
      }

      await writePromise;
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out;
    },
    catch: (cause) =>
      cause instanceof DecompressionLimitError
        ? cause
        : new GzipError({ reason: "Failed to decompress gzip payload", cause }),
  });

export const Gzip = {
  MAX_INFLATED_BYTES: DEFAULT_MAX_INFLATED_BYTES,
  compress,
  inflateBounded,
} as const;
