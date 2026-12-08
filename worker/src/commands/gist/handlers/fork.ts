import { Array as Arr, Effect, Option, Predicate, Schema } from "effect";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  type ApplicationCommandInteraction,
  type MessageComponentInteraction,
} from "effecord/model/interaction";
import { type FeatureDispatchContext, FeatureResponse } from "@/registry";
import { DiscordClient } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/commands/gist/constants";
import { ForkDepth } from "@/commands/gist/domain";
import { GistPayloads } from "@/commands/gist/payloads";
import { GistSurface } from "@/commands/gist/surface";
import { GistCore } from "@/commands/gist/wasm";
import { HandlerContext, InteractionContextError } from "./context";

const DISCORD_MESSAGE_URL_RE =
  /^https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(?:@me|\d{1,20})\/(\d{1,20})\/(\d{1,20})(?:[/?#].*)?$/u;

const decodeForkDepth = Schema.decodeUnknownOption(ForkDepth);

const parseMessageUrl = (
  raw: string,
): Option.Option<{ readonly channelId: string; readonly messageId: string }> => {
  const trimmed = raw.trim();
  const match = Option.fromNullishOr(DISCORD_MESSAGE_URL_RE.exec(trimmed));

  return Option.flatMap(match, (m) =>
    Option.all({
      channelId: Option.fromUndefinedOr(m[1]),
      messageId: Option.fromUndefinedOr(m[2]),
    }),
  );
};

const extractSubcommandOptionString = (
  interaction: ApplicationCommandInteraction,
  optionName: string,
): Option.Option<string> => {
  if (interaction.data.type !== ApplicationCommandType.enums.ChatInput) {
    return Option.none();
  }

  return Option.fromUndefinedOr(interaction.data.options).pipe(
    Option.flatMap((opts) => Arr.head(opts)),
    Option.flatMap((sub) =>
      sub.type === ApplicationCommandOptionType.enums.SubCommand
        ? Option.fromUndefinedOr(sub.options)
        : Option.none(),
    ),
    Option.flatMap((subOpts) => Arr.findFirst(subOpts, (opt) => opt.name === optionName)),
    Option.flatMap((opt) =>
      opt.type === ApplicationCommandOptionType.enums.String
        ? Option.some(opt.value)
        : Option.none(),
    ),
  );
};

const handleForkCommand = (
  ctx: FeatureDispatchContext,
  interaction: ApplicationCommandInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const urlRaw = yield* extractSubcommandOptionString(
      interaction,
      GistConstants.OPTION_MESSAGE_URL,
    ).pipe(
      Effect.fromOption,
      Effect.mapError(
        () =>
          new InteractionContextError({ reason: "Please provide a valid Discord message URL." }),
      ),
    );

    const parsedUrl = yield* parseMessageUrl(urlRaw).pipe(
      Effect.fromOption,
      Effect.mapError(
        () =>
          new InteractionContextError({
            reason:
              "Invalid Discord message URL. Copy a message link (`https://discord.com/channels/.../.../...`) and try again.",
          }),
      ),
    );

    const depth: ForkDepth = extractSubcommandOptionString(
      interaction,
      GistConstants.OPTION_DEPTH,
    ).pipe(
      Option.flatMap((v) => decodeForkDepth(v)),
      Option.getOrElse((): ForkDepth => "full"),
    );

    const { raw } = yield* HandlerContext.loadHistoryByMessageId(
      ctx,
      parsedUrl.channelId,
      parsedUrl.messageId,
    ).pipe(
      Effect.mapError((err) =>
        Predicate.isTagged(err, "DiscordHttpError")
          ? new InteractionContextError({
              reason:
                "Could not fetch that message (the bot may not have access to that server or DM). You can still fork any visible gist directly via **Inspect & Tools → Fork** on its card.",
            })
          : err,
      ),
    );

    const forked = yield* GistCore.forkGist(raw, {
      authorId: GistSurface.userId(surface),
      authorName: GistSurface.username(surface),
      timestamp: HandlerContext.nowUnixSec(),
      depth,
    });

    const compressed = yield* Gzip.compress(forked.historyBytes);
    const upload = DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed);

    return FeatureResponse.Multipart({
      body: GistPayloads.publicCardReplyBody(forked.card),
      files: [upload],
    });
  }).pipe(
    Effect.catch((err) =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError(
          "Could Not Fork Gist",
          HandlerContext.formatErrorMessage(err),
        ),
      ),
    ),
  );

const handleCardFork = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
  depth: ForkDepth,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, ctx.fetcher);

    const forked = yield* GistCore.forkGist(raw, {
      authorId: GistSurface.userId(surface),
      authorName: GistSurface.username(surface),
      timestamp: HandlerContext.nowUnixSec(),
      depth,
    });

    const compressed = yield* Gzip.compress(forked.historyBytes);
    const upload = DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed);

    return FeatureResponse.Multipart({
      body: GistPayloads.publicCardReplyBody(forked.card),
      files: [upload],
    });
  }).pipe(
    Effect.catch((err) =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError(
          "Could Not Fork Gist",
          HandlerContext.formatErrorMessage(err),
        ),
      ),
    ),
  );

const handleRepostButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, ctx.fetcher);
    const head = yield* GistCore.readHeadForModal(raw);
    const now = HandlerContext.nowUnixSec();

    yield* GistSurface.canEdit(surface, {
      createdById: head.createdById,
      allowedEditors: head.allowedEditors,
      deadline: Option.none(),
      nowUnixSec: now,
    });

    const card = yield* GistCore.renderPublicCard(raw, now);
    const compressed = yield* Gzip.compress(raw);
    const upload = DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed);

    return FeatureResponse.Multipart({
      body: GistPayloads.publicCardReplyBody(card),
      files: [upload],
    });
  }).pipe(
    Effect.catch((err) => {
      const msg = Predicate.hasProperty(err, "reason")
        ? String(err.reason)
        : HandlerContext.formatErrorMessage(err);

      return Effect.succeed(HandlerContext.immediateEphemeralError("Cannot Repost Gist", msg));
    }),
  );

const handleRevealButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const message = yield* HandlerContext.extractMessage(interaction);
        const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, ctx.fetcher);
        const head = yield* GistCore.readHeadForModal(raw);

        if (head.content.length <= GistConstants.INLINE_EPHEMERAL_CAP) {
          yield* HandlerContext.patchOriginalV2(
            ctx,
            GistPayloads.ephemeralNoticeComponents(
              `${head.title} (\`${head.ext}\`) — v${head.version} (\`${head.headHash}\`)`,
              GistPayloads.wrapCodeblock(head.ext, head.content),
              GistConstants.ACCENT_INFO,
            ),
          );
        } else {
          yield* HandlerContext.patchOriginalV1(
            ctx,
            GistPayloads.overflowV1({
              title: `${head.title} (v${head.version} · ${head.headHash})`,
              summary: `Content exceeds ${GistConstants.INLINE_EPHEMERAL_CAP} characters; full content attached.`,
              filename: `${head.title}.${head.ext}`,
              text: head.content,
            }),
          );
        }
      }),
      "Reveal Failed",
    ),
  );

export const ForkHandlers = {
  parseMessageUrl,
  handleForkCommand,
  handleCardFork,
  handleRepostButton,
  handleRevealButton,
} as const;
