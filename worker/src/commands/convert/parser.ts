import { Array as Arr, Data, Option, RegExp as EffectRegExp, String as Str } from "effect";

export type PairQuery = Data.TaggedEnum<{
  readonly Empty: {};
  readonly Single: { readonly left: string };
  readonly Pair: { readonly left: string; readonly right: string };
}>;

export const PairQuery = Data.taggedEnum<PairQuery>();

const ARROW_PATTERN = new EffectRegExp.RegExp("^(.*?)\\s*(?:->|=>|→)\\s*(.*)$", "u");
const TO_WORD_PATTERN = new EffectRegExp.RegExp("^(\\S+)\\s+to(?:\\s+(.*))?$", "iu");
const SPACE_PATTERN = new EffectRegExp.RegExp("^(\\S+)\\s+(\\S.*)$", "u");

const capturePair = (input: string, pattern: RegExp): Option.Option<PairQuery> =>
  Str.match(pattern)(input).pipe(
    Option.flatMap((groups) =>
      Arr.get(groups, 1).pipe(
        Option.map((left) =>
          PairQuery.Pair({
            left: Str.trim(left),
            right: Option.getOrElse(Arr.get(groups, 2), () => "").trim(),
          }),
        ),
      ),
    ),
  );

const parse = (raw: string): PairQuery => {
  const trimmed = Str.trim(raw);

  if (trimmed.length === 0) {
    return PairQuery.Empty();
  }

  return capturePair(trimmed, ARROW_PATTERN).pipe(
    Option.orElse(() => capturePair(trimmed, TO_WORD_PATTERN)),
    Option.orElse(() => capturePair(trimmed, SPACE_PATTERN)),
    Option.getOrElse(() => PairQuery.Single({ left: trimmed })),
  );
};

export const PairParser = {
  parse,
} as const;
