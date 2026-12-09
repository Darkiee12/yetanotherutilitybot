import { InitialResponder } from "conducord";
import { Effect, Option, Predicate, Schema } from "effect";
import type {
  ApplicationCommandInteraction,
  MessageComponentInteraction,
} from "effecord/model/interaction";
import { YaubEnv } from "@/services";
import { DiscordClient } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/features/gist/constants";
import { ForkDepth } from "@/features/gist/domain";
import { GistPayloads } from "@/components/gist/payloads";
import { GistSurface } from "@/features/gist/surface";
import { GistCore } from "@/features/gist/wasm";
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

const handleForkCommand = (
  interaction: ApplicationCommandInteraction,
  messageUrl: string,
  depthOption: Option.Option<string>,
) =>
  Effect.gen(function* () {
    const responder = yield* InitialResponder;
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const parsedUrl = yield* parseMessageUrl(messageUrl).pipe(
      Effect.fromOption,
      Effect.mapError(
        () =>
          new InteractionContextError({
            reason:
              "Invalid Discord message URL. Copy a message link (`https://discord.com/channels/.../.../...`) and try again.",
          }),
      ),
    );

    const depth: ForkDepth = depthOption.pipe(
      Option.flatMap((v) => decodeForkDepth(v)),
      Option.getOrElse((): ForkDepth => "full"),
    );

    const { raw } = yield* HandlerContext.loadHistoryByMessageId(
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

    yield* responder.reply({
      components: [GistPayloads.publicCard(forked.card)],
      componentsV2: true,
      files: [upload],
    });
  }).pipe(
    Effect.catch((err) =>
      HandlerContext.replyEphemeralError(
        "Could Not Fork Gist",
        HandlerContext.formatErrorMessage(err),
      ),
    ),
  );

const handleCardFork = (interaction: MessageComponentInteraction, depth: ForkDepth) =>
  Effect.gen(function* () {
    const { fetcher } = yield* YaubEnv;
    const responder = yield* InitialResponder;
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);

    const forked = yield* GistCore.forkGist(raw, {
      authorId: GistSurface.userId(surface),
      authorName: GistSurface.username(surface),
      timestamp: HandlerContext.nowUnixSec(),
      depth,
    });

    const compressed = yield* Gzip.compress(forked.historyBytes);
    const upload = DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed);

    yield* responder.reply({
      components: [GistPayloads.publicCard(forked.card)],
      componentsV2: true,
      files: [upload],
    });
  }).pipe(
    Effect.catch((err) =>
      HandlerContext.replyEphemeralError(
        "Could Not Fork Gist",
        HandlerContext.formatErrorMessage(err),
      ),
    ),
  );

const handleRepostButton = (interaction: MessageComponentInteraction) =>
  Effect.gen(function* () {
    const { fetcher } = yield* YaubEnv;
    const responder = yield* InitialResponder;
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);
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

    yield* responder.reply({
      components: [GistPayloads.publicCard(card)],
      componentsV2: true,
      files: [upload],
    });
  }).pipe(
    Effect.catch((err) => {
      const msg = Predicate.hasProperty(err, "reason")
        ? String(err.reason)
        : HandlerContext.formatErrorMessage(err);

      return HandlerContext.replyEphemeralError("Cannot Repost Gist", msg);
    }),
  );

const handleRevealButton = (interaction: MessageComponentInteraction) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { fetcher } = yield* YaubEnv;
      const message = yield* HandlerContext.extractMessage(interaction);
      const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);
      const head = yield* GistCore.readHeadForModal(raw);

      if (head.content.length <= GistConstants.INLINE_EPHEMERAL_CAP) {
        yield* HandlerContext.patchOriginalV2(
          interaction,
          GistPayloads.ephemeralNoticeComponents(
            `${head.title} (\`${head.ext}\`) — v${head.version} (\`${head.headHash}\`)`,
            GistPayloads.wrapCodeblock(head.ext, head.content),
            GistConstants.ACCENT_INFO,
          ),
        );
      } else {
        yield* HandlerContext.patchOriginalV1(
          interaction,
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
  );

export const ForkHandlers = {
  parseMessageUrl,
  handleForkCommand,
  handleCardFork,
  handleRepostButton,
  handleRevealButton,
} as const;
