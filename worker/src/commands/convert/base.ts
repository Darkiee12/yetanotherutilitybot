import {
  Array as Arr,
  Data,
  HashMap,
  Option,
  Order,
  RegExp as EffectRegExp,
  String as Str,
} from "effect";

export type BaseKind = Data.TaggedEnum<{
  readonly Radix: {
    readonly radix: number;
  };
  readonly Roman: {};
}>;

export const BaseKind = Data.taggedEnum<BaseKind>();

export interface BaseDefinition {
  readonly code: string;
  readonly kind: BaseKind;
  readonly name: string;
  readonly priority: number;
  readonly aliases: ReadonlyArray<string>;
}

const radixDef = (
  code: string,
  radix: number,
  name: string,
  priority: number,
  aliases: ReadonlyArray<string>,
): BaseDefinition => ({
  code,
  kind: BaseKind.Radix({ radix }),
  name,
  priority,
  aliases,
});

const SPECIAL_BASES: ReadonlyArray<BaseDefinition> = [
  radixDef("bin", 2, "Binary (base 2)", 1, ["binary", "base2", "base-2", "b2"]),
  radixDef("dec", 10, "Decimal (base 10)", 2, ["decimal", "base10", "base-10", "b10"]),
  radixDef("hex", 16, "Hexadecimal (base 16)", 3, ["hexadecimal", "base16", "base-16", "b16"]),
  radixDef("oct", 8, "Octal (base 8)", 4, ["octal", "base8", "base-8", "b8"]),
  {
    code: "roman",
    kind: BaseKind.Roman(),
    name: "Roman Numerals (1-3999)",
    priority: 5,
    aliases: ["roman numeral", "roman numerals", "rom"],
  },
  radixDef("b36", 36, "Base 36", 6, ["base36", "base-36"]),
  radixDef("b32", 32, "Base 32", 7, ["base32", "base-32"]),
  radixDef("ter", 3, "Ternary (base 3)", 8, ["ternary", "base3", "base-3", "b3"]),
  radixDef("b12", 12, "Duodecimal (base 12)", 9, ["duodecimal", "dozenal", "base12", "base-12"]),
];

const SPECIAL_RADICES = new Set(
  Arr.getSomes(
    Arr.map(SPECIAL_BASES, (b) =>
      BaseKind.$match(b.kind, {
        Radix: ({ radix }) => Option.some(radix),
        Roman: () => Option.none(),
      }),
    ),
  ),
);

const OTHER_BASES: ReadonlyArray<BaseDefinition> = Arr.getSomes(
  Arr.map(
    Arr.makeBy(35, (i) => i + 2),
    (radix) =>
      SPECIAL_RADICES.has(radix)
        ? Option.none()
        : Option.some(
            radixDef(`b${radix}`, radix, `Base ${radix}`, 10 + radix, [
              `base${radix}`,
              `base-${radix}`,
            ]),
          ),
  ),
);

const byPriority: Order.Order<BaseDefinition> = Order.mapInput(
  Order.Number,
  (entry: BaseDefinition) => entry.priority,
);

const ALL_BASES = Arr.sort([...SPECIAL_BASES, ...OTHER_BASES], byPriority);

const BY_EXACT_CODE = HashMap.fromIterable<string, BaseDefinition>(
  Arr.map(ALL_BASES, (b) => [b.code, b] as const),
);

const BY_LOWER_TOKEN = HashMap.fromIterable<string, BaseDefinition>(
  Arr.flatMap(ALL_BASES, (b) => [
    [b.code.toLowerCase(), b] as const,
    [b.name.toLowerCase(), b] as const,
    ...Arr.map(b.aliases, (alias) => [alias.toLowerCase(), b] as const),
  ]),
);

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

const SUBSCRIPT_MAP = HashMap.fromIterable<string, string>([
  ["0", "₀"],
  ["1", "₁"],
  ["2", "₂"],
  ["3", "₃"],
  ["4", "₄"],
  ["5", "₅"],
  ["6", "₆"],
  ["7", "₇"],
  ["8", "₈"],
  ["9", "₉"],
] as const);

const toSubscript = (radix: number): string =>
  Arr.map(Str.split("")(String(radix)), (ch) =>
    Option.getOrElse(HashMap.get(SUBSCRIPT_MAP, ch), () => ch),
  ).join("");

const SIGN_AND_BODY_REGEX = EffectRegExp.RegExp("^([+-])?(.*)$", "u");

const stripPrefixForRadix = (body: string, radix: number): string => {
  const lower = body.toLowerCase();

  if (radix === 16 && lower.startsWith("0x")) {
    return body.slice(2);
  }

  if (radix === 2 && lower.startsWith("0b")) {
    return body.slice(2);
  }

  if (radix === 8 && lower.startsWith("0o")) {
    return body.slice(2);
  }

  return body;
};

const parseBigIntInRadix = (raw: string, radix: number): Option.Option<bigint> => {
  const cleaned = Str.trim(raw).replaceAll("_", "");

  if (cleaned.length === 0) {
    return Option.none();
  }

  return Str.match(SIGN_AND_BODY_REGEX)(cleaned).pipe(
    Option.flatMap((matched) => {
      const sign = Option.getOrElse(
        Option.flatMap(Arr.get(matched, 1), Option.fromNullishOr),
        () => "+",
      );

      const rawBody = Option.getOrElse(
        Option.flatMap(Arr.get(matched, 2), Option.fromNullishOr),
        () => "",
      );

      const digits = stripPrefixForRadix(rawBody, radix).toLowerCase();

      if (digits.length === 0) {
        return Option.none();
      }

      const bigRadix = BigInt(radix);
      let acc = 0n;

      for (const ch of digits) {
        const digit = ALPHABET.indexOf(ch);

        if (digit < 0 || digit >= radix) {
          return Option.none();
        }

        acc = acc * bigRadix + BigInt(digit);
      }

      return Option.some(sign === "-" ? -acc : acc);
    }),
  );
};

const ROMAN_PAIRS: ReadonlyArray<readonly [number, string]> = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

const ROMAN_VALUES = HashMap.fromIterable<string, number>([
  ["I", 1],
  ["V", 5],
  ["X", 10],
  ["L", 50],
  ["C", 100],
  ["D", 500],
  ["M", 1000],
] as const);

const formatRomanBigInt = (value: bigint): Option.Option<string> => {
  if (value < 1n || value > 3999n) {
    return Option.none();
  }

  let remaining = Number(value);
  let out = "";

  for (const [num, sym] of ROMAN_PAIRS) {
    while (remaining >= num) {
      out += sym;
      remaining -= num;
    }
  }

  return Option.some(out);
};

const parseRoman = (raw: string): Option.Option<bigint> => {
  const upper = Str.trim(raw).toUpperCase();

  if (upper.length === 0) {
    return Option.none();
  }

  const chars = Str.split("")(upper);
  let total = 0;

  for (let i = 0; i < chars.length; i += 1) {
    const currOpt = Option.flatMap(Arr.get(chars, i), (ch) => HashMap.get(ROMAN_VALUES, ch));

    if (Option.isNone(currOpt)) {
      return Option.none();
    }

    const nextVal = Option.getOrElse(
      Option.flatMap(Arr.get(chars, i + 1), (ch) => HashMap.get(ROMAN_VALUES, ch)),
      () => 0,
    );

    total += currOpt.value < nextVal ? -currOpt.value : currOpt.value;
  }

  const big = BigInt(total);

  return formatRomanBigInt(big).pipe(
    Option.filter((canonical) => canonical === upper),
    Option.as(big),
  );
};

const parseValue = (raw: string, kind: BaseKind): Option.Option<bigint> =>
  BaseKind.$match(kind, {
    Radix: ({ radix }) => parseBigIntInRadix(raw, radix),
    Roman: () => parseRoman(raw),
  });

const formatValue = (value: bigint, kind: BaseKind): Option.Option<string> =>
  BaseKind.$match(kind, {
    Radix: ({ radix }) => {
      const rendered = value.toString(radix);

      return Option.some(radix > 10 ? rendered.toUpperCase() : rendered);
    },
    Roman: () => formatRomanBigInt(value),
  });

const formatToken = (rendered: string, kind: BaseKind): string =>
  BaseKind.$match(kind, {
    Radix: ({ radix }) => `${rendered}${toSubscript(radix)}`,
    Roman: () => rendered,
  });

export type BaseConversionOutcome = Data.TaggedEnum<{
  readonly Success: {
    readonly inputFormatted: string;
    readonly outputFormatted: string;
    readonly from: BaseDefinition;
    readonly to: BaseDefinition;
  };
  readonly InvalidValueType: {
    readonly raw: string;
    readonly from: BaseDefinition;
    readonly to: BaseDefinition;
  };
}>;

export const BaseConversionOutcome = Data.taggedEnum<BaseConversionOutcome>();

const convert = (
  rawValue: string,
  from: BaseDefinition,
  to: BaseDefinition,
): BaseConversionOutcome =>
  parseValue(rawValue, from.kind).pipe(
    Option.flatMap((parsed) =>
      Option.all([formatValue(parsed, from.kind), formatValue(parsed, to.kind)]),
    ),
    Option.match({
      onNone: () => BaseConversionOutcome.InvalidValueType({ raw: rawValue, from, to }),
      onSome: ([inputFormatted, outputFormatted]) =>
        BaseConversionOutcome.Success({
          inputFormatted,
          outputFormatted,
          from,
          to,
        }),
    }),
  );

const lookup = (token: string): Option.Option<BaseDefinition> => {
  const trimmed = Str.trim(token);

  if (trimmed.length === 0) {
    return Option.none();
  }

  return HashMap.get(BY_EXACT_CODE, trimmed).pipe(
    Option.orElse(() => HashMap.get(BY_LOWER_TOKEN, trimmed.toLowerCase())),
  );
};

const compatibleTargets = (from: BaseDefinition): ReadonlyArray<BaseDefinition> =>
  Arr.filter(ALL_BASES, (candidate) => candidate.code !== from.code);

const matchesQuery = (entry: BaseDefinition, queryLower: string): boolean => {
  if (queryLower.length === 0) {
    return true;
  }

  return (
    entry.code.toLowerCase().includes(queryLower) ||
    entry.name.toLowerCase().includes(queryLower) ||
    "radix".includes(queryLower) ||
    Arr.some(entry.aliases, (alias) => alias.toLowerCase().includes(queryLower))
  );
};

const scoreBase = (entry: BaseDefinition, queryLower: string): number => {
  const codeLower = entry.code.toLowerCase();

  if (codeLower === queryLower) {
    return entry.priority;
  }

  if (codeLower.startsWith(queryLower)) {
    return 1_000 + entry.priority;
  }

  if (entry.name.toLowerCase().startsWith(queryLower)) {
    return 2_000 + entry.priority;
  }

  return 3_000 + entry.priority;
};

const orderByScore = (queryLower: string): Order.Order<BaseDefinition> =>
  Order.mapInput(Order.Number, (entry: BaseDefinition) => scoreBase(entry, queryLower));

const search = (query: string): ReadonlyArray<BaseDefinition> => {
  const queryLower = Str.trim(query).toLowerCase();
  const matched = Arr.filter(ALL_BASES, (entry) => matchesQuery(entry, queryLower));

  return Arr.sort(matched, orderByScore(queryLower));
};

const formatEquation = (
  inputFormatted: string,
  outputFormatted: string,
  from: BaseDefinition,
  to: BaseDefinition,
): string => `${formatToken(inputFormatted, from.kind)} = ${formatToken(outputFormatted, to.kind)}`;

const formatLegend = (from: BaseDefinition, to: BaseDefinition): string =>
  `-# ${from.code}: ${from.name} · ${to.code}: ${to.name}`;

export const BaseCatalog = {
  all: ALL_BASES,
  lookup,
  compatibleTargets,
  matchesQuery,
  scoreBase,
  orderByScore,
  search,
} as const;

export const BaseConverter = {
  convert,
  formatEquation,
  formatLegend,
} as const;
