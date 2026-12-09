import { encodeCustomId } from "conducord";
import { Effect, Option, Schema } from "effect";
import { CommitHash, DraftHash, LogCommitOp, PositiveVersion } from "./domain";

export const GistActionIds = {
  NewModal: "gist_new",
  InitEditButton: "gist_ined",
  InitEditModal: "gist_inedm",
  InitSettingButton: "gist_inset",
  InitSettingModal: "gist_insetm",
  InitDiffButton: "gist_indif",
  InitCommitButton: "gist_incmt",
  RevealButton: "gist_revl",
  RepostButton: "gist_rpst",
  UpdateButton: "gist_upd",
  UpdateModal: "gist_updm",
  EditAgainModal: "gist_edrm",
  EditAgain: "gist_edr",
  Diff: "gist_dif",
  Commit: "gist_cmt",
  LogOpen: "gist_log",
  LogPage: "gist_logp",
  LogSelect: "gist_logsel",
  LogAction: "gist_logact",
  ToolSelect: "gist_tool",
  SettingButton: "gist_set",
  SettingModal: "gist_setm",
} as const;

const SnowflakeCodec = Schema.String.check(Schema.isPattern(/^\d{1,20}$/u));

const Hex7String = Schema.String.check(Schema.isPattern(/^[0-9a-f]{7}$/u));

const CommitHashCodec = Hex7String.pipe(Schema.decodeTo(CommitHash));

const DraftHashCodec = Hex7String.pipe(Schema.decodeTo(DraftHash));

const NonNegativeIntCodec = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
);

const PositiveVersionCodec = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
).pipe(Schema.decodeTo(PositiveVersion));

export const GistActionCodecs = {
  Snowflake: SnowflakeCodec,
  CommitHash: CommitHashCodec,
  DraftHash: DraftHashCodec,
  NonNegativeInt: NonNegativeIntCodec,
  PositiveVersion: PositiveVersionCodec,
  LogCommitOp,
} as const;

const encodeSync = (routeKey: string, params: ReadonlyArray<string> = []): string =>
  Effect.runSync(encodeCustomId(routeKey, params));

export const CustomId = {
  encodeNew: (): string => encodeSync(GistActionIds.NewModal),
  encodeInitEditButton: (): string => encodeSync(GistActionIds.InitEditButton),
  encodeInitEditModal: (): string => encodeSync(GistActionIds.InitEditModal),
  encodeInitSettingButton: (): string => encodeSync(GistActionIds.InitSettingButton),
  encodeInitSettingModal: (): string => encodeSync(GistActionIds.InitSettingModal),
  encodeInitDiffButton: (): string => encodeSync(GistActionIds.InitDiffButton),
  encodeInitCommitButton: (): string => encodeSync(GistActionIds.InitCommitButton),
  encodeRevealButton: (): string => encodeSync(GistActionIds.RevealButton),
  encodeRepostButton: (): string => encodeSync(GistActionIds.RepostButton),
  encodeUpdateButton: (): string => encodeSync(GistActionIds.UpdateButton),
  encodeUpdateModal: (originMsgId: string, baseHash: string): string =>
    encodeSync(GistActionIds.UpdateModal, [originMsgId, baseHash]),
  encodeEditAgainModal: (originMsgId: string, baseHash: string): string =>
    encodeSync(GistActionIds.EditAgainModal, [originMsgId, baseHash]),
  encodeEditAgain: (originMsgId: string, baseHash: string, draftHash: string): string =>
    encodeSync(GistActionIds.EditAgain, [originMsgId, baseHash, draftHash]),
  encodeDiff: (originMsgId: string, baseHash: string, draftHash: string): string =>
    encodeSync(GistActionIds.Diff, [originMsgId, baseHash, draftHash]),
  encodeCommit: (originMsgId: string, baseHash: string, draftHash: string): string =>
    encodeSync(GistActionIds.Commit, [originMsgId, baseHash, draftHash]),
  encodeLogPage: (page: number, originMsgId?: string): string =>
    Option.match(Option.fromUndefinedOr(originMsgId), {
      onNone: () => encodeSync(GistActionIds.LogOpen, [String(page)]),
      onSome: (id) => encodeSync(GistActionIds.LogPage, [id, String(page)]),
    }),
  encodeLogSelect: (): string => encodeSync(GistActionIds.LogSelect),
  encodeLogAction: (originMsgId: string, version: number, op: LogCommitOp): string =>
    encodeSync(GistActionIds.LogAction, [originMsgId, String(version), op]),
  encodeToolSelect: (): string => encodeSync(GistActionIds.ToolSelect),
  encodeSettingButton: (): string => encodeSync(GistActionIds.SettingButton),
  encodeSettingModal: (originMsgId: string): string =>
    encodeSync(GistActionIds.SettingModal, [originMsgId]),
} as const;
