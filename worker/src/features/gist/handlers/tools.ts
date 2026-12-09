import { Effect, Match, Option, Schema } from "effect";
import type { MessageComponentInteraction } from "effecord/model/interaction";
import { YaubEnv } from "@/services";
import { GistConstants } from "@/features/gist/constants";
import { ToolAction } from "@/features/gist/domain";
import { GistPayloads } from "@/components/gist/payloads";
import { GistCore } from "@/features/gist/wasm";
import { HandlerContext } from "./context";
import { ForkHandlers } from "./fork";

const decodeToolAction = Schema.decodeUnknownOption(ToolAction);

const handleToolSelect = (
  interaction: MessageComponentInteraction,
  values: ReadonlyArray<string>,
) =>
  Effect.suspend(() => {
    const actionOpt = Option.fromUndefinedOr(values[0]).pipe(
      Option.flatMap((v) => decodeToolAction(v)),
    );

    if (Option.isNone(actionOpt)) {
      return HandlerContext.replyEphemeralError("Invalid Tool", "Unknown tool option selected.");
    }

    if (actionOpt.value === "fork_full") {
      return ForkHandlers.handleCardFork(interaction, "full");
    }

    if (actionOpt.value === "fork_shallow") {
      return ForkHandlers.handleCardFork(interaction, "shallow");
    }

    const inspectAction = actionOpt.value;

    return HandlerContext.withPatchOriginalError(
      interaction,
      Effect.gen(function* () {
        const { fetcher } = yield* YaubEnv;
        const message = yield* HandlerContext.extractMessage(interaction);

        const { raw, gzipBytes } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);

        yield* Match.value(inspectAction).pipe(
          Match.when("adv", () =>
            Effect.gen(function* () {
              const view = yield* GistCore.inspectAdvanceView(raw);

              if (view.inlineOk) {
                yield* HandlerContext.patchOriginalV2(
                  interaction,
                  GistPayloads.ephemeralNoticeComponents(
                    `Advance View — ${view.title} (v${view.version})`,
                    GistPayloads.wrapCodeblock("txt", view.formattedText),
                  ),
                );
              } else {
                yield* HandlerContext.patchOriginalV1(
                  interaction,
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
                  interaction,
                  GistPayloads.ephemeralNoticeComponents(
                    `Blame — ${view.title} (v${view.version})`,
                    GistPayloads.wrapCodeblock("txt", view.formattedText),
                  ),
                );
              } else {
                yield* HandlerContext.patchOriginalV1(
                  interaction,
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
                interaction,
                GistPayloads.metadataResponseComponents(meta),
              );
            }),
          ),
          Match.when("raw", () =>
            Effect.gen(function* () {
              const view = yield* GistCore.inspectAdvanceView(raw);
              yield* HandlerContext.patchOriginalV1(interaction, GistPayloads.rawSourceV1(view));
            }),
          ),
          Match.exhaustive,
        );
      }),
      "Tool Inspection Failed",
    );
  });

export const ToolHandlers = {
  handleToolSelect,
} as const;
