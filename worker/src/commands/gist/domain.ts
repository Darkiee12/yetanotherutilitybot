import { Array as Arr, Data, Effect, Match, Option, Record as Rec, Schema } from "effect";
import type { GuildMember } from "effecord/model/guild";
import type { ResolvedData } from "effecord/model/interaction";
import type { PermissionFlag, PermissionFlags } from "effecord/model/permission";
import type { User } from "effecord/model/user";
import { GistConstants } from "./constants";

export const CommitHash = Schema.String.pipe(Schema.brand("CommitHash"));

export type CommitHash = typeof CommitHash.Type;

export const DraftHash = Schema.String.pipe(Schema.brand("DraftHash"));

export type DraftHash = typeof DraftHash.Type;

export const PositiveVersion = Schema.Int.pipe(Schema.brand("PositiveVersion"));

export type PositiveVersion = typeof PositiveVersion.Type;

export const DeadlineChoice = Schema.Literals(["unlimited", "1h", "24h", "7d", "30d"]);

export type DeadlineChoice = typeof DeadlineChoice.Type;

export const ForkDepth = Schema.Literals(["full", "shallow"]);

export type ForkDepth = typeof ForkDepth.Type;

export const ToolAction = Schema.Literals([
  "adv",
  "blm",
  "meta",
  "raw",
  "fork_full",
  "fork_shallow",
]);

export type ToolAction = typeof ToolAction.Type;

export const LogCommitOp = Schema.Literals(["snap", "dprev", "dhead", "rev", "frk"]);

export type LogCommitOp = typeof LogCommitOp.Type;

export const PrincipalKind = Schema.Literals(["user", "role"]);

export type PrincipalKind = typeof PrincipalKind.Type;

export const PrincipalSchema = Schema.Struct({
  kind: PrincipalKind,
  id: Schema.String,
});

export type Principal = typeof PrincipalSchema.Type;

export const InitDraftStateSchema = Schema.Struct({
  title: Schema.String,
  ext: Schema.NullOr(Schema.String),
  content: Schema.String,
  commitMessage: Schema.NullOr(Schema.String),
  deadlineChoice: Schema.NullOr(Schema.String),
  allowedEditors: Schema.Array(PrincipalSchema),
  editable: Schema.Boolean,
  spoiler: Schema.Boolean,
});

export type InitDraftState = typeof InitDraftStateSchema.Type;

export class PermissionDeniedError extends Data.TaggedError("PermissionDeniedError")<{
  readonly reason: string;
}> {}

export class DeadlineExpiredError extends Data.TaggedError("DeadlineExpiredError")<{
  readonly deadline: number;
}> {}

export class AuthorizedEditor extends Data.TaggedClass("AuthorizedEditor")<{
  readonly userId: string;
  readonly username: string;
}> {}

export class AuthorizedAdmin extends Data.TaggedClass("AuthorizedAdmin")<{
  readonly userId: string;
  readonly username: string;
}> {}

const decodeDeadlineChoice = Schema.decodeUnknownOption(DeadlineChoice);

const resolveDeadlineUnix = (
  choiceRaw: Option.Option<string>,
  nowUnixSec: number,
  currentDeadline: Option.Option<number>,
): Option.Option<number> =>
  Option.flatMap(choiceRaw, (raw) => decodeDeadlineChoice(raw)).pipe(
    Option.match({
      onNone: () => currentDeadline,
      onSome: (choice) =>
        Match.value(choice).pipe(
          Match.when("unlimited", () => Option.none<number>()),
          Match.orElse((bounded) =>
            Option.some(nowUnixSec + GistConstants.DEADLINE_DURATIONS_SEC[bounded]),
          ),
        ),
    }),
  );

const hasPermission = (permsOpt: Option.Option<PermissionFlags>, flag: PermissionFlag): boolean =>
  Option.exists(permsOpt, (p) => p.has("Administrator") || p.has(flag));

const isModerator = (memberOpt: Option.Option<GuildMember>): boolean => {
  const memberPerms = Option.flatMap(memberOpt, (m) => Option.fromUndefinedOr(m.permissions));

  return hasPermission(memberPerms, "ManageMessages");
};

const checkBotChannelPermissions = (
  appPermissions: PermissionFlags | undefined,
): Effect.Effect<void, PermissionDeniedError> => {
  const permsOpt = Option.fromUndefinedOr(appPermissions);

  if (!hasPermission(permsOpt, "ViewChannel") || !hasPermission(permsOpt, "ReadMessageHistory")) {
    return Effect.fail(
      new PermissionDeniedError({
        reason:
          "Bot requires both VIEW_CHANNEL and READ_MESSAGE_HISTORY permissions in this channel.",
      }),
    );
  }

  return Effect.void;
};

const extractMemberRoleIds = (memberOpt: Option.Option<GuildMember>): ReadonlyArray<string> =>
  Option.match(memberOpt, {
    onNone: () => [],
    onSome: (member) => Arr.map(member.roles, (roleId) => String(roleId)),
  });

const authorizeEditor = (params: {
  readonly user: User;
  readonly member: Option.Option<GuildMember>;
  readonly createdById: string;
  readonly allowedEditors: ReadonlyArray<Principal>;
  readonly deadline: Option.Option<number>;
  readonly nowUnixSec: number;
}): Effect.Effect<AuthorizedEditor, PermissionDeniedError | DeadlineExpiredError> => {
  const userId = String(params.user.id);
  const isAdmin = userId === params.createdById || isModerator(params.member);

  if (Option.isSome(params.deadline) && params.nowUnixSec > params.deadline.value && !isAdmin) {
    return Effect.fail(new DeadlineExpiredError({ deadline: params.deadline.value }));
  }

  if (params.allowedEditors.length === 0 || isAdmin) {
    return Effect.succeed(
      new AuthorizedEditor({
        userId,
        username: params.user.username,
      }),
    );
  }

  const roleIds = extractMemberRoleIds(params.member);

  const allowed = Arr.some(params.allowedEditors, (entry) =>
    Match.value(entry.kind).pipe(
      Match.when("user", () => entry.id === userId),
      Match.when("role", () => Arr.contains(roleIds, entry.id)),
      Match.exhaustive,
    ),
  );

  if (!allowed) {
    return Effect.fail(
      new PermissionDeniedError({
        reason: "You are not listed as an allowed editor for this gist.",
      }),
    );
  }

  return Effect.succeed(
    new AuthorizedEditor({
      userId,
      username: params.user.username,
    }),
  );
};

const authorizeAdmin = (params: {
  readonly user: User;
  readonly member: Option.Option<GuildMember>;
  readonly createdById: string;
}): Effect.Effect<AuthorizedAdmin, PermissionDeniedError> => {
  const userId = String(params.user.id);
  const allowed = userId === params.createdById || isModerator(params.member);

  if (!allowed) {
    return Effect.fail(
      new PermissionDeniedError({
        reason: "Only the gist creator or a moderator with Manage Messages can change settings.",
      }),
    );
  }

  return Effect.succeed(
    new AuthorizedAdmin({
      userId,
      username: params.user.username,
    }),
  );
};

const resolveMentionables = (
  selectedIds: ReadonlyArray<bigint>,
  resolvedOpt: Option.Option<ResolvedData>,
): ReadonlyArray<Principal> => {
  const roles = Option.flatMap(resolvedOpt, (r) => Option.fromUndefinedOr(r.roles));

  return Arr.map(selectedIds, (rawId): Principal => {
    const id = String(rawId);
    const kind: PrincipalKind = Option.exists(roles, (map) => Rec.has(map, id)) ? "role" : "user";

    return { kind, id };
  });
};

export const GistAuth = {
  isModerator,
  checkBotChannelPermissions,
  authorizeEditor,
  authorizeAdmin,
  resolveMentionables,
  resolveDeadlineUnix,
} as const;
