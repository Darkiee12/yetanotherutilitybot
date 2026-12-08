import { Effect, Option, Predicate, Redacted } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import { type FeatureDispatchContext, FeatureResponse } from "@/registry";
import { AnchorToken } from "@/shared/anchor";
import { DiscordClient } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/commands/gist/constants";
import type { CommitHash, DraftHash } from "@/commands/gist/domain";
import { GistPayloads } from "@/commands/gist/payloads";
import { GistSurface } from "@/commands/gist/surface";
import { GistTransport } from "@/commands/gist/transport";
import { GistCore } from "@/commands/gist/wasm";
import { HandlerContext, InteractionContextError } from "./context";

const handleUpdateButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const surface = yield* GistSurface.resolve(interaction);
    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, ctx.fetcher);
    const head = yield* GistCore.readHeadForModal(raw);
    const nowUnixSec = HandlerContext.nowUnixSec();
    const deadlineOpt = Option.fromNullishOr(head.deadline);

    if (!head.editable) {
      return HandlerContext.immediateEphemeralError(
        "Gist Is Read-Only",
        "This gist is currently read-only (Editable policy is disabled). The creator or a moderator can re-enable editing in Setting.",
      );
    }

    if (Option.exists(deadlineOpt, (deadline) => nowUnixSec > deadline)) {
      const readOnlyCard = yield* GistCore.renderPublicCard(raw, nowUnixSec);

      return HandlerContext.deferUpdateWithFollowup(
        ctx,
        Effect.gen(function* () {
          yield* DiscordClient.editOriginalResponse({
            apiBase: ctx.env.DISCORD_API_BASE,
            applicationId: ctx.env.DISCORD_APPLICATION_ID,
            interactionToken: Redacted.value(ctx.interaction.token),
            body: GistPayloads.publicCardInPlacePatchBody(readOnlyCard),
            fetcher: ctx.fetcher,
          });

          yield* HandlerContext.sendFollowupV2(
            ctx,
            GistPayloads.ephemeralNoticeComponents(
              "Edit Deadline Passed",
              "The edit deadline for this gist has passed. This gist is now read-only; the creator or a moderator can extend or remove the deadline in Setting.",
              GistConstants.ACCENT_WARNING,
            ),
          );
        }),
        "Read-Only Update Failed",
      );
    }

    yield* GistSurface.canEdit(surface, {
      createdById: head.createdById,
      allowedEditors: head.allowedEditors,
      deadline: deadlineOpt,
      nowUnixSec,
    });

    return FeatureResponse.Json({
      body: GistPayloads.updateModal({
        originMsgId: String(message.id),
        baseHash: head.headHash,
        title: head.title,
        content: head.content,
        defaultMessage: head.defaultCommitMessage,
        isEditAgain: false,
      }),
    });
  }).pipe(
    Effect.catch((err) => {
      const msg = Predicate.hasProperty(err, "reason")
        ? String(err.reason)
        : Predicate.hasProperty(err, "deadline")
          ? "The edit deadline for this gist has passed."
          : HandlerContext.formatErrorMessage(err);

      return Effect.succeed(HandlerContext.immediateEphemeralError("Cannot Edit Gist", msg));
    }),
  );

const handleUpdateModalSubmit = (
  ctx: FeatureDispatchContext,
  interaction: ModalSubmitInteraction,
  originMsgId: string,
  baseHash: CommitHash,
): Effect.Effect<FeatureResponse> => {
  const transport = GistTransport.resolve(interaction, ctx.env.DISCORD_APPLICATION_ID);

  return Effect.succeed(
    GistTransport.$match(transport, {
      BotChannel: ({ channelId }) =>
        HandlerContext.deferEphemeral(
          ctx,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);

            const { raw } = yield* HandlerContext.loadHistoryByMessageId(
              ctx,
              channelId,
              originMsgId,
            );

            const head = yield* GistCore.readHeadForModal(raw);

            yield* GistSurface.canEdit(surface, {
              createdById: head.createdById,
              allowedEditors: head.allowedEditors,
              deadline: Option.fromNullishOr(head.deadline),
              nowUnixSec: HandlerContext.nowUnixSec(),
            });

            const fields = ModalFields.from(interaction);

            const content = Option.getOrElse(
              fields.getText(GistConstants.MODAL_FIELD_CONTENT),
              () => "",
            );

            const message = fields.getText(GistConstants.MODAL_FIELD_MESSAGE).pipe(
              Option.map((s) => s.trim()),
              Option.filter((s) => s.length > 0),
            );

            const prepared = yield* GistCore.prepareDraft(raw, {
              baseHash,
              authorId: GistSurface.userId(surface),
              message,
              content,
            });

            const draftGzip = yield* Gzip.compress(prepared.draftBytes);
            const draftFile = DiscordClient.makeUploadFile(GistConstants.DRAFT_FILENAME, draftGzip);

            yield* HandlerContext.patchOriginalV2(
              ctx,
              GistPayloads.draftPreviewComponents(originMsgId, prepared.data),
              [draftFile],
              true,
            );
          }),
          "Draft Preview Failed",
        ),
      WebhookAnchor: ({ applicationId, rawToken }) =>
        HandlerContext.deferUpdateWithFollowup(
          ctx,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);
            const authorId = GistSurface.userId(surface);

            const { raw } = yield* HandlerContext.loadHistoryByWebhookToken(
              ctx,
              applicationId,
              rawToken,
            );

            const head = yield* GistCore.readHeadForModal(raw);

            yield* GistSurface.canEdit(surface, {
              createdById: head.createdById,
              allowedEditors: head.allowedEditors,
              deadline: Option.fromNullishOr(head.deadline),
              nowUnixSec: HandlerContext.nowUnixSec(),
            });

            const fields = ModalFields.from(interaction);

            const content = Option.getOrElse(
              fields.getText(GistConstants.MODAL_FIELD_CONTENT),
              () => "",
            );

            const message = fields.getText(GistConstants.MODAL_FIELD_MESSAGE).pipe(
              Option.map((s) => s.trim()),
              Option.filter((s) => s.length > 0),
            );

            const encryptedAnchor = yield* AnchorToken.encrypt({
              secret: ctx.env.ANCHOR_TOKEN_SECRET,
              token: rawToken,
              originMsgId,
              authorId,
            });

            const prepared = yield* GistCore.prepareDraft(raw, {
              baseHash,
              authorId,
              message,
              content,
              encryptedAnchor: Option.some(encryptedAnchor),
            });

            const draftGzip = yield* Gzip.compress(prepared.draftBytes);
            const draftFile = DiscordClient.makeUploadFile(GistConstants.DRAFT_FILENAME, draftGzip);

            yield* HandlerContext.sendFollowupV2(
              ctx,
              GistPayloads.draftPreviewComponents(originMsgId, prepared.data),
              [draftFile],
            );
          }),
          "Draft Preview Failed",
        ),
    }),
  );
};

const handleEditAgainButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
  originMsgId: string,
  baseHash: CommitHash,
  expectedDraftHash: DraftHash,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadDraftFromMessage(message, ctx.fetcher);
    const draft = yield* GistCore.readDraftForModal(raw);

    if (draft.draftHash !== expectedDraftHash) {
      return HandlerContext.immediateEphemeralError(
        "Draft Mismatch",
        "The attached draft does not match this button's draft hash.",
      );
    }

    return FeatureResponse.Json({
      body: GistPayloads.updateModal({
        originMsgId,
        baseHash,
        title: "Draft",
        content: draft.content,
        defaultMessage: draft.message,
        isEditAgain: true,
      }),
    });
  }).pipe(
    Effect.catch((err) =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError(
          "Cannot Reopen Draft",
          HandlerContext.formatErrorMessage(err),
        ),
      ),
    ),
  );

const handleEditAgainModalSubmit = (
  ctx: FeatureDispatchContext,
  interaction: ModalSubmitInteraction,
  originMsgId: string,
  baseHash: CommitHash,
): Effect.Effect<FeatureResponse> => {
  const transport = GistTransport.resolve(interaction, ctx.env.DISCORD_APPLICATION_ID);

  return Effect.succeed(
    HandlerContext.deferUpdate(
      ctx,
      Effect.gen(function* () {
        const surface = yield* GistSurface.resolve(interaction);
        const authorId = GistSurface.userId(surface);
        const previewMessage = yield* HandlerContext.extractMessage(interaction);

        const { raw: prevDraftRaw } = yield* HandlerContext.loadDraftFromMessage(
          previewMessage,
          ctx.fetcher,
        );

        const prevDraft = yield* GistCore.readDraftForModal(prevDraftRaw);

        const existingAnchorOpt = Option.fromUndefinedOr(prevDraft.encryptedAnchor).pipe(
          Option.map((arr) => new Uint8Array(arr)),
        );

        const historyLoaded = yield* GistTransport.$match(transport, {
          BotChannel: ({ channelId }) =>
            HandlerContext.loadHistoryByMessageId(ctx, channelId, originMsgId),
          WebhookAnchor: ({ applicationId }) =>
            Option.match(existingAnchorOpt, {
              onNone: () =>
                Effect.fail(
                  new InteractionContextError({
                    reason:
                      "This preview draft is missing its encrypted anchor. Please click Update on the gist again.",
                  }),
                ),
              onSome: (anchorBytes) =>
                AnchorToken.decrypt({
                  secret: ctx.env.ANCHOR_TOKEN_SECRET,
                  encryptedAnchor: anchorBytes,
                  originMsgId,
                  authorId,
                }).pipe(
                  Effect.flatMap((anchorToken) =>
                    HandlerContext.loadHistoryByWebhookToken(ctx, applicationId, anchorToken),
                  ),
                ),
            }),
        });

        const head = yield* GistCore.readHeadForModal(historyLoaded.raw);

        yield* GistSurface.canEdit(surface, {
          createdById: head.createdById,
          allowedEditors: head.allowedEditors,
          deadline: Option.fromNullishOr(head.deadline),
          nowUnixSec: HandlerContext.nowUnixSec(),
        });

        const fields = ModalFields.from(interaction);

        const content = Option.getOrElse(
          fields.getText(GistConstants.MODAL_FIELD_CONTENT),
          () => "",
        );

        const message = fields.getText(GistConstants.MODAL_FIELD_MESSAGE).pipe(
          Option.map((s) => s.trim()),
          Option.filter((s) => s.length > 0),
        );

        const prepared = yield* GistCore.prepareDraft(historyLoaded.raw, {
          baseHash,
          authorId,
          message,
          content,
          encryptedAnchor: existingAnchorOpt,
        });

        const draftGzip = yield* Gzip.compress(prepared.draftBytes);
        const draftFile = DiscordClient.makeUploadFile(GistConstants.DRAFT_FILENAME, draftGzip);

        yield* HandlerContext.patchOriginalV2(
          ctx,
          GistPayloads.draftPreviewComponents(originMsgId, prepared.data),
          [draftFile],
          true,
        );
      }),
      "Draft Update Failed",
    ),
  );
};

const handleDiffButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
  originMsgId: string,
): Effect.Effect<FeatureResponse> => {
  const transport = GistTransport.resolve(interaction, ctx.env.DISCORD_APPLICATION_ID);

  return Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const surface = yield* GistSurface.resolve(interaction);
        const message = yield* HandlerContext.extractMessage(interaction);

        const { historyRaw, draftRaw } = yield* GistTransport.$match(transport, {
          BotChannel: ({ channelId }) =>
            Effect.all(
              [
                HandlerContext.loadHistoryByMessageId(ctx, channelId, originMsgId),
                HandlerContext.loadDraftFromMessage(message, ctx.fetcher),
              ],
              { concurrency: "unbounded" },
            ).pipe(
              Effect.map(([historyLoaded, draftLoaded]) => ({
                historyRaw: historyLoaded.raw,
                draftRaw: draftLoaded.raw,
              })),
            ),
          WebhookAnchor: ({ applicationId }) =>
            Effect.gen(function* () {
              const draftLoaded = yield* HandlerContext.loadDraftFromMessage(message, ctx.fetcher);
              const draftModal = yield* GistCore.readDraftForModal(draftLoaded.raw);

              const anchorOpt = Option.fromUndefinedOr(draftModal.encryptedAnchor).pipe(
                Option.map((arr) => new Uint8Array(arr)),
              );

              if (Option.isNone(anchorOpt)) {
                return yield* new InteractionContextError({
                  reason:
                    "This draft preview is missing its encrypted anchor. Please reopen Update.",
                });
              }

              const anchorToken = yield* AnchorToken.decrypt({
                secret: ctx.env.ANCHOR_TOKEN_SECRET,
                encryptedAnchor: anchorOpt.value,
                originMsgId,
                authorId: GistSurface.userId(surface),
              });

              const historyLoaded = yield* HandlerContext.loadHistoryByWebhookToken(
                ctx,
                applicationId,
                anchorToken,
              );

              return { historyRaw: historyLoaded.raw, draftRaw: draftLoaded.raw };
            }),
        });

        const diff = yield* GistCore.inspectDiff(historyRaw, draftRaw);

        if (diff.inlineOk) {
          yield* HandlerContext.patchOriginalV2(ctx, GistPayloads.diffResponseComponents(diff));
        } else {
          yield* HandlerContext.patchOriginalV1(
            ctx,
            GistPayloads.overflowV1({
              title: `Diff — ${diff.title}`,
              summary: `Base \`${diff.baseHash}\` (+${diff.added} / -${diff.removed}). Diff exceeds ${GistConstants.INLINE_EPHEMERAL_CAP} characters; full unified diff is attached.`,
              filename: `${diff.title.replace(/[^a-zA-Z0-9._-]+/gu, "_") || "gist"}.diff`,
              text: diff.diffText,
            }),
          );
        }
      }),
      "Diff Failed",
    ),
  );
};

export const EditHandlers = {
  handleUpdateButton,
  handleUpdateModalSubmit,
  handleEditAgainButton,
  handleEditAgainModalSubmit,
  handleDiffButton,
} as const;
