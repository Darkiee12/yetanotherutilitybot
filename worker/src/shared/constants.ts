import { type AllowedMentions, makeMessageFlags } from "effecord/model/message";

export const DiscordConstants = {
  API_BASE_DEFAULT: "https://discord.com/api/v10",
  SIGNATURE_HEADER: "x-signature-ed25519",
  TIMESTAMP_HEADER: "x-signature-timestamp",
  CONTENT_TYPE_JSON: "application/json",
  STATUS_OK: 200,
  STATUS_BAD_REQUEST: 400,
  STATUS_UNAUTHORIZED: 401,
  STATUS_NOT_FOUND: 404,
  STATUS_METHOD_NOT_ALLOWED: 405,
  STATUS_TOO_MANY_REQUESTS: 429,
  STATUS_INTERNAL_ERROR: 500,
  DISCORD_ERROR_UNKNOWN_WEBHOOK: 10015,
  MAX_RATE_LIMIT_RETRIES: 3,
  MAX_RETRY_AFTER_MS: 25_000,
  FALLBACK_RETRY_AFTER_MS: 1_000,
  FLAG_EPHEMERAL: makeMessageFlags("Ephemeral"),
  FLAG_COMPONENTS_V2: makeMessageFlags("IsComponentsV2"),
  FLAG_EPHEMERAL_V2: makeMessageFlags("Ephemeral", "IsComponentsV2"),
  ALLOWED_MENTIONS_NONE: { parse: [] } satisfies AllowedMentions,
} as const;
