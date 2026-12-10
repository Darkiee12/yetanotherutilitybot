import { Schema } from "effect";
import { CommitHash, DraftHash, LogCommitOp, PositiveVersion } from "./domain";

export const GistActionIds = {
  RevealButton: "gist_revl",
  RepostButton: "gist_rpst",
  UpdateButton: "gist_upd",
  LogOpen: "gist_log",
  ToolSelect: "gist_tool",
  SettingButton: "gist_set",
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
