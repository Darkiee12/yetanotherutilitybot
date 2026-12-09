import { Data, Effect, Option, Schema } from "effect";
import {
  commit_draft,
  create_gist,
  fork_gist,
  initSync,
  inspect_advance_view,
  inspect_blame,
  inspect_commit,
  inspect_diff,
  inspect_log,
  inspect_metadata,
  prepare_draft,
  read_draft_for_modal,
  read_head_for_modal,
  render_public_card,
  update_settings,
} from "./pkg/gistcord_core";
import wasmModule from "./pkg/gistcord_core_bg.wasm";
import { type ForkDepth, PrincipalSchema } from "./domain";

export class WasmCoreError extends Data.TaggedError("WasmCoreError")<{
  readonly code: string;
  readonly message: string;
}> {}

export class WasmDecodeError extends Data.TaggedError("WasmDecodeError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

export const CardRenderSchema = Schema.Struct({
  headerText: Schema.String,
  bodyText: Schema.String,
  title: Schema.String,
  ext: Schema.String,
  version: Schema.Finite,
  hash: Schema.String,
  createdById: Schema.String,
  createdByName: Schema.String,
  createdAt: Schema.Finite,
  updatedById: Schema.String,
  updatedByName: Schema.String,
  updatedAt: Schema.Finite,
  commitMessage: Schema.String,
  deadline: Schema.NullOr(Schema.Finite),
  isReadOnly: Schema.Boolean,
  spoiler: Schema.Boolean,
  editable: Schema.Boolean,
  allowedEditors: Schema.Array(PrincipalSchema),
  commitCount: Schema.Finite,
});

export type CardRender = typeof CardRenderSchema.Type;

export const HeadModalSchema = Schema.Struct({
  title: Schema.String,
  ext: Schema.String,
  version: Schema.Finite,
  headHash: Schema.String,
  content: Schema.String,
  createdById: Schema.String,
  createdByName: Schema.String,
  deadline: Schema.NullOr(Schema.Finite),
  spoiler: Schema.Boolean,
  editable: Schema.Boolean,
  allowedEditors: Schema.Array(PrincipalSchema),
  defaultCommitMessage: Schema.String,
});

export type HeadModal = typeof HeadModalSchema.Type;

export const PrepareDraftSchema = Schema.Struct({
  draftHash: Schema.String,
  baseHash: Schema.String,
  headHash: Schema.String,
  headVersion: Schema.Finite,
  headMoved: Schema.Boolean,
  renderedBody: Schema.String,
  commitMessage: Schema.String,
  title: Schema.String,
  ext: Schema.String,
  added: Schema.Finite,
  removed: Schema.Finite,
});

export type PrepareDraftResult = typeof PrepareDraftSchema.Type;

export const DraftModalSchema = Schema.Struct({
  draftHash: Schema.String,
  baseHash: Schema.String,
  authorId: Schema.String,
  message: Schema.String,
  content: Schema.String,
  encryptedAnchor: Schema.optionalKey(Schema.Array(Schema.Finite)),
});

export type DraftModal = typeof DraftModalSchema.Type;

export const DiffInspectSchema = Schema.Struct({
  diffText: Schema.String,
  charCount: Schema.Finite,
  inlineOk: Schema.Boolean,
  title: Schema.String,
  ext: Schema.String,
  baseHash: Schema.String,
  headHash: Schema.String,
  headMoved: Schema.Boolean,
  added: Schema.Finite,
  removed: Schema.Finite,
});

export type DiffInspect = typeof DiffInspectSchema.Type;

export const FormattedViewSchema = Schema.Struct({
  formattedText: Schema.String,
  rawContent: Schema.String,
  charCount: Schema.Finite,
  inlineOk: Schema.Boolean,
  title: Schema.String,
  ext: Schema.String,
  version: Schema.Finite,
  hash: Schema.String,
});

export type FormattedView = typeof FormattedViewSchema.Type;

export const LogEntrySchema = Schema.Struct({
  version: Schema.Finite,
  hash: Schema.String,
  authorId: Schema.String,
  authorName: Schema.String,
  timestamp: Schema.Finite,
  added: Schema.Finite,
  removed: Schema.Finite,
  message: Schema.String,
});

export type LogEntry = typeof LogEntrySchema.Type;

export const LogPageSchema = Schema.Struct({
  page: Schema.Finite,
  totalPages: Schema.Finite,
  totalCommits: Schema.Finite,
  title: Schema.String,
  ext: Schema.String,
  formattedText: Schema.String,
  entries: Schema.Array(LogEntrySchema),
});

export type LogPage = typeof LogPageSchema.Type;

export const CommitInspectSchema = Schema.Struct({
  version: Schema.Finite,
  hash: Schema.String,
  authorId: Schema.String,
  authorName: Schema.String,
  timestamp: Schema.Finite,
  added: Schema.Finite,
  removed: Schema.Finite,
  message: Schema.String,
  title: Schema.String,
  ext: Schema.String,
  headVersion: Schema.Finite,
  headHash: Schema.String,
  formattedText: Schema.String,
  charCount: Schema.Finite,
  inlineOk: Schema.Boolean,
  draftHash: Schema.NullOr(Schema.String),
  revertMessage: Schema.NullOr(Schema.String),
  renderedBody: Schema.NullOr(Schema.String),
});

export type CommitInspect = typeof CommitInspectSchema.Type;

export const ContributorSchema = Schema.Struct({
  authorId: Schema.String,
  authorName: Schema.String,
  commits: Schema.Finite,
  added: Schema.Finite,
  removed: Schema.Finite,
});

export const MetadataInspectSchema = Schema.Struct({
  title: Schema.String,
  ext: Schema.String,
  version: Schema.Finite,
  hash: Schema.String,
  commitCount: Schema.Finite,
  rawBytes: Schema.Finite,
  gzipBytes: Schema.Finite,
  createdById: Schema.String,
  createdByName: Schema.String,
  createdAt: Schema.Finite,
  updatedById: Schema.String,
  updatedByName: Schema.String,
  updatedAt: Schema.Finite,
  deadline: Schema.NullOr(Schema.Finite),
  allowedEditors: Schema.Array(PrincipalSchema),
  topContributors: Schema.Array(ContributorSchema),
  extraContributors: Schema.Finite,
  formattedText: Schema.String,
});

export type MetadataInspect = typeof MetadataInspectSchema.Type;

export const StaleConflictSchema = Schema.Struct({
  kind: Schema.Literal("staleConflict"),
  expectedHash: Schema.String,
  headHash: Schema.String,
  headVersion: Schema.Finite,
  headAuthorId: Schema.String,
  headAuthorName: Schema.String,
  unsavedContent: Schema.String,
  unsavedMessage: Schema.String,
  inlineOk: Schema.Boolean,
  title: Schema.String,
  ext: Schema.String,
});

export type StaleConflict = typeof StaleConflictSchema.Type;

const WasmEnvelopeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("card"), card: CardRenderSchema }),
  Schema.Struct({ kind: Schema.Literal("headModal"), data: HeadModalSchema }),
  Schema.Struct({ kind: Schema.Literal("draftPrepared"), data: PrepareDraftSchema }),
  Schema.Struct({ kind: Schema.Literal("draftModal"), data: DraftModalSchema }),
  Schema.Struct({ kind: Schema.Literal("diffInspect"), data: DiffInspectSchema }),
  Schema.Struct({ kind: Schema.Literal("formattedView"), data: FormattedViewSchema }),
  Schema.Struct({ kind: Schema.Literal("logPage"), data: LogPageSchema }),
  Schema.Struct({ kind: Schema.Literal("commitInspect"), data: CommitInspectSchema }),
  Schema.Struct({ kind: Schema.Literal("metadataInspect"), data: MetadataInspectSchema }),
  StaleConflictSchema,
  Schema.Struct({
    kind: Schema.Literal("error"),
    code: Schema.String,
    message: Schema.String,
  }),
]);

type WasmEnvelope = typeof WasmEnvelopeSchema.Type;

const decodeEnvelopeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(WasmEnvelopeSchema));
const utf8Decoder = new TextDecoder();

let initialized = false;

const initWithModule = (mod: WebAssembly.Module): void => {
  if (!initialized) {
    initSync({ module: mod });
    initialized = true;
  }
};

const ensureInitialized = (): void => {
  if (!initialized) {
    initSync({ module: wasmModule });
    initialized = true;
  }
};

const unpackEnvelope = (
  raw: Uint8Array,
): Effect.Effect<
  { readonly envelope: WasmEnvelope; readonly binary: Uint8Array },
  WasmDecodeError
> =>
  Effect.gen(function* () {
    if (raw.byteLength < 4) {
      return yield* new WasmDecodeError({ reason: "Truncated WASM response frame" });
    }

    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const jsonLen = view.getUint32(0, true);

    if (4 + jsonLen > raw.byteLength) {
      return yield* new WasmDecodeError({ reason: "Invalid WASM JSON frame length" });
    }

    const jsonStr = utf8Decoder.decode(raw.subarray(4, 4 + jsonLen));
    const binary = raw.subarray(4 + jsonLen);

    const envelope = yield* decodeEnvelopeJson(jsonStr).pipe(
      Effect.mapError((cause) => new WasmDecodeError({ reason: "Schema decode failed", cause })),
    );

    return { envelope, binary };
  });

const invoke = (
  call: () => Uint8Array,
): Effect.Effect<
  { readonly envelope: WasmEnvelope; readonly binary: Uint8Array },
  WasmCoreError | WasmDecodeError
> =>
  Effect.try({
    try: () => {
      ensureInitialized();

      return call();
    },
    catch: (cause) => new WasmDecodeError({ reason: "WASM invocation failed", cause }),
  }).pipe(
    Effect.flatMap(unpackEnvelope),
    Effect.filterOrFail(
      (unpacked) => unpacked.envelope.kind !== "error",
      (unpacked) =>
        unpacked.envelope.kind === "error"
          ? new WasmCoreError({
              code: unpacked.envelope.code,
              message: unpacked.envelope.message,
            })
          : new WasmDecodeError({ reason: "Unexpected WASM envelope error state" }),
    ),
  );

const createGist = (req: {
  readonly title: string;
  readonly ext: Option.Option<string>;
  readonly content: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly timestamp: number;
  readonly deadline: Option.Option<number>;
  readonly allowedEditors: ReadonlyArray<{ readonly kind: "user" | "role"; readonly id: string }>;
  readonly editable?: boolean;
  readonly spoiler?: boolean;
  readonly commitMessage?: Option.Option<string>;
}): Effect.Effect<
  { readonly card: CardRender; readonly historyBytes: Uint8Array },
  WasmCoreError | WasmDecodeError
> =>
  invoke(() =>
    create_gist(
      JSON.stringify({
        title: req.title,
        ext: Option.getOrNull(req.ext),
        content: req.content,
        authorId: req.authorId,
        authorName: req.authorName,
        timestamp: req.timestamp,
        deadline: Option.getOrNull(req.deadline),
        allowedEditors: req.allowedEditors,
        editable: Option.getOrElse(Option.fromUndefinedOr(req.editable), () => true),
        spoiler: Option.getOrElse(Option.fromUndefinedOr(req.spoiler), () => false),
        commitMessage: Option.getOrNull(Option.flatten(Option.fromUndefinedOr(req.commitMessage))),
      }),
    ),
  ).pipe(
    Effect.flatMap(({ envelope, binary }) =>
      envelope.kind === "card"
        ? Effect.succeed({ card: envelope.card, historyBytes: binary })
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const forkGist = (
  historyBytes: Uint8Array,
  req: {
    readonly authorId: string;
    readonly authorName: string;
    readonly timestamp: number;
    readonly depth: ForkDepth;
    readonly titleOverride?: Option.Option<string>;
    readonly targetVersion?: Option.Option<number>;
  },
): Effect.Effect<
  { readonly card: CardRender; readonly historyBytes: Uint8Array },
  WasmCoreError | WasmDecodeError
> =>
  invoke(() =>
    fork_gist(
      historyBytes,
      JSON.stringify({
        authorId: req.authorId,
        authorName: req.authorName,
        timestamp: req.timestamp,
        depth: req.depth,
        titleOverride: Option.getOrNull(Option.flatten(Option.fromUndefinedOr(req.titleOverride))),
        targetVersion: Option.getOrNull(Option.flatten(Option.fromUndefinedOr(req.targetVersion))),
      }),
    ),
  ).pipe(
    Effect.flatMap(({ envelope, binary }) =>
      envelope.kind === "card"
        ? Effect.succeed({ card: envelope.card, historyBytes: binary })
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const readHeadForModal = (
  historyBytes: Uint8Array,
): Effect.Effect<HeadModal, WasmCoreError | WasmDecodeError> =>
  invoke(() => read_head_for_modal(historyBytes)).pipe(
    Effect.flatMap(({ envelope }) =>
      envelope.kind === "headModal"
        ? Effect.succeed(envelope.data)
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const prepareDraft = (
  historyBytes: Uint8Array,
  req: {
    readonly baseHash: string;
    readonly authorId: string;
    readonly message: Option.Option<string>;
    readonly content: string;
    readonly encryptedAnchor?: Option.Option<Uint8Array>;
  },
): Effect.Effect<
  { readonly data: PrepareDraftResult; readonly draftBytes: Uint8Array },
  WasmCoreError | WasmDecodeError
> =>
  invoke(() =>
    prepare_draft(
      historyBytes,
      JSON.stringify({
        baseHash: req.baseHash,
        authorId: req.authorId,
        message: Option.getOrNull(req.message),
        content: req.content,
        encryptedAnchor: Option.match(Option.flatten(Option.fromUndefinedOr(req.encryptedAnchor)), {
          onNone: () => null,
          onSome: (bytes) => Array.from(bytes),
        }),
      }),
    ),
  ).pipe(
    Effect.flatMap(({ envelope, binary }) =>
      envelope.kind === "draftPrepared"
        ? Effect.succeed({ data: envelope.data, draftBytes: binary })
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const readDraftForModal = (
  draftBytes: Uint8Array,
): Effect.Effect<DraftModal, WasmCoreError | WasmDecodeError> =>
  invoke(() => read_draft_for_modal(draftBytes)).pipe(
    Effect.flatMap(({ envelope }) =>
      envelope.kind === "draftModal"
        ? Effect.succeed(envelope.data)
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

export type CommitOutcome = Data.TaggedEnum<{
  readonly Committed: {
    readonly card: CardRender;
    readonly historyBytes: Uint8Array;
  };
  readonly StaleConflict: {
    readonly conflict: StaleConflict;
  };
}>;

export const CommitOutcome = Data.taggedEnum<CommitOutcome>();

const commitDraft = (
  historyBytes: Uint8Array,
  draftBytes: Uint8Array,
  req: {
    readonly authorId: string;
    readonly authorName: string;
    readonly timestamp: number;
    readonly expectedDraftHash: string;
  },
): Effect.Effect<CommitOutcome, WasmCoreError | WasmDecodeError> =>
  invoke(() => commit_draft(historyBytes, draftBytes, JSON.stringify(req))).pipe(
    Effect.flatMap(({ envelope, binary }): Effect.Effect<CommitOutcome, WasmDecodeError> => {
      if (envelope.kind === "card") {
        return Effect.succeed(
          CommitOutcome.Committed({
            card: envelope.card,
            historyBytes: binary,
          }),
        );
      }

      if (envelope.kind === "staleConflict") {
        return Effect.succeed(
          CommitOutcome.StaleConflict({
            conflict: envelope,
          }),
        );
      }

      return Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` }));
    }),
  );

const updateSettings = (
  historyBytes: Uint8Array,
  req: {
    readonly title: string;
    readonly ext: Option.Option<string>;
    readonly deadline: Option.Option<number>;
    readonly allowedEditors: ReadonlyArray<{ readonly kind: "user" | "role"; readonly id: string }>;
    readonly nowUnix: number;
    readonly editable?: Option.Option<boolean>;
  },
): Effect.Effect<
  { readonly card: CardRender; readonly historyBytes: Uint8Array },
  WasmCoreError | WasmDecodeError
> =>
  invoke(() =>
    update_settings(
      historyBytes,
      JSON.stringify({
        title: req.title,
        ext: Option.getOrNull(req.ext),
        deadline: Option.getOrNull(req.deadline),
        allowedEditors: req.allowedEditors,
        nowUnix: req.nowUnix,
        editable: Option.getOrNull(Option.flatten(Option.fromUndefinedOr(req.editable))),
      }),
    ),
  ).pipe(
    Effect.flatMap(({ envelope, binary }) =>
      envelope.kind === "card"
        ? Effect.succeed({ card: envelope.card, historyBytes: binary })
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const renderPublicCard = (
  historyBytes: Uint8Array,
  nowUnix: number,
): Effect.Effect<CardRender, WasmCoreError | WasmDecodeError> =>
  invoke(() => render_public_card(historyBytes, JSON.stringify({ nowUnix }))).pipe(
    Effect.flatMap(({ envelope }) =>
      envelope.kind === "card"
        ? Effect.succeed(envelope.card)
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const inspectDiff = (
  historyBytes: Uint8Array,
  draftBytes: Uint8Array,
): Effect.Effect<DiffInspect, WasmCoreError | WasmDecodeError> =>
  invoke(() => inspect_diff(historyBytes, draftBytes)).pipe(
    Effect.flatMap(({ envelope }) =>
      envelope.kind === "diffInspect"
        ? Effect.succeed(envelope.data)
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const inspectAdvanceView = (
  historyBytes: Uint8Array,
): Effect.Effect<FormattedView, WasmCoreError | WasmDecodeError> =>
  invoke(() => inspect_advance_view(historyBytes)).pipe(
    Effect.flatMap(({ envelope }) =>
      envelope.kind === "formattedView"
        ? Effect.succeed(envelope.data)
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const inspectLog = (
  historyBytes: Uint8Array,
  page: number,
  pageSize: number,
): Effect.Effect<LogPage, WasmCoreError | WasmDecodeError> =>
  invoke(() => inspect_log(historyBytes, JSON.stringify({ page, pageSize }))).pipe(
    Effect.flatMap(({ envelope }) =>
      envelope.kind === "logPage"
        ? Effect.succeed(envelope.data)
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const inspectCommit = (
  historyBytes: Uint8Array,
  req: {
    readonly version: number;
    readonly op: "summary" | "snapshot" | "diffPrev" | "diffHead" | "prepareRevert";
    readonly authorId: Option.Option<string>;
    readonly encryptedAnchor?: Option.Option<Uint8Array>;
  },
): Effect.Effect<
  { readonly data: CommitInspect; readonly draftBytes: Option.Option<Uint8Array> },
  WasmCoreError | WasmDecodeError
> =>
  invoke(() =>
    inspect_commit(
      historyBytes,
      JSON.stringify({
        version: req.version,
        op: req.op,
        authorId: Option.getOrNull(req.authorId),
        encryptedAnchor: Option.match(Option.flatten(Option.fromUndefinedOr(req.encryptedAnchor)), {
          onNone: () => null,
          onSome: (bytes) => Array.from(bytes),
        }),
      }),
    ),
  ).pipe(
    Effect.flatMap(({ envelope, binary }) =>
      envelope.kind === "commitInspect"
        ? Effect.succeed({
            data: envelope.data,
            draftBytes: binary.byteLength > 0 ? Option.some(binary) : Option.none(),
          })
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const inspectBlame = (
  historyBytes: Uint8Array,
): Effect.Effect<FormattedView, WasmCoreError | WasmDecodeError> =>
  invoke(() => inspect_blame(historyBytes)).pipe(
    Effect.flatMap(({ envelope }) =>
      envelope.kind === "formattedView"
        ? Effect.succeed(envelope.data)
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

const inspectMetadata = (
  historyBytes: Uint8Array,
  gzipBytes: number,
): Effect.Effect<MetadataInspect, WasmCoreError | WasmDecodeError> =>
  invoke(() => inspect_metadata(historyBytes, JSON.stringify({ gzipBytes }))).pipe(
    Effect.flatMap(({ envelope }) =>
      envelope.kind === "metadataInspect"
        ? Effect.succeed(envelope.data)
        : Effect.fail(new WasmDecodeError({ reason: `Unexpected kind: ${envelope.kind}` })),
    ),
  );

export const GistCore = {
  initWithModule,
  createGist,
  forkGist,
  readHeadForModal,
  prepareDraft,
  readDraftForModal,
  commitDraft,
  updateSettings,
  renderPublicCard,
  inspectDiff,
  inspectAdvanceView,
  inspectLog,
  inspectCommit,
  inspectBlame,
  inspectMetadata,
} as const;
