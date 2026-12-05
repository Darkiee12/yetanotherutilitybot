import { Data, Effect, Match, Option, Schema } from "effect";
import type { WorkerEnv } from "../../env";
import { AttachmentCache } from "../../shared/cache";
import { DiscordConstants } from "../../shared/constants";
import { DiscordClient } from "../../shared/discord";
import { Gzip } from "../../shared/gzip";
import { GistConstants } from "./constants";
import { PrincipalSchema } from "./domain";
import { GistPayloads } from "./payloads";
import { CardRenderSchema, GistCore, StaleConflictSchema } from "./wasm";

export const LockCommitRequestSchema = Schema.Struct({
  channelId: Schema.String,
  originMsgId: Schema.String,
  draftUrl: Schema.String,
  draftAttachmentId: Schema.NullOr(Schema.String),
  expectedDraftHash: Schema.String,
  authorId: Schema.String,
  authorName: Schema.String,
  memberRoleIds: Schema.Array(Schema.String),
  memberIsModerator: Schema.Boolean,
  timestamp: Schema.Number,
});
export type LockCommitRequest = typeof LockCommitRequestSchema.Type;

export const LockSettingsRequestSchema = Schema.Struct({
  channelId: Schema.String,
  originMsgId: Schema.String,
  actorId: Schema.String,
  actorIsModerator: Schema.Boolean,
  title: Schema.String,
  ext: Schema.NullOr(Schema.String),
  deadlineChoice: Schema.NullOr(Schema.String),
  allowedEditors: Schema.Array(PrincipalSchema),
  timestamp: Schema.Number,
});
export type LockSettingsRequest = typeof LockSettingsRequestSchema.Type;

export const LockResponseSchema = Schema.Union([
  Schema.TaggedStruct("Committed", { card: CardRenderSchema }),
  Schema.TaggedStruct("StaleConflict", { conflict: StaleConflictSchema }),
  Schema.TaggedStruct("SettingsUpdated", { card: CardRenderSchema }),
  Schema.TaggedStruct("Rejected", { code: Schema.String, message: Schema.String }),
]);
export type LockResponse = typeof LockResponseSchema.Type;

export class GistLockError extends Data.TaggedError("GistLockError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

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
  readonly nowUnixSec: number;
}): Option.Option<{ readonly code: string; readonly message: string }> => {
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

const executeCommitLocked = (
  env: WorkerEnv,
  req: LockCommitRequest,
  fetcher?: typeof fetch,
): Effect.Effect<LockResponse> =>
  Effect.gen(function* () {
    const liveMessage = yield* DiscordClient.getMessage({
      apiBase: env.DISCORD_API_BASE,
      botToken: env.DISCORD_BOT_TOKEN,
      channelId: req.channelId,
      messageId: req.originMsgId,
      fetcher,
    });

    const historyAttOpt = DiscordClient.extractFileAttachment(
      liveMessage,
      GistConstants.HISTORY_FILENAME,
    );
    if (Option.isNone(historyAttOpt)) {
      return {
        _tag: "Rejected" as const,
        code: "HISTORY_MISSING",
        message: "Could not locate history.gistcord on the live gist message.",
      };
    }

    const [liveHistoryGzip, draftGzip] = yield* Effect.all(
      [
        AttachmentCache.fetch(
          historyAttOpt.value.url,
          historyAttOpt.value.attachmentId,
          fetcher,
        ),
        AttachmentCache.fetch(
          req.draftUrl,
          Option.fromNullishOr(req.draftAttachmentId),
          fetcher,
        ),
      ],
      { concurrency: "unbounded" },
    );

    const [liveHistoryRaw, draftRaw] = yield* Effect.all(
      [
        Gzip.inflateBounded(liveHistoryGzip, GistConstants.MAX_DECOMPRESSED_BYTES),
        Gzip.inflateBounded(draftGzip, GistConstants.MAX_DECOMPRESSED_BYTES),
      ],
      { concurrency: "unbounded" },
    );

    const head = yield* GistCore.readHeadForModal(liveHistoryRaw);
    const denial = checkEditorAccess({
      authorId: req.authorId,
      memberRoleIds: req.memberRoleIds,
      memberIsModerator: req.memberIsModerator,
      createdById: head.createdById,
      allowedEditors: head.allowedEditors,
      deadline: Option.fromNullishOr(head.deadline),
      nowUnixSec: req.timestamp,
    });
    if (Option.isSome(denial)) {
      return { _tag: "Rejected" as const, code: denial.value.code, message: denial.value.message };
    }

    const outcome = yield* GistCore.commitDraft(liveHistoryRaw, draftRaw, {
      authorId: req.authorId,
      authorName: req.authorName,
      timestamp: req.timestamp,
      expectedDraftHash: req.expectedDraftHash,
    });

    return yield* Match.value(outcome).pipe(
      Match.tagsExhaustive({
        StaleConflict: ({ conflict }) =>
          Effect.succeed<LockResponse>({ _tag: "StaleConflict", conflict }),
        Committed: ({ card, historyBytes }) =>
          Effect.gen(function* () {
            const compressed = yield* Gzip.compress(historyBytes);
            const payloadJson = yield* GistPayloads.encodePublicCardPatchJson(card);
            yield* DiscordClient.patchMessageMultipart({
              apiBase: env.DISCORD_API_BASE,
              botToken: env.DISCORD_BOT_TOKEN,
              channelId: req.channelId,
              messageId: req.originMsgId,
              payloadJson,
              files: [DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed)],
              fetcher,
            });
            return { _tag: "Committed" as const, card };
          }),
      }),
    );
  }).pipe(
    Effect.catch((err) =>
      Effect.succeed<LockResponse>({
        _tag: "Rejected",
        code: "COMMIT_FAILED",
        message: String(err),
      }),
    ),
  );

const executeSettingsLocked = (
  env: WorkerEnv,
  req: LockSettingsRequest,
  fetcher?: typeof fetch,
): Effect.Effect<LockResponse> =>
  Effect.gen(function* () {
    const liveMessage = yield* DiscordClient.getMessage({
      apiBase: env.DISCORD_API_BASE,
      botToken: env.DISCORD_BOT_TOKEN,
      channelId: req.channelId,
      messageId: req.originMsgId,
      fetcher,
    });

    const historyAttOpt = DiscordClient.extractFileAttachment(
      liveMessage,
      GistConstants.HISTORY_FILENAME,
    );
    if (Option.isNone(historyAttOpt)) {
      return {
        _tag: "Rejected" as const,
        code: "HISTORY_MISSING",
        message: "Could not locate history.gistcord on the live gist message.",
      };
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
      return {
        _tag: "Rejected" as const,
        code: "FORBIDDEN",
        message: "Only the gist creator or a moderator can update settings.",
      };
    }

    const nextDeadline = Option.fromNullishOr(req.deadlineChoice).pipe(
      Option.match({
        onNone: () => Option.fromNullishOr(head.deadline),
        onSome: (choice) =>
          choice === "unlimited"
            ? Option.none<number>()
            : Option.fromUndefinedOr(
                (GistConstants.DEADLINE_DURATIONS_SEC as Record<string, number>)[choice],
              ).pipe(
                Option.map((delta) => req.timestamp + delta),
                Option.orElse(() => Option.fromNullishOr(head.deadline)),
              ),
      }),
    );

    const updated = yield* GistCore.updateSettings(liveHistoryRaw, {
      title: req.title,
      ext: Option.fromNullishOr(req.ext),
      deadline: nextDeadline,
      allowedEditors: req.allowedEditors,
    });

    const compressed = yield* Gzip.compress(updated.historyBytes);
    const payloadJson = yield* GistPayloads.encodePublicCardPatchJson(updated.card);

    yield* DiscordClient.patchMessageMultipart({
      apiBase: env.DISCORD_API_BASE,
      botToken: env.DISCORD_BOT_TOKEN,
      channelId: req.channelId,
      messageId: req.originMsgId,
      payloadJson,
      files: [DiscordClient.makeUploadFile(GistConstants.HISTORY_FILENAME, compressed)],
      fetcher,
    });

    return { _tag: "SettingsUpdated" as const, card: updated.card };
  }).pipe(
    Effect.catch((err) =>
      Effect.succeed<LockResponse>({
        _tag: "Rejected",
        code: "SETTINGS_FAILED",
        message: String(err),
      }),
    ),
  );

export class GistLockDO {
  private readonly env: WorkerEnv;
  private readonly fetcher?: typeof fetch;
  private queue: Promise<void> = Promise.resolve();

  constructor(_state: DurableObjectState, env: WorkerEnv, fetcher?: typeof fetch) {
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
            Effect.flatMap((req) => executeCommitLocked(this.env, req, this.fetcher)),
            Effect.catch((err) =>
              Effect.succeed<LockResponse>({
                _tag: "Rejected",
                code: "INVALID_REQUEST",
                message: String(err),
              }),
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
            Effect.flatMap((req) => executeSettingsLocked(this.env, req, this.fetcher)),
            Effect.catch((err) =>
              Effect.succeed<LockResponse>({
                _tag: "Rejected",
                code: "INVALID_REQUEST",
                message: String(err),
              }),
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
  payload: unknown,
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
      Effect.mapError((cause) => new GistLockError({ reason: "Invalid DO response schema", cause })),
    );
  });

export const GistLock = {
  commit: (
    env: WorkerEnv,
    req: LockCommitRequest,
  ): Effect.Effect<LockResponse, GistLockError> =>
    sendLockRequest(env, req.originMsgId, GistConstants.DO_COMMIT_PATH, req),
  updateSettings: (
    env: WorkerEnv,
    req: LockSettingsRequest,
  ): Effect.Effect<LockResponse, GistLockError> =>
    sendLockRequest(env, req.originMsgId, GistConstants.DO_SETTINGS_PATH, req),
} as const;
