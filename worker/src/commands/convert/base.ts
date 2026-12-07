import {
  Array as Arr,
  Data,
  HashMap,
  Option,
  Order,
  RegExp as EffectRegExp,
  String as Str,
} from "effect";

export interface BaseDefinition {
  readonly code: string;
  readonly radix: number;
  readonly name: string;
  readonly priority: number;
  readonly aliases: ReadonlyArray<string>;
}

const SPECIAL_BASES: ReadonlyArray<BaseDefinition> = [
  {
    code: "bin",
    radix: 2,
    name: "Binary (base 2)",
    priority: 1,
    aliases: ["binary", "base2", "base-2", "b2"],
  },
  {
    code: "dec",
    radix: 10,
    name: "Decimal (base 10)",
    priority: 2,
    aliases: ["decimal", "base10", "base-10", "b10"],
  },
  {
    code: "hex",
    radix: 16,
    name: "Hexadecimal (base 16)",
    priority: 3,
    aliases: ["hexadecimal", "base16", "base-16", "b16"],
  },
  {
    code: "oct",
    radix: 8,
    name: "Octal (base 8)",
    priority: 4,
    aliases: ["octal", "base8", "base-8", "b8"],
  },
  {
    code: "b36",
    radix: 36,
    name: "Base 36",
    priority: 5,
    aliases: ["base36", "base-36"],
  },
  {
    code: "b32",
    radix: 32,
    name: "Base 32",
    priority: 6,
    aliases: ["base32", "base-32"],
  },
  {
    code: "ter",
    radix: 3,
    name: "Ternary (base 3)",
    priority: 7,
    aliases: ["ternary", "base3", "base-3", "b3"],
  },
  {
    code: "b12",
    radix: 12,
    name: "Duodecimal (base 12)",
    priority: 8,
    aliases: ["duodecimal", "dozenal", "base12", "base-12"],
  },
];

const SPECIAL_RADICES = new Set(Arr.map(SPECIAL_BASES, (b) => b.radix));

const OTHER_BASES: ReadonlyArray<BaseDefinition> = Arr.getSomes(
  Arr.map(
    Arr.makeBy(35, (i) => i + 2),
    (radix) =>
      SPECIAL_RADICES.has(radix)
        ? Option.none()
        : Option.some({
            code: `b${radix}`,
            radix,
            name: `Base ${radix}`,
            priority: 10 + radix,
            aliases: [`base${radix}`, `base-${radix}`],
          }),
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

const formatBigInt = (value: bigint, radix: number): string => {
  const rendered = value.toString(radix);

  return radix > 10 ? rendered.toUpperCase() : rendered;
};

const convert = (
  rawValue: string,
  from: BaseDefinition,
  to: BaseDefinition,
): BaseConversionOutcome =>
  Option.match(parseBigIntInRadix(rawValue, from.radix), {
    onNone: () => BaseConversionOutcome.InvalidValueType({ raw: rawValue, from, to }),
    onSome: (parsed) =>
      BaseConversionOutcome.Success({
        inputFormatted: formatBigInt(parsed, from.radix),
        outputFormatted: formatBigInt(parsed, to.radix),
        from,
        to,
      }),
  });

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
): string =>
  `${inputFormatted}${toSubscript(from.radix)} = ${outputFormatted}${toSubscript(to.radix)}`;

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
