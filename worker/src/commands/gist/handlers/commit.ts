import { Array as Arr, Effect, Option } from "effect";
import type { MessageComponentInteraction } from "effecord/model/interaction";
import type { FeatureDispatchContext, FeatureResponse } from "@/registry";
import { DiscordClient } from "@/shared/discord";
import { GistConstants } from "@/commands/gist/constants";
import { type DraftHash, GistAuth } from "@/commands/gist/domain";
import { GistLock, LockResponse } from "@/commands/gist/lock";
import { GistPayloads } from "@/commands/gist/payloads";
import { HandlerContext } from "./context";

const handleCommitButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
  originMsgId: string,
  expectedDraftHash: DraftHash,
): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const actor = yield* HandlerContext.extractActor(interaction);
        const channelId = yield* HandlerContext.extractChannelId(interaction);
        const message = yield* HandlerContext.extractMessage(interaction);

        const draftAttOpt = DiscordClient.extractFileAttachment(
          message,
          GistConstants.DRAFT_FILENAME,
        );
        if (Option.isNone(draftAttOpt)) {
          yield* HandlerContext.patchOriginalError(
            ctx,
            "Draft Expired",
            "Could not find draft.gistcord on the ephemeral preview. Please open Update again.",
          );
          return;
        }

        const memberRoleIds = Option.match(actor.member, {
          onNone: () => [],
          onSome: (m) => Arr.map(m.roles, (roleId) => String(roleId)),
        });
        const memberIsModerator = GistAuth.isModerator(actor.member);

        const result = yield* GistLock.commit(ctx.env, {
          channelId,
          originMsgId,
          draftUrl: draftAttOpt.value.url,
          draftAttachmentId: Option.getOrNull(draftAttOpt.value.attachmentId),
          expectedDraftHash,
          authorId: String(actor.user.id),
          authorName: actor.user.username,
          memberRoleIds,
          memberIsModerator,
          timestamp: HandlerContext.nowUnixSec(),
        });

        yield* LockResponse.$match(result, {
            Committed: ({ card }) =>
              HandlerContext.patchOriginalV2(
                ctx,
                GistPayloads.ephemeralNoticeComponents(
                  `Committed v${card.version}`,
                  `Updated **${card.title}** to \`${card.hash}\` (${card.commitMessage}).`,
                  GistConstants.ACCENT_PREVIEW,
                ),
              ),
            StaleConflict: ({ conflict }) =>
              HandlerContext.patchOriginalV1(ctx, GistPayloads.staleConflictV1(conflict)),
            SettingsUpdated: ({ card }) =>
              HandlerContext.patchOriginalV2(
                ctx,
                GistPayloads.ephemeralNoticeComponents(
                  "Updated",
                  `Updated **${card.title}**.`,
                  GistConstants.ACCENT_PREVIEW,
                ),
              ),
            Rejected: ({ message: reason }) =>
              HandlerContext.patchOriginalError(ctx, "Commit Rejected", reason),
        });
      }),
      "Commit Failed",
    ),
  );

export const CommitHandlers = {
  handleCommitButton,
} as const;
