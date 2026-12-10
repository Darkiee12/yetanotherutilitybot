import { Ui } from "conducord/ui";
import { Data, Effect, Match, Option, Schema } from "effect";
import type { Message } from "effecord/model/message";
import type { WorkerEnv } from "@/env";
import { AnchorToken } from "@/shared/anchor";
import { AttachmentCache } from "@/shared/cache";
import { DiscordConstants } from "@/shared/constants";
import { DiscordClient, WebhookExpiredError } from "@/shared/discord";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "./constants";
import { GistAuth, PrincipalSchema } from "./domain";
import { GistPayloads } from "@/components/gist/payloads";
import { LockTransport, LockTransportSchema } from "./transport";
import {
  type CardRender,
  CardRenderSchema,
  CommitOutcome,
  GistCore,
  StaleConflictSchema,
} from "./wasm";

export const LockCommitRequestSchema = Schema.Struct({
  transport: LockTransportSchema,
  originMsgId: Schema.String,
  draftUrl: Schema.String,
  draftAttachmentId: Schema.NullOr(Schema.String),
  expectedDraftHash: Schema.String,
  authorId: Schema.String,
  authorName: Schema.String,
  memberRoleIds: Schema.Array(Schema.String),
  memberIsModerator: Schema.Boolean,
  timestamp: Schema.Finite,
});

export type LockCommitRequest = typeof LockCommitRequestSchema.Type;

export const LockSettingsRequestSchema = Schema.Struct({
  transport: LockTransportSchema,
  originMsgId: Schema.String,
  actorId: Schema.String,
  actorIsModerator: Schema.Boolean,
  title: Schema.String,
  ext: Schema.NullOr(Schema.String),
  deadlineChoice: Schema.NullOr(Schema.String),
  allowedEditors: Schema.Array(PrincipalSchema),
  editable: Schema.NullOr(Schema.Boolean),
  timestamp: Schema.Finite,
});

export type LockSettingsRequest = typeof LockSettingsRequestSchema.Type;

export const LockResponseSchema = Schema.Union([
  Schema.TaggedStruct("Committed", {
    card: CardRenderSchema,
    previousHash: Schema.String,
    previousVersion: Schema.Finite,
  }),
  Schema.TaggedStruct("StaleConflict", { conflict: StaleConflictSchema }),
  Schema.TaggedStruct("AnchorExpired", {
    unsavedContent: Schema.String,
    unsavedMessage: Schema.String,
    inlineOk: Schema.Boolean,
  }),
  Schema.TaggedStruct("SettingsUpdated", { card: CardRenderSchema }),
  Schema.TaggedStruct("Rejected", { code: Schema.String, message: Schema.String }),
]);

export type LockResponse = typeof LockResponseSchema.Type;

export const LockResponse = Data.taggedEnum<LockResponse>();

export class GistLockError extends Data.TaggedError("GistLockError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

interface CommittedHeadState {
  readonly headHash: string;
  readonly headVersion: number;
  readonly headAuthorId: string;
  readonly headAuthorName: string;
  readonly title: string;
  readonly ext: string;
  readonly historyAttachmentUrl: Option.Option<string>;
}

const decodeCommitRequest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LockCommitRequestSchema),
);

const decodeSettingsRequest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(LockSettingsRequestSchema),
);

const encodeLockResponse = Schema.encodeEffect(Schema.fromJsonString(LockResponseSchema));
const decodeLockResponse = Schema.decodeUnknownEffect(Schema.fromJsonString(LockResponseSchema));

const checkEditorAccess = (params: {
  readonly authorId: string;
  readonly memberRoleIds: ReadonlyArray<string>;
  readonly memberIsModerator: boolean;
  readonly createdById: string;
  readonly allowedEditors: ReadonlyArray<{ readonly kind: "user" | "role"; readonly id: string }>;
  readonly deadline: Option.Option<number>;
  readonly editable: boolean;
  readonly nowUnixSec: number;
}): Option.Option<{ readonly code: string; readonly message: string }> => {
  if (!params.editable) {
    return Option.some({
      code: "READ_ONLY",
      message:
        "This gist is currently read-only (Editable policy is disabled). The creator or a moderator can re-enable editing in Setting.",
    });
  }

  const isAdmin = params.authorId === params.createdById || params.memberIsModerator;

  if (Option.isSome(params.deadline) && params.nowUnixSec > params.deadline.value && !isAdmin) {
    return Option.some({
      code: "DEADLINE_EXPIRED",
      message: "The edit deadline for this gist has passed.",
    });
  }

  if (params.allowedEditors.length === 0 || isAdmin) {
    return Option.none();
  }

  const permitted = params.allowedEditors.some((entry) =>
    Match.value(entry.kind).pipe(
      Match.when("user", () => entry.id === params.authorId),
      Match.when("role", () => params.memberRoleIds.includes(entry.id)),
      Match.exhaustive,
    ),
  );

  return permitted
    ? Option.none()
    : Option.some({
        code: "FORBIDDEN",
        message: "You are no longer permitted to edit this gist.",
      });
};

type ResolvedLockTarget = Data.TaggedEnum<{
  readonly BotChannel: {
    readonly channelId: string;
  };
  readonly WebhookAnchor: {
    readonly applicationId: string;
    readonly interactionToken: string;
  };
}>;

const ResolvedLockTarget = Data.taggedEnum<ResolvedLockTarget>();

const resolveLockTarget = (
  env: WorkerEnv,
  transport: LockTransport,
  originMsgId: string,
  actorId: string,
) =>
  LockTransport.$match(transport, {
    BotChannel: ({ channelId }) => Effect.succeed(ResolvedLockTarget.BotChannel({ channelId })),
    WebhookAnchor: ({ applicationId, encryptedAnchor }) =>
      AnchorToken.decrypt({
        secret: env.ANCHOR_TOKEN_SECRET,
        encryptedAnchor: new Uint8Array(encryptedAnchor),
        originMsgId,
        authorId: actorId,
      }).pipe(
        Effect.map((interactionToken) =>
          ResolvedLockTarget.WebhookAnchor({ applicationId, interactionToken }),
        ),
      ),
  });

const fetchLiveMessage = (
  env: WorkerEnv,
  target: ResolvedLockTarget,
  originMsgId: string,
  fetcher?: typeof fetch,
) =>
  ResolvedLockTarget.$match(target, {
    BotChannel: ({ channelId }) =>
      DiscordClient.getMessage({
        apiBase: env.DISCORD_API_BASE,
        botToken: env.DISCORD_BOT_TOKEN,
        channelId,
        messageId: originMsgId,
        fetcher,
      }),
    WebhookAnchor: ({ applicationId, interactionToken }) =>
      DiscordClient.getOriginalMessage({
        apiBase: env.DISCORD_API_BASE,
        applicationId,
        interactionToken,
        fetcher,
      }),
  });

const patchLiveMessage = (
  env: WorkerEnv,
  target: ResolvedLockTarget,
  originMsgId: string,
  card: CardRender,
  compressedHistory: Uint8Array,
  fetcher?: typeof fetch,
) => {
  const files = [DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressedHistory)];

  const node = GistPayloads.publicCard(card, { clearAttachments: true });

  return ResolvedLockTarget.$match(target, {
    BotChannel: ({ channelId }) =>
      Ui.toEditMessageBody(node).pipe(
        Effect.flatMap(({ body }) =>
          DiscordClient.patchMessageMultipart({
            apiBase: env.DISCORD_API_BASE,
            botToken: env.DISCORD_BOT_TOKEN,
            channelId,
            messageId: originMsgId,
            body,
            files,
            fetcher,
          }),
        ),
      ),
    WebhookAnchor: ({ applicationId, interactionToken }) =>
      Ui.toEditWebhookMessageBody(node).pipe(
        Effect.flatMap(({ body }) =>
          DiscordClient.patchOriginalMessage({
            apiBase: env.DISCORD_API_BASE,
            applicationId,
            interactionToken,
            body,
            files,
            fetcher,
          }),
        ),
      ),
  });
};

const recordCommittedHead = (
  committedHeads: Map<string, CommittedHeadState>,
  originMsgId: string,
  card: {
    readonly hash: string;
    readonly version: number;
    readonly updatedById: string;
    readonly updatedByName: string;
    readonly title: string;
    readonly ext: string;
  },
  patchedMessage: Message,
): void => {
  const historyUrl = DiscordClient.extractFileAttachment(
    patchedMessage,
    GistConstants.HISTORY_FILENAME,
  ).pipe(Option.map((att) => att.url));

  committedHeads.set(originMsgId, {
    headHash: card.hash,
    headVersion: card.version,
    headAuthorId: card.updatedById,
    headAuthorName: card.updatedByName,
    title: card.title,
    ext: card.ext,
    historyAttachmentUrl: historyUrl,
  });
};

const executeCommitLocked = (
  env: WorkerEnv,
  req: LockCommitRequest,
  committedHeads: Map<string, CommittedHeadState>,
  fetcher?: typeof fetch,
): Effect.Effect<LockResponse> =>
  Effect.gen(function* () {
    const draftGzip = yield* AttachmentCache.fetch(
      req.draftUrl,
      Option.fromNullishOr(req.draftAttachmentId),
      fetcher,
    );

    const draftRaw = yield* Gzip.inflateBounded(draftGzip, GistConstants.MAX_DECOMPRESSED_BYTES);
    const draftModal = yield* GistCore.readDraftForModal(draftRaw);

    const cachedHeadOpt = Option.fromUndefinedOr(committedHeads.get(req.originMsgId));

    if (
      LockTransport.$is("WebhookAnchor")(req.transport) &&
      Option.isSome(cachedHeadOpt) &&
      cachedHeadOpt.value.headHash !== draftModal.baseHash
    ) {
      const cached = cachedHeadOpt.value;

      return LockResponse.StaleConflict({
        conflict: {
          kind: "staleConflict",
          expectedHash: draftModal.baseHash,
          headHash: cached.headHash,
          headVersion: cached.headVersion,
          headAuthorId: cached.headAuthorId,
          headAuthorName: cached.headAuthorName,
          unsavedContent: draftModal.content,
          unsavedMessage: draftModal.message,
          inlineOk: draftModal.content.length <= GistConstants.INLINE_EPHEMERAL_CAP,
          title: cached.title,
          ext: cached.ext,
        },
      });
    }

    const target = yield* resolveLockTarget(env, req.transport, req.originMsgId, req.authorId);

    const liveMessage = yield* fetchLiveMessage(env, target, req.originMsgId, fetcher).pipe(
      Effect.catchTag("WebhookExpiredError", () =>
        Effect.fail(
          new WebhookExpiredError({
            status: DiscordConstants.STATUS_NOT_FOUND,
            body: "expired",
            route: "GET /webhooks/@original",
          }),
        ),
      ),
    );

    const historyAttOpt = DiscordClient.extractFileAttachment(
      liveMessage,
      GistConstants.HISTORY_FILENAME,
    );

    if (Option.isNone(historyAttOpt)) {
      return LockResponse.Rejected({
        code: "HISTORY_MISSING",
        message: "Could not locate history.gistcord on the live gist message.",
      });
    }

    const liveHistoryGzip = yield* AttachmentCache.fetch(
      historyAttOpt.value.url,
      historyAttOpt.value.attachmentId,
      fetcher,
    );

    const liveHistoryRaw = yield* Gzip.inflateBounded(
      liveHistoryGzip,
      GistConstants.MAX_DECOMPRESSED_BYTES,
    );

    const head = yield* GistCore.readHeadForModal(liveHistoryRaw);

    const denial = checkEditorAccess({
      authorId: req.authorId,
      memberRoleIds: req.memberRoleIds,
      memberIsModerator: req.memberIsModerator,
      createdById: head.createdById,
      allowedEditors: head.allowedEditors,
      deadline: Option.fromNullishOr(head.deadline),
      editable: head.editable,
      nowUnixSec: req.timestamp,
    });

    if (Option.isSome(denial)) {
      return LockResponse.Rejected({ code: denial.value.code, message: denial.value.message });
    }

    const outcome = yield* GistCore.commitDraft(liveHistoryRaw, draftRaw, {
      authorId: req.authorId,
      authorName: req.authorName,
      timestamp: req.timestamp,
      expectedDraftHash: req.expectedDraftHash,
    });

    return yield* CommitOutcome.$match(outcome, {
      StaleConflict: ({ conflict }) => Effect.succeed(LockResponse.StaleConflict({ conflict })),
      Committed: ({ card, historyBytes }) =>
        Effect.gen(function* () {
          const compressed = yield* Gzip.compress(historyBytes);

          const patchedMessage = yield* patchLiveMessage(
            env,
            target,
            req.originMsgId,
            card,
            compressed,
            fetcher,
          );

          recordCommittedHead(committedHeads, req.originMsgId, card, patchedMessage);

          return LockResponse.Committed({
            card,
            previousHash: head.headHash,
            previousVersion: head.version,
          });
        }),
    });
  }).pipe(
    Effect.catchTag("WebhookExpiredError", () =>
      AttachmentCache.fetch(
        req.draftUrl,
        Option.fromNullishOr(req.draftAttachmentId),
        fetcher,
      ).pipe(
        Effect.flatMap((gzip) => Gzip.inflateBounded(gzip, GistConstants.MAX_DECOMPRESSED_BYTES)),
        Effect.flatMap((raw) => GistCore.readDraftForModal(raw)),
        Effect.map((draft) =>
          LockResponse.AnchorExpired({
            unsavedContent: draft.content,
            unsavedMessage: draft.message,
            inlineOk: draft.content.length <= GistConstants.INLINE_EPHEMERAL_CAP,
          }),
        ),
        Effect.orElseSucceed(() =>
          LockResponse.Rejected({
            code: "ANCHOR_EXPIRED",
            message:
              "The 15-minute preview window expired before this commit could be saved. Please click Update again.",
          }),
        ),
      ),
    ),
    Effect.catch((err) =>
      Effect.succeed(
        LockResponse.Rejected({
          code: "COMMIT_FAILED",
          message: String(err),
        }),
      ),
    ),
  );

const executeSettingsLocked = (
  env: WorkerEnv,
  req: LockSettingsRequest,
  committedHeads: Map<string, CommittedHeadState>,
  fetcher?: typeof fetch,
): Effect.Effect<LockResponse> =>
  Effect.gen(function* () {
    const target = yield* resolveLockTarget(env, req.transport, req.originMsgId, req.actorId);
    const liveMessage = yield* fetchLiveMessage(env, target, req.originMsgId, fetcher);

    const historyAttOpt = DiscordClient.extractFileAttachment(
      liveMessage,
      GistConstants.HISTORY_FILENAME,
    );

    if (Option.isNone(historyAttOpt)) {
      return LockResponse.Rejected({
        code: "HISTORY_MISSING",
        message: "Could not locate history.gistcord on the live gist message.",
      });
    }

    const liveHistoryGzip = yield* AttachmentCache.fetch(
      historyAttOpt.value.url,
      historyAttOpt.value.attachmentId,
      fetcher,
    );

    const liveHistoryRaw = yield* Gzip.inflateBounded(
      liveHistoryGzip,
      GistConstants.MAX_DECOMPRESSED_BYTES,
    );

    const head = yield* GistCore.readHeadForModal(liveHistoryRaw);
    const isAdmin = req.actorId === head.createdById || req.actorIsModerator;

    if (!isAdmin) {
      return LockResponse.Rejected({
        code: "FORBIDDEN",
        message: "Only the gist creator or a moderator can update settings.",
      });
    }

    const nextDeadline = GistAuth.resolveDeadlineUnix(
      Option.fromNullishOr(req.deadlineChoice),
      req.timestamp,
      Option.fromNullishOr(head.deadline),
    );

    const updated = yield* GistCore.updateSettings(liveHistoryRaw, {
      title: req.title,
      ext: Option.fromNullishOr(req.ext),
      deadline: nextDeadline,
      allowedEditors: req.allowedEditors,
      nowUnix: req.timestamp,
      editable: Option.fromNullishOr(req.editable),
    });

    const compressed = yield* Gzip.compress(updated.historyBytes);

    const patchedMessage = yield* patchLiveMessage(
      env,
      target,
      req.originMsgId,
      updated.card,
      compressed,
      fetcher,
    );

    recordCommittedHead(committedHeads, req.originMsgId, updated.card, patchedMessage);

    return LockResponse.SettingsUpdated({ card: updated.card });
  }).pipe(
    Effect.catchTag("WebhookExpiredError", () =>
      Effect.succeed(
        LockResponse.Rejected({
          code: "ANCHOR_EXPIRED",
          message:
            "The 15-minute settings window expired before saving. Please click Setting again.",
        }),
      ),
    ),
    Effect.catch((err) =>
      Effect.succeed(
        LockResponse.Rejected({
          code: "SETTINGS_FAILED",
          message: String(err),
        }),
      ),
    ),
  );

export class GistLockDO {
  private readonly env: WorkerEnv;
  private readonly fetcher?: typeof fetch;
  private readonly committedHeads = new Map<string, CommittedHeadState>();
  private queue: Promise<void> = Promise.resolve();

  constructor(_state: DurableObjectState | undefined, env: WorkerEnv, fetcher?: typeof fetch) {
    this.env = env;
    this.fetcher = fetcher;
  }

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );

    return run;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const bodyText = await request.text();

    if (url.pathname === "/commit") {
      return this.runExclusive(async () => {
        const result = await Effect.runPromise(
          decodeCommitRequest(bodyText).pipe(
            Effect.flatMap((req) =>
              executeCommitLocked(this.env, req, this.committedHeads, this.fetcher),
            ),
            Effect.catch((err) =>
              Effect.succeed(
                LockResponse.Rejected({
                  code: "INVALID_REQUEST",
                  message: String(err),
                }),
              ),
            ),
            Effect.flatMap(encodeLockResponse),
          ),
        );

        return DiscordClient.jsonResponse(result, DiscordConstants.STATUS_OK);
      });
    }

    if (url.pathname === "/settings") {
      return this.runExclusive(async () => {
        const result = await Effect.runPromise(
          decodeSettingsRequest(bodyText).pipe(
            Effect.flatMap((req) =>
              executeSettingsLocked(this.env, req, this.committedHeads, this.fetcher),
            ),
            Effect.catch((err) =>
              Effect.succeed(
                LockResponse.Rejected({
                  code: "INVALID_REQUEST",
                  message: String(err),
                }),
              ),
            ),
            Effect.flatMap(encodeLockResponse),
          ),
        );

        return DiscordClient.jsonResponse(result, DiscordConstants.STATUS_OK);
      });
    }

    return DiscordClient.jsonResponse(
      JSON.stringify({ error: "Not Found" }),
      DiscordConstants.STATUS_NOT_FOUND,
    );
  }
}

const sendLockRequest = (
  env: WorkerEnv,
  originMsgId: string,
  url: string,
  payload: LockCommitRequest | LockSettingsRequest,
): Effect.Effect<LockResponse, GistLockError> =>
  Effect.gen(function* () {
    const stub = env.GIST_LOCK.get(env.GIST_LOCK.idFromName(originMsgId));

    const response = yield* Effect.tryPromise({
      try: () =>
        stub.fetch(url, {
          method: "POST",
          headers: { "content-type": DiscordConstants.CONTENT_TYPE_JSON },
          body: JSON.stringify(payload),
        }),
      catch: (cause) => new GistLockError({ reason: "Durable Object RPC failed", cause }),
    });

    const text = yield* Effect.tryPromise({
      try: () => response.text(),
      catch: (cause) => new GistLockError({ reason: "Failed to read DO response", cause }),
    });

    return yield* decodeLockResponse(text).pipe(
      Effect.mapError(
        (cause) => new GistLockError({ reason: "Invalid DO response schema", cause }),
      ),
    );
  });

export const GistLock = {
  commit: (env: WorkerEnv, req: LockCommitRequest): Effect.Effect<LockResponse, GistLockError> =>
    sendLockRequest(env, req.originMsgId, GistConstants.DO_COMMIT_PATH, req),
  updateSettings: (
    env: WorkerEnv,
    req: LockSettingsRequest,
  ): Effect.Effect<LockResponse, GistLockError> =>
    sendLockRequest(env, req.originMsgId, GistConstants.DO_SETTINGS_PATH, req),
} as const;
