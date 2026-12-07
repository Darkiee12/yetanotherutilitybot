import { Array as Arr, Option, Order, String as Str } from "effect";
import { ConvertConstants } from "./constants";
import { PairParser, PairQuery } from "./parser";
import { type AnyUnit, Units } from "./units";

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

const defaultChoices = (): ReadonlyArray<AutocompleteChoice> =>
  Arr.getSomes(
    Arr.map(ConvertConstants.DEFAULT_PAIRS, ([fromCode, toCode]) =>
      Option.all([Units.lookup(fromCode), Units.lookup(toCode)]).pipe(
        Option.map(([from, to]) => toChoice(from, to)),
      ),
    ),
  ).slice(0, ConvertConstants.AUTOCOMPLETE_LIMIT);

const targetsForUnit = (from: AnyUnit, rightLower: string): ReadonlyArray<AutocompleteChoice> => {
  const compatible = Arr.filter(Units.compatibleTargets(from), (to) =>
    matchesQuery(to, rightLower),
  );

  const ranked = Arr.sort(compatible, orderByScore(rightLower));

  return Arr.map(ranked, (to) => toChoice(from, to));
};

const suggestForSingle = (left: string): ReadonlyArray<AutocompleteChoice> => {
  const sources = searchUnits(left).slice(0, ConvertConstants.SINGLE_QUERY_SOURCE_LIMIT);
  const expanded = Arr.flatMap(sources, (from) => targetsForUnit(from, ""));

  return dedupeAndCap(expanded);
};

const suggestForPair = (left: string, right: string): ReadonlyArray<AutocompleteChoice> => {
  const rightLower = Str.trim(right).toLowerCase();

  const sources = Option.match(Units.lookup(left), {
    onSome: (exact) => [exact],
    onNone: () => searchUnits(left).slice(0, ConvertConstants.PAIR_QUERY_SOURCE_LIMIT),
  });

  const expanded = Arr.flatMap(sources, (from) => targetsForUnit(from, rightLower));

  return dedupeAndCap(expanded);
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
