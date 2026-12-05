import { Effect, Option } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  ApplicationCommandInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import type { FeatureDispatchContext, FeatureResponse } from "@/registry";
import { DiscordClient } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/commands/gist/constants";
import { GistAuth } from "@/commands/gist/domain";
import { GistPayloads } from "@/commands/gist/payloads";
import { GistCore } from "@/commands/gist/wasm";
import { HandlerContext } from "./context";

const handleNewCommand = (
  interaction: ApplicationCommandInteraction,
): Effect.Effect<FeatureResponse> =>
  GistAuth.checkBotChannelPermissions(interaction.appPermissions).pipe(
    Effect.match({
      onFailure: (err) =>
        HandlerContext.immediateEphemeralError("Missing Bot Permissions", err.reason),
      onSuccess: () => ({
        _tag: "Json" as const,
        body: GistPayloads.newModal(),
      }),
    }),
  );

const handleNewModalSubmit = (
  ctx: FeatureDispatchContext,
  interaction: ModalSubmitInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const permCheck = yield* GistAuth.checkBotChannelPermissions(interaction.appPermissions).pipe(
      Effect.option,
    );
    if (Option.isNone(permCheck)) {
      return HandlerContext.immediateEphemeralError(
        "Missing Bot Permissions",
        "Bot requires both VIEW_CHANNEL and READ_MESSAGE_HISTORY permissions in this channel.",
      );
    }

    const actor = yield* HandlerContext.extractActor(interaction);
    const fields = ModalFields.from(interaction);
    const title = Option.getOrElse(fields.getText(GistConstants.MODAL_FIELD_TITLE), () => "");
    const ext = fields
      .getText(GistConstants.MODAL_FIELD_EXT)
      .pipe(Option.map((s) => s.trim()), Option.filter((s) => s.length > 0));
    const content = Option.getOrElse(fields.getText(GistConstants.MODAL_FIELD_CONTENT), () => "");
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
    const now = HandlerContext.nowUnixSec();
    const deadline = GistAuth.resolveDeadlineUnix(deadlineChoice, now, Option.none());

    const created = yield* GistCore.createGist({
      title,
      ext,
      content,
      authorId: String(actor.user.id),
      authorName: actor.user.username,
      timestamp: now,
      deadline,
      allowedEditors,
    });

    const compressed = yield* Gzip.compress(created.historyBytes);
    const upload = DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed);

    return {
      _tag: "Multipart" as const,
      body: GistPayloads.publicCardReplyBody(created.card),
      files: [upload],
    };
  }).pipe(
    Effect.catch((err) =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError("Could Not Create Gist", String(err)),
      ),
    ),
  );

export const CreateHandlers = {
  handleNewCommand,
  handleNewModalSubmit,
} as const;
