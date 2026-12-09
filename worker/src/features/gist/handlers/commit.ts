import { Effect, Option } from "effect";
import type { MessageComponentInteraction } from "effecord/model/interaction";
import { YaubEnv } from "@/services";
import { DiscordClient } from "@/shared/discord";
import { GistConstants } from "@/features/gist/constants";
import type { DraftHash } from "@/features/gist/domain";
import { GistLock, LockResponse } from "@/features/gist/lock";
import { GistPayloads } from "@/components/gist/payloads";
import { GistSurface } from "@/features/gist/surface";
import { GistTransport, LockTransport } from "@/features/gist/transport";
import { GistCore } from "@/features/gist/wasm";
import { HandlerContext, InteractionContextError } from "./context";

const buildOriginMessageUrl = (
  interaction: MessageComponentInteraction,
  originMsgId: string,
): Option.Option<string> =>
  Option.fromUndefinedOr(interaction.channelId).pipe(
    Option.orElse(() =>
      Option.fromUndefinedOr(interaction.channel).pipe(Option.map((ch) => ch.id)),
    ),
    Option.map((channelId) => {
      const guildSegment = Option.getOrElse(
        Option.fromUndefinedOr(interaction.guildId).pipe(Option.map(String)),
        () => "@me",
      );

      return `https://discord.com/channels/${guildSegment}/${String(channelId)}/${originMsgId}`;
    }),
  );

const formatCommitNoticeBody = (params: {
  readonly title: string;
  readonly previousHash: string;
  readonly hash: string;
  readonly previousVersion: number;
  readonly version: number;
  readonly commitMessage: string;
  readonly originUrl: Option.Option<string>;
}): string => {
  const lines = [
    `\`${params.previousHash}..${params.hash}\` \`v${params.previousVersion} -> v${params.version}\``,
    `Updated **${params.title}** — ${params.commitMessage}`,
    ...Option.match(params.originUrl, {
      onNone: () => [],
      onSome: (url) => [`[Jump to original gist](${url})`],
    }),
  ];

  return lines.join("\n");
};

const handleCommitButton = (
  interaction: MessageComponentInteraction,
  originMsgId: string,
  expectedDraftHash: DraftHash,
) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { env, fetcher } = yield* YaubEnv;
      const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);
      const surface = yield* GistSurface.resolve(interaction);
      const message = yield* HandlerContext.extractMessage(interaction);

      const draftAttOpt = DiscordClient.extractFileAttachment(
        message,
        GistConstants.DRAFT_FILENAME,
      );

      if (Option.isNone(draftAttOpt)) {
        yield* HandlerContext.patchOriginalError(
          interaction,
          "Draft Expired",
          "Could not find draft.gistcord on the ephemeral preview. Please open Update again.",
        );

        return;
      }

      const lockTransport = yield* GistTransport.$match(transport, {
        BotChannel: ({ channelId }) => Effect.succeed(LockTransport.BotChannel({ channelId })),
        WebhookAnchor: ({ applicationId }) =>
          Effect.gen(function* () {
            const { raw } = yield* HandlerContext.loadDraftFromMessage(message, fetcher);
            const draftModal = yield* GistCore.readDraftForModal(raw);

            return yield* Option.match(Option.fromUndefinedOr(draftModal.encryptedAnchor), {
              onNone: () =>
                Effect.fail(
                  new InteractionContextError({
                    reason:
                      "This draft preview is missing its encrypted anchor. Please reopen Update on the gist.",
                  }),
                ),
              onSome: (encryptedAnchor) =>
                Effect.succeed(
                  LockTransport.WebhookAnchor({
                    applicationId,
                    encryptedAnchor,
                  }),
                ),
            });
          }),
      });

      const result = yield* GistLock.commit(env, {
        transport: lockTransport,
        originMsgId,
        draftUrl: draftAttOpt.value.url,
        draftAttachmentId: Option.getOrNull(draftAttOpt.value.attachmentId),
        expectedDraftHash,
        authorId: GistSurface.userId(surface),
        authorName: GistSurface.username(surface),
        memberRoleIds: GistSurface.memberRoleIds(surface),
        memberIsModerator: GistSurface.isModerator(surface),
        timestamp: HandlerContext.nowUnixSec(),
      });

      yield* LockResponse.$match(result, {
        Committed: ({ card, previousHash, previousVersion }) =>
          HandlerContext.patchOriginalV2(
            interaction,
            GistPayloads.ephemeralNoticeComponents(
              `Committed v${card.version}`,
              formatCommitNoticeBody({
                title: card.title,
                previousHash,
                hash: card.hash,
                previousVersion,
                version: card.version,
                commitMessage: card.commitMessage,
                originUrl: buildOriginMessageUrl(interaction, originMsgId),
              }),
              GistConstants.ACCENT_PREVIEW,
            ),
          ),
        StaleConflict: ({ conflict }) =>
          HandlerContext.patchOriginalV1(interaction, GistPayloads.staleConflictV1(conflict)),
        AnchorExpired: ({ unsavedContent, unsavedMessage, inlineOk }) =>
          HandlerContext.patchOriginalV1(
            interaction,
            GistPayloads.anchorExpiredV1({ unsavedContent, unsavedMessage, inlineOk }),
          ),
        SettingsUpdated: ({ card }) =>
          HandlerContext.patchOriginalV2(
            interaction,
            GistPayloads.ephemeralNoticeComponents(
              "Updated",
              `Updated **${card.title}**.`,
              GistConstants.ACCENT_PREVIEW,
            ),
          ),
        Rejected: ({ message: reason }) =>
          HandlerContext.patchOriginalError(interaction, "Commit Rejected", reason),
      });
    }),
    "Commit Failed",
  );

export const CommitHandlers = {
  handleCommitButton,
} as const;
