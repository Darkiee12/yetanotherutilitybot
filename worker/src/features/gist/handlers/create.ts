import { InitialResponder } from "conducord";
import { Array as Arr, Effect, Option, Schema } from "effect";
import { ModalFields } from "effecord/interactions";
import type {
  ApplicationCommandInteraction,
  MessageComponentInteraction,
  ModalSubmitInteraction,
} from "effecord/model/interaction";
import type { Message } from "effecord/model/message";
import { YaubEnv } from "@/services";
import { AttachmentCache } from "@/shared/cache";
import { DiscordClient, type UploadFile } from "@/shared/discord";
import { Gzip, type GzipError } from "@/shared/gzip";
import { GistConstants } from "@/features/gist/constants";
import { GistAuth, type InitDraftState, InitDraftStateSchema } from "@/features/gist/domain";
import { GistPayloads } from "@/components/gist/payloads";
import { GistSurface } from "@/features/gist/surface";
import { GistCore } from "@/features/gist/wasm";
import { HandlerContext, InteractionContextError } from "./context";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

const decodeInitState = Schema.decodeUnknownEffect(Schema.fromJsonString(InitDraftStateSchema));

const INITIAL_DRAFT_STATE: InitDraftState = {
  title: GistConstants.DEFAULT_INIT_TITLE,
  ext: null,
  content: "",
  commitMessage: null,
  deadlineChoice: null,
  allowedEditors: [],
  editable: true,
  spoiler: false,
};

let cachedInitialDraftGzip: Option.Option<Uint8Array> = Option.none();

const encodeInitUpload = (state: InitDraftState): Effect.Effect<UploadFile, GzipError> =>
  Gzip.compress(utf8Encoder.encode(JSON.stringify(state))).pipe(
    Effect.map((compressed) =>
      DiscordClient.makeUploadFile(GistConstants.INIT_FILENAME, compressed),
    ),
  );

const getInitialDraftUpload = (): Effect.Effect<UploadFile, GzipError> =>
  Option.match(cachedInitialDraftGzip, {
    onSome: (compressed) =>
      Effect.succeed(DiscordClient.makeUploadFile(GistConstants.INIT_FILENAME, compressed)),
    onNone: () =>
      Gzip.compress(utf8Encoder.encode(JSON.stringify(INITIAL_DRAFT_STATE))).pipe(
        Effect.map((compressed) => {
          cachedInitialDraftGzip = Option.some(compressed);

          return DiscordClient.makeUploadFile(GistConstants.INIT_FILENAME, compressed);
        }),
      ),
  });

const loadInitStateFromMessage = (message: Message, fetcher?: typeof fetch) =>
  Option.match(DiscordClient.extractFileAttachment(message, GistConstants.INIT_FILENAME), {
    onNone: () =>
      Effect.fail(
        new InteractionContextError({
          reason:
            "This staging preview has expired or is missing init.gistcord. Run `/gist new` again.",
        }),
      ),
    onSome: (att) =>
      AttachmentCache.fetch(att.url, att.attachmentId, fetcher).pipe(
        Effect.flatMap((gzip) => Gzip.inflateBounded(gzip, GistConstants.MAX_DECOMPRESSED_BYTES)),
        Effect.flatMap((raw) => decodeInitState(utf8Decoder.decode(raw))),
      ),
  });

const handleNewCommand = (interaction: ApplicationCommandInteraction) =>
  Effect.gen(function* () {
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const upload = yield* getInitialDraftUpload();

    yield* InitialResponder.replyUi(GistPayloads.initCard(INITIAL_DRAFT_STATE, [upload]));
  }).pipe(
    Effect.catch((err) =>
      HandlerContext.replyEphemeralError(
        "Cannot Create Gist",
        HandlerContext.formatErrorMessage(err),
      ),
    ),
  );

const handleInitEditButton = (interaction: MessageComponentInteraction) =>
  Effect.gen(function* () {
    const { fetcher } = yield* YaubEnv;
    const message = yield* HandlerContext.extractMessage(interaction);
    const state = yield* loadInitStateFromMessage(message, fetcher);

    yield* InitialResponder.modalUi(GistPayloads.initEditModal(state));
  }).pipe(
    Effect.catch((err) =>
      HandlerContext.replyEphemeralError(
        "Cannot Edit Draft",
        HandlerContext.formatErrorMessage(err),
      ),
    ),
  );

const handleInitEditModalSubmit = (interaction: ModalSubmitInteraction) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { fetcher } = yield* YaubEnv;
      const message = yield* HandlerContext.extractMessage(interaction);
      const current = yield* loadInitStateFromMessage(message, fetcher);

      const fields = ModalFields.from(interaction);

      const content = Option.getOrElse(fields.getText(GistConstants.MODAL_FIELD_CONTENT), () => "");

      const commitMessage = fields.getText(GistConstants.MODAL_FIELD_MESSAGE).pipe(
        Option.map((s) => s.trim()),
        Option.filter((s) => s.length > 0),
      );

      const nextState: InitDraftState = {
        ...current,
        content,
        commitMessage: Option.getOrNull(commitMessage),
      };

      const upload = yield* encodeInitUpload(nextState);

      yield* HandlerContext.patchOriginalUi(
        interaction,
        GistPayloads.initCard(nextState),
        [upload],
        true,
      );
    }),
    "Could Not Update Draft",
  );

const handleInitSettingButton = (interaction: MessageComponentInteraction) =>
  Effect.gen(function* () {
    const { fetcher } = yield* YaubEnv;
    const surface = yield* GistSurface.resolve(interaction);
    const message = yield* HandlerContext.extractMessage(interaction);
    const state = yield* loadInitStateFromMessage(message, fetcher);

    yield* InitialResponder.modalUi(GistPayloads.initSettingsModal(state, surface));
  }).pipe(
    Effect.catch((err) =>
      HandlerContext.replyEphemeralError(
        "Cannot Open Settings",
        HandlerContext.formatErrorMessage(err),
      ),
    ),
  );

const handleInitSettingModalSubmit = (interaction: ModalSubmitInteraction) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { fetcher } = yield* YaubEnv;
      const surface = yield* GistSurface.resolve(interaction);
      const message = yield* HandlerContext.extractMessage(interaction);
      const current = yield* loadInitStateFromMessage(message, fetcher);

      const fields = ModalFields.from(interaction);

      const title = fields.getText(GistConstants.MODAL_FIELD_TITLE).pipe(
        Option.map((s) => s.trim()),
        Option.filter((s) => s.length > 0),
        Option.getOrElse(() => current.title),
      );

      const ext = fields.getText(GistConstants.MODAL_FIELD_EXT).pipe(
        Option.map((s) => s.trim()),
        Option.filter((s) => s.length > 0),
      );

      const deadlineChoice = fields.getStringSelect(GistConstants.MODAL_FIELD_DEADLINE).pipe(
        Option.flatMap((values) => Option.fromUndefinedOr(values[0])),
        Option.orElse(() => Option.fromNullishOr(current.deadlineChoice)),
      );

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

      const policyValues = fields.getCheckboxGroup(GistConstants.MODAL_FIELD_POLICY);

      const editable = Option.match(policyValues, {
        onNone: () => current.editable,
        onSome: (vals) => Arr.contains(vals, GistConstants.POLICY_EDITABLE),
      });

      const spoiler = Option.match(policyValues, {
        onNone: () => current.spoiler,
        onSome: (vals) => Arr.contains(vals, GistConstants.POLICY_SPOILER),
      });

      const nextState: InitDraftState = {
        ...current,
        title,
        ext: Option.getOrNull(ext),
        deadlineChoice: Option.getOrNull(deadlineChoice),
        allowedEditors,
        editable,
        spoiler,
      };

      const upload = yield* encodeInitUpload(nextState);

      yield* HandlerContext.patchOriginalUi(
        interaction,
        GistPayloads.initCard(nextState),
        [upload],
        true,
      );
    }),
    "Could Not Update Settings",
  );

interface InitialDiffResult {
  readonly diffText: string;
  readonly added: number;
}

const buildInitialDiffText = (title: string, ext: string, content: string): InitialDiffResult => {
  const normalized = content.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  const added = lines.length;

  const header = [
    "--- /dev/null",
    `+++ b/${title}.${ext}`,
    `@@ -0,0 +1,${added} @@`,
    ...Arr.map(lines, (line) => `+${line}`),
  ];

  return { diffText: header.join("\n"), added };
};

const handleInitDiffButton = (interaction: MessageComponentInteraction) =>
  HandlerContext.withPatchOriginalError(
    interaction,
    Effect.gen(function* () {
      const { fetcher } = yield* YaubEnv;
      const message = yield* HandlerContext.extractMessage(interaction);
      const state = yield* loadInitStateFromMessage(message, fetcher);

      if (state.content.length === 0) {
        yield* HandlerContext.patchOriginalError(
          interaction,
          "No Content Yet",
          "Click **Edit** to add content before viewing the diff.",
        );

        return;
      }

      const extLabel = Option.fromNullishOr(state.ext).pipe(
        Option.map((s) => s.trim()),
        Option.filter((s) => s.length > 0),
        Option.getOrElse(() => GistConstants.DEFAULT_EXT),
      );

      const { diffText, added } = buildInitialDiffText(state.title, extLabel, state.content);

      if (diffText.length <= GistConstants.INLINE_EPHEMERAL_CAP) {
        yield* HandlerContext.patchOriginalUi(
          interaction,
          GistPayloads.codeNotice(
            `Initial Diff — ${state.title}.${extLabel} (\`+${added} -0\`)`,
            "diff",
            diffText,
            GistConstants.ACCENT_INFO,
          ),
        );
      } else {
        yield* HandlerContext.patchOriginalUi(
          interaction,
          GistPayloads.overflow({
            title: `Initial Diff — ${state.title}.${extLabel} (+${added} -0)`,
            summary: `Diff exceeds ${GistConstants.INLINE_EPHEMERAL_CAP} characters; full diff attached.`,
            filename: `${state.title}.diff`,
            text: diffText,
          }),
        );
      }
    }),
    "Diff Inspection Failed",
  );

const handleInitCommitButton = (interaction: MessageComponentInteraction) =>
  Effect.gen(function* () {
    const { fetcher } = yield* YaubEnv;
    const surface = yield* GistSurface.resolve(interaction);
    yield* GistSurface.assertCanCreatePublic(surface);

    const message = yield* HandlerContext.extractMessage(interaction);
    const state = yield* loadInitStateFromMessage(message, fetcher);

    if (state.content.length === 0) {
      yield* HandlerContext.replyEphemeralError(
        "Nothing to Commit",
        "Click **Edit** to add content before committing.",
      );

      return;
    }

    const now = HandlerContext.nowUnixSec();

    const deadline = GistAuth.resolveDeadlineUnix(
      Option.fromNullishOr(state.deadlineChoice),
      now,
      Option.none(),
    );

    const created = yield* GistCore.createGist({
      title: state.title,
      ext: Option.fromNullishOr(state.ext),
      content: state.content,
      authorId: GistSurface.userId(surface),
      authorName: GistSurface.username(surface),
      timestamp: now,
      deadline,
      allowedEditors: state.allowedEditors,
      editable: state.editable,
      spoiler: state.spoiler,
      commitMessage: Option.fromNullishOr(state.commitMessage),
    });

    const compressed = yield* Gzip.compress(created.historyBytes);
    const upload = DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed);

    yield* InitialResponder.replyUi(GistPayloads.publicCard(created.card, { files: [upload] }));
  }).pipe(
    Effect.catch((err) =>
      HandlerContext.replyEphemeralError(
        "Could Not Commit Gist",
        HandlerContext.formatErrorMessage(err),
      ),
    ),
  );

const handleNewModalSubmit = (interaction: ModalSubmitInteraction) =>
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

    yield* InitialResponder.replyUi(GistPayloads.publicCard(created.card, { files: [upload] }));
  }).pipe(
    Effect.catch((err) =>
      HandlerContext.replyEphemeralError(
        "Could Not Create Gist",
        HandlerContext.formatErrorMessage(err),
      ),
    ),
  );

export const CreateHandlers = {
  handleNewCommand,
  handleInitEditButton,
  handleInitEditModalSubmit,
  handleInitSettingButton,
  handleInitSettingModalSubmit,
  handleInitDiffButton,
  handleInitCommitButton,
  handleNewModalSubmit,
} as const;
