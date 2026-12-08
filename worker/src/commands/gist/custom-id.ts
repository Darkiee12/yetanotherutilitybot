import { Data, Match, Option, Schema } from "effect";
import { GistConstants } from "./constants";
import { CommitHash, DraftHash, LogCommitOp, PositiveVersion } from "./domain";

export class InvalidCustomIdError extends Data.TaggedError("InvalidCustomIdError")<{
  readonly raw: string;
}> {}

export const ParsedCustomIdSchema = Schema.Union([
  Schema.TaggedStruct("NewModal", {}),
  Schema.TaggedStruct("InitEditButton", {}),
  Schema.TaggedStruct("InitEditModal", {}),
  Schema.TaggedStruct("InitSettingButton", {}),
  Schema.TaggedStruct("InitSettingModal", {}),
  Schema.TaggedStruct("InitDiffButton", {}),
  Schema.TaggedStruct("InitCommitButton", {}),
  Schema.TaggedStruct("RevealButton", {}),
  Schema.TaggedStruct("RepostButton", {}),
  Schema.TaggedStruct("UpdateButton", {}),
  Schema.TaggedStruct("UpdateModal", {
    originMsgId: Schema.String,
    baseHash: CommitHash,
  }),
  Schema.TaggedStruct("EditAgainModal", {
    originMsgId: Schema.String,
    baseHash: CommitHash,
  }),
  Schema.TaggedStruct("EditAgain", {
    originMsgId: Schema.String,
    baseHash: CommitHash,
    draftHash: DraftHash,
  }),
  Schema.TaggedStruct("Diff", {
    originMsgId: Schema.String,
    baseHash: CommitHash,
    draftHash: DraftHash,
  }),
  Schema.TaggedStruct("Commit", {
    originMsgId: Schema.String,
    baseHash: CommitHash,
    draftHash: DraftHash,
  }),
  Schema.TaggedStruct("LogPage", {
    page: Schema.Int,
    originMsgId: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("LogSelect", {}),
  Schema.TaggedStruct("LogAction", {
    originMsgId: Schema.String,
    version: PositiveVersion,
    op: LogCommitOp,
  }),
  Schema.TaggedStruct("ToolSelect", {}),
  Schema.TaggedStruct("SettingButton", {}),
  Schema.TaggedStruct("SettingModal", {
    originMsgId: Schema.String,
  }),
]);

export type ParsedCustomId = typeof ParsedCustomIdSchema.Type;

export const ParsedCustomId = Data.taggedEnum<ParsedCustomId>();

const decodeCommitHash = Schema.decodeUnknownOption(CommitHash);
const decodeDraftHash = Schema.decodeUnknownOption(DraftHash);
const decodeLogOp = Schema.decodeUnknownOption(LogCommitOp);
const decodeVersion = Schema.decodeUnknownOption(PositiveVersion);

const isSnowflake = (value: string): boolean => /^\d{1,20}$/u.test(value);
const isHex7 = (value: string): boolean => /^[0-9a-f]{7}$/u.test(value);

const parseNonNegativeInt = (value: string): Option.Option<number> => {
  if (!/^\d+$/u.test(value)) {
    return Option.none();
  }

  const parsed = Number.parseInt(value, 10);

  return Number.isSafeInteger(parsed) && parsed >= 0 ? Option.some(parsed) : Option.none();
};

const parsePositiveVersion = (value: string): Option.Option<PositiveVersion> =>
  parseNonNegativeInt(value).pipe(
    Option.filter((n) => n >= 1),
    Option.flatMap((n) => decodeVersion(n)),
  );

const parseHash7 = (value: string): Option.Option<CommitHash> =>
  isHex7(value) ? decodeCommitHash(value) : Option.none();

const parseDraftHash7 = (value: string): Option.Option<DraftHash> =>
  isHex7(value) ? decodeDraftHash(value) : Option.none();

const parse = (raw: string): Option.Option<ParsedCustomId> => {
  if (
    !raw.startsWith(GistConstants.CUSTOM_ID_PREFIX) ||
    raw.length > GistConstants.MAX_CUSTOM_ID_LEN
  ) {
    return Option.none();
  }

  const parts = raw.slice(GistConstants.CUSTOM_ID_PREFIX.length).split(":");
  const head = Option.fromUndefinedOr(parts[0]);

  if (Option.isNone(head)) {
    return Option.none();
  }

  switch (head.value) {
    case "new":
      return parts.length === 1 ? Option.some(ParsedCustomId.NewModal()) : Option.none();
    case "ined":
      return parts.length === 1 ? Option.some(ParsedCustomId.InitEditButton()) : Option.none();
    case "inedm":
      return parts.length === 1 ? Option.some(ParsedCustomId.InitEditModal()) : Option.none();
    case "inset":
      return parts.length === 1 ? Option.some(ParsedCustomId.InitSettingButton()) : Option.none();
    case "insetm":
      return parts.length === 1 ? Option.some(ParsedCustomId.InitSettingModal()) : Option.none();
    case "indif":
      return parts.length === 1 ? Option.some(ParsedCustomId.InitDiffButton()) : Option.none();
    case "incmt":
      return parts.length === 1 ? Option.some(ParsedCustomId.InitCommitButton()) : Option.none();
    case "revl":
      return parts.length === 1 ? Option.some(ParsedCustomId.RevealButton()) : Option.none();
    case "rpst":
      return parts.length === 1 ? Option.some(ParsedCustomId.RepostButton()) : Option.none();
    case "upd": {
      if (parts.length === 1) {
        return Option.some(ParsedCustomId.UpdateButton());
      }

      if (parts.length === 3) {
        return Option.all({
          originMsgId: Option.fromUndefinedOr(parts[1]).pipe(Option.filter(isSnowflake)),
          baseHash: Option.fromUndefinedOr(parts[2]).pipe(Option.flatMap(parseHash7)),
        }).pipe(Option.map((fields) => ParsedCustomId.UpdateModal(fields)));
      }

      return Option.none();
    }

    case "edrm":
      return parts.length === 3
        ? Option.all({
            originMsgId: Option.fromUndefinedOr(parts[1]).pipe(Option.filter(isSnowflake)),
            baseHash: Option.fromUndefinedOr(parts[2]).pipe(Option.flatMap(parseHash7)),
          }).pipe(Option.map((fields) => ParsedCustomId.EditAgainModal(fields)))
        : Option.none();

    case "edr":
    case "dif":
    case "cmt": {
      if (parts.length !== 4) {
        return Option.none();
      }

      const action = head.value;

      return Option.all({
        originMsgId: Option.fromUndefinedOr(parts[1]).pipe(Option.filter(isSnowflake)),
        baseHash: Option.fromUndefinedOr(parts[2]).pipe(Option.flatMap(parseHash7)),
        draftHash: Option.fromUndefinedOr(parts[3]).pipe(Option.flatMap(parseDraftHash7)),
      }).pipe(
        Option.map((fields): ParsedCustomId =>
          Match.value(action).pipe(
            Match.when("edr", () => ParsedCustomId.EditAgain(fields)),
            Match.when("dif", () => ParsedCustomId.Diff(fields)),
            Match.when("cmt", () => ParsedCustomId.Commit(fields)),
            Match.exhaustive,
          ),
        ),
      );
    }

    case "log":
      if (parts.length === 2) {
        return Option.fromUndefinedOr(parts[1]).pipe(
          Option.flatMap(parseNonNegativeInt),
          Option.map((page) => ParsedCustomId.LogPage({ page, originMsgId: null })),
        );
      }

      if (parts.length === 3) {
        return Option.all({
          originMsgId: Option.fromUndefinedOr(parts[1]).pipe(Option.filter(isSnowflake)),
          page: Option.fromUndefinedOr(parts[2]).pipe(Option.flatMap(parseNonNegativeInt)),
        }).pipe(Option.map((fields) => ParsedCustomId.LogPage(fields)));
      }

      return Option.none();
    case "logsel":
      return parts.length === 1 ? Option.some(ParsedCustomId.LogSelect()) : Option.none();
    case "logact":
      return parts.length === 4
        ? Option.all({
            originMsgId: Option.fromUndefinedOr(parts[1]).pipe(Option.filter(isSnowflake)),
            version: Option.fromUndefinedOr(parts[2]).pipe(Option.flatMap(parsePositiveVersion)),
            op: Option.fromUndefinedOr(parts[3]).pipe(Option.flatMap((v) => decodeLogOp(v))),
          }).pipe(Option.map((fields) => ParsedCustomId.LogAction(fields)))
        : Option.none();
    case "tool":
      return parts.length === 1 ? Option.some(ParsedCustomId.ToolSelect()) : Option.none();
    case "set":
      if (parts.length === 1) {
        return Option.some(ParsedCustomId.SettingButton());
      }

      if (parts.length === 2) {
        return Option.fromUndefinedOr(parts[1]).pipe(
          Option.filter(isSnowflake),
          Option.map((originMsgId) => ParsedCustomId.SettingModal({ originMsgId })),
        );
      }

      return Option.none();
    default:
      return Option.none();
  }
};

export const CustomId = {
  parse,
  encodeNew: (): string => `${GistConstants.CUSTOM_ID_PREFIX}new`,
  encodeInitEditButton: (): string => `${GistConstants.CUSTOM_ID_PREFIX}ined`,
  encodeInitEditModal: (): string => `${GistConstants.CUSTOM_ID_PREFIX}inedm`,
  encodeInitSettingButton: (): string => `${GistConstants.CUSTOM_ID_PREFIX}inset`,
  encodeInitSettingModal: (): string => `${GistConstants.CUSTOM_ID_PREFIX}insetm`,
  encodeInitDiffButton: (): string => `${GistConstants.CUSTOM_ID_PREFIX}indif`,
  encodeInitCommitButton: (): string => `${GistConstants.CUSTOM_ID_PREFIX}incmt`,
  encodeRevealButton: (): string => `${GistConstants.CUSTOM_ID_PREFIX}revl`,
  encodeRepostButton: (): string => `${GistConstants.CUSTOM_ID_PREFIX}rpst`,
  encodeUpdateButton: (): string => `${GistConstants.CUSTOM_ID_PREFIX}upd`,
  encodeUpdateModal: (originMsgId: string, baseHash: string): string =>
    `${GistConstants.CUSTOM_ID_PREFIX}upd:${originMsgId}:${baseHash}`,
  encodeEditAgainModal: (originMsgId: string, baseHash: string): string =>
    `${GistConstants.CUSTOM_ID_PREFIX}edrm:${originMsgId}:${baseHash}`,
  encodeEditAgain: (originMsgId: string, baseHash: string, draftHash: string): string =>
    `${GistConstants.CUSTOM_ID_PREFIX}edr:${originMsgId}:${baseHash}:${draftHash}`,
  encodeDiff: (originMsgId: string, baseHash: string, draftHash: string): string =>
    `${GistConstants.CUSTOM_ID_PREFIX}dif:${originMsgId}:${baseHash}:${draftHash}`,
  encodeCommit: (originMsgId: string, baseHash: string, draftHash: string): string =>
    `${GistConstants.CUSTOM_ID_PREFIX}cmt:${originMsgId}:${baseHash}:${draftHash}`,
  encodeLogPage: (page: number, originMsgId?: string): string =>
    Option.match(Option.fromUndefinedOr(originMsgId), {
      onNone: () => `${GistConstants.CUSTOM_ID_PREFIX}log:${page}`,
      onSome: (id) => `${GistConstants.CUSTOM_ID_PREFIX}log:${id}:${page}`,
    }),
  encodeLogSelect: (): string => `${GistConstants.CUSTOM_ID_PREFIX}logsel`,
  encodeLogAction: (originMsgId: string, version: number, op: LogCommitOp): string =>
    `${GistConstants.CUSTOM_ID_PREFIX}logact:${originMsgId}:${version}:${op}`,
  encodeToolSelect: (): string => `${GistConstants.CUSTOM_ID_PREFIX}tool`,
  encodeSettingButton: (): string => `${GistConstants.CUSTOM_ID_PREFIX}set`,
  encodeSettingModal: (originMsgId: string): string =>
    `${GistConstants.CUSTOM_ID_PREFIX}set:${originMsgId}`,
} as const;
