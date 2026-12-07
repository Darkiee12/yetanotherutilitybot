import { Array as Arr, Data, Option, Order } from "effect";
import { ConvertConstants } from "./constants";
import { type UnitDefinition, Units } from "./units";

export interface AutocompleteChoice {
  readonly name: string;
  readonly value: string;
}

export interface UnitPair {
  readonly from: UnitDefinition;
  readonly to: UnitDefinition;
}

export type ConversionOutcome = Data.TaggedEnum<{
  readonly Success: {
    readonly input: number;
    readonly output: number;
    readonly from: UnitDefinition;
    readonly to: UnitDefinition;
  };
  readonly InvalidSyntax: {
    readonly raw: string;
  };
  readonly UnknownUnit: {
    readonly token: string;
  };
  readonly IncompatibleDimensions: {
    readonly from: UnitDefinition;
    readonly to: UnitDefinition;
  };
}>;

export const ConversionOutcome = Data.taggedEnum<ConversionOutcome>();

const formatPairValue = (from: UnitDefinition, to: UnitDefinition): string =>
  `${from.code} -> ${to.code}`;

const formatPairLabel = (from: UnitDefinition, to: UnitDefinition): string =>
  `${from.symbol} -> ${to.symbol} (${from.name} to ${to.name})`.slice(0, 100);

const toChoice = (from: UnitDefinition, to: UnitDefinition): AutocompleteChoice => ({
  name: formatPairLabel(from, to),
  value: formatPairValue(from, to),
});

const matchesQuery = (unit: UnitDefinition, queryLower: string): boolean => {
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

const unitScore = (unit: UnitDefinition, queryLower: string): number => {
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

const orderByScore = (queryLower: string): Order.Order<UnitDefinition> =>
  Order.mapInput(Order.Number, (unit: UnitDefinition) => unitScore(unit, queryLower));

const searchUnits = (query: string): ReadonlyArray<UnitDefinition> => {
  const queryLower = query.trim().toLowerCase();
  const matched = Arr.filter(Units.all, (unit) => matchesQuery(unit, queryLower));

  return Arr.sort(matched, orderByScore(queryLower));
};

interface SplitPairQuery {
  readonly left: string;
  readonly right: Option.Option<string>;
}

const splitPairQuery = (raw: string): SplitPairQuery => {
  const trimmed = raw.trim();
  const arrowMatch = /^(.*?)\s*(?:->|=>|→)\s*(.*)$/u.exec(trimmed);

  if (arrowMatch !== null) {
    return {
      left: (arrowMatch[1] ?? "").trim(),
      right: Option.some((arrowMatch[2] ?? "").trim()),
    };
  }

  const toWordMatch = /^(\S+)\s+to(?:\s+(.*))?$/iu.exec(trimmed);

  if (toWordMatch !== null) {
    return {
      left: (toWordMatch[1] ?? "").trim(),
      right: Option.some((toWordMatch[2] ?? "").trim()),
    };
  }

  const spaceMatch = /^(\S+)\s+(\S.*)$/u.exec(trimmed);

  if (spaceMatch !== null) {
    return {
      left: (spaceMatch[1] ?? "").trim(),
      right: Option.some((spaceMatch[2] ?? "").trim()),
    };
  }

  return {
    left: trimmed,
    right: Option.none(),
  };
};

const defaultChoices = (): ReadonlyArray<AutocompleteChoice> =>
  Arr.getSomes(
    Arr.map(ConvertConstants.DEFAULT_PAIRS, ([fromCode, toCode]) =>
      Option.all([Units.lookup(fromCode), Units.lookup(toCode)]).pipe(
        Option.map(([from, to]) => toChoice(from, to)),
      ),
    ),
  ).slice(0, ConvertConstants.AUTOCOMPLETE_LIMIT);

const suggest = (rawQuery: string): ReadonlyArray<AutocompleteChoice> => {
  const trimmed = rawQuery.trim();

  if (trimmed.length === 0) {
    return defaultChoices();
  }

  const { left, right } = splitPairQuery(trimmed);

  return Option.match(right, {
    onNone: () => {
      const fromMatches = searchUnits(left).slice(0, 6);
      const choices: Array<AutocompleteChoice> = [];
      const seen = new Set<string>();

      for (const from of fromMatches) {
        const targets = Units.byDimension(from.dimension);

        for (const to of targets) {
          if (to.code === from.code) {
            continue;
          }

          const key = formatPairValue(from, to);

          if (seen.has(key)) {
            continue;
          }

          seen.add(key);
          choices.push(toChoice(from, to));

          if (choices.length >= ConvertConstants.AUTOCOMPLETE_LIMIT) {
            return choices;
          }
        }
      }

      return choices;
    },
    onSome: (rightQuery) => {
      const exactFrom = Units.lookup(left);

      const fromCandidates = Option.match(exactFrom, {
        onSome: (unit) => [unit],
        onNone: () => searchUnits(left).slice(0, 4),
      });

      const rightLower = rightQuery.toLowerCase();
      const choices: Array<AutocompleteChoice> = [];
      const seen = new Set<string>();

      for (const from of fromCandidates) {
        const compatible = Arr.filter(
          Units.byDimension(from.dimension),
          (to) => to.code !== from.code && matchesQuery(to, rightLower),
        );

        const ranked = Arr.sort(compatible, orderByScore(rightLower));

        for (const to of ranked) {
          const key = formatPairValue(from, to);

          if (seen.has(key)) {
            continue;
          }

          seen.add(key);
          choices.push(toChoice(from, to));

          if (choices.length >= ConvertConstants.AUTOCOMPLETE_LIMIT) {
            return choices;
          }
        }
      }

      return choices;
    },
  });
};

const convert = (value: number, rawPair: string): ConversionOutcome => {
  const { left, right } = splitPairQuery(rawPair);

  if (left.length === 0 || Option.isNone(right) || right.value.length === 0) {
    return ConversionOutcome.InvalidSyntax({ raw: rawPair });
  }

  const fromOpt = Units.lookup(left);

  if (Option.isNone(fromOpt)) {
    return ConversionOutcome.UnknownUnit({ token: left });
  }

  const toOpt = Units.lookup(right.value);

  if (Option.isNone(toOpt)) {
    return ConversionOutcome.UnknownUnit({ token: right.value });
  }

  const from = fromOpt.value;
  const to = toOpt.value;

  if (from.dimension !== to.dimension) {
    return ConversionOutcome.IncompatibleDimensions({ from, to });
  }

  const output = to.fromBase(from.toBase(value));

  return ConversionOutcome.Success({
    input: value,
    output,
    from,
    to,
  });
};

const formatNumber = (value: number): string => {
  if (Object.is(value, -0) || value === 0) {
    return "0";
  }

  const abs = Math.abs(value);

  if (
    abs >= ConvertConstants.SCIENTIFIC_UPPER_BOUND ||
    abs < ConvertConstants.SCIENTIFIC_LOWER_BOUND
  ) {
    return value.toExponential(ConvertConstants.SCIENTIFIC_FRACTION_DIGITS);
  }

  return Number(value.toPrecision(ConvertConstants.DISPLAY_SIGNIFICANT_DIGITS)).toString();
};

export const ConvertEngine = {
  suggest,
  convert,
  formatNumber,
} as const;
