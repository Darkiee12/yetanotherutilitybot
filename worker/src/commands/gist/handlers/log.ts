import { Effect, Match, Option } from "effect";
import type { MessageComponentInteraction } from "effecord/model/interaction";
import { ComponentType } from "effecord/model/message";
import type { FeatureDispatchContext, FeatureResponse } from "@/registry";
import { DiscordClient } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/commands/gist/constants";
import type { LogCommitOp, PositiveVersion } from "@/commands/gist/domain";
import { GistAuth } from "@/commands/gist/domain";
import { GistPayloads } from "@/commands/gist/payloads";
import { GistCore } from "@/commands/gist/wasm";
import { HandlerContext } from "./context";

const handleLogPageButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
  page: number,
): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const message = yield* HandlerContext.extractMessage(interaction);
        const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, ctx.fetcher);
        const log = yield* GistCore.inspectLog(raw, page, GistConstants.LOG_PAGE_SIZE);
        yield* HandlerContext.patchOriginalV2(
          ctx,
          GistPayloads.logPageComponents(String(message.id), log),
        );
      }),
      "Log Load Failed",
    ),
  );

const parseLogSelectValue = (
  raw: string,
): Option.Option<{ readonly originMsgId: string; readonly version: number }> => {
  const parts = raw.split(":");

  if (parts.length !== 2) {
    return Option.none();
  }

  const originMsgId = Option.fromUndefinedOr(parts[0]).pipe(
    Option.filter((s) => /^\d{1,20}$/u.test(s)),
  );

  const version = Option.fromUndefinedOr(parts[1]).pipe(
    Option.filter((s) => /^\d+$/u.test(s)),
    Option.map((s) => Number.parseInt(s, 10)),
    Option.filter((n) => Number.isSafeInteger(n) && n >= 1),
  );

  return Option.all({ originMsgId, version });
};

const handleLogSelect = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const selectedOpt =
          interaction.data.componentType === ComponentType.enums.StringSelect
            ? Option.fromUndefinedOr(interaction.data.values[0]).pipe(
                Option.flatMap(parseLogSelectValue),
              )
            : Option.none();

        if (Option.isNone(selectedOpt)) {
          yield* HandlerContext.patchOriginalError(
            ctx,
            "Invalid Selection",
            "Could not parse the selected commit.",
          );

          return;
        }

        const channelId = yield* HandlerContext.extractChannelId(interaction);

        const { raw } = yield* HandlerContext.loadHistoryByMessageId(
          ctx,
          channelId,
          selectedOpt.value.originMsgId,
        );

        const inspected = yield* GistCore.inspectCommit(raw, {
          version: selectedOpt.value.version,
          op: "summary",
          authorId: Option.none(),
        });

        yield* HandlerContext.patchOriginalV2(
          ctx,
          GistPayloads.commitInspectorComponents(selectedOpt.value.originMsgId, inspected.data),
        );
      }),
      "Commit Inspection Failed",
    ),
  );

const handleLogActionButton = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
  originMsgId: string,
  version: PositiveVersion,
  op: LogCommitOp,
): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const actor = yield* HandlerContext.extractActor(interaction);
        const channelId = yield* HandlerContext.extractChannelId(interaction);
        const { raw } = yield* HandlerContext.loadHistoryByMessageId(ctx, channelId, originMsgId);

        if (op === "rev") {
          const head = yield* GistCore.readHeadForModal(raw);
          yield* GistAuth.authorizeEditor({
            user: actor.user,
            member: actor.member,
            createdById: head.createdById,
            allowedEditors: head.allowedEditors,
            deadline: Option.fromNullishOr(head.deadline),
            nowUnixSec: HandlerContext.nowUnixSec(),
          });

          const prepared = yield* GistCore.inspectCommit(raw, {
            version,
            op: "prepareRevert",
            authorId: Option.some(String(actor.user.id)),
          });

          const draftInfo = Option.all({
            draftHash: Option.fromNullishOr(prepared.data.draftHash),
            draftBytes: prepared.draftBytes,
          });

          if (Option.isNone(draftInfo)) {
            yield* HandlerContext.patchOriginalError(
              ctx,
              "Revert Failed",
              "Could not prepare revert draft payload.",
            );

            return;
          }

          const draftGzip = yield* Gzip.compress(draftInfo.value.draftBytes);
          const draftFile = DiscordClient.makeUploadFile(GistConstants.DRAFT_FILENAME, draftGzip);

          yield* HandlerContext.patchOriginalV2(
            ctx,
            GistPayloads.revertPreviewComponents(
              originMsgId,
              prepared.data,
              draftInfo.value.draftHash,
            ),
            [draftFile],
            true,
          );

          return;
        }

        const wasmOp = Match.value(op).pipe(
          Match.when("snap", () => "snapshot" as const),
          Match.when("dprev", () => "diffPrev" as const),
          Match.when("dhead", () => "diffHead" as const),
          Match.exhaustive,
        );

        const inspected = yield* GistCore.inspectCommit(raw, {
          version,
          op: wasmOp,
          authorId: Option.none(),
        });

        const heading = Match.value(op).pipe(
          Match.when("snap", () => `Snapshot v${version} (${inspected.data.hash})`),
          Match.when("dprev", () => `Diff v${version} vs v${version - 1}`),
          Match.when("dhead", () => `Diff v${version} vs HEAD (v${inspected.data.headVersion})`),
          Match.exhaustive,
        );

        if (inspected.data.inlineOk) {
          yield* HandlerContext.patchOriginalV2(
            ctx,
            GistPayloads.ephemeralNoticeComponents(heading, inspected.data.formattedText),
          );
        } else {
          const ext = op === "snap" ? inspected.data.ext : "diff";
          yield* HandlerContext.patchOriginalV1(
            ctx,
            GistPayloads.overflowV1({
              title: `${heading} — ${inspected.data.title}`,
              summary: `Output exceeds ${GistConstants.INLINE_EPHEMERAL_CAP} characters; full file attached.`,
              filename: `v${version}.${ext}`,
              text: inspected.data.formattedText,
            }),
          );
        }
      }),
      "Commit Action Failed",
    ),
  );

export const LogHandlers = {
  handleLogPageButton,
  handleLogSelect,
  handleLogActionButton,
} as const;
