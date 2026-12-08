import { Array as Arr, Effect, Option, Predicate } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import { type FeatureDispatchContext, FeatureResponse } from "@/registry";
import { AnchorToken } from "@/shared/anchor";
import { GistConstants } from "@/commands/gist/constants";
import { GistAuth } from "@/commands/gist/domain";
import { GistLock, LockResponse } from "@/commands/gist/lock";
import { GistPayloads } from "@/commands/gist/payloads";
import { GistSurface } from "@/commands/gist/surface";
import { GistTransport, LockTransport } from "@/commands/gist/transport";
import { GistCore } from "@/commands/gist/wasm";
import { HandlerContext } from "./context";

const handleSettingButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const surface = yield* GistSurface.resolve(interaction);
    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, ctx.fetcher);
    const head = yield* GistCore.readHeadForModal(raw);

    yield* GistSurface.canManageSettings(surface, head.createdById);

    return FeatureResponse.Json({
      body: GistPayloads.settingsModal(String(message.id), head, surface),
    });
  }).pipe(
    Effect.catch((err) => {
      const msg = Predicate.hasProperty(err, "reason")
        ? String(err.reason)
        : HandlerContext.formatErrorMessage(err);

      return Effect.succeed(HandlerContext.immediateEphemeralError("Cannot Open Settings", msg));
    }),
  );

const parseSettingsModalInputs = (interaction: ModalSubmitInteraction, surface: GistSurface) => {
  const fields = ModalFields.from(interaction);
  const title = Option.getOrElse(fields.getText(GistConstants.MODAL_FIELD_TITLE), () => "");

  const ext = fields.getText(GistConstants.MODAL_FIELD_EXT).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
  );

  const deadlineChoice = fields
    .getStringSelect(GistConstants.MODAL_FIELD_DEADLINE)
    .pipe(Option.flatMap((values) => Option.fromUndefinedOr(values[0])));

  const actorId = GistSurface.userId(surface);

  const allowedEditors = GistSurface.$match(surface, {
    Guild: () => {
      const selectedEditors = Option.getOrElse(
        fields.getMentionables(GistConstants.MODAL_FIELD_EDITORS),
        () => [],
      );

      return GistAuth.resolveMentionables(
        selectedEditors,
        Option.fromUndefinedOr(interaction.data.resolved),
      );
    },
    DirectMessage: () => {
      const dmChoice = fields
        .getStringSelect(GistConstants.MODAL_FIELD_EDITORS)
        .pipe(Option.flatMap((values) => Option.fromUndefinedOr(values[0])));

      return GistSurface.resolveDmEditors(dmChoice, actorId);
    },
  });

  const editable = fields
    .getCheckboxGroup(GistConstants.MODAL_FIELD_POLICY)
    .pipe(Option.map((vals) => Arr.contains(vals, GistConstants.POLICY_EDITABLE)));

  return { title, ext, deadlineChoice, allowedEditors, editable, actorId } as const;
};

const handleSettingModalSubmit = (
  ctx: FeatureDispatchContext,
  interaction: ModalSubmitInteraction,
  originMsgId: string,
): Effect.Effect<FeatureResponse> => {
  const transport = GistTransport.resolve(interaction, ctx.env.DISCORD_APPLICATION_ID);

  return Effect.succeed(
    GistTransport.$match(transport, {
      BotChannel: ({ channelId }) =>
        HandlerContext.deferEphemeral(
          ctx,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);
            const parsed = parseSettingsModalInputs(interaction, surface);

            const result = yield* GistLock.updateSettings(ctx.env, {
              transport: LockTransport.BotChannel({ channelId }),
              originMsgId,
              actorId: parsed.actorId,
              actorIsModerator: GistSurface.isModerator(surface),
              title: parsed.title,
              ext: Option.getOrNull(parsed.ext),
              deadlineChoice: Option.getOrNull(parsed.deadlineChoice),
              allowedEditors: parsed.allowedEditors,
              editable: Option.getOrNull(parsed.editable),
              timestamp: HandlerContext.nowUnixSec(),
            });

            yield* LockResponse.$match(result, {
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
              AnchorExpired: ({ unsavedContent, unsavedMessage, inlineOk }) =>
                HandlerContext.patchOriginalV1(
                  ctx,
                  GistPayloads.anchorExpiredV1({ unsavedContent, unsavedMessage, inlineOk }),
                ),
              Rejected: ({ message: reason }) =>
                HandlerContext.patchOriginalError(ctx, "Settings Rejected", reason),
            });
          }),
          "Settings Update Failed",
        ),
      WebhookAnchor: ({ applicationId, rawToken }) =>
        HandlerContext.deferUpdateWithFollowup(
          ctx,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);
            const parsed = parseSettingsModalInputs(interaction, surface);

            const encryptedAnchor = yield* AnchorToken.encrypt({
              secret: ctx.env.ANCHOR_TOKEN_SECRET,
              token: rawToken,
              originMsgId,
              authorId: parsed.actorId,
            });

            const result = yield* GistLock.updateSettings(ctx.env, {
              transport: LockTransport.WebhookAnchor({
                applicationId,
                encryptedAnchor: Array.from(encryptedAnchor),
              }),
              originMsgId,
              actorId: parsed.actorId,
              actorIsModerator: GistSurface.isModerator(surface),
              title: parsed.title,
              ext: Option.getOrNull(parsed.ext),
              deadlineChoice: Option.getOrNull(parsed.deadlineChoice),
              allowedEditors: parsed.allowedEditors,
              editable: Option.getOrNull(parsed.editable),
              timestamp: HandlerContext.nowUnixSec(),
            });

            yield* LockResponse.$match(result, {
              SettingsUpdated: ({ card }) =>
                HandlerContext.sendFollowupV2(
                  ctx,
                  GistPayloads.ephemeralNoticeComponents(
                    "Settings Updated",
                    `Updated settings for **${card.title}** (\`${card.ext}\`).`,
                    GistConstants.ACCENT_PREVIEW,
                  ),
                ),
              Committed: ({ card }) =>
                HandlerContext.sendFollowupV2(
                  ctx,
                  GistPayloads.ephemeralNoticeComponents(
                    "Updated",
                    `Updated **${card.title}**.`,
                    GistConstants.ACCENT_PREVIEW,
                  ),
                ),
              StaleConflict: ({ conflict }) =>
                HandlerContext.sendFollowupV1(ctx, GistPayloads.staleConflictV1(conflict)),
              AnchorExpired: ({ unsavedContent, unsavedMessage, inlineOk }) =>
                HandlerContext.sendFollowupV1(
                  ctx,
                  GistPayloads.anchorExpiredV1({ unsavedContent, unsavedMessage, inlineOk }),
                ),
              Rejected: ({ message: reason }) =>
                HandlerContext.sendFollowupError(ctx, "Settings Rejected", reason),
            });
          }),
          "Settings Update Failed",
        ),
    }),
  );
};

export const SettingsHandlers = {
  handleSettingButton,
  handleSettingModalSubmit,
} as const;
