import { Data, Effect, Option, String as Str } from "effect";
import type { DateTime } from "effect";
import { BaseCatalog, BaseConversionOutcome, BaseConverter } from "./base";
import { ColorCatalog, ColorConversionOutcome, ColorConverter } from "./color";
import { ComplexCatalog, ComplexConversionOutcome, ComplexConverter } from "./complex";
import { CurrencyCatalog, CurrencyConverter } from "./currency";
import type { CurrencyRateFetcher } from "./currency";
import { DisplayFormatter, RegionalAlternates } from "./display-policy";
import { ConversionOutcome, ConvertEngine } from "./engine";
import { NumberFormatter } from "./format";
import { PairParser, PairQuery } from "./parser";
import { TimeZoneCatalog, TimeZoneConversionOutcome, TimeZoneConverter } from "./timezone";
import { Units } from "./units";

export type ConvertResult = Data.TaggedEnum<{
  readonly Success: {
    readonly title: string;
    readonly description: string;
    readonly isEphemeral: boolean;
    readonly embedColor?: number;
  };
  readonly Error: {
    readonly title: string;
    readonly description: string;
  };
}>;

export const ConvertResult = Data.taggedEnum<ConvertResult>();

interface TokenDescriptor {
  readonly name: string;
  readonly domain: string;
}

const describeToken = (token: string): Option.Option<TokenDescriptor> =>
  CurrencyCatalog.lookup(token).pipe(
    Option.map((c) => ({ name: c.name, domain: "currency" })),
    Option.orElse(() =>
      ColorCatalog.lookup(token).pipe(Option.map((c) => ({ name: c.name, domain: "color" }))),
    ),
    Option.orElse(() =>
      ComplexCatalog.lookup(token).pipe(
        Option.map((c) => ({ name: c.name, domain: "complex number" })),
      ),
    ),
    Option.orElse(() =>
      BaseCatalog.lookup(token).pipe(Option.map((b) => ({ name: b.name, domain: "number base" }))),
    ),
    Option.orElse(() =>
      Units.lookup(token).pipe(Option.map((u) => ({ name: u.name, domain: u.dimension }))),
    ),
    Option.orElse(() =>
      TimeZoneCatalog.lookup(token).pipe(Option.map((z) => ({ name: z.name, domain: "timezone" }))),
    ),
  );

const mapUnitOutcome = (outcome: ConversionOutcome, isEphemeral: boolean): ConvertResult =>
  ConversionOutcome.$match(outcome, {
    InvalidSyntax: ({ raw }) =>
      ConvertResult.Error({
        title: "Invalid Conversion Format",
        description: `Could not parse \`${raw.slice(0, 80)}\`. Use \`from -> to\` (for example \`km -> mi\`, \`USD -> VND\`, \`hex -> int\`, \`hex -> dec\`, or \`ICT -> EST\`).`,
      }),
    UnknownUnit: ({ token }) =>
      ConvertResult.Error({
        title: "Unknown Unit",
        description: `Unrecognized unit \`${token.slice(0, 40)}\`. Pick a pair from autocomplete or run \`/convert help\`.`,
      }),
    IncompatibleDimensions: ({ from, to }) =>
      ConvertResult.Error({
        title: "Incompatible Units",
        description: `Cannot convert **${from.name}** (${from.dimension}) to **${to.name}** (${to.dimension}).`,
      }),
    InvalidValue: ({ input, from, to }) =>
      ConvertResult.Error({
        title: "Invalid Input Value",
        description: `Cannot convert \`${NumberFormatter.format(input)}\` from **${from.name}** to **${to.name}** (division by zero or non-finite result).`,
      }),
    InvalidValueType: ({ raw, expected }) =>
      ConvertResult.Error({
        title: "Invalid Value Type",
        description: `\`${raw.slice(0, 60)}\` is not a valid value. Expected ${expected}.`,
      }),
    Success: ({ input, output, from, to, linearFactor }) => {
      const equation = NumberFormatter.formatEquation(input, output, from, to);
      const legend = NumberFormatter.formatUnitLegend(from, to);
      const policy = DisplayFormatter.policyForUnitPair(from, to);

      const rateLine = Option.match(linearFactor, {
        onNone: () =>
          DisplayFormatter.formatRateLine(from.symbol, to.symbol, 1, policy.rateLineFormat),
        onSome: (factor) =>
          DisplayFormatter.formatRateLine(from.symbol, to.symbol, factor, policy.rateLineFormat),
      });

      const description = Option.match(rateLine, {
        onNone: () => legend,
        onSome: (line) => `${line}\n${legend}`,
      });

      return ConvertResult.Success({ title: equation, description, isEphemeral });
    },
  });

const dispatchPair = (
  rawValue: string,
  left: string,
  right: string,
  isEphemeral: boolean,
  rateFetcher: CurrencyRateFetcher,
  referenceUtc: DateTime.Utc,
): Effect.Effect<ConvertResult> => {
  const leftCurrency = CurrencyCatalog.lookup(left);
  const rightCurrency = CurrencyCatalog.lookup(right);

  if (Option.isSome(leftCurrency) && Option.isSome(rightCurrency)) {
    const parsedNumber = ConvertEngine.parseFiniteNumber(rawValue);

    if (Option.isNone(parsedNumber)) {
      return Effect.succeed(
        ConvertResult.Error({
          title: "Invalid Value Type",
          description: `\`${rawValue.slice(0, 60)}\` is not a valid number for **${leftCurrency.value.name} -> ${rightCurrency.value.name}**. Expected a finite decimal number (e.g. \`100\`, \`19.99\`).`,
        }),
      );
    }

    return CurrencyConverter.convert(
      parsedNumber.value,
      leftCurrency.value,
      rightCurrency.value,
      rateFetcher,
    ).pipe(
      Effect.map((result) => {
        const fromFormatted = DisplayFormatter.formatFixedMinorUnits(
          result.input,
          result.from.minorUnits,
        );

        const toPolicy = DisplayFormatter.policyForCurrency(result.to);
        const toFormatted = DisplayFormatter.formatValue(result.output, toPolicy.valueFormat);
        const title = `${fromFormatted} ${result.from.code} = ${toFormatted} ${result.to.code}`;
        const legend = NumberFormatter.formatCurrencyLegend(result.from, result.to, result.date);

        const rateLine = DisplayFormatter.formatRateLine(
          result.from.code,
          result.to.code,
          result.rate,
          toPolicy.rateLineFormat,
        );

        const description = Option.match(rateLine, {
          onNone: () => legend,
          onSome: (line) => `${line}\n${legend}`,
        });

        return ConvertResult.Success({
          title,
          description,
          isEphemeral,
        });
      }),
      Effect.catchTag("CurrencyFetchError", ({ reason }) =>
        Effect.succeed(
          ConvertResult.Error({
            title: "Currency Rate Unavailable",
            description: `Could not fetch live exchange rate: ${reason}.`,
          }),
        ),
      ),
    );
  }

  const leftColor = ColorCatalog.lookup(left);
  const rightColor = ColorCatalog.lookup(right);

  if (Option.isSome(leftColor) && Option.isSome(rightColor)) {
    const outcome = ColorConverter.convert(rawValue, leftColor.value, rightColor.value);

    return Effect.succeed(
      ColorConversionOutcome.$match(outcome, {
        InvalidValueType: ({ raw, from }) =>
          ConvertResult.Error({
            title: "Invalid Value Type",
            description: `\`${raw.slice(0, 60)}\` is not a valid **${from.name}** value. Examples: \`#5865F2\`, \`5793266\`, \`rgb(88, 101, 242)\`, \`hsl(235, 86%, 65%)\`, \`cmyk(64%, 58%, 0%, 5%)\`, \`oklch(0.585 0.204 273.5)\`.`,
          }),
        Success: ({ inputFormatted, outputFormatted, rgbInt, from, to }) =>
          ConvertResult.Success({
            title: ColorConverter.formatEquation(inputFormatted, outputFormatted),
            description: ColorConverter.formatLegend(from, to),
            isEphemeral,
            embedColor: rgbInt,
          }),
      }),
    );
  }

  const leftComplex = ComplexCatalog.lookup(left);
  const rightComplex = ComplexCatalog.lookup(right);

  if (Option.isSome(leftComplex) && Option.isSome(rightComplex)) {
    const outcome = ComplexConverter.convert(rawValue, leftComplex.value, rightComplex.value);

    return Effect.succeed(
      ComplexConversionOutcome.$match(outcome, {
        InvalidValueType: ({ raw, from }) =>
          ConvertResult.Error({
            title: "Invalid Value Type",
            description: `\`${raw.slice(0, 60)}\` is not a valid **${from.name}** value. Use \`3+4i\` / \`3+4j\`, \`5 @ 45\`, \`5 < 45\`, \`5∠45°\`, \`5(cos 45° + i sin 45°)\`, or \`5e^(0.785i)\`.`,
          }),
        Success: ({ inputFormatted, outputFormatted, from, to }) =>
          ConvertResult.Success({
            title: ComplexConverter.formatEquation(inputFormatted, outputFormatted),
            description: ComplexConverter.formatLegend(from, to),
            isEphemeral,
          }),
      }),
    );
  }

  const leftBase = BaseCatalog.lookup(left);
  const rightBase = BaseCatalog.lookup(right);

  if (Option.isSome(leftBase) && Option.isSome(rightBase)) {
    const outcome = BaseConverter.convert(rawValue, leftBase.value, rightBase.value);

    return Effect.succeed(
      BaseConversionOutcome.$match(outcome, {
        InvalidValueType: ({ raw, from, to }) =>
          ConvertResult.Error({
            title: "Invalid Value Type",
            description: `\`${raw.slice(0, 60)}\` is not valid for **${from.name} -> ${to.name}**. Use valid digits for ${from.name} (Roman numerals support 1-3999).`,
          }),
        Success: ({ inputFormatted, outputFormatted, from, to }) =>
          ConvertResult.Success({
            title: BaseConverter.formatEquation(inputFormatted, outputFormatted, from, to),
            description: BaseConverter.formatLegend(from, to),
            isEphemeral,
          }),
      }),
    );
  }

  const leftUnit = Units.lookup(left);
  const rightUnit = Units.lookup(right);
  const leftTz = TimeZoneCatalog.lookup(left);
  const rightTz = TimeZoneCatalog.lookup(right);

  const bothUnits = Option.isSome(leftUnit) && Option.isSome(rightUnit);
  const bothTz = Option.isSome(leftTz) && Option.isSome(rightTz);

  const preferTz =
    bothTz &&
    (!bothUnits || leftTz.value.code === Str.trim(left) || rightTz.value.code === Str.trim(right));

  if (preferTz) {
    const outcome = TimeZoneConverter.convert(rawValue, leftTz.value, rightTz.value, referenceUtc);

    return Effect.succeed(
      TimeZoneConversionOutcome.$match(outcome, {
        InvalidValueType: ({ raw }) =>
          ConvertResult.Error({
            title: "Invalid Value Type",
            description: `\`${raw.slice(0, 60)}\` is not a valid time or timestamp. Use \`now\`, \`14:30\`, \`9:30pm\`, \`2026-12-08 14:30\`, Unix seconds/ms, or \`<t:unix>\`.`,
          }),
        Success: ({ fromZoned, toZoned, from, to }) =>
          ConvertResult.Success({
            title: TimeZoneConverter.formatEquation(fromZoned, toZoned, from, to),
            description: TimeZoneConverter.formatDescription(fromZoned, toZoned, from, to),
            isEphemeral,
          }),
      }),
    );
  }

  if (bothUnits) {
    const parsedNumber = ConvertEngine.parseFiniteNumber(rawValue);

    if (Option.isNone(parsedNumber)) {
      return Effect.succeed(
        ConvertResult.Error({
          title: "Invalid Value Type",
          description: `\`${rawValue.slice(0, 60)}\` is not a valid number for **${leftUnit.value.name} -> ${rightUnit.value.name}**. Expected a finite decimal number (e.g. \`42\`, \`3.14\`, \`1.5e-3\`).`,
        }),
      );
    }

    const outcome = Option.match(Units.sameDimension(leftUnit.value, rightUnit.value), {
      onNone: () =>
        ConversionOutcome.IncompatibleDimensions({ from: leftUnit.value, to: rightUnit.value }),
      onSome: (pair) => ConvertEngine.convertPair(parsedNumber.value, pair),
    });

    const mapped = mapUnitOutcome(outcome, isEphemeral);

    if (
      RegionalAlternates.isBareUsDefaultToken(left) ||
      RegionalAlternates.isBareUsDefaultToken(right)
    ) {
      return Effect.succeed(
        ConvertResult.$match(mapped, {
          Error: () => mapped,
          Success: ({ title, description, isEphemeral: eph, embedColor }) => {
            const altLine = RegionalAlternates.isBareUsDefaultToken(left)
              ? RegionalAlternates.ukCounterpartForUnit(leftUnit.value.code).pipe(
                  Option.flatMap((ukFrom) =>
                    Units.sameDimension(ukFrom, rightUnit.value).pipe(
                      Option.map((pair) => ConvertEngine.convertPair(parsedNumber.value, pair)),
                    ),
                  ),
                  Option.flatMap((altOutcome) =>
                    ConversionOutcome.$match(altOutcome, {
                      Success: ({ output, from: altFrom, to: altTo }) =>
                        Option.some(
                          `-# UK Imperial (${altFrom.name}): ${DisplayFormatter.formatAdaptiveNumber(output)} ${altTo.symbol}`,
                        ),
                      InvalidSyntax: () => Option.none(),
                      UnknownUnit: () => Option.none(),
                      IncompatibleDimensions: () => Option.none(),
                      InvalidValue: () => Option.none(),
                      InvalidValueType: () => Option.none(),
                    }),
                  ),
                )
              : RegionalAlternates.ukCounterpartForUnit(rightUnit.value.code).pipe(
                  Option.flatMap((ukTo) =>
                    Units.sameDimension(leftUnit.value, ukTo).pipe(
                      Option.map((pair) => ConvertEngine.convertPair(parsedNumber.value, pair)),
                    ),
                  ),
                  Option.flatMap((altOutcome) =>
                    ConversionOutcome.$match(altOutcome, {
                      Success: ({ output, to: altTo }) =>
                        Option.some(
                          `-# UK Imperial (${altTo.name}): ${DisplayFormatter.formatAdaptiveNumber(output)} ${altTo.symbol}`,
                        ),
                      InvalidSyntax: () => Option.none(),
                      UnknownUnit: () => Option.none(),
                      IncompatibleDimensions: () => Option.none(),
                      InvalidValue: () => Option.none(),
                      InvalidValueType: () => Option.none(),
                    }),
                  ),
                );

            const fullDesc = Option.match(altLine, {
              onNone: () => description,
              onSome: (line) => `${description}\n${line}`,
            });

            if (embedColor === undefined) {
              return ConvertResult.Success({
                title,
                description: fullDesc,
                isEphemeral: eph,
              });
            }

            return ConvertResult.Success({
              title,
              description: fullDesc,
              isEphemeral: eph,
              embedColor,
            });
          },
        }),
      );
    }

    return Effect.succeed(mapped);
  }

  const leftDesc = describeToken(left);
  const rightDesc = describeToken(right);

  if (Option.isSome(leftDesc) && Option.isSome(rightDesc)) {
    return Effect.succeed(
      ConvertResult.Error({
        title: "Incompatible Units",
        description: `Cannot convert **${leftDesc.value.name}** (${leftDesc.value.domain}) to **${rightDesc.value.name}** (${rightDesc.value.domain}).`,
      }),
    );
  }

  const missingToken = Option.isNone(leftDesc) ? left : right;

  return Effect.succeed(
    mapUnitOutcome(ConversionOutcome.UnknownUnit({ token: missingToken }), isEphemeral),
  );
};

const dispatchConversion = (
  rawValue: string,
  rawPair: string,
  isEphemeral: boolean,
  rateFetcher: CurrencyRateFetcher,
  referenceUtc: DateTime.Utc,
): Effect.Effect<ConvertResult> =>
  PairQuery.$match(PairParser.parse(rawPair), {
    Empty: () =>
      Effect.succeed(
        mapUnitOutcome(ConversionOutcome.InvalidSyntax({ raw: rawPair }), isEphemeral),
      ),
    Single: () =>
      Effect.succeed(
        mapUnitOutcome(ConversionOutcome.InvalidSyntax({ raw: rawPair }), isEphemeral),
      ),
    Pair: ({ left, right }) => {
      if (left.length === 0 || right.length === 0) {
        return Effect.succeed(
          mapUnitOutcome(ConversionOutcome.InvalidSyntax({ raw: rawPair }), isEphemeral),
        );
      }

      return dispatchPair(rawValue, left, right, isEphemeral, rateFetcher, referenceUtc);
    },
  });

export const ConvertDispatch = {
  dispatchConversion,
};
