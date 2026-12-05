import { Data, Effect } from "effect";

const DEFAULT_MAX_INFLATED_BYTES = 2 * 1024 * 1024;

export class GzipError extends Data.TaggedError("GzipError")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

export class DecompressionLimitError extends Data.TaggedError("DecompressionLimitError")<{
  readonly maxBytes: number;
}> {}

const pipeBytes = async (
  input: Uint8Array,
  codec: CompressionStream | DecompressionStream,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> => {
  let total = 0;

  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(new Uint8Array(input));
      controller.close();
    },
  });

  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      total += chunk.byteLength;

      if (!(total <= maxBytes)) {
        controller.error(new DecompressionLimitError({ maxBytes }));
      } else {
        controller.enqueue(chunk);
      }
    },
  });

  const body = source.pipeThrough(codec).pipeThrough(limiter, { signal });

  return new Uint8Array(await new Response(body).arrayBuffer());
};

const compress = (input: Uint8Array): Effect.Effect<Uint8Array, GzipError> =>
  Effect.tryPromise({
    try: (signal) => pipeBytes(input, new CompressionStream("gzip"), Infinity, signal),
    catch: (cause) => new GzipError({ message: "Failed to gzip payload", cause }),
  });

const inflateBounded = (
  input: Uint8Array,
  maxBytes: number = DEFAULT_MAX_INFLATED_BYTES,
): Effect.Effect<Uint8Array, GzipError | DecompressionLimitError> =>
  Effect.tryPromise({
    try: (signal) => pipeBytes(input, new DecompressionStream("gzip"), maxBytes, signal),
    catch: (cause) =>
      cause instanceof DecompressionLimitError
        ? cause
        : new GzipError({ message: "Failed to decompress gzip payload", cause }),
  });

export const Gzip = {
  DEFAULT_MAX_INFLATED_BYTES,
  MAX_INFLATED_BYTES: DEFAULT_MAX_INFLATED_BYTES,
  compress,
  inflateBounded,
} as const;
