import { Array as Arr, Option, Order, String as Str } from "effect";
import { ConvertConstants } from "./constants";
import { CurrencyCatalog } from "./currency";
import type { CurrencyDefinition } from "./currency";
import { PairParser, PairQuery } from "./parser";
import { Units } from "./units";
import type { AnyUnit } from "./units";

export interface AutocompleteChoice {
  readonly name: string;
  readonly value: string;
}

const formatPairValue = (from: AnyUnit, to: AnyUnit): string => `${from.code} -> ${to.code}`;

const formatPairLabel = (from: AnyUnit, to: AnyUnit): string =>
  `${from.symbol} -> ${to.symbol} (${from.name} to ${to.name})`.slice(
    0,
    ConvertConstants.AUTOCOMPLETE_LABEL_MAX,
  );

const toChoice = (from: AnyUnit, to: AnyUnit): AutocompleteChoice => ({
  name: formatPairLabel(from, to),
  value: formatPairValue(from, to),
});

const toCurrencyChoice = (
  from: CurrencyDefinition,
  to: CurrencyDefinition,
): AutocompleteChoice => ({
  name: `${from.code} -> ${to.code} (${from.name} to ${to.name})`.slice(
    0,
    ConvertConstants.AUTOCOMPLETE_LABEL_MAX,
  ),
  value: `${from.code} -> ${to.code}`,
});

const matchesQuery = (unit: AnyUnit, queryLower: string): boolean => {
  if (queryLower.length === 0) {
    return true;
  }

  return (
    unit.code.toLowerCase().includes(queryLower) ||
    unit.symbol.toLowerCase().includes(queryLower) ||
    unit.name.toLowerCase().includes(queryLower) ||
    unit.dimension.includes(queryLower) ||
    unit.system.toLowerCase().includes(queryLower) ||
    Arr.some(unit.aliases, (alias) => alias.toLowerCase().includes(queryLower))
  );
};

const scoreUnit = (unit: AnyUnit, queryLower: string): number => {
  const codeLower = unit.code.toLowerCase();
  const symbolLower = unit.symbol.toLowerCase();

  if (codeLower === queryLower || symbolLower === queryLower) {
    return unit.priority;
  }

  if (codeLower.startsWith(queryLower) || symbolLower.startsWith(queryLower)) {
    return 1_000 + unit.priority;
  }

  if (unit.name.toLowerCase().startsWith(queryLower)) {
    return 2_000 + unit.priority;
  }

  return 3_000 + unit.priority;
};

const orderByScore = (queryLower: string): Order.Order<AnyUnit> =>
  Order.mapInput(Order.Number, (unit: AnyUnit) => scoreUnit(unit, queryLower));

const searchUnits = (query: string): ReadonlyArray<AnyUnit> => {
  const queryLower = Str.trim(query).toLowerCase();
  const matched = Arr.filter(Units.all, (unit) => matchesQuery(unit, queryLower));

  return Arr.sort(matched, orderByScore(queryLower));
};

const dedupeAndCap = (
  choices: ReadonlyArray<AutocompleteChoice>,
): ReadonlyArray<AutocompleteChoice> =>
  Arr.dedupeWith(choices, (a, b) => a.value === b.value).slice(
    0,
    ConvertConstants.AUTOCOMPLETE_LIMIT,
  );

const resolveDefaultChoice = (
  fromCode: string,
  toCode: string,
): Option.Option<AutocompleteChoice> =>
  Option.all([Units.lookup(fromCode), Units.lookup(toCode)]).pipe(
    Option.map(([from, to]) => toChoice(from, to)),
    Option.orElse(() =>
      Option.all([CurrencyCatalog.lookup(fromCode), CurrencyCatalog.lookup(toCode)]).pipe(
        Option.map(([from, to]) => toCurrencyChoice(from, to)),
      ),
    ),
  );

const defaultChoices = (): ReadonlyArray<AutocompleteChoice> =>
  Arr.getSomes(
    Arr.map(ConvertConstants.DEFAULT_PAIRS, ([fromCode, toCode]) =>
      resolveDefaultChoice(fromCode, toCode),
    ),
  ).slice(0, ConvertConstants.AUTOCOMPLETE_LIMIT);

const targetsForUnit = (from: AnyUnit, rightLower: string): ReadonlyArray<AutocompleteChoice> => {
  const compatible = Arr.filter(Units.compatibleTargets(from), (to) =>
    matchesQuery(to, rightLower),
  );

  const ranked = Arr.sort(compatible, orderByScore(rightLower));

  return Arr.map(ranked, (to) => toChoice(from, to));
};

const targetsForCurrency = (
  from: CurrencyDefinition,
  rightLower: string,
): ReadonlyArray<AutocompleteChoice> => {
  const compatible = Arr.filter(CurrencyCatalog.compatibleTargets(from), (to) =>
    CurrencyCatalog.matchesQuery(to, rightLower),
  );

  const ranked = Arr.sort(compatible, CurrencyCatalog.orderByScore(rightLower));

  return Arr.map(ranked, (to) => toCurrencyChoice(from, to));
};

const suggestForSingle = (left: string): ReadonlyArray<AutocompleteChoice> => {
  const currencySources = CurrencyCatalog.search(left).slice(
    0,
    ConvertConstants.SINGLE_QUERY_SOURCE_LIMIT,
  );

  const unitSources = searchUnits(left).slice(0, ConvertConstants.SINGLE_QUERY_SOURCE_LIMIT);

  const currencyChoices = Arr.flatMap(currencySources, (from) => targetsForCurrency(from, ""));
  const unitChoices = Arr.flatMap(unitSources, (from) => targetsForUnit(from, ""));

  return dedupeAndCap([...currencyChoices, ...unitChoices]);
};

const suggestForPair = (left: string, right: string): ReadonlyArray<AutocompleteChoice> => {
  const rightLower = Str.trim(right).toLowerCase();

  const exactCurrency = CurrencyCatalog.lookup(left);

  if (Option.isSome(exactCurrency)) {
    return dedupeAndCap(targetsForCurrency(exactCurrency.value, rightLower));
  }

  const exactUnit = Units.lookup(left);

  if (Option.isSome(exactUnit)) {
    return dedupeAndCap(targetsForUnit(exactUnit.value, rightLower));
  }

  const currencySources = CurrencyCatalog.search(left).slice(
    0,
    ConvertConstants.PAIR_QUERY_SOURCE_LIMIT,
  );

  const unitSources = searchUnits(left).slice(0, ConvertConstants.PAIR_QUERY_SOURCE_LIMIT);

  const currencyChoices = Arr.flatMap(currencySources, (from) =>
    targetsForCurrency(from, rightLower),
  );

  const unitChoices = Arr.flatMap(unitSources, (from) => targetsForUnit(from, rightLower));

  return dedupeAndCap([...currencyChoices, ...unitChoices]);
};

const suggest = (rawQuery: string): ReadonlyArray<AutocompleteChoice> =>
  PairQuery.$match(PairParser.parse(rawQuery), {
    Empty: () => defaultChoices(),
    Single: ({ left }) => suggestForSingle(left),
    Pair: ({ left, right }) => suggestForPair(left, right),
  });

export const ConvertAutocomplete = {
  scoreUnit,
  searchUnits,
  defaultChoices,
  suggestForSingle,
  suggestForPair,
  suggest,
} as const;
