import { Data, Effect, Option, Predicate } from "effect";

const CACHE_ORIGIN = "https://gistcord.cache/att/";
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

export class AttachmentFetchError extends Data.TaggedError("AttachmentFetchError")<{
  readonly url: string;
  readonly status?: number;
  readonly reason: string;
}> {}

const getDefaultCache = (): Option.Option<Cache> =>
  Option.fromNullishOr(globalThis.caches).pipe(
    Option.flatMap((storage) =>
      Predicate.hasProperty(storage, "default") && storage.default instanceof Cache
        ? Option.some(storage.default)
        : Option.none(),
    ),
  );

const syntheticCacheKey = (attachmentId: string): Request =>
  new Request(`${CACHE_ORIGIN}${attachmentId}`);

const tryCacheMatch = (cache: Cache, key: Request): Effect.Effect<Option.Option<Uint8Array>> =>
  Effect.tryPromise({
    try: async () => {
      const hit = await cache.match(key);

      return Option.fromNullishOr(hit);
    },
    catch: () => Option.none<Response>(),
  }).pipe(
    Effect.catch(() => Effect.succeed(Option.none<Response>())),
    Effect.flatMap((maybeResponse) =>
      Option.match(maybeResponse, {
        onNone: () => Effect.succeed(Option.none<Uint8Array>()),
        onSome: (res) =>
          Effect.tryPromise({
            try: async () => new Uint8Array(await res.arrayBuffer()),
            catch: () => Option.none<Uint8Array>(),
          }).pipe(
            Effect.map(Option.some),
            Effect.catch(() => Effect.succeed(Option.none<Uint8Array>())),
          ),
      }),
    ),
  );

const tryCachePut = (cache: Cache, key: Request, bytes: Uint8Array): Effect.Effect<void> =>
  Effect.tryPromise({
    try: async () => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await cache.put(
        key,
        new Response(copy, {
          headers: { "cache-control": IMMUTABLE_CACHE_CONTROL },
        }),
      );
    },
    catch: () => undefined,
  }).pipe(Effect.catch(() => Effect.void));

const fetchAttachment = (
  url: string,
  attachmentId: Option.Option<string>,
  fetcher: typeof fetch = globalThis.fetch,
): Effect.Effect<Uint8Array, AttachmentFetchError> =>
  Effect.gen(function* () {
    const cacheOpt = getDefaultCache();
    const keyOpt = Option.map(attachmentId, syntheticCacheKey);

    const cachedBytes = yield* Option.match(Option.all({ cache: cacheOpt, key: keyOpt }), {
      onNone: () => Effect.succeed(Option.none<Uint8Array>()),
      onSome: ({ cache, key }) => tryCacheMatch(cache, key),
    });

    if (Option.isSome(cachedBytes)) {
      return cachedBytes.value;
    }

    const response = yield* Effect.tryPromise({
      try: () => fetcher(url),
      catch: () => new AttachmentFetchError({ url, reason: "Network error fetching attachment" }),
    });

    if (!response.ok) {
      return yield* new AttachmentFetchError({
        url,
        status: response.status,
        reason: `Attachment HTTP ${response.status}`,
      });
    }

    const bytes = yield* Effect.tryPromise({
      try: async () => new Uint8Array(await response.arrayBuffer()),
      catch: () => new AttachmentFetchError({ url, reason: "Failed to read attachment body" }),
    });

    yield* Option.match(Option.all({ cache: cacheOpt, key: keyOpt }), {
      onNone: () => Effect.void,
      onSome: ({ cache, key }) => tryCachePut(cache, key, bytes),
    });

    return bytes;
  });

export const AttachmentCache = {
  CACHE_ORIGIN,
  fetch: fetchAttachment,
} as const;
