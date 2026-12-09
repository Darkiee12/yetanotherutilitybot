import { InitialResponder } from "conducord";
import { Data, Effect, Option, Predicate, Redacted, type Schema } from "effect";
import {
  type ContextualInteraction,
  type Interaction,
  type InteractionType,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from "effecord/model/interaction";
import type { Embed, Message, MessageComponent } from "effecord/model/message";
import type { UploadFile } from "effecord/rest";
import { YaubEnv } from "@/services";
import { AttachmentCache, type AttachmentFetchError } from "@/shared/cache";
import {
  DiscordClient,
  type DiscordHttpError,
  type ExtractedAttachment,
  type WebhookExpiredError,
} from "@/shared/discord";
import { type DecompressionLimitError, Gzip, type GzipError } from "@/shared/gzip";
import { GistConstants } from "@/features/gist/constants";
import { GistPayloads } from "@/components/gist/payloads";

export type NonPingInteraction = Exclude<
  Interaction,
  { readonly type: typeof InteractionType.enums.Ping }
>;

export class InteractionContextError extends Data.TaggedError("InteractionContextError")<{
  readonly reason: string;
}> {}

const nowUnixSec = (): number => Math.floor(Date.now() / 1000);

export type FormattableError = Error | { readonly reason: string } | { readonly message: string };

const formatErrorMessage = (err: FormattableError): string => {
  if (Predicate.hasProperty(err, "reason")) {
    return String(err.reason);
  }

  if (err instanceof Error && err.message.length > 0) {
    return err.message;
  }

  if (Predicate.hasProperty(err, "message")) {
    return String(err.message);
  }

  return String(err);
};

const extractChannelId = (
  interaction: ContextualInteraction,
): Effect.Effect<string, InteractionContextError> =>
  Option.fromUndefinedOr(interaction.channelId).pipe(
    Option.orElse(() =>
      Option.fromUndefinedOr(interaction.channel).pipe(Option.map((ch) => ch.id)),
    ),
    Option.map((id) => String(id)),
    Effect.fromOption,
    Effect.mapError(
      () => new InteractionContextError({ reason: "Missing interaction channel ID" }),
    ),
  );

const extractMessage = (
  interaction: MessageComponentInteraction | ModalSubmitInteraction,
): Effect.Effect<Message, InteractionContextError> =>
  Option.fromUndefinedOr(interaction.message).pipe(
    Effect.fromOption,
    Effect.mapError(
      () => new InteractionContextError({ reason: "Missing component source message" }),
    ),
  );

export type AttachmentLoadError = AttachmentFetchError | GzipError | DecompressionLimitError;

const fetchAndInflateAttachment = (
  att: ExtractedAttachment,
  fetcher?: typeof fetch,
): Effect.Effect<{ readonly raw: Uint8Array; readonly gzipBytes: number }, AttachmentLoadError> =>
  Effect.gen(function* () {
    const gzip = yield* AttachmentCache.fetch(att.url, att.attachmentId, fetcher);
    const raw = yield* Gzip.inflateBounded(gzip, GistConstants.MAX_DECOMPRESSED_BYTES);

    return { raw, gzipBytes: gzip.byteLength };
  });

const loadHistoryFromMessage = (
  message: Message,
  fetcher?: typeof fetch,
): Effect.Effect<
  { readonly raw: Uint8Array; readonly gzipBytes: number },
  InteractionContextError | AttachmentLoadError
> =>
  Option.match(DiscordClient.extractFileAttachment(message, GistConstants.HISTORY_FILENAME), {
    onNone: () =>
      Effect.fail(
        new InteractionContextError({
          reason: "This message does not contain a history.gistcord attachment.",
        }),
      ),
    onSome: (att) => fetchAndInflateAttachment(att, fetcher),
  });

const loadHistoryByMessageId = (
  channelId: string,
  messageId: string,
): Effect.Effect<
  { readonly raw: Uint8Array; readonly gzipBytes: number },
  DiscordHttpError | Schema.SchemaError | InteractionContextError | AttachmentLoadError,
  YaubEnv
> =>
  Effect.gen(function* () {
    const { env, fetcher } = yield* YaubEnv;

    const msg = yield* DiscordClient.getMessage({
      apiBase: env.DISCORD_API_BASE,
      botToken: env.DISCORD_BOT_TOKEN,
      channelId,
      messageId,
      fetcher,
    });

    return yield* loadHistoryFromMessage(msg, fetcher);
  });

const loadHistoryByWebhookToken = (
  applicationId: string,
  interactionToken: string,
): Effect.Effect<
  { readonly raw: Uint8Array; readonly gzipBytes: number },
  | WebhookExpiredError
  | DiscordHttpError
  | Schema.SchemaError
  | InteractionContextError
  | AttachmentLoadError,
  YaubEnv
> =>
  Effect.gen(function* () {
    const { env, fetcher } = yield* YaubEnv;

    const msg = yield* DiscordClient.getOriginalMessage({
      apiBase: env.DISCORD_API_BASE,
      applicationId,
      interactionToken,
      fetcher,
    });

    return yield* loadHistoryFromMessage(msg, fetcher);
  });

const loadDraftFromMessage = (
  message: Message,
  fetcher?: typeof fetch,
): Effect.Effect<
  { readonly raw: Uint8Array; readonly attachment: ExtractedAttachment },
  InteractionContextError | AttachmentLoadError
> =>
  Option.match(DiscordClient.extractFileAttachment(message, GistConstants.DRAFT_FILENAME), {
    onNone: () =>
      Effect.fail(
        new InteractionContextError({
          reason: "This draft preview has expired or is missing draft.gistcord.",
        }),
      ),
    onSome: (attachment) =>
      fetchAndInflateAttachment(attachment, fetcher).pipe(
        Effect.map(({ raw }) => ({ raw, attachment })),
      ),
  });

const loadAnchorFromMessage = (
  message: Message,
  fetcher?: typeof fetch,
): Effect.Effect<Uint8Array, InteractionContextError | AttachmentFetchError> =>
  Option.match(DiscordClient.extractFileAttachment(message, GistConstants.ANCHOR_FILENAME), {
    onNone: () =>
      Effect.fail(
        new InteractionContextError({
          reason: "This view has expired or is missing its anchor attachment. Please reopen it.",
        }),
      ),
    onSome: (att) => AttachmentCache.fetch(att.url, att.attachmentId, fetcher),
  });

const replyEphemeralError = (heading: string, message: string) =>
  Effect.gen(function* () {
    const responder = yield* InitialResponder;

    yield* responder.reply({
      components: GistPayloads.ephemeralNoticeComponents(
        heading,
        message,
        GistConstants.ACCENT_ERROR,
      ),
      componentsV2: true,
      ephemeral: true,
    });
  });

const patchOriginalV2 = (
  interaction: NonPingInteraction,
  components: ReadonlyArray<MessageComponent>,
  files?: ReadonlyArray<UploadFile>,
  clearAttachments: boolean = false,
): Effect.Effect<void, Schema.SchemaError | WebhookExpiredError | DiscordHttpError, YaubEnv> =>
  Effect.gen(function* () {
    const { env, fetcher } = yield* YaubEnv;

    yield* DiscordClient.editOriginalResponse({
      apiBase: env.DISCORD_API_BASE,
      applicationId: env.DISCORD_APPLICATION_ID,
      interactionToken: Redacted.value(interaction.token),
      body: GistPayloads.webhookPatchV2Body(components, clearAttachments),
      files,
      fetcher,
    });
  });

const patchOriginalV1 = (
  interaction: NonPingInteraction,
  payload: {
    readonly embeds: ReadonlyArray<Embed>;
    readonly files: ReadonlyArray<UploadFile>;
  },
  clearAttachments: boolean = false,
): Effect.Effect<void, Schema.SchemaError | WebhookExpiredError | DiscordHttpError, YaubEnv> =>
  Effect.gen(function* () {
    const { env, fetcher } = yield* YaubEnv;

    yield* DiscordClient.editOriginalResponse({
      apiBase: env.DISCORD_API_BASE,
      applicationId: env.DISCORD_APPLICATION_ID,
      interactionToken: Redacted.value(interaction.token),
      body: GistPayloads.webhookPatchV1Body(payload.embeds, clearAttachments),
      files: payload.files,
      fetcher,
    });
  });

const patchOriginalError = (
  interaction: NonPingInteraction,
  heading: string,
  message: string,
): Effect.Effect<void, Schema.SchemaError | WebhookExpiredError | DiscordHttpError, YaubEnv> =>
  patchOriginalV2(
    interaction,
    GistPayloads.ephemeralNoticeComponents(heading, message, GistConstants.ACCENT_ERROR),
  );

const sendFollowupV2 = (
  interaction: NonPingInteraction,
  components: ReadonlyArray<MessageComponent>,
  files?: ReadonlyArray<UploadFile>,
): Effect.Effect<void, Schema.SchemaError | WebhookExpiredError | DiscordHttpError, YaubEnv> =>
  Effect.gen(function* () {
    const { env, fetcher } = yield* YaubEnv;

    yield* DiscordClient.sendFollowupMessage({
      apiBase: env.DISCORD_API_BASE,
      applicationId: env.DISCORD_APPLICATION_ID,
      interactionToken: Redacted.value(interaction.token),
      body: GistPayloads.followupV2Body(components),
      files,
      fetcher,
    });
  });

const sendFollowupV1 = (
  interaction: NonPingInteraction,
  payload: {
    readonly embeds: ReadonlyArray<Embed>;
    readonly files: ReadonlyArray<UploadFile>;
  },
): Effect.Effect<void, Schema.SchemaError | WebhookExpiredError | DiscordHttpError, YaubEnv> =>
  Effect.gen(function* () {
    const { env, fetcher } = yield* YaubEnv;

    yield* DiscordClient.sendFollowupMessage({
      apiBase: env.DISCORD_API_BASE,
      applicationId: env.DISCORD_APPLICATION_ID,
      interactionToken: Redacted.value(interaction.token),
      body: GistPayloads.followupV1Body(payload.embeds),
      files: payload.files,
      fetcher,
    });
  });

const sendFollowupError = (
  interaction: NonPingInteraction,
  heading: string,
  message: string,
): Effect.Effect<void, Schema.SchemaError | WebhookExpiredError | DiscordHttpError, YaubEnv> =>
  sendFollowupV2(
    interaction,
    GistPayloads.ephemeralNoticeComponents(heading, message, GistConstants.ACCENT_ERROR),
  );

const withPatchOriginalError = <E extends FormattableError, R>(
  interaction: NonPingInteraction,
  work: Effect.Effect<void, E, R>,
  errorHeading: string = "Gist Error",
): Effect.Effect<void, never, R | YaubEnv> =>
  work.pipe(
    Effect.catch((err) => patchOriginalError(interaction, errorHeading, formatErrorMessage(err))),
    Effect.catch((fallbackErr) =>
      Effect.logError("Failed to patch gist error response", fallbackErr),
    ),
  );

const withFollowupError = <E extends FormattableError, R>(
  interaction: NonPingInteraction,
  work: Effect.Effect<void, E, R>,
  errorHeading: string = "Gist Error",
): Effect.Effect<void, never, R | YaubEnv> =>
  work.pipe(
    Effect.catch((err) => sendFollowupError(interaction, errorHeading, formatErrorMessage(err))),
    Effect.catch((fallbackErr) =>
      Effect.logError("Failed to send gist error followup", fallbackErr),
    ),
  );

export const HandlerContext = {
  nowUnixSec,
  formatErrorMessage,
  extractChannelId,
  extractMessage,
  loadHistoryFromMessage,
  loadHistoryByMessageId,
  loadHistoryByWebhookToken,
  loadDraftFromMessage,
  loadAnchorFromMessage,
  replyEphemeralError,
  patchOriginalV2,
  patchOriginalV1,
  patchOriginalError,
  sendFollowupV2,
  sendFollowupV1,
  sendFollowupError,
  withPatchOriginalError,
  withFollowupError,
} as const;
