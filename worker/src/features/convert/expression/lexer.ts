import { Data, HashMap, Option, RegExp as EffectRegExp, String as Str } from "effect";
import { ConvertConstants } from "@/features/convert/constants";
import { ExprToken, ExpressionError } from "./ast";

export type LexOutcome = Data.TaggedEnum<{
  readonly Ok: {
    readonly tokens: ReadonlyArray<ExprToken>;
  };
  readonly Err: {
    readonly error: ExpressionError;
  };
}>;

export const LexOutcome = Data.taggedEnum<LexOutcome>();

const CURRENCY_PREFIX_MAP = HashMap.fromIterable<string, string>([
  ["$", "USD"],
  ["€", "EUR"],
  ["£", "GBP"],
  ["¥", "JPY"],
  ["₫", "VND"],
  ["₩", "KRW"],
  ["₹", "INR"],
  ["฿", "THB"],
  ["₱", "PHP"],
  ["₺", "TRY"],
  ["₽", "RUB"],
  ["₴", "UAH"],
  ["₪", "ILS"],
] as const);

const THOUSANDS_NUMBER_RE = EffectRegExp.RegExp(
  "^\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?$",
  "u",
);

const DECIMAL_COMMA_RE = EffectRegExp.RegExp("^\\d+,\\d{1,2}$", "u");

const STANDARD_NUMBER_RE = EffectRegExp.RegExp(
  "^(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?$",
  "u",
);

const NUMBER_SCAN_RE = EffectRegExp.RegExp(
  "^(?:\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+,\\d{1,2}|\\d+(?:_\\d+)*(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?",
  "u",
);

const WORD_SCAN_RE = EffectRegExp.RegExp("^[°µa-zA-Z][a-zA-Z0-9_/%°µ²³]*", "u");

const parseLexedNumber = (raw: string): Option.Option<number> => {
  const withoutUnderscore = raw.replaceAll("_", "");
  let normalized = withoutUnderscore;

  if (Option.isSome(Str.match(THOUSANDS_NUMBER_RE)(withoutUnderscore))) {
    normalized = withoutUnderscore.replaceAll(",", "");
  } else if (Option.isSome(Str.match(DECIMAL_COMMA_RE)(withoutUnderscore))) {
    normalized = withoutUnderscore.replace(",", ".");
  } else if (Option.isNone(Str.match(STANDARD_NUMBER_RE)(withoutUnderscore))) {
    return Option.none();
  }

  const parsed = Number(normalized);

  return Number.isFinite(parsed) ? Option.some(parsed) : Option.none();
};

const normalizeQuotes = (raw: string): string =>
  raw
    .replaceAll("′", "'")
    .replaceAll("’", "'")
    .replaceAll("″", '"')
    .replaceAll("“", '"')
    .replaceAll("”", '"');

const lex = (rawInput: string): LexOutcome => {
  const trimmed = Str.trim(normalizeQuotes(rawInput));

  if (trimmed.length === 0) {
    return LexOutcome.Err({ error: ExpressionError.EmptyInput() });
  }

  if (trimmed.length > ConvertConstants.EXPRESSION_MAX_INPUT_LENGTH) {
    return LexOutcome.Err({
      error: ExpressionError.InputTooLong({
        length: trimmed.length,
        maxLength: ConvertConstants.EXPRESSION_MAX_INPUT_LENGTH,
      }),
    });
  }

  const tokens: Array<ExprToken> = [];
  let cursor = 0;

  while (cursor < trimmed.length) {
    const ch = trimmed.charAt(cursor);

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      cursor += 1;
      continue;
    }

    if (tokens.length >= ConvertConstants.EXPRESSION_MAX_TOKENS) {
      return LexOutcome.Err({
        error: ExpressionError.TooManyTokens({
          count: tokens.length + 1,
          maxTokens: ConvertConstants.EXPRESSION_MAX_TOKENS,
        }),
      });
    }

    const rest = trimmed.slice(cursor);

    if (rest.startsWith("->") || rest.startsWith("=>")) {
      tokens.push(ExprToken.Arrow());
      cursor += 2;
      continue;
    }

    if (ch === "→") {
      tokens.push(ExprToken.Arrow());
      cursor += 1;
      continue;
    }

    if (ch === "'") {
      tokens.push(ExprToken.Prime());
      cursor += 1;
      continue;
    }

    if (ch === '"') {
      tokens.push(ExprToken.DoublePrime());
      cursor += 1;
      continue;
    }

    if (ch === "+") {
      tokens.push(ExprToken.Sign({ sign: 1 }));
      cursor += 1;
      continue;
    }

    if (ch === "-" || ch === "−") {
      tokens.push(ExprToken.Sign({ sign: -1 }));
      cursor += 1;
      continue;
    }

    const currencyOpt = HashMap.get(CURRENCY_PREFIX_MAP, ch);

    if (Option.isSome(currencyOpt)) {
      tokens.push(ExprToken.CurrencySymbol({ symbol: ch, code: currencyOpt.value }));
      cursor += 1;
      continue;
    }

    const numMatch = Str.match(NUMBER_SCAN_RE)(rest);

    if (Option.isSome(numMatch)) {
      const matched = numMatch.value[0];
      const parsed = parseLexedNumber(matched);

      if (Option.isNone(parsed)) {
        return LexOutcome.Err({
          error: ExpressionError.InvalidSyntax({
            raw: trimmed,
            detail: `Invalid number \`${matched}\`.`,
          }),
        });
      }

      tokens.push(ExprToken.Number({ value: parsed.value, raw: matched }));
      cursor += matched.length;
      continue;
    }

    const wordMatch = Str.match(WORD_SCAN_RE)(rest);

    if (Option.isSome(wordMatch)) {
      const matched = wordMatch.value[0];

      tokens.push(ExprToken.Word({ text: matched }));
      cursor += matched.length;
      continue;
    }

    return LexOutcome.Err({
      error: ExpressionError.InvalidSyntax({
        raw: trimmed,
        detail: `Unexpected character \`${ch}\`.`,
      }),
    });
  }

  return LexOutcome.Ok({ tokens });
};

export const ExpressionLexer = {
  lex,
  parseLexedNumber,
} as const;
