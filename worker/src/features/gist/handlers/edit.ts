import { InitialResponder } from "conducord";
import { Effect, Option, Predicate, Redacted } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import { YaubEnv } from "@/services";
import { AnchorToken } from "@/shared/anchor";
import { DiscordClient } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/features/gist/constants";
import type { CommitHash, DraftHash } from "@/features/gist/domain";
import { GistPayloads } from "@/components/gist/payloads";
import { GistSurface } from "@/features/gist/surface";
import { GistTransport } from "@/features/gist/transport";
import { GistCore } from "@/features/gist/wasm";
import { HandlerContext, InteractionContextError } from "./context";

const handleUpdateButton = (interaction: MessageComponentInteraction) =>
  Effect.gen(function* () {
    const { env, fetcher } = yield* YaubEnv;
    const surface = yield* GistSurface.resolve(interaction);
    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);
    const head = yield* GistCore.readHeadForModal(raw);
    const nowUnixSec = HandlerContext.nowUnixSec();
    const deadlineOpt = Option.fromNullishOr(head.deadline);

    if (!head.editable) {
      yield* HandlerContext.replyEphemeralError(
        "Gist Is Read-Only",
        "This gist is currently read-only (Editable policy is disabled). The creator or a moderator can re-enable editing in Setting.",
      );

      return;
    }

    if (Option.exists(deadlineOpt, (deadline) => nowUnixSec > deadline)) {
      const readOnlyCard = yield* GistCore.renderPublicCard(raw, nowUnixSec);

      yield* HandlerContext.withFollowupError(
        interaction,
        Effect.gen(function* () {
          yield* DiscordClient.editOriginalResponse({
            apiBase: env.DISCORD_API_BASE,
            applicationId: env.DISCORD_APPLICATION_ID,
            interactionToken: Redacted.value(interaction.token),
            body: GistPayloads.publicCardInPlacePatchBody(readOnlyCard),
            fetcher,
          });

          yield* HandlerContext.sendFollowupV2(
            interaction,
            GistPayloads.ephemeralNoticeComponents(
              "Edit Deadline Passed",
              "The edit deadline for this gist has passed. This gist is now read-only; the creator or a moderator can extend or remove the deadline in Setting.",
              GistConstants.ACCENT_WARNING,
            ),
          );
        }),
        "Read-Only Update Failed",
      );

      return;
    }

    yield* GistSurface.canEdit(surface, {
      createdById: head.createdById,
      allowedEditors: head.allowedEditors,
      deadline: deadlineOpt,
      nowUnixSec,
    });

    const responder = yield* InitialResponder;

    yield* responder.modal(
      GistPayloads.updateModal({
        originMsgId: String(message.id),
        baseHash: head.headHash,
        title: head.title,
        content: head.content,
        defaultMessage: head.defaultCommitMessage,
        isEditAgain: false,
      }),
    );
  }).pipe(
    Effect.catch((err) => {
      const msg = Predicate.hasProperty(err, "reason")
        ? String(err.reason)
        : Predicate.hasProperty(err, "deadline")
          ? "The edit deadline for this gist has passed."
          : HandlerContext.formatErrorMessage(err);

      return HandlerContext.replyEphemeralError("Cannot Edit Gist", msg);
    }),
  );

const handleUpdateModalSubmit = (
  interaction: ModalSubmitInteraction,
  originMsgId: string,
  baseHash: CommitHash,
) =>
  Effect.gen(function* () {
    const { env } = yield* YaubEnv;
    const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);

    yield* GistTransport.$match(transport, {
      BotChannel: ({ channelId }) =>
        HandlerContext.withPatchOriginalError(
          interaction,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);

            const { raw } = yield* HandlerContext.loadHistoryByMessageId(channelId, originMsgId);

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
              interaction,
              GistPayloads.draftPreviewComponents(originMsgId, prepared.data),
              [draftFile],
              true,
            );
          }),
          "Draft Preview Failed",
        ),
      WebhookAnchor: ({ applicationId, rawToken }) =>
        HandlerContext.withFollowupError(
          interaction,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);
            const authorId = GistSurface.userId(surface);

            const { raw } = yield* HandlerContext.loadHistoryByWebhookToken(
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
              secret: env.ANCHOR_TOKEN_SECRET,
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
              interaction,
              GistPayloads.draftPreviewComponents(originMsgId, prepared.data),
              [draftFile],
            );
          }),
          "Draft Preview Failed",
        ),
    });
  });

const handleEditAgainButton = (
  interaction: MessageComponentInteraction,
  originMsgId: string,
  baseHash: CommitHash,
  expectedDraftHash: DraftHash,
) =>
  Effect.gen(function* () {
    const { fetcher } = yield* YaubEnv;
    const responder = yield* InitialResponder;
    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadDraftFromMessage(message, fetcher);
    const draft = yield* GistCore.readDraftForModal(raw);

    if (draft.draftHash !== expectedDraftHash) {
      yield* HandlerContext.replyEphemeralError(
        "Draft Mismatch",
        "The attached draft does not match this button's draft hash.",
      );

      return;
    }

    yield* responder.modal(
      GistPayloads.updateModal({
        originMsgId,
        baseHash,
        title: "Draft",
        content: draft.content,
        defaultMessage: draft.message,
        isEditAgain: true,
      }),
    );
  }).pipe(
    Effect.catch((err) =>
      HandlerContext.replyEphemeralError(
        "Cannot Reopen Draft",
        HandlerContext.formatErrorMessage(err),
      ),
    ),
  );

const handleEditAgainModalSubmit = (
  interaction: ModalSubmitInteraction,
  originMsgId: string,
  baseHash: CommitHash,
) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { env, fetcher } = yield* YaubEnv;
      const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);
      const surface = yield* GistSurface.resolve(interaction);
      const authorId = GistSurface.userId(surface);
      const previewMessage = yield* HandlerContext.extractMessage(interaction);

      const { raw: prevDraftRaw } = yield* HandlerContext.loadDraftFromMessage(
        previewMessage,
        fetcher,
      );

      const prevDraft = yield* GistCore.readDraftForModal(prevDraftRaw);

      const existingAnchorOpt = Option.fromUndefinedOr(prevDraft.encryptedAnchor).pipe(
        Option.map((arr) => new Uint8Array(arr)),
      );

      const historyLoaded = yield* GistTransport.$match(transport, {
        BotChannel: ({ channelId }) =>
          HandlerContext.loadHistoryByMessageId(channelId, originMsgId),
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
                secret: env.ANCHOR_TOKEN_SECRET,
                encryptedAnchor: anchorBytes,
                originMsgId,
                authorId,
              }).pipe(
                Effect.flatMap((anchorToken) =>
                  HandlerContext.loadHistoryByWebhookToken(applicationId, anchorToken),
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

      const content = Option.getOrElse(fields.getText(GistConstants.MODAL_FIELD_CONTENT), () => "");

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
        interaction,
        GistPayloads.draftPreviewComponents(originMsgId, prepared.data),
        [draftFile],
        true,
      );
    }),
    "Draft Update Failed",
  );

const handleDiffButton = (interaction: MessageComponentInteraction, originMsgId: string) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { env, fetcher } = yield* YaubEnv;
      const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);
      const surface = yield* GistSurface.resolve(interaction);
      const message = yield* HandlerContext.extractMessage(interaction);

      const { historyRaw, draftRaw } = yield* GistTransport.$match(transport, {
        BotChannel: ({ channelId }) =>
          Effect.all(
            [
              HandlerContext.loadHistoryByMessageId(channelId, originMsgId),
              HandlerContext.loadDraftFromMessage(message, fetcher),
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
            const draftLoaded = yield* HandlerContext.loadDraftFromMessage(message, fetcher);
            const draftModal = yield* GistCore.readDraftForModal(draftLoaded.raw);

            const anchorOpt = Option.fromUndefinedOr(draftModal.encryptedAnchor).pipe(
              Option.map((arr) => new Uint8Array(arr)),
            );

            if (Option.isNone(anchorOpt)) {
              return yield* new InteractionContextError({
                reason: "This draft preview is missing its encrypted anchor. Please reopen Update.",
              });
            }

            const anchorToken = yield* AnchorToken.decrypt({
              secret: env.ANCHOR_TOKEN_SECRET,
              encryptedAnchor: anchorOpt.value,
              originMsgId,
              authorId: GistSurface.userId(surface),
            });

            const historyLoaded = yield* HandlerContext.loadHistoryByWebhookToken(
              applicationId,
              anchorToken,
            );

            return { historyRaw: historyLoaded.raw, draftRaw: draftLoaded.raw };
          }),
      });

      const diff = yield* GistCore.inspectDiff(historyRaw, draftRaw);

      if (diff.inlineOk) {
        yield* HandlerContext.patchOriginalV2(
          interaction,
          GistPayloads.diffResponseComponents(diff),
        );
      } else {
        yield* HandlerContext.patchOriginalV1(
          interaction,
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
  );

export const EditHandlers = {
  handleUpdateButton,
  handleUpdateModalSubmit,
  handleEditAgainButton,
  handleEditAgainModalSubmit,
  handleDiffButton,
} as const;
