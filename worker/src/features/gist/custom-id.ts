import { CustomId as ConducordCustomId, encodeCustomId } from "conducord";
import type { ButtonCustomId, ModalCustomId, SelectCustomId } from "conducord";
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

const encodeButton = (routeKey: string, params: ReadonlyArray<string> = []): ButtonCustomId =>
  ConducordCustomId.unsafeButton(encodeSync(routeKey, params));

const encodeStringSelect = (
  routeKey: string,
  params: ReadonlyArray<string> = [],
): SelectCustomId<"string"> =>
  ConducordCustomId.unsafeSelect<"string">(encodeSync(routeKey, params));

const encodeModal = (routeKey: string, params: ReadonlyArray<string> = []): ModalCustomId =>
  ConducordCustomId.unsafeModal(encodeSync(routeKey, params));

export const CustomId = {
  encodeNew: (): ModalCustomId => encodeModal(GistActionIds.NewModal),
  encodeInitEditButton: (): ButtonCustomId => encodeButton(GistActionIds.InitEditButton),
  encodeInitEditModal: (): ModalCustomId => encodeModal(GistActionIds.InitEditModal),
  encodeInitSettingButton: (): ButtonCustomId => encodeButton(GistActionIds.InitSettingButton),
  encodeInitSettingModal: (): ModalCustomId => encodeModal(GistActionIds.InitSettingModal),
  encodeInitDiffButton: (): ButtonCustomId => encodeButton(GistActionIds.InitDiffButton),
  encodeInitCommitButton: (): ButtonCustomId => encodeButton(GistActionIds.InitCommitButton),
  encodeRevealButton: (): ButtonCustomId => encodeButton(GistActionIds.RevealButton),
  encodeRepostButton: (): ButtonCustomId => encodeButton(GistActionIds.RepostButton),
  encodeUpdateButton: (): ButtonCustomId => encodeButton(GistActionIds.UpdateButton),
  encodeUpdateModal: (originMsgId: string, baseHash: string): ModalCustomId =>
    encodeModal(GistActionIds.UpdateModal, [originMsgId, baseHash]),
  encodeEditAgainModal: (originMsgId: string, baseHash: string): ModalCustomId =>
    encodeModal(GistActionIds.EditAgainModal, [originMsgId, baseHash]),
  encodeEditAgain: (originMsgId: string, baseHash: string, draftHash: string): ButtonCustomId =>
    encodeButton(GistActionIds.EditAgain, [originMsgId, baseHash, draftHash]),
  encodeDiff: (originMsgId: string, baseHash: string, draftHash: string): ButtonCustomId =>
    encodeButton(GistActionIds.Diff, [originMsgId, baseHash, draftHash]),
  encodeCommit: (originMsgId: string, baseHash: string, draftHash: string): ButtonCustomId =>
    encodeButton(GistActionIds.Commit, [originMsgId, baseHash, draftHash]),
  encodeLogPage: (page: number, originMsgId?: string): ButtonCustomId =>
    Option.match(Option.fromUndefinedOr(originMsgId), {
      onNone: () => encodeButton(GistActionIds.LogOpen, [String(page)]),
      onSome: (id) => encodeButton(GistActionIds.LogPage, [id, String(page)]),
    }),
  encodeLogSelect: (): SelectCustomId<"string"> => encodeStringSelect(GistActionIds.LogSelect),
  encodeLogAction: (originMsgId: string, version: number, op: LogCommitOp): ButtonCustomId =>
    encodeButton(GistActionIds.LogAction, [originMsgId, String(version), op]),
  encodeToolSelect: (): SelectCustomId<"string"> => encodeStringSelect(GistActionIds.ToolSelect),
  encodeSettingButton: (): ButtonCustomId => encodeButton(GistActionIds.SettingButton),
  encodeSettingModal: (originMsgId: string): ModalCustomId =>
    encodeModal(GistActionIds.SettingModal, [originMsgId]),
} as const;
