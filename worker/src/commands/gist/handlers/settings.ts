import { Effect, Match, Option, Predicate } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import type { FeatureDispatchContext, FeatureResponse } from "../../../registry";
import { DiscordConstants } from "../../../shared/constants";
import { DiscordClient } from "../../../shared/discord";
import { GistConstants } from "../constants";
import { GistAuth } from "../domain";
import { GistLock } from "../lock";
import { GistPayloads } from "../payloads";
import { GistCore } from "../wasm";
import { HandlerContext } from "./context";

const handleSettingButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const actor = yield* HandlerContext.extractActor(interaction);
    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, ctx.fetcher);
    const head = yield* GistCore.readHeadForModal(raw);

    yield* GistAuth.authorizeAdmin({
      user: actor.user,
      member: actor.member,
      createdById: head.createdById,
    });

    return {
      _tag: "Json" as const,
      body: GistPayloads.settingsModal(String(message.id), head),
    };
  }).pipe(
    Effect.catch((err) => {
      const msg =
        Predicate.isObject(err) && "reason" in err
          ? String((err as { readonly reason: unknown }).reason)
          : String(err);
      return Effect.succeed(HandlerContext.immediateEphemeralError("Cannot Open Settings", msg));
    }),
  );

const handleSettingModalSubmit = (
  ctx: FeatureDispatchContext,
  interaction: ModalSubmitInteraction,
  originMsgId: string,
): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const actor = yield* HandlerContext.extractActor(interaction);
        const channelId = yield* HandlerContext.extractChannelId(interaction);

        const fields = ModalFields.from(interaction);
        const title = Option.getOrElse(fields.getText(GistConstants.MODAL_FIELD_TITLE), () => "");
        const ext = fields
          .getText(GistConstants.MODAL_FIELD_EXT)
          .pipe(Option.map((s) => s.trim()), Option.filter((s) => s.length > 0));
        const deadlineChoice = fields
          .getStringSelect(GistConstants.MODAL_FIELD_DEADLINE)
          .pipe(Option.flatMap((values) => Option.fromUndefinedOr(values[0])));
        const selectedEditors = Option.getOrElse(
          fields.getMentionables(GistConstants.MODAL_FIELD_EDITORS),
          () => [],
        );
        const allowedEditors = GistAuth.resolveMentionables(
          selectedEditors,
          Option.fromUndefinedOr(interaction.data.resolved),
        );

        const memberPerms = Option.flatMap(actor.member, (m) =>
          DiscordClient.parsePermissionBits(m.permissions),
        );
        const actorIsModerator =
          DiscordClient.hasPermission(memberPerms, DiscordConstants.PERMISSION_MANAGE_MESSAGES) ||
          DiscordClient.hasPermission(memberPerms, DiscordConstants.PERMISSION_ADMINISTRATOR);

        const result = yield* GistLock.updateSettings(ctx.env, {
          channelId,
          originMsgId,
          actorId: String(actor.user.id),
          actorIsModerator,
          title,
          ext: Option.getOrNull(ext),
          deadlineChoice: Option.getOrNull(deadlineChoice),
          allowedEditors,
          timestamp: HandlerContext.nowUnixSec(),
        });

        yield* Match.value(result).pipe(
          Match.tagsExhaustive({
            SettingsUpdated: ({ card }) =>
              HandlerContext.patchOriginalV2(
                ctx,
                GistPayloads.ephemeralNoticeComponents(
                  "Settings Updated",
                  `Updated settings for **${card.title}** (\`${card.ext}\`).`,
                  GistConstants.ACCENT_PREVIEW,
                ),
              ),
            Committed: ({ card }) =>
              HandlerContext.patchOriginalV2(
                ctx,
                GistPayloads.ephemeralNoticeComponents(
                  "Updated",
                  `Updated **${card.title}**.`,
                  GistConstants.ACCENT_PREVIEW,
                ),
              ),
            StaleConflict: ({ conflict }) =>
              HandlerContext.patchOriginalV1(ctx, GistPayloads.staleConflictV1(conflict)),
            Rejected: ({ message: reason }) =>
              HandlerContext.patchOriginalError(ctx, "Settings Rejected", reason),
          }),
        );
      }),
      "Settings Update Failed",
    ),
  );

export const SettingsHandlers = {
  handleSettingButton,
  handleSettingModalSubmit,
} as const;
