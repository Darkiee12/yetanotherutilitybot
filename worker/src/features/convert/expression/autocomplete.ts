import { Array as Arr, Option, String as Str } from "effect";
import type { AutocompleteChoice } from "@/features/convert/autocomplete";
import { ConvertConstants } from "@/features/convert/constants";
import { CurrencyCatalog } from "@/features/convert/currency";
import type { CurrencyCode, CurrencyDefinition } from "@/features/convert/currency";
import { CompoundTargetCatalog, DisplayFormatter } from "@/features/convert/display-policy";
import { Units } from "@/features/convert/units";
import type { UnitCode, UnitDimension } from "@/features/convert/units";
import { BoundExpression, BoundTarget, ExpressionOutcome } from "./ast";
import type { BoundUnitTerm } from "./ast";
import { BindOutcome, ExpressionBinder } from "./binder";
import { ExpressionEvaluator } from "./evaluator";

const clamp = (text: string): string => text.slice(0, ConvertConstants.AUTOCOMPLETE_LABEL_MAX);

const defaultChoices = (): ReadonlyArray<AutocompleteChoice> =>
  Arr.map(ConvertConstants.DEFAULT_EXPRESSIONS, ([value, label]) => ({
    name: clamp(label),
    value: clamp(value),
  })).slice(0, ConvertConstants.AUTOCOMPLETE_LIMIT);

const DEFAULT_CURRENCY_TARGETS: ReadonlyArray<CurrencyCode> = [
  "USD",
  "EUR",
  "VND",
  "GBP",
  "JPY",
  "AUD",
  "CAD",
];

const DEFAULT_UNIT_TARGETS: Readonly<Partial<Record<UnitDimension, ReadonlyArray<UnitCode>>>> = {
  distance: ["cm", "m", "km", "ft", "in", "mi"],
  mass: ["kg", "g", "lb", "oz", "st"],
  temperature: ["C", "F", "K"],
  volume: ["L", "mL", "gal_us", "fl_oz_us", "cup"],
  time: ["s", "min", "h", "d"],
  speed: ["km_h", "mph", "m_s", "kn"],
  area: ["m2", "ft2", "km2", "ac", "ha"],
  data_storage: ["MB", "MiB", "GB", "GiB", "TB", "TiB"],
  fuel: ["L_100km", "mpg_us", "km_L", "mpg_uk"],
};

const choiceFromOutcome = (outcome: ExpressionOutcome): Option.Option<AutocompleteChoice> =>
  ExpressionOutcome.$match(outcome, {
    Failure: () => Option.none(),
    Success: ({ data }) =>
      Option.some({
        name: clamp(`${data.inputDisplay} = ${data.outputDisplay}`),
        value: clamp(data.normalizedQuery),
      }),
  });

const suggestPhysicalTargets = (
  dimension: UnitDimension,
  terms: ReadonlyArray<BoundUnitTerm>,
): ReadonlyArray<AutocompleteChoice> => {
  const choices: Array<AutocompleteChoice> = [];

  const singleSourceCode =
    terms.length === 1 ? Option.map(Arr.get(terms, 0), (t) => t.unit.code) : Option.none();

  const compoundTargets = CompoundTargetCatalog.forDimension(dimension);

  for (const compound of compoundTargets) {
    const outcome = ExpressionEvaluator.evaluateSyncPhysical(
      terms,
      BoundTarget.Compound({ target: compound, rawToken: compound.label }),
    );

    const choiceOpt = choiceFromOutcome(outcome);

    if (Option.isSome(choiceOpt)) {
      choices.push(choiceOpt.value);
    }
  }

  const preferredCodes = DEFAULT_UNIT_TARGETS[dimension] ?? [];
  const preferredUnits = Arr.getSomes(Arr.map(preferredCodes, (code) => Units.lookup(code)));

  const pool =
    preferredUnits.length > 0 ? preferredUnits : Units.byDimension[dimension].slice(0, 6);

  for (const unit of pool) {
    if (Option.isSome(singleSourceCode) && singleSourceCode.value === unit.code) {
      continue;
    }

    const outcome = ExpressionEvaluator.evaluateSyncPhysical(
      terms,
      BoundTarget.SingleUnit({ unit, rawToken: unit.code }),
    );

    const choiceOpt = choiceFromOutcome(outcome);

    if (Option.isSome(choiceOpt)) {
      choices.push(choiceOpt.value);
    }
  }

  return Arr.dedupeWith(choices, (a, b) => a.value === b.value).slice(
    0,
    ConvertConstants.AUTOCOMPLETE_LIMIT,
  );
};

const suggestCurrencyTargets = (
  value: number,
  from: CurrencyDefinition,
): ReadonlyArray<AutocompleteChoice> => {
  const choices: Array<AutocompleteChoice> = [];
  const inputNum = DisplayFormatter.formatAdaptiveNumber(value).replaceAll(",", "");

  for (const code of DEFAULT_CURRENCY_TARGETS) {
    if (code === from.code) {
      continue;
    }

    const toOpt = CurrencyCatalog.lookup(code);

    if (Option.isNone(toOpt)) {
      continue;
    }

    const cachedOutcomeOpt = ExpressionEvaluator.evaluateSyncCurrency(value, from, toOpt.value);

    const choice = Option.match(cachedOutcomeOpt, {
      onSome: (outcome) =>
        Option.getOrElse(choiceFromOutcome(outcome), () => ({
          name: clamp(`${inputNum} ${from.code} -> ${toOpt.value.code} (${toOpt.value.name})`),
          value: clamp(`${inputNum} ${from.code} -> ${toOpt.value.code}`),
        })),
      onNone: () => ({
        name: clamp(`${inputNum} ${from.code} -> ${toOpt.value.code} (${toOpt.value.name})`),
        value: clamp(`${inputNum} ${from.code} -> ${toOpt.value.code}`),
      }),
    });

    choices.push(choice);
  }

  return choices.slice(0, ConvertConstants.AUTOCOMPLETE_LIMIT);
};

const suggest = (rawQuery: string): ReadonlyArray<AutocompleteChoice> => {
  const trimmed = Str.trim(rawQuery);

  if (trimmed.length === 0) {
    return defaultChoices();
  }

  return BindOutcome.$match(ExpressionBinder.bind(trimmed), {
    Err: () => defaultChoices(),
    Ok: ({ expr }) =>
      BoundExpression.$match(expr, {
        Physical: ({ dimension, terms, target }) =>
          Option.match(target, {
            onNone: () => suggestPhysicalTargets(dimension, terms),
            onSome: (resolvedTarget) => {
              const primaryOpt = choiceFromOutcome(
                ExpressionEvaluator.evaluateSyncPhysical(terms, resolvedTarget),
              );

              return Option.match(primaryOpt, {
                onNone: () => suggestPhysicalTargets(dimension, terms),
                onSome: (primary) => [primary],
              });
            },
          }),
        Currency: ({ value, from, target }) =>
          Option.match(target, {
            onNone: () => suggestCurrencyTargets(value, from),
            onSome: (to) => {
              const inputNum = DisplayFormatter.formatAdaptiveNumber(value).replaceAll(",", "");
              const cachedOpt = ExpressionEvaluator.evaluateSyncCurrency(value, from, to);

              const primary = Option.match(cachedOpt, {
                onSome: (outcome) =>
                  Option.getOrElse(choiceFromOutcome(outcome), () => ({
                    name: clamp(`${inputNum} ${from.code} -> ${to.code} (fetch live rate)`),
                    value: clamp(`${inputNum} ${from.code} -> ${to.code}`),
                  })),
                onNone: () => ({
                  name: clamp(`${inputNum} ${from.code} -> ${to.code} (fetch live rate)`),
                  value: clamp(`${inputNum} ${from.code} -> ${to.code}`),
                }),
              });

              return [primary];
            },
          }),
      }),
  });
};

export const ExpressionAutocomplete = {
  suggest,
  defaultChoices,
} as const;
