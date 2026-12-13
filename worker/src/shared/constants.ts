import { type AllowedMentions, makeMessageFlags } from "effecord/model/message";

export const DiscordConstants = {
  API_BASE_DEFAULT: "https://discord.com/api/v10",
  SIGNATURE_HEADER: "x-signature-ed25519",
  TIMESTAMP_HEADER: "x-signature-timestamp",
  CONTENT_TYPE_JSON: "application/json",
  STATUS_OK: 200,
  STATUS_NOT_FOUND: 404,
  STATUS_TOO_MANY_REQUESTS: 429,
  DISCORD_ERROR_UNKNOWN_WEBHOOK: 10015,
  MAX_RATE_LIMIT_RETRIES: 3,
  MAX_RETRY_AFTER_MS: 25_000,
  FALLBACK_RETRY_AFTER_MS: 1_000,
  FLAG_EPHEMERAL: makeMessageFlags("Ephemeral"),
  FLAG_EPHEMERAL_V2: makeMessageFlags("Ephemeral", "IsComponentsV2"),
  ALLOWED_MENTIONS_NONE: { parse: [] } satisfies AllowedMentions,
} as const;
