import { Effect, Option, Predicate } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import type { FeatureDispatchContext, FeatureResponse } from "../../../registry";
import { DiscordClient } from "../../../shared/discord";
import { Gzip } from "../../../shared/gzip";
import { GistConstants } from "../constants";
import type { CommitHash, DraftHash } from "../domain";
import { GistAuth } from "../domain";
import { GistPayloads } from "../payloads";
import { GistCore } from "../wasm";
import { HandlerContext } from "./context";

const handleUpdateButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const actor = yield* HandlerContext.extractActor(interaction);
    const message = yield* HandlerContext.extractMessage(interaction);
    const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, ctx.fetcher);
    const head = yield* GistCore.readHeadForModal(raw);

    yield* GistAuth.authorizeEditor({
      user: actor.user,
      member: actor.member,
      createdById: head.createdById,
      allowedEditors: head.allowedEditors,
      deadline: Option.fromNullishOr(head.deadline),
      nowUnixSec: HandlerContext.nowUnixSec(),
    });

    return {
      _tag: "Json" as const,
      body: GistPayloads.updateModal({
        originMsgId: String(message.id),
        baseHash: head.headHash,
        title: head.title,
        content: head.content,
        defaultMessage: head.defaultCommitMessage,
      }),
    };
  }).pipe(
    Effect.catch((err) => {
      const msg =
        Predicate.isObject(err) && "reason" in err
          ? String((err as { readonly reason: unknown }).reason)
          : Predicate.isObject(err) && "deadline" in err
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
): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const actor = yield* HandlerContext.extractActor(interaction);
        const channelId = yield* HandlerContext.extractChannelId(interaction);
        const { raw } = yield* HandlerContext.loadHistoryByMessageId(ctx, channelId, originMsgId);
        const head = yield* GistCore.readHeadForModal(raw);

        yield* GistAuth.authorizeEditor({
          user: actor.user,
          member: actor.member,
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
        const message = fields
          .getText(GistConstants.MODAL_FIELD_MESSAGE)
          .pipe(Option.map((s) => s.trim()), Option.filter((s) => s.length > 0));

        const prepared = yield* GistCore.prepareDraft(raw, {
          baseHash,
          authorId: String(actor.user.id),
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
  );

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

    return {
      _tag: "Json" as const,
      body: GistPayloads.updateModal({
        originMsgId,
        baseHash,
        title: "Draft",
        content: draft.content,
        defaultMessage: draft.message,
      }),
    };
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

const handleDiffButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
  originMsgId: string,
): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const channelId = yield* HandlerContext.extractChannelId(interaction);
        const message = yield* HandlerContext.extractMessage(interaction);
        const [historyLoaded, draftLoaded] = yield* Effect.all(
          [
            HandlerContext.loadHistoryByMessageId(ctx, channelId, originMsgId),
            HandlerContext.loadDraftFromMessage(message, ctx.fetcher),
          ],
          { concurrency: "unbounded" },
        );

        const diff = yield* GistCore.inspectDiff(historyLoaded.raw, draftLoaded.raw);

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

export const EditHandlers = {
  handleUpdateButton,
  handleUpdateModalSubmit,
  handleEditAgainButton,
  handleDiffButton,
} as const;
