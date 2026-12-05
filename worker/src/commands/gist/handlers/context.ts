import { Data, Effect, Option, Predicate, Redacted } from "effect";
import { InteractionResponse } from "effecord/interactions";
import type { GuildMember } from "effecord/model/guild";
import { type Interaction, type InteractionType, type MessageComponentInteraction } from "effecord/model/interaction";

export type NonPingInteraction = Exclude<
  Interaction,
  { readonly type: typeof InteractionType.enums.Ping }
>;
import type { Embed, Message, MessageComponent } from "effecord/model/message";
import type { User } from "effecord/model/user";
import type { UploadFile } from "effecord/rest";
import { type FeatureDispatchContext, FeatureResponse } from "../../../registry";
import { AttachmentCache } from "../../../shared/cache";
import { DiscordConstants } from "../../../shared/constants";
import { DiscordClient, type ExtractedAttachment } from "../../../shared/discord";
import { Gzip } from "../../../shared/gzip";
import { GistConstants } from "../constants";
import { GistPayloads } from "../payloads";

export class InteractionContextError extends Data.TaggedError("InteractionContextError")<{
  readonly reason: string;
}> {}

export interface InteractionActor {
  readonly user: User;
  readonly member: Option.Option<GuildMember>;
}

const nowUnixSec = (): number => Math.floor(Date.now() / 1000);

const formatErrorMessage = (err: unknown): string => {
  if (err instanceof Error) {
    return err.message;
  }
  if (Predicate.isObject(err) && "reason" in err) {
    return String((err as { readonly reason: unknown }).reason);
  }
  if (Predicate.isObject(err) && "message" in err) {
    return String((err as { readonly message: unknown }).message);
  }
  return String(err);
};

const extractActor = (
  interaction: NonPingInteraction,
): Effect.Effect<InteractionActor, InteractionContextError> => {
  const memberOpt = Option.fromUndefinedOr(interaction.member);
  const userOpt = Option.fromUndefinedOr(interaction.user).pipe(
    Option.orElse(() =>
      Option.flatMap(memberOpt, (member) => Option.fromUndefinedOr(member.user)),
    ),
  );
  return Option.match(userOpt, {
    onNone: () =>
      Effect.fail(new InteractionContextError({ reason: "Missing interaction user context" })),
    onSome: (user) => Effect.succeed({ user, member: memberOpt }),
  });
};

const extractChannelId = (
  interaction: NonPingInteraction,
): Effect.Effect<string, InteractionContextError> =>
  Option.fromUndefinedOr(interaction.channelId).pipe(
    Option.orElse(() =>
      Option.fromUndefinedOr(interaction.channel).pipe(Option.map((ch) => ch.id)),
    ),
    Option.map((id) => String(id)),
    Option.match({
      onNone: () =>
        Effect.fail(new InteractionContextError({ reason: "Missing interaction channel ID" })),
      onSome: Effect.succeed,
    }),
  );

const extractMessage = (
  interaction: MessageComponentInteraction,
): Effect.Effect<Message, InteractionContextError> =>
  Option.fromUndefinedOr(interaction.message).pipe(
    Option.match({
      onNone: () =>
        Effect.fail(new InteractionContextError({ reason: "Missing component source message" })),
      onSome: Effect.succeed,
    }),
  );

const fetchAndInflateAttachment = (
  att: ExtractedAttachment,
  fetcher?: typeof fetch,
): Effect.Effect<{ readonly raw: Uint8Array; readonly gzipBytes: number }, unknown> =>
  Effect.gen(function* () {
    const gzip = yield* AttachmentCache.fetch(att.url, att.attachmentId, fetcher);
    const raw = yield* Gzip.inflateBounded(gzip, GistConstants.MAX_DECOMPRESSED_BYTES);
    return { raw, gzipBytes: gzip.byteLength };
  });

const loadHistoryFromMessage = (
  message: Message,
  fetcher?: typeof fetch,
): Effect.Effect<{ readonly raw: Uint8Array; readonly gzipBytes: number }, unknown> =>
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
  ctx: FeatureDispatchContext,
  channelId: string,
  messageId: string,
): Effect.Effect<{ readonly raw: Uint8Array; readonly gzipBytes: number }, unknown> =>
  DiscordClient.getMessage({
    apiBase: ctx.env.DISCORD_API_BASE,
    botToken: ctx.env.DISCORD_BOT_TOKEN,
    channelId,
    messageId,
    fetcher: ctx.fetcher,
  }).pipe(Effect.flatMap((msg) => loadHistoryFromMessage(msg, ctx.fetcher)));

const loadDraftFromMessage = (
  message: Message,
  fetcher?: typeof fetch,
): Effect.Effect<
  { readonly raw: Uint8Array; readonly attachment: ExtractedAttachment },
  unknown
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

const immediateEphemeralError = (heading: string, message: string): FeatureResponse =>
  FeatureResponse.Json({
    body: InteractionResponse.ephemeral({
      components: GistPayloads.ephemeralNoticeComponents(
        heading,
        message,
        GistConstants.ACCENT_ERROR,
      ),
      componentsV2: true,
      allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
    }),
  });

const patchOriginalV2 = (
  ctx: FeatureDispatchContext,
  components: ReadonlyArray<MessageComponent>,
  files?: ReadonlyArray<UploadFile>,
  clearAttachments: boolean = false,
): Effect.Effect<void, unknown> =>
  GistPayloads.encodeWebhookPatchV2(components, clearAttachments).pipe(
    Effect.flatMap((payloadJson) =>
      DiscordClient.editOriginalResponse({
        apiBase: ctx.env.DISCORD_API_BASE,
        applicationId: ctx.env.DISCORD_APPLICATION_ID,
        interactionToken: Redacted.value(ctx.interaction.token),
        payloadJson,
        files,
        fetcher: ctx.fetcher,
      }),
    ),
    Effect.asVoid,
  );

const patchOriginalV1 = (
  ctx: FeatureDispatchContext,
  payload: {
    readonly embeds: ReadonlyArray<Embed>;
    readonly files: ReadonlyArray<UploadFile>;
  },
  clearAttachments: boolean = false,
): Effect.Effect<void, unknown> =>
  GistPayloads.encodeWebhookPatchV1(payload.embeds, clearAttachments).pipe(
    Effect.flatMap((payloadJson) =>
      DiscordClient.editOriginalResponse({
        apiBase: ctx.env.DISCORD_API_BASE,
        applicationId: ctx.env.DISCORD_APPLICATION_ID,
        interactionToken: Redacted.value(ctx.interaction.token),
        payloadJson,
        files: payload.files,
        fetcher: ctx.fetcher,
      }),
    ),
    Effect.asVoid,
  );

const patchOriginalError = (
  ctx: FeatureDispatchContext,
  heading: string,
  message: string,
): Effect.Effect<void, unknown> =>
  patchOriginalV2(
    ctx,
    GistPayloads.ephemeralNoticeComponents(heading, message, GistConstants.ACCENT_ERROR),
  );

const deferEphemeral = (
  ctx: FeatureDispatchContext,
  work: Effect.Effect<void, unknown>,
  errorHeading: string = "Gist Error",
): FeatureResponse =>
  FeatureResponse.Deferred({
    ack: InteractionResponse.defer({ ephemeral: true }),
    followup: work.pipe(
      Effect.catch((err) => patchOriginalError(ctx, errorHeading, formatErrorMessage(err))),
    ),
  });

const deferUpdate = (
  ctx: FeatureDispatchContext,
  work: Effect.Effect<void, unknown>,
  errorHeading: string = "Gist Error",
): FeatureResponse =>
  FeatureResponse.Deferred({
    ack: InteractionResponse.deferUpdate(),
    followup: work.pipe(
      Effect.catch((err) => patchOriginalError(ctx, errorHeading, formatErrorMessage(err))),
    ),
  });

export const HandlerContext = {
  nowUnixSec,
  formatErrorMessage,
  extractActor,
  extractChannelId,
  extractMessage,
  loadHistoryFromMessage,
  loadHistoryByMessageId,
  loadDraftFromMessage,
  immediateEphemeralError,
  patchOriginalV2,
  patchOriginalV1,
  patchOriginalError,
  deferEphemeral,
  deferUpdate,
} as const;
