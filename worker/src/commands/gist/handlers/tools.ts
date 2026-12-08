import { Effect, Match, Option, Schema } from "effect";
import type { MessageComponentInteraction } from "effecord/model/interaction";
import { ComponentType } from "effecord/model/message";
import type { FeatureDispatchContext, FeatureResponse } from "@/registry";
import { GistConstants } from "@/commands/gist/constants";
import { ToolAction } from "@/commands/gist/domain";
import { GistPayloads } from "@/commands/gist/payloads";
import { GistCore } from "@/commands/gist/wasm";
import { HandlerContext } from "./context";
import { ForkHandlers } from "./fork";

const decodeToolAction = Schema.decodeUnknownOption(ToolAction);

const handleToolSelect = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> => {
  const actionOpt =
    interaction.data.componentType === ComponentType.enums.StringSelect
      ? Option.fromUndefinedOr(interaction.data.values[0]).pipe(
          Option.flatMap((v) => decodeToolAction(v)),
        )
      : Option.none<ToolAction>();

  if (Option.isNone(actionOpt)) {
    return Effect.succeed(
      HandlerContext.immediateEphemeralError("Invalid Tool", "Unknown tool option selected."),
    );
  }

  if (actionOpt.value === "fork_full") {
    return ForkHandlers.handleCardFork(ctx, interaction, "full");
  }

  if (actionOpt.value === "fork_shallow") {
    return ForkHandlers.handleCardFork(ctx, interaction, "shallow");
  }

  const inspectAction = actionOpt.value;

  return Effect.succeed(
    HandlerContext.deferEphemeral(
      ctx,
      Effect.gen(function* () {
        const message = yield* HandlerContext.extractMessage(interaction);

        const { raw, gzipBytes } = yield* HandlerContext.loadHistoryFromMessage(
          message,
          ctx.fetcher,
        );

        yield* Match.value(inspectAction).pipe(
          Match.when("adv", () =>
            Effect.gen(function* () {
              const view = yield* GistCore.inspectAdvanceView(raw);

              if (view.inlineOk) {
                yield* HandlerContext.patchOriginalV2(
                  ctx,
                  GistPayloads.ephemeralNoticeComponents(
                    `Advance View — ${view.title} (v${view.version})`,
                    GistPayloads.wrapCodeblock("txt", view.formattedText),
                  ),
                );
              } else {
                yield* HandlerContext.patchOriginalV1(
                  ctx,
                  GistPayloads.overflowV1({
                    title: `Advance View — ${view.title} (v${view.version})`,
                    summary: `Formatted output exceeds ${GistConstants.INLINE_EPHEMERAL_CAP} characters; full view attached.`,
                    filename: `advance-v${view.version}.txt`,
                    text: view.formattedText,
                  }),
                );
              }
            }),
          ),
          Match.when("blm", () =>
            Effect.gen(function* () {
              const view = yield* GistCore.inspectBlame(raw);

              if (view.inlineOk) {
                yield* HandlerContext.patchOriginalV2(
                  ctx,
                  GistPayloads.ephemeralNoticeComponents(
                    `Blame — ${view.title} (v${view.version})`,
                    GistPayloads.wrapCodeblock("txt", view.formattedText),
                  ),
                );
              } else {
                yield* HandlerContext.patchOriginalV1(
                  ctx,
                  GistPayloads.overflowV1({
                    title: `Blame — ${view.title} (v${view.version})`,
                    summary: `Blame output exceeds ${GistConstants.INLINE_EPHEMERAL_CAP} characters; full blame attached.`,
                    filename: `blame-v${view.version}.txt`,
                    text: view.formattedText,
                  }),
                );
              }
            }),
          ),
          Match.when("meta", () =>
            Effect.gen(function* () {
              const meta = yield* GistCore.inspectMetadata(raw, gzipBytes);
              yield* HandlerContext.patchOriginalV2(
                ctx,
                GistPayloads.metadataResponseComponents(meta),
              );
            }),
          ),
          Match.when("raw", () =>
            Effect.gen(function* () {
              const view = yield* GistCore.inspectAdvanceView(raw);
              yield* HandlerContext.patchOriginalV1(ctx, GistPayloads.rawSourceV1(view));
            }),
          ),
          Match.exhaustive,
        );
      }),
      "Tool Inspection Failed",
    ),
  );
};

export const ToolHandlers = {
  handleToolSelect,
} as const;
