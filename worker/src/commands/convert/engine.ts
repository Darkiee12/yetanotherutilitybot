import { Data, Option } from "effect";
import { PairParser, PairQuery } from "./parser";
import { type AnyUnit, type SameDimensionPair, UnitConversion, Units } from "./units";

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
}>;

export const ConversionOutcome = Data.taggedEnum<ConversionOutcome>();

const toBaseValue = (unit: AnyUnit, value: number): number =>
  UnitConversion.$match(unit.conversion, {
    Linear: ({ factorToBase }) => value * factorToBase,
    Affine: ({ toBase }) => toBase(value),
  });

const fromBaseValue = (unit: AnyUnit, baseValue: number): number =>
  UnitConversion.$match(unit.conversion, {
    Linear: ({ factorToBase }) => baseValue / factorToBase,
    Affine: ({ fromBase }) => fromBase(baseValue),
  });

const computeLinearFactor = (from: AnyUnit, to: AnyUnit): Option.Option<number> =>
  UnitConversion.$match(from.conversion, {
    Affine: () => Option.none(),
    Linear: ({ factorToBase: fromFactor }) =>
      UnitConversion.$match(to.conversion, {
        Affine: () => Option.none(),
        Linear: ({ factorToBase: toFactor }) => Option.some(fromFactor / toFactor),
      }),
  });

const convertPair = (value: number, pair: SameDimensionPair): ConversionOutcome => {
  const baseValue = toBaseValue(pair.from, value);
  const output = fromBaseValue(pair.to, baseValue);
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
  convertPair,
  convert,
} as const;
