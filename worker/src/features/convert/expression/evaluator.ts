import { Array as Arr, Effect, Option } from "effect";
import { CurrencyConverter } from "@/features/convert/currency";
import type {
  CurrencyDefinition,
  CurrencyRateFetcher,
  FrankfurterRate,
} from "@/features/convert/currency";
import { DisplayFormatter, RegionalAlternates } from "@/features/convert/display-policy";
import { UnitConversion } from "@/features/convert/units";
import type { AnyUnit } from "@/features/convert/units";
import { BoundExpression, BoundTarget, ExpressionError, ExpressionOutcome } from "./ast";
import type { BoundUnitTerm } from "./ast";
import { BindOutcome, ExpressionBinder } from "./binder";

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

const computeLinearRate = (from: AnyUnit, to: AnyUnit): Option.Option<number> =>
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

const formatPhysicalTerms = (terms: ReadonlyArray<BoundUnitTerm>): string => {
  const parts: Array<string> = [];

  for (let i = 0; i < terms.length; i += 1) {
    const termOpt = Arr.get(terms, i);

    if (Option.isNone(termOpt)) {
      continue;
    }

    const term = termOpt.value;
    const formattedVal = DisplayFormatter.formatAdaptiveNumber(term.value);
    const label = `${formattedVal} ${term.unit.symbol}`;

    if (i === 0) {
      parts.push(term.sign === -1 ? `-${label}` : label);
    } else {
      const prevOpt = Arr.get(terms, 0);
      const allNegative = Option.isSome(prevOpt) && prevOpt.value.sign === -1 && term.sign === -1;

      if (allNegative) {
        parts.push(label);
      } else if (term.sign === -1) {
        parts.push(`- ${label}`);
      } else {
        parts.push(label);
      }
    }
  }

  return parts.join(" ");
};

const formatQueryTerms = (terms: ReadonlyArray<BoundUnitTerm>): string => {
  const parts: Array<string> = [];

  for (let i = 0; i < terms.length; i += 1) {
    const termOpt = Arr.get(terms, i);

    if (Option.isNone(termOpt)) {
      continue;
    }

    const term = termOpt.value;
    const formattedVal = DisplayFormatter.formatAdaptiveNumber(term.value).replaceAll(",", "");

    if (i === 0) {
      parts.push(`${term.sign === -1 ? "-" : ""}${formattedVal} ${term.unit.code}`);
    } else if (term.sign === -1) {
      parts.push(`- ${formattedVal} ${term.unit.code}`);
    } else {
      parts.push(`${formattedVal} ${term.unit.code}`);
    }
  }

  return parts.join(" ");
};

const computeSideAwareAlternate = (
  terms: ReadonlyArray<BoundUnitTerm>,
  targetUnit: AnyUnit,
  targetRawToken: string,
  baseValue: number,
): Option.Option<string> => {
  if (terms.length === 1) {
    const singleOpt = Arr.get(terms, 0);

    if (
      Option.isSome(singleOpt) &&
      RegionalAlternates.isBareUsDefaultToken(singleOpt.value.rawUnitToken)
    ) {
      const ukSourceOpt = RegionalAlternates.ukCounterpartForUnit(singleOpt.value.unit.code);

      if (Option.isSome(ukSourceOpt)) {
        const ukBase = toBaseValue(ukSourceOpt.value, singleOpt.value.sign * singleOpt.value.value);
        const ukOut = fromBaseValue(targetUnit, ukBase);

        if (Number.isFinite(ukOut)) {
          return Option.some(
            `-# UK Imperial (${ukSourceOpt.value.name}): ${DisplayFormatter.formatAdaptiveNumber(ukOut)} ${targetUnit.symbol}`,
          );
        }
      }
    }
  }

  if (RegionalAlternates.isBareUsDefaultToken(targetRawToken)) {
    const ukTargetOpt = RegionalAlternates.ukCounterpartForUnit(targetUnit.code);

    if (Option.isSome(ukTargetOpt)) {
      const ukOut = fromBaseValue(ukTargetOpt.value, baseValue);

      if (Number.isFinite(ukOut)) {
        return Option.some(
          `-# UK Imperial (${ukTargetOpt.value.name}): ${DisplayFormatter.formatAdaptiveNumber(ukOut)} ${ukTargetOpt.value.symbol}`,
        );
      }
    }
  }

  return Option.none();
};

const evaluatePhysicalBound = (
  terms: ReadonlyArray<BoundUnitTerm>,
  target: BoundTarget,
): ExpressionOutcome => {
  let baseValue = 0;

  for (const term of terms) {
    const termBase = toBaseValue(term.unit, term.sign * term.value);

    if (!Number.isFinite(termBase)) {
      return ExpressionOutcome.Failure({
        error: ExpressionError.InvalidValue({
          detail: `Non-finite value for **${term.unit.name}**.`,
        }),
      });
    }

    baseValue += termBase;
  }

  if (!Number.isFinite(baseValue)) {
    return ExpressionOutcome.Failure({
      error: ExpressionError.InvalidValue({ detail: "Result overflowed finite range." }),
    });
  }

  const inputDisplay = formatPhysicalTerms(terms);
  const queryPrefix = formatQueryTerms(terms);
  const firstTermOpt = Arr.get(terms, 0);

  return BoundTarget.$match(target, {
    SingleUnit: ({ unit: targetUnit, rawToken }) => {
      const output = fromBaseValue(targetUnit, baseValue);

      if (!Number.isFinite(output)) {
        return ExpressionOutcome.Failure({
          error: ExpressionError.InvalidValue({
            detail: `Cannot convert to **${targetUnit.name}** (division by zero or non-finite result).`,
          }),
        });
      }

      const outputFormatted = `${DisplayFormatter.formatAdaptiveNumber(output)} ${targetUnit.symbol}`;
      const equation = `${inputDisplay} = ${outputFormatted}`;

      const rateLine = Option.flatMap(firstTermOpt, (firstTerm) => {
        if (terms.length !== 1) {
          return Option.none();
        }

        const policy = DisplayFormatter.policyForUnitPair(firstTerm.unit, targetUnit);
        const linearRateOpt = computeLinearRate(firstTerm.unit, targetUnit);

        return Option.match(linearRateOpt, {
          onNone: () =>
            DisplayFormatter.formatRateLine(
              firstTerm.unit.symbol,
              targetUnit.symbol,
              1,
              policy.rateLineFormat,
            ),
          onSome: (rate) =>
            DisplayFormatter.formatRateLine(
              firstTerm.unit.symbol,
              targetUnit.symbol,
              rate,
              policy.rateLineFormat,
            ),
        });
      });

      const sourceLegend = Option.match(firstTermOpt, {
        onNone: () => "",
        onSome: (firstTerm) =>
          terms.length === 1
            ? `${firstTerm.unit.symbol}: ${firstTerm.unit.name} (${firstTerm.unit.system})`
            : `Compound (${firstTerm.unit.dimension})`,
      });

      const legendLine = `-# ${sourceLegend} · ${targetUnit.symbol}: ${targetUnit.name} (${targetUnit.system})`;
      const alternateLine = computeSideAwareAlternate(terms, targetUnit, rawToken, baseValue);

      return ExpressionOutcome.Success({
        data: {
          inputDisplay,
          outputDisplay: outputFormatted,
          equation,
          rateLine,
          legendLine,
          alternateLine,
          normalizedQuery: `${queryPrefix} -> ${targetUnit.code}`,
        },
      });
    },
    Compound: ({ target: compoundTarget }) => {
      const policy = DisplayFormatter.policyForCompoundTarget(compoundTarget);
      const outputFormatted = DisplayFormatter.formatValue(baseValue, policy.valueFormat);
      const equation = `${inputDisplay} = ${outputFormatted}`;

      const sourceLegend = Option.match(firstTermOpt, {
        onNone: () => "",
        onSome: (firstTerm) =>
          terms.length === 1
            ? `${firstTerm.unit.symbol}: ${firstTerm.unit.name} (${firstTerm.unit.system})`
            : `Compound (${firstTerm.unit.dimension})`,
      });

      const legendLine = `-# ${sourceLegend} · ${compoundTarget.label}: ${compoundTarget.name}`;

      return ExpressionOutcome.Success({
        data: {
          inputDisplay,
          outputDisplay: outputFormatted,
          equation,
          rateLine: Option.none(),
          legendLine,
          alternateLine: Option.none(),
          normalizedQuery: `${queryPrefix} -> ${compoundTarget.label}`,
        },
      });
    },
    Currency: ({ currency }) =>
      ExpressionOutcome.Failure({
        error: ExpressionError.IncompatibleDimensions({
          fromLabel: "physical unit",
          toLabel: `${currency.name} (currency)`,
        }),
      }),
  });
};

const formatCurrencyOutcome = (
  value: number,
  from: CurrencyDefinition,
  to: CurrencyDefinition,
  rateData: FrankfurterRate,
): ExpressionOutcome => {
  const output = value * rateData.rate;

  if (!Number.isFinite(output)) {
    return ExpressionOutcome.Failure({
      error: ExpressionError.InvalidValue({
        detail: "Currency conversion overflowed finite range.",
      }),
    });
  }

  const fromFormatted = DisplayFormatter.formatFixedMinorUnits(value, from.minorUnits);
  const toPolicy = DisplayFormatter.policyForCurrency(to);
  const toFormatted = DisplayFormatter.formatValue(output, toPolicy.valueFormat);
  const inputDisplay = `${fromFormatted} ${from.code}`;
  const outputDisplay = `${toFormatted} ${to.code}`;
  const equation = `${inputDisplay} = ${outputDisplay}`;

  const rateLine = DisplayFormatter.formatRateLine(
    from.code,
    to.code,
    rateData.rate,
    toPolicy.rateLineFormat,
  );

  const legendLine = `-# ${from.code}: ${from.name} (${from.symbol}) · ${to.code}: ${to.name} (${to.symbol}) · Rate as of ${rateData.date} (Frankfurter)`;

  return ExpressionOutcome.Success({
    data: {
      inputDisplay,
      outputDisplay,
      equation,
      rateLine,
      legendLine,
      alternateLine: Option.none(),
      normalizedQuery: `${DisplayFormatter.formatAdaptiveNumber(value).replaceAll(",", "")} ${from.code} -> ${to.code}`,
    },
  });
};

const evaluate = (
  rawInput: string,
  rateFetcher: CurrencyRateFetcher = CurrencyConverter.fetchFromFrankfurter,
): Effect.Effect<ExpressionOutcome> =>
  BindOutcome.$match(ExpressionBinder.bind(rawInput), {
    Err: ({ error }) => Effect.succeed(ExpressionOutcome.Failure({ error })),
    Ok: ({ expr }) =>
      BoundExpression.$match(expr, {
        Physical: ({ terms, target }) =>
          Option.match(target, {
            onNone: () =>
              Effect.succeed(
                ExpressionOutcome.Failure({
                  error: ExpressionError.InvalidSyntax({
                    raw: rawInput,
                    detail:
                      "Specify a target unit with `->` or `to` (for example `5'10\" -> cm` or `178 cm -> ft in`).",
                  }),
                }),
              ),
            onSome: (resolvedTarget) =>
              Effect.succeed(evaluatePhysicalBound(terms, resolvedTarget)),
          }),
        Currency: ({ value, from, target }) =>
          Option.match(target, {
            onNone: () =>
              Effect.succeed(
                ExpressionOutcome.Failure({
                  error: ExpressionError.InvalidSyntax({
                    raw: rawInput,
                    detail:
                      "Specify a target currency with `->` or `to` (for example `$100 -> VND`).",
                  }),
                }),
              ),
            onSome: (to) => {
              if (from.code === to.code) {
                return Effect.succeed(
                  formatCurrencyOutcome(value, from, to, {
                    date: new Date().toISOString().slice(0, 10),
                    base: from.code,
                    quote: to.code,
                    rate: 1,
                  }),
                );
              }

              return rateFetcher(from.code, to.code).pipe(
                Effect.map((rateData) => {
                  CurrencyConverter.seedCachedRate(from.code, to.code, rateData);

                  return formatCurrencyOutcome(value, from, to, rateData);
                }),
                Effect.catchTag("CurrencyFetchError", ({ reason }) =>
                  Effect.succeed(
                    ExpressionOutcome.Failure({
                      error: ExpressionError.CurrencyRateUnavailable({ reason }),
                    }),
                  ),
                ),
              );
            },
          }),
      }),
  });

const evaluateSyncPhysical = (
  terms: ReadonlyArray<BoundUnitTerm>,
  target: BoundTarget,
): ExpressionOutcome => evaluatePhysicalBound(terms, target);

const evaluateSyncCurrency = (
  value: number,
  from: CurrencyDefinition,
  to: CurrencyDefinition,
): Option.Option<ExpressionOutcome> =>
  CurrencyConverter.getCachedRate(from.code, to.code).pipe(
    Option.map((rateData) => formatCurrencyOutcome(value, from, to, rateData)),
  );

export const ExpressionEvaluator = {
  evaluate,
  evaluateSyncPhysical,
  evaluateSyncCurrency,
} as const;
