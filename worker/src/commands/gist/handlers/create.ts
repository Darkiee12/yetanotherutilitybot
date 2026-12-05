import { Effect, Option } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  ApplicationCommandInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import { type FeatureDispatchContext, FeatureResponse } from "@/registry";
import { DiscordClient } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/commands/gist/constants";
import { GistAuth } from "@/commands/gist/domain";
import { GistPayloads } from "@/commands/gist/payloads";
import { GistSurface } from "@/commands/gist/surface";
import { GistCore } from "@/commands/gist/wasm";
import { HandlerContext } from "./context";

const handleNewCommand = (
  interaction: ApplicationCommandInteraction,
): Effect.Effect<FeatureResponse> =>
  GistSurface.resolve(interaction).pipe(
    Effect.tap((surface) => GistSurface.assertCanCreatePublic(surface)),
    Effect.match({
      onFailure: (err) =>
        HandlerContext.immediateEphemeralError(
          "Cannot Create Gist",
          HandlerContext.formatErrorMessage(err),
        ),
      onSuccess: (surface) =>
        FeatureResponse.Json({
          body: GistPayloads.newModal(surface),
        }),
    }),
  );

const handleNewModalSubmit = (
  _ctx: FeatureDispatchContext,
  interaction: ModalSubmitInteraction,
): Effect.Effect<FeatureResponse> =>
  Effect.gen(function* () {
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const fields = ModalFields.from(interaction);
    const title = Option.getOrElse(fields.getText(GistConstants.MODAL_FIELD_TITLE), () => "");

    const ext = fields.getText(GistConstants.MODAL_FIELD_EXT).pipe(
      Option.map((s) => s.trim()),
      Option.filter((s) => s.length > 0),
    );

    const content = Option.getOrElse(fields.getText(GistConstants.MODAL_FIELD_CONTENT), () => "");

    const deadlineChoice = fields
      .getStringSelect(GistConstants.MODAL_FIELD_DEADLINE)
      .pipe(Option.flatMap((values) => Option.fromUndefinedOr(values[0])));

    const creatorId = GistSurface.userId(surface);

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

        return GistSurface.resolveDmEditors(dmChoice, creatorId);
      },
    });

    const now = HandlerContext.nowUnixSec();
    const deadline = GistAuth.resolveDeadlineUnix(deadlineChoice, now, Option.none());

    const created = yield* GistCore.createGist({
      title,
      ext,
      content,
      authorId: creatorId,
      authorName: GistSurface.username(surface),
      timestamp: now,
      deadline,
      allowedEditors,
    });

    const compressed = yield* Gzip.compress(created.historyBytes);
    const upload = DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed);

    return FeatureResponse.Multipart({
      body: GistPayloads.publicCardReplyBody(created.card),
      files: [upload],
    });
  }).pipe(
    Effect.catch((err) =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError(
          "Could Not Create Gist",
          HandlerContext.formatErrorMessage(err),
        ),
      ),
    ),
  );

export const CreateHandlers = {
  handleNewCommand,
  handleNewModalSubmit,
} as const;
