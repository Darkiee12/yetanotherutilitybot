import { Data, Effect, Option, Predicate } from "effect";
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
import type { ForkDepth, Principal } from "./domain";

export class WasmCoreError extends Data.TaggedError("WasmCoreError")<{
  readonly code: string;
  readonly message: string;
}> {}

export class WasmDecodeError extends Data.TaggedError("WasmDecodeError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

export interface CardRender {
  readonly headerText: string;
  readonly bodyText: string;
  readonly title: string;
  readonly ext: string;
  readonly version: number;
  readonly hash: string;
  readonly createdById: string;
  readonly createdByName: string;
  readonly createdAt: number;
  readonly updatedById: string;
  readonly updatedByName: string;
  readonly updatedAt: number;
  readonly commitMessage: string;
  readonly deadline: number | null;
  readonly isReadOnly: boolean;
  readonly spoiler: boolean;
  readonly editable: boolean;
  readonly allowedEditors: ReadonlyArray<Principal>;
  readonly commitCount: number;
}

export interface HeadModal {
  readonly title: string;
  readonly ext: string;
  readonly version: number;
  readonly headHash: string;
  readonly content: string;
  readonly createdById: string;
  readonly createdByName: string;
  readonly deadline: number | null;
  readonly spoiler: boolean;
  readonly editable: boolean;
  readonly allowedEditors: ReadonlyArray<Principal>;
  readonly defaultCommitMessage: string;
}

export interface PrepareDraftResult {
  readonly draftHash: string;
  readonly baseHash: string;
  readonly headHash: string;
  readonly headVersion: number;
  readonly headMoved: boolean;
  readonly renderedBody: string;
  readonly commitMessage: string;
  readonly title: string;
  readonly ext: string;
  readonly added: number;
  readonly removed: number;
}

export interface DraftModal {
  readonly draftHash: string;
  readonly baseHash: string;
  readonly authorId: string;
  readonly message: string;
  readonly content: string;
  readonly encryptedAnchor?: ReadonlyArray<number>;
}

export interface DiffInspect {
  readonly diffText: string;
  readonly charCount: number;
  readonly inlineOk: boolean;
  readonly title: string;
  readonly ext: string;
  readonly baseHash: string;
  readonly headHash: string;
  readonly headMoved: boolean;
  readonly added: number;
  readonly removed: number;
}

export interface FormattedView {
  readonly formattedText: string;
  readonly rawContent: string;
  readonly charCount: number;
  readonly inlineOk: boolean;
  readonly title: string;
  readonly ext: string;
  readonly version: number;
  readonly hash: string;
}

export interface LogEntry {
  readonly version: number;
  readonly hash: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly timestamp: number;
  readonly added: number;
  readonly removed: number;
  readonly message: string;
}

export interface LogPage {
  readonly page: number;
  readonly totalPages: number;
  readonly totalCommits: number;
  readonly title: string;
  readonly ext: string;
  readonly formattedText: string;
  readonly entries: ReadonlyArray<LogEntry>;
}

export interface CommitInspect {
  readonly version: number;
  readonly hash: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly timestamp: number;
  readonly added: number;
  readonly removed: number;
  readonly message: string;
  readonly title: string;
  readonly ext: string;
  readonly headVersion: number;
  readonly headHash: string;
  readonly formattedText: string;
  readonly charCount: number;
  readonly inlineOk: boolean;
  readonly draftHash: string | null;
  readonly revertMessage: string | null;
  readonly renderedBody: string | null;
}

export interface Contributor {
  readonly authorId: string;
  readonly authorName: string;
  readonly commits: number;
  readonly added: number;
  readonly removed: number;
}

export interface MetadataInspect {
  readonly title: string;
  readonly ext: string;
  readonly version: number;
  readonly hash: string;
  readonly commitCount: number;
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly createdById: string;
  readonly createdByName: string;
  readonly createdAt: number;
  readonly updatedById: string;
  readonly updatedByName: string;
  readonly updatedAt: number;
  readonly deadline: number | null;
  readonly allowedEditors: ReadonlyArray<Principal>;
  readonly topContributors: ReadonlyArray<Contributor>;
  readonly extraContributors: number;
  readonly formattedText: string;
}

export interface StaleConflict {
  readonly kind: "staleConflict";
  readonly expectedHash: string;
  readonly headHash: string;
  readonly headVersion: number;
  readonly headAuthorId: string;
  readonly headAuthorName: string;
  readonly unsavedContent: string;
  readonly unsavedMessage: string;
  readonly inlineOk: boolean;
  readonly title: string;
  readonly ext: string;
}

type WasmEnvelope =
  | { readonly kind: "card"; readonly card: CardRender }
  | { readonly kind: "headModal"; readonly data: HeadModal }
  | { readonly kind: "draftPrepared"; readonly data: PrepareDraftResult }
  | { readonly kind: "draftModal"; readonly data: DraftModal }
  | { readonly kind: "diffInspect"; readonly data: DiffInspect }
  | { readonly kind: "formattedView"; readonly data: FormattedView }
  | { readonly kind: "logPage"; readonly data: LogPage }
  | { readonly kind: "commitInspect"; readonly data: CommitInspect }
  | { readonly kind: "metadataInspect"; readonly data: MetadataInspect }
  | StaleConflict
  | { readonly kind: "error"; readonly code: string; readonly message: string };

const isFiniteNumber = (value: unknown): value is number =>
  Predicate.isNumber(value) && Number.isFinite(value);

const isNullableFinite = (value: unknown): value is number | null =>
  value === null || isFiniteNumber(value);

const isNullableString = (value: unknown): value is string | null =>
  value === null || Predicate.isString(value);

const isFiniteArray = (value: unknown): value is ReadonlyArray<number> =>
  Array.isArray(value) && value.every(isFiniteNumber);

export const isPrincipal = (value: unknown): value is Principal =>
  Predicate.isObject(value) &&
  (value.kind === "user" || value.kind === "role") &&
  Predicate.isString(value.id);

const isPrincipalArray = (value: unknown): value is ReadonlyArray<Principal> =>
  Array.isArray(value) && value.every(isPrincipal);

export const isCardRender = (value: unknown): value is CardRender =>
  Predicate.isObject(value) &&
  Predicate.isString(value.headerText) &&
  Predicate.isString(value.bodyText) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext) &&
  isFiniteNumber(value.version) &&
  Predicate.isString(value.hash) &&
  Predicate.isString(value.createdById) &&
  Predicate.isString(value.createdByName) &&
  isFiniteNumber(value.createdAt) &&
  Predicate.isString(value.updatedById) &&
  Predicate.isString(value.updatedByName) &&
  isFiniteNumber(value.updatedAt) &&
  Predicate.isString(value.commitMessage) &&
  isNullableFinite(value.deadline) &&
  Predicate.isBoolean(value.isReadOnly) &&
  Predicate.isBoolean(value.spoiler) &&
  Predicate.isBoolean(value.editable) &&
  isPrincipalArray(value.allowedEditors) &&
  isFiniteNumber(value.commitCount);

const isHeadModal = (value: unknown): value is HeadModal =>
  Predicate.isObject(value) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext) &&
  isFiniteNumber(value.version) &&
  Predicate.isString(value.headHash) &&
  Predicate.isString(value.content) &&
  Predicate.isString(value.createdById) &&
  Predicate.isString(value.createdByName) &&
  isNullableFinite(value.deadline) &&
  Predicate.isBoolean(value.spoiler) &&
  Predicate.isBoolean(value.editable) &&
  isPrincipalArray(value.allowedEditors) &&
  Predicate.isString(value.defaultCommitMessage);

const isPrepareDraftResult = (value: unknown): value is PrepareDraftResult =>
  Predicate.isObject(value) &&
  Predicate.isString(value.draftHash) &&
  Predicate.isString(value.baseHash) &&
  Predicate.isString(value.headHash) &&
  isFiniteNumber(value.headVersion) &&
  Predicate.isBoolean(value.headMoved) &&
  Predicate.isString(value.renderedBody) &&
  Predicate.isString(value.commitMessage) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext) &&
  isFiniteNumber(value.added) &&
  isFiniteNumber(value.removed);

const isDraftModal = (value: unknown): value is DraftModal =>
  Predicate.isObject(value) &&
  Predicate.isString(value.draftHash) &&
  Predicate.isString(value.baseHash) &&
  Predicate.isString(value.authorId) &&
  Predicate.isString(value.message) &&
  Predicate.isString(value.content) &&
  (value.encryptedAnchor === undefined || isFiniteArray(value.encryptedAnchor));

const isDiffInspect = (value: unknown): value is DiffInspect =>
  Predicate.isObject(value) &&
  Predicate.isString(value.diffText) &&
  isFiniteNumber(value.charCount) &&
  Predicate.isBoolean(value.inlineOk) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext) &&
  Predicate.isString(value.baseHash) &&
  Predicate.isString(value.headHash) &&
  Predicate.isBoolean(value.headMoved) &&
  isFiniteNumber(value.added) &&
  isFiniteNumber(value.removed);

const isFormattedView = (value: unknown): value is FormattedView =>
  Predicate.isObject(value) &&
  Predicate.isString(value.formattedText) &&
  Predicate.isString(value.rawContent) &&
  isFiniteNumber(value.charCount) &&
  Predicate.isBoolean(value.inlineOk) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext) &&
  isFiniteNumber(value.version) &&
  Predicate.isString(value.hash);

const isLogEntry = (value: unknown): value is LogEntry =>
  Predicate.isObject(value) &&
  isFiniteNumber(value.version) &&
  Predicate.isString(value.hash) &&
  Predicate.isString(value.authorId) &&
  Predicate.isString(value.authorName) &&
  isFiniteNumber(value.timestamp) &&
  isFiniteNumber(value.added) &&
  isFiniteNumber(value.removed) &&
  Predicate.isString(value.message);

const isLogPage = (value: unknown): value is LogPage =>
  Predicate.isObject(value) &&
  isFiniteNumber(value.page) &&
  isFiniteNumber(value.totalPages) &&
  isFiniteNumber(value.totalCommits) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext) &&
  Predicate.isString(value.formattedText) &&
  Array.isArray(value.entries) &&
  value.entries.every(isLogEntry);

const isCommitInspect = (value: unknown): value is CommitInspect =>
  Predicate.isObject(value) &&
  isFiniteNumber(value.version) &&
  Predicate.isString(value.hash) &&
  Predicate.isString(value.authorId) &&
  Predicate.isString(value.authorName) &&
  isFiniteNumber(value.timestamp) &&
  isFiniteNumber(value.added) &&
  isFiniteNumber(value.removed) &&
  Predicate.isString(value.message) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext) &&
  isFiniteNumber(value.headVersion) &&
  Predicate.isString(value.headHash) &&
  Predicate.isString(value.formattedText) &&
  isFiniteNumber(value.charCount) &&
  Predicate.isBoolean(value.inlineOk) &&
  isNullableString(value.draftHash) &&
  isNullableString(value.revertMessage) &&
  isNullableString(value.renderedBody);

const isContributor = (value: unknown): value is Contributor =>
  Predicate.isObject(value) &&
  Predicate.isString(value.authorId) &&
  Predicate.isString(value.authorName) &&
  isFiniteNumber(value.commits) &&
  isFiniteNumber(value.added) &&
  isFiniteNumber(value.removed);

const isMetadataInspect = (value: unknown): value is MetadataInspect =>
  Predicate.isObject(value) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext) &&
  isFiniteNumber(value.version) &&
  Predicate.isString(value.hash) &&
  isFiniteNumber(value.commitCount) &&
  isFiniteNumber(value.rawBytes) &&
  isFiniteNumber(value.gzipBytes) &&
  Predicate.isString(value.createdById) &&
  Predicate.isString(value.createdByName) &&
  isFiniteNumber(value.createdAt) &&
  Predicate.isString(value.updatedById) &&
  Predicate.isString(value.updatedByName) &&
  isFiniteNumber(value.updatedAt) &&
  isNullableFinite(value.deadline) &&
  isPrincipalArray(value.allowedEditors) &&
  Array.isArray(value.topContributors) &&
  value.topContributors.every(isContributor) &&
  isFiniteNumber(value.extraContributors) &&
  Predicate.isString(value.formattedText);

export const isStaleConflict = (value: unknown): value is StaleConflict =>
  Predicate.isObject(value) &&
  value.kind === "staleConflict" &&
  Predicate.isString(value.expectedHash) &&
  Predicate.isString(value.headHash) &&
  isFiniteNumber(value.headVersion) &&
  Predicate.isString(value.headAuthorId) &&
  Predicate.isString(value.headAuthorName) &&
  Predicate.isString(value.unsavedContent) &&
  Predicate.isString(value.unsavedMessage) &&
  Predicate.isBoolean(value.inlineOk) &&
  Predicate.isString(value.title) &&
  Predicate.isString(value.ext);

const isWasmEnvelope = (value: unknown): value is WasmEnvelope => {
  if (!Predicate.isObject(value) || !Predicate.isString(value.kind)) {
    return false;
  }

  switch (value.kind) {
    case "card":
      return isCardRender(value.card);
    case "headModal":
      return isHeadModal(value.data);
    case "draftPrepared":
      return isPrepareDraftResult(value.data);
    case "draftModal":
      return isDraftModal(value.data);
    case "diffInspect":
      return isDiffInspect(value.data);
    case "formattedView":
      return isFormattedView(value.data);
    case "logPage":
      return isLogPage(value.data);
    case "commitInspect":
      return isCommitInspect(value.data);
    case "metadataInspect":
      return isMetadataInspect(value.data);
    case "staleConflict":
      return isStaleConflict(value);
    case "error":
      return Predicate.isString(value.code) && Predicate.isString(value.message);
    default:
      return false;
  }
};

const decodeEnvelopeJson = (jsonStr: string): Effect.Effect<WasmEnvelope, WasmDecodeError> =>
  Effect.try({
    try: (): Option.Option<WasmEnvelope> => {
      const parsed: unknown = JSON.parse(jsonStr);

      return isWasmEnvelope(parsed) ? Option.some(parsed) : Option.none();
    },
    catch: (cause) => new WasmDecodeError({ reason: "Invalid WASM JSON", cause }),
  }).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(new WasmDecodeError({ reason: "Invalid WASM envelope structure" })),
        onSome: Effect.succeed,
      }),
    ),
  );

const utf8Decoder = new TextDecoder();

let initialized = false;

if (wasmModule instanceof WebAssembly.Module) {
  initSync({ module: wasmModule });
  initialized = true;
}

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

    const envelope = yield* decodeEnvelopeJson(jsonStr);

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
