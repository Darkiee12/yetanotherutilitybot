import { Data, Option, RegExp as EffectRegExp, String as Str } from "effect";
import { PairParser, PairQuery } from "./parser";
import { UnitConversion, Units } from "./units";
import type { AnyUnit, SameDimensionPair } from "./units";

export type ConversionOutcome = Data.TaggedEnum<{
  readonly Success: {
    readonly input: number;
    readonly output: number;
    readonly from: AnyUnit;
    readonly to: AnyUnit;
    readonly linearFactor: Option.Option<number>;
  };
  readonly InvalidSyntax: {
    readonly raw: string;
  };
  readonly UnknownUnit: {
    readonly token: string;
  };
  readonly IncompatibleDimensions: {
    readonly from: AnyUnit;
    readonly to: AnyUnit;
  };
  readonly InvalidValue: {
    readonly input: number;
    readonly from: AnyUnit;
    readonly to: AnyUnit;
  };
  readonly InvalidValueType: {
    readonly raw: string;
    readonly expected: string;
  };
}>;

export const ConversionOutcome = Data.taggedEnum<ConversionOutcome>();

const FINITE_NUMBER_REGEX = EffectRegExp.RegExp(
  "^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?$",
  "u",
);

const parseFiniteNumber = (raw: string): Option.Option<number> => {
  const cleaned = Str.trim(raw).replaceAll("_", "").replaceAll(",", "");

  if (cleaned.length === 0 || Option.isNone(Str.match(FINITE_NUMBER_REGEX)(cleaned))) {
    return Option.none();
  }

  const parsed = Number(cleaned);

  return Number.isFinite(parsed) ? Option.some(parsed) : Option.none();
};

const toBaseValue = (unit: AnyUnit, value: number): number =>
  UnitConversion.$match(unit.conversion, {
    Linear: ({ factorToBase }) => value * factorToBase,
    Affine: ({ toBase }) => toBase(value),
    Reciprocal: ({ numerator }) => numerator / value,
  });

const fromBaseValue = (unit: AnyUnit, baseValue: number): number =>
  UnitConversion.$match(unit.conversion, {
    Linear: ({ factorToBase }) => baseValue / factorToBase,
    Affine: ({ fromBase }) => fromBase(baseValue),
    Reciprocal: ({ numerator }) => numerator / baseValue,
  });

const computeLinearFactor = (from: AnyUnit, to: AnyUnit): Option.Option<number> =>
  UnitConversion.$match(from.conversion, {
    Affine: () => Option.none(),
    Linear: ({ factorToBase: fromFactor }) =>
      UnitConversion.$match(to.conversion, {
        Affine: () => Option.none(),
        Reciprocal: () => Option.none(),
        Linear: ({ factorToBase: toFactor }) => Option.some(fromFactor / toFactor),
      }),
    Reciprocal: ({ numerator: fromNumerator }) =>
      UnitConversion.$match(to.conversion, {
        Affine: () => Option.none(),
        Linear: () => Option.none(),
        Reciprocal: ({ numerator: toNumerator }) => Option.some(toNumerator / fromNumerator),
      }),
  });

const convertPair = (value: number, pair: SameDimensionPair): ConversionOutcome => {
  const baseValue = toBaseValue(pair.from, value);
  const output = fromBaseValue(pair.to, baseValue);

  if (!Number.isFinite(baseValue) || !Number.isFinite(output)) {
    return ConversionOutcome.InvalidValue({
      input: value,
      from: pair.from,
      to: pair.to,
    });
  }

  const linearFactor = computeLinearFactor(pair.from, pair.to);

  return ConversionOutcome.Success({
    input: value,
    output,
    from: pair.from,
    to: pair.to,
    linearFactor,
  });
};

const convert = (value: number, rawPair: string): ConversionOutcome =>
  PairQuery.$match(PairParser.parse(rawPair), {
    Empty: () => ConversionOutcome.InvalidSyntax({ raw: rawPair }),
    Single: () => ConversionOutcome.InvalidSyntax({ raw: rawPair }),
    Pair: ({ left, right }) => {
      if (left.length === 0 || right.length === 0) {
        return ConversionOutcome.InvalidSyntax({ raw: rawPair });
      }

      const fromOpt = Units.lookup(left);

      if (Option.isNone(fromOpt)) {
        return ConversionOutcome.UnknownUnit({ token: left });
      }

      const toOpt = Units.lookup(right);

      if (Option.isNone(toOpt)) {
        return ConversionOutcome.UnknownUnit({ token: right });
      }

      const from = fromOpt.value;
      const to = toOpt.value;

      return Option.match(Units.sameDimension(from, to), {
        onNone: () => ConversionOutcome.IncompatibleDimensions({ from, to }),
        onSome: (pair) => convertPair(value, pair),
      });
    },
  });

export const ConvertEngine = {
  parseFiniteNumber,
  convertPair,
  convert,
} as const;
