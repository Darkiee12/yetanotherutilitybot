import { InitialResponder } from "conducord";
import { Array as Arr, Effect, Option, Predicate } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import { YaubEnv } from "@/services";
import { AnchorToken } from "@/shared/anchor";
import { GistConstants } from "@/features/gist/constants";
import { GistAuth } from "@/features/gist/domain";
import { GistLock, LockResponse } from "@/features/gist/lock";
import { GistPayloads } from "@/components/gist/payloads";
import { GistSurface } from "@/features/gist/surface";
import { GistTransport, LockTransport } from "@/features/gist/transport";
import { GistCore } from "@/features/gist/wasm";
import { HandlerContext } from "./context";

const handleSettingButton = (interaction: MessageComponentInteraction) =>
  Effect.gen(function* () {
    const { fetcher } = yield* YaubEnv;
    const surface = yield* GistSurface.resolve(interaction);
    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);
    const head = yield* GistCore.readHeadForModal(raw);

    yield* GistSurface.canManageSettings(surface, head.createdById);

    yield* InitialResponder.modalUi(GistPayloads.settingsModal(String(message.id), head, surface));
  }).pipe(
    Effect.catch((err) => {
      const msg = Predicate.hasProperty(err, "reason")
        ? String(err.reason)
        : HandlerContext.formatErrorMessage(err);

      return HandlerContext.replyEphemeralError("Cannot Open Settings", msg);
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

const handleSettingModalSubmit = (interaction: ModalSubmitInteraction, originMsgId: string) =>
  Effect.gen(function* () {
    const { env } = yield* YaubEnv;
    const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);

    yield* GistTransport.$match(transport, {
      BotChannel: ({ channelId }) =>
        HandlerContext.withPatchOriginalError(
          interaction,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);
            const parsed = parseSettingsModalInputs(interaction, surface);

            const result = yield* GistLock.updateSettings(env, {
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
                HandlerContext.patchOriginalUi(
                  interaction,
                  GistPayloads.notice(
                    "Settings Updated",
                    `Updated settings for **${card.title}** (\`${card.ext}\`).`,
                    GistConstants.ACCENT_PREVIEW,
                  ),
                ),
              Committed: ({ card }) =>
                HandlerContext.patchOriginalUi(
                  interaction,
                  GistPayloads.notice(
                    "Updated",
                    `Updated **${card.title}**.`,
                    GistConstants.ACCENT_PREVIEW,
                  ),
                ),
              StaleConflict: ({ conflict }) =>
                HandlerContext.patchOriginalUi(interaction, GistPayloads.staleConflict(conflict)),
              AnchorExpired: ({ unsavedContent, unsavedMessage, inlineOk }) =>
                HandlerContext.patchOriginalUi(
                  interaction,
                  GistPayloads.anchorExpired({ unsavedContent, unsavedMessage, inlineOk }),
                ),
              Rejected: ({ message: reason }) =>
                HandlerContext.patchOriginalError(interaction, "Settings Rejected", reason),
            });
          }),
          "Settings Update Failed",
        ),
      WebhookAnchor: ({ applicationId, rawToken }) =>
        HandlerContext.withFollowupError(
          interaction,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);
            const parsed = parseSettingsModalInputs(interaction, surface);

            const encryptedAnchor = yield* AnchorToken.encrypt({
              secret: env.ANCHOR_TOKEN_SECRET,
              token: rawToken,
              originMsgId,
              authorId: parsed.actorId,
            });

            const result = yield* GistLock.updateSettings(env, {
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
                HandlerContext.sendFollowupUi(
                  interaction,
                  GistPayloads.notice(
                    "Settings Updated",
                    `Updated settings for **${card.title}** (\`${card.ext}\`).`,
                    GistConstants.ACCENT_PREVIEW,
                  ),
                ),
              Committed: ({ card }) =>
                HandlerContext.sendFollowupUi(
                  interaction,
                  GistPayloads.notice(
                    "Updated",
                    `Updated **${card.title}**.`,
                    GistConstants.ACCENT_PREVIEW,
                  ),
                ),
              StaleConflict: ({ conflict }) =>
                HandlerContext.sendFollowupUi(interaction, GistPayloads.staleConflict(conflict)),
              AnchorExpired: ({ unsavedContent, unsavedMessage, inlineOk }) =>
                HandlerContext.sendFollowupUi(
                  interaction,
                  GistPayloads.anchorExpired({ unsavedContent, unsavedMessage, inlineOk }),
                ),
              Rejected: ({ message: reason }) =>
                HandlerContext.sendFollowupError(interaction, "Settings Rejected", reason),
            });
          }),
          "Settings Update Failed",
        ),
    });
  });

export const SettingsHandlers = {
  handleSettingButton,
  handleSettingModalSubmit,
} as const;
