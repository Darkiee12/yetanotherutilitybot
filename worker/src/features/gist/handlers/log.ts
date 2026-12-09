import { InitialResponder } from "conducord";
import { Effect, Match, Option } from "effect";
import type { MessageComponentInteraction } from "effecord/model/interaction";
import { ComponentType } from "effecord/model/message";
import { YaubEnv } from "@/services";
import { AnchorToken } from "@/shared/anchor";
import { DiscordClient } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/features/gist/constants";
import type { LogCommitOp, PositiveVersion } from "@/features/gist/domain";
import { GistPayloads } from "@/components/gist/payloads";
import { GistSurface } from "@/features/gist/surface";
import { GistTransport } from "@/features/gist/transport";
import { GistCore } from "@/features/gist/wasm";
import { HandlerContext } from "./context";

const handleLogOpenButton = (interaction: MessageComponentInteraction, page: number) =>
  Effect.gen(function* () {
    const { env, fetcher } = yield* YaubEnv;
    const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);

    yield* GistTransport.$match(transport, {
      BotChannel: () =>
        HandlerContext.withPatchOriginalError(
          interaction,
          Effect.gen(function* () {
            const message = yield* HandlerContext.extractMessage(interaction);
            const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);
            const log = yield* GistCore.inspectLog(raw, page, GistConstants.LOG_PAGE_SIZE);

            yield* HandlerContext.patchOriginalV2(
              interaction,
              GistPayloads.logPageComponents(String(message.id), log, false),
            );
          }),
          "Log Load Failed",
        ),
      WebhookAnchor: ({ rawToken }) =>
        HandlerContext.withFollowupError(
          interaction,
          Effect.gen(function* () {
            const surface = yield* GistSurface.resolve(interaction);
            const message = yield* HandlerContext.extractMessage(interaction);
            const originMsgId = String(message.id);
            const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);
            const log = yield* GistCore.inspectLog(raw, page, GistConstants.LOG_PAGE_SIZE);

            const encryptedAnchor = yield* AnchorToken.encrypt({
              secret: env.ANCHOR_TOKEN_SECRET,
              token: rawToken,
              originMsgId,
              authorId: GistSurface.userId(surface),
            });

            const anchorFile = DiscordClient.makeUploadFile(
              GistConstants.ANCHOR_FILENAME,
              encryptedAnchor,
            );

            yield* HandlerContext.sendFollowupV2(
              interaction,
              GistPayloads.logPageComponents(originMsgId, log, true),
              [anchorFile],
            );
          }),
          "Log Load Failed",
        ),
    });
  });

const handleLogPageButton = (
  interaction: MessageComponentInteraction,
  originMsgId: string,
  page: number,
) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { env, fetcher } = yield* YaubEnv;
      const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);
      const surface = yield* GistSurface.resolve(interaction);
      const ephemeralMsg = yield* HandlerContext.extractMessage(interaction);

      const { raw, anchorFileOpt } = yield* GistTransport.$match(transport, {
        BotChannel: ({ channelId }) =>
          HandlerContext.loadHistoryByMessageId(channelId, originMsgId).pipe(
            Effect.map((loaded) => ({
              raw: loaded.raw,
              anchorFileOpt: Option.none<ReturnType<typeof DiscordClient.makeUploadFile>>(),
            })),
          ),
        WebhookAnchor: ({ applicationId }) =>
          Effect.gen(function* () {
            const anchorBytes = yield* HandlerContext.loadAnchorFromMessage(ephemeralMsg, fetcher);

            const anchorToken = yield* AnchorToken.decrypt({
              secret: env.ANCHOR_TOKEN_SECRET,
              encryptedAnchor: anchorBytes,
              originMsgId,
              authorId: GistSurface.userId(surface),
            });

            const loaded = yield* HandlerContext.loadHistoryByWebhookToken(
              applicationId,
              anchorToken,
            );

            return {
              raw: loaded.raw,
              anchorFileOpt: Option.some(
                DiscordClient.makeUploadFile(GistConstants.ANCHOR_FILENAME, anchorBytes),
              ),
            };
          }),
      });

      const log = yield* GistCore.inspectLog(raw, page, GistConstants.LOG_PAGE_SIZE);

      yield* Option.match(anchorFileOpt, {
        onNone: () =>
          HandlerContext.patchOriginalV2(
            interaction,
            GistPayloads.logPageComponents(originMsgId, log, false),
          ),
        onSome: (anchorFile) =>
          HandlerContext.patchOriginalV2(
            interaction,
            GistPayloads.logPageComponents(originMsgId, log, true),
            [anchorFile],
            true,
          ),
      });
    }),
    "Log Load Failed",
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

const handleLogSelect = (interaction: MessageComponentInteraction) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { env, fetcher } = yield* YaubEnv;
      const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);

      const selectedOpt =
        interaction.data.componentType === ComponentType.enums.StringSelect
          ? Option.fromUndefinedOr(interaction.data.values[0]).pipe(
              Option.flatMap(parseLogSelectValue),
            )
          : Option.none();

      if (Option.isNone(selectedOpt)) {
        yield* HandlerContext.patchOriginalError(
          interaction,
          "Invalid Selection",
          "Could not parse the selected commit.",
        );

        return;
      }

      const { originMsgId, version } = selectedOpt.value;
      const surface = yield* GistSurface.resolve(interaction);

      const { raw, anchorFileOpt } = yield* GistTransport.$match(transport, {
        BotChannel: ({ channelId }) =>
          HandlerContext.loadHistoryByMessageId(channelId, originMsgId).pipe(
            Effect.map((loaded) => ({
              raw: loaded.raw,
              anchorFileOpt: Option.none<ReturnType<typeof DiscordClient.makeUploadFile>>(),
            })),
          ),
        WebhookAnchor: ({ applicationId }) =>
          Effect.gen(function* () {
            const logMessage = yield* HandlerContext.extractMessage(interaction);

            const anchorBytes = yield* HandlerContext.loadAnchorFromMessage(logMessage, fetcher);

            const anchorToken = yield* AnchorToken.decrypt({
              secret: env.ANCHOR_TOKEN_SECRET,
              encryptedAnchor: anchorBytes,
              originMsgId,
              authorId: GistSurface.userId(surface),
            });

            const loaded = yield* HandlerContext.loadHistoryByWebhookToken(
              applicationId,
              anchorToken,
            );

            return {
              raw: loaded.raw,
              anchorFileOpt: Option.some(
                DiscordClient.makeUploadFile(GistConstants.ANCHOR_FILENAME, anchorBytes),
              ),
            };
          }),
      });

      const inspected = yield* GistCore.inspectCommit(raw, {
        version,
        op: "summary",
        authorId: Option.none(),
      });

      yield* Option.match(anchorFileOpt, {
        onNone: () =>
          HandlerContext.patchOriginalV2(
            interaction,
            GistPayloads.commitInspectorComponents(originMsgId, inspected.data, false),
          ),
        onSome: (anchorFile) =>
          HandlerContext.patchOriginalV2(
            interaction,
            GistPayloads.commitInspectorComponents(originMsgId, inspected.data, true),
            [anchorFile],
            true,
          ),
      });
    }),
    "Commit Inspection Failed",
  );

const handleLogActionButton = (
  interaction: MessageComponentInteraction,
  originMsgId: string,
  version: PositiveVersion,
  op: LogCommitOp,
) =>
  Effect.suspend(() => {
    if (op === "frk") {
      return Effect.gen(function* () {
        const { env, fetcher } = yield* YaubEnv;
        const responder = yield* InitialResponder;
        const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);
        const surface = yield* GistSurface.resolve(interaction);
        yield* GistSurface.assertCanCreatePublic(surface);

        const authorId = GistSurface.userId(surface);

        const { raw } = yield* GistTransport.$match(transport, {
          BotChannel: ({ channelId }) =>
            HandlerContext.loadHistoryByMessageId(channelId, originMsgId),
          WebhookAnchor: ({ applicationId }) =>
            Effect.gen(function* () {
              const inspectorMsg = yield* HandlerContext.extractMessage(interaction);

              const anchorBytes = yield* HandlerContext.loadAnchorFromMessage(
                inspectorMsg,
                fetcher,
              );

              const anchorToken = yield* AnchorToken.decrypt({
                secret: env.ANCHOR_TOKEN_SECRET,
                encryptedAnchor: anchorBytes,
                originMsgId,
                authorId,
              });

              return yield* HandlerContext.loadHistoryByWebhookToken(applicationId, anchorToken);
            }),
        });

        const forked = yield* GistCore.forkGist(raw, {
          authorId,
          authorName: GistSurface.username(surface),
          timestamp: HandlerContext.nowUnixSec(),
          depth: "full",
          targetVersion: Option.some(version),
        });

        const compressed = yield* Gzip.compress(forked.historyBytes);
        const upload = DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed);

        yield* responder.reply({
          components: [GistPayloads.publicCard(forked.card)],
          componentsV2: true,
          files: [upload],
        });
      }).pipe(
        Effect.catch((err) =>
          HandlerContext.replyEphemeralError(
            "Could Not Fork Commit",
            HandlerContext.formatErrorMessage(err),
          ),
        ),
      );
    }

    return HandlerContext.withPatchOriginalError(
      interaction,
      Effect.gen(function* () {
        const { env, fetcher } = yield* YaubEnv;
        const transport = GistTransport.resolve(interaction, env.DISCORD_APPLICATION_ID);
        const surface = yield* GistSurface.resolve(interaction);
        const authorId = GistSurface.userId(surface);

        const { raw, anchorBytesOpt } = yield* GistTransport.$match(transport, {
          BotChannel: ({ channelId }) =>
            HandlerContext.loadHistoryByMessageId(channelId, originMsgId).pipe(
              Effect.map((loaded) => ({
                raw: loaded.raw,
                anchorBytesOpt: Option.none<Uint8Array>(),
              })),
            ),
          WebhookAnchor: ({ applicationId }) =>
            Effect.gen(function* () {
              const inspectorMsg = yield* HandlerContext.extractMessage(interaction);

              const anchorBytes = yield* HandlerContext.loadAnchorFromMessage(
                inspectorMsg,
                fetcher,
              );

              const anchorToken = yield* AnchorToken.decrypt({
                secret: env.ANCHOR_TOKEN_SECRET,
                encryptedAnchor: anchorBytes,
                originMsgId,
                authorId,
              });

              const loaded = yield* HandlerContext.loadHistoryByWebhookToken(
                applicationId,
                anchorToken,
              );

              return {
                raw: loaded.raw,
                anchorBytesOpt: Option.some(anchorBytes),
              };
            }),
        });

        if (op === "rev") {
          const head = yield* GistCore.readHeadForModal(raw);

          yield* GistSurface.canEdit(surface, {
            createdById: head.createdById,
            allowedEditors: head.allowedEditors,
            deadline: Option.fromNullishOr(head.deadline),
            nowUnixSec: HandlerContext.nowUnixSec(),
          });

          const prepared = yield* GistCore.inspectCommit(raw, {
            version,
            op: "prepareRevert",
            authorId: Option.some(authorId),
            encryptedAnchor: anchorBytesOpt,
          });

          const draftInfo = Option.all({
            draftHash: Option.fromNullishOr(prepared.data.draftHash),
            draftBytes: prepared.draftBytes,
          });

          if (Option.isNone(draftInfo)) {
            yield* HandlerContext.patchOriginalError(
              interaction,
              "Revert Failed",
              "Could not prepare revert draft payload.",
            );

            return;
          }

          const draftGzip = yield* Gzip.compress(draftInfo.value.draftBytes);
          const draftFile = DiscordClient.makeUploadFile(GistConstants.DRAFT_FILENAME, draftGzip);

          yield* HandlerContext.patchOriginalV2(
            interaction,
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
          const inlineBody =
            op === "snap"
              ? inspected.data.ext === "md"
                ? inspected.data.formattedText
                : GistPayloads.wrapCodeblock(inspected.data.ext, inspected.data.formattedText)
              : GistPayloads.wrapCodeblock("diff", inspected.data.formattedText);

          yield* HandlerContext.patchOriginalV2(
            interaction,
            GistPayloads.ephemeralNoticeComponents(heading, inlineBody),
          );
        } else {
          const ext = op === "snap" ? inspected.data.ext : "diff";

          yield* HandlerContext.patchOriginalV1(
            interaction,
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
    );
  });

export const LogHandlers = {
  handleLogOpenButton,
  handleLogPageButton,
  handleLogSelect,
  handleLogActionButton,
} as const;
