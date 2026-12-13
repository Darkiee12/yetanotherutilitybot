import { Array as Arr, Data, Match, Option, Record as Rec, Schema } from "effect";
import type { ResolvedData } from "effecord/model/interaction";
import type { PermissionFlag, PermissionFlags } from "effecord/model/permission";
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

export const hasPermission = (
  permsOpt: Option.Option<PermissionFlags>,
  flag: PermissionFlag,
): boolean => Option.exists(permsOpt, (perms) => perms.has("Administrator") || perms.has(flag));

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
  resolveMentionables,
  resolveDeadlineUnix,
} as const;
