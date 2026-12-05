import { Data, Effect, Option, Schema } from "effect";

const AES_GCM_ALGO = "AES-GCM";
const AES_KEY_BYTES = 32;
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const MIN_CIPHERTEXT_BYTES = IV_BYTES + GCM_TAG_BYTES;
const MAX_ANCHOR_BYTES = 1024;
const HEX_KEY_LENGTH = 64;

const NonEmptySecret = Schema.String.check(Schema.isMinLength(1));

export class AnchorTokenError extends Data.TaggedError("AnchorTokenError")<{
  readonly reason: string;
}> {}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toOwnedBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  return copy.buffer;
};

const decodeHexBytes = (hex: string): Option.Option<Uint8Array> => {
  if (hex.length !== HEX_KEY_LENGTH || !/^[0-9a-fA-F]{64}$/u.test(hex)) {
    return Option.none();
  }

  const out = new Uint8Array(AES_KEY_BYTES);

  for (let i = 0; i < AES_KEY_BYTES; i += 1) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    out[i] = byte;
  }

  return Option.some(out);
};

const decodeBase64Bytes = (raw: string): Option.Option<Uint8Array> => {
  const normalized = raw.replaceAll("-", "+").replaceAll("_", "/");
  const padRemainder = normalized.length % 4;
  const padded = padRemainder === 0 ? normalized : `${normalized}${"=".repeat(4 - padRemainder)}`;

  return Option.fromNullishOr(
    (() => {
      try {
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);

        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }

        return bytes;
      } catch {
        return undefined;
      }
    })(),
  ).pipe(Option.filter((bytes) => bytes.byteLength === AES_KEY_BYTES));
};

const decodeSecretKeyBytes = (secret: string): Effect.Effect<Uint8Array, AnchorTokenError> =>
  Schema.decodeEffect(NonEmptySecret)(secret.trim()).pipe(
    Effect.mapError(() => new AnchorTokenError({ reason: "ANCHOR_TOKEN_SECRET is empty" })),
    Effect.flatMap((trimmed) =>
      Effect.fromOption(
        Option.orElse(decodeHexBytes(trimmed), () => decodeBase64Bytes(trimmed)),
      ).pipe(
        Effect.mapError(
          () =>
            new AnchorTokenError({
              reason: "ANCHOR_TOKEN_SECRET must decode to 32 bytes (64-char hex or base64)",
            }),
        ),
      ),
    ),
  );

const importAesKey = (
  secret: string,
  usage: "encrypt" | "decrypt",
): Effect.Effect<CryptoKey, AnchorTokenError> =>
  decodeSecretKeyBytes(secret).pipe(
    Effect.flatMap((keyBytes) =>
      Effect.tryPromise({
        try: () =>
          crypto.subtle.importKey("raw", toOwnedBuffer(keyBytes), { name: AES_GCM_ALGO }, false, [
            usage,
          ]),
        catch: () => new AnchorTokenError({ reason: "Failed to import AES-256-GCM key" }),
      }),
    ),
  );

const buildAad = (originMsgId: string, authorId: string): ArrayBuffer =>
  toOwnedBuffer(encoder.encode(`${originMsgId}:${authorId}`));

const encrypt = (params: {
  readonly secret: string;
  readonly token: string;
  readonly originMsgId: string;
  readonly authorId: string;
}): Effect.Effect<Uint8Array, AnchorTokenError> =>
  importAesKey(params.secret, "encrypt").pipe(
    Effect.flatMap((key) => {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const aad = buildAad(params.originMsgId, params.authorId);
      const plaintext = toOwnedBuffer(encoder.encode(params.token));

      return Effect.tryPromise({
        try: () =>
          crypto.subtle.encrypt(
            {
              name: AES_GCM_ALGO,
              iv: toOwnedBuffer(iv),
              additionalData: aad,
            },
            key,
            plaintext,
          ),
        catch: () => new AnchorTokenError({ reason: "Failed to encrypt anchor token" }),
      }).pipe(
        Effect.flatMap((encrypted) => {
          const cipherBytes = new Uint8Array(encrypted);
          const totalLen = iv.byteLength + cipherBytes.byteLength;

          if (totalLen > MAX_ANCHOR_BYTES) {
            return Effect.fail(
              new AnchorTokenError({ reason: "Encrypted anchor token exceeds byte limit" }),
            );
          }

          const out = new Uint8Array(totalLen);
          out.set(iv, 0);
          out.set(cipherBytes, iv.byteLength);

          return Effect.succeed(out);
        }),
      );
    }),
  );

const decrypt = (params: {
  readonly secret: string;
  readonly encryptedAnchor: Uint8Array;
  readonly originMsgId: string;
  readonly authorId: string;
}): Effect.Effect<string, AnchorTokenError> => {
  if (
    params.encryptedAnchor.byteLength < MIN_CIPHERTEXT_BYTES ||
    params.encryptedAnchor.byteLength > MAX_ANCHOR_BYTES
  ) {
    return Effect.fail(new AnchorTokenError({ reason: "Invalid encrypted anchor length" }));
  }

  const iv = params.encryptedAnchor.subarray(0, IV_BYTES);
  const ciphertext = params.encryptedAnchor.subarray(IV_BYTES);
  const aad = buildAad(params.originMsgId, params.authorId);

  return importAesKey(params.secret, "decrypt").pipe(
    Effect.flatMap((key) =>
      Effect.tryPromise({
        try: () =>
          crypto.subtle.decrypt(
            {
              name: AES_GCM_ALGO,
              iv: toOwnedBuffer(iv),
              additionalData: aad,
            },
            key,
            toOwnedBuffer(ciphertext),
          ),
        catch: () =>
          new AnchorTokenError({
            reason: "Failed to decrypt or authenticate anchor token",
          }),
      }),
    ),
    Effect.map((plainBuffer) => decoder.decode(plainBuffer)),
  );
};

export const AnchorToken = {
  IV_BYTES,
  AES_KEY_BYTES,
  MAX_ANCHOR_BYTES,
  decodeSecretKeyBytes,
  encrypt,
  decrypt,
} as const;
