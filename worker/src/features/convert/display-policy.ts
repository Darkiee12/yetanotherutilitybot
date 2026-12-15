import { Array as Arr, Data, HashMap, Option, String as Str } from "effect";
import { ConvertConstants } from "./constants";
import type { CurrencyDefinition } from "./currency";
import { NumberFormatter } from "./format";
import { Units } from "./units";
import type { AnyUnit, UnitCode, UnitDimension } from "./units";

export interface MixedRadixStep {
  readonly code: UnitCode;
  readonly symbol: string;
  readonly factorToBase: number;
  readonly fractionDigits: number;
}

export interface CompoundTargetDef {
  readonly id: string;
  readonly label: string;
  readonly name: string;
  readonly dimension: UnitDimension;
  readonly steps: ReadonlyArray<MixedRadixStep>;
  readonly aliases: ReadonlyArray<string>;
}

export type ValueFormat = Data.TaggedEnum<{
  readonly AdaptiveSigFigs: {};
  readonly FixedMinorUnits: {
    readonly minorUnits: number;
  };
  readonly FixedDecimals: {
    readonly decimals: number;
  };
  readonly MixedRadix: {
    readonly target: CompoundTargetDef;
  };
}>;

export const ValueFormat = Data.taggedEnum<ValueFormat>();

export type RateLineFormat = Data.TaggedEnum<{
  readonly Direct: {};
  readonly AutoInvertSubUnit: {
    readonly threshold: number;
  };
  readonly Formula: {
    readonly text: string;
  };
  readonly None: {};
}>;

export const RateLineFormat = Data.taggedEnum<RateLineFormat>();

export interface DisplayPolicy {
  readonly valueFormat: ValueFormat;
  readonly rateLineFormat: RateLineFormat;
}

const COMPOUND_TARGETS: ReadonlyArray<CompoundTargetDef> = [
  {
    id: "ft_in",
    label: "ft in",
    name: "Feet & Inches",
    dimension: "distance",
    steps: [
      { code: "ft", symbol: "ft", factorToBase: 0.3048, fractionDigits: 0 },
      { code: "in", symbol: "in", factorToBase: 0.0254, fractionDigits: 1 },
    ],
    aliases: ["ft in", "ft'in\"", "ft' in\"", "ft+in", "feet and inches", "feet inches", "ftin"],
  },
  {
    id: "lb_oz",
    label: "lb oz",
    name: "Pounds & Ounces",
    dimension: "mass",
    steps: [
      { code: "lb", symbol: "lb", factorToBase: 0.453_592_37, fractionDigits: 0 },
      { code: "oz", symbol: "oz", factorToBase: 0.028_349_523_125, fractionDigits: 1 },
    ],
    aliases: ["lb oz", "lbs oz", "lb+oz", "pounds and ounces", "pounds ounces", "lboz"],
  },
  {
    id: "st_lb",
    label: "st lb",
    name: "Stone & Pounds",
    dimension: "mass",
    steps: [
      { code: "st", symbol: "st", factorToBase: 6.350_293_18, fractionDigits: 0 },
      { code: "lb", symbol: "lb", factorToBase: 0.453_592_37, fractionDigits: 1 },
    ],
    aliases: ["st lb", "st lbs", "st+lb", "stone and pounds", "stone pounds", "stlb"],
  },
  {
    id: "h_m_s",
    label: "h m s",
    name: "Hours, Minutes & Seconds",
    dimension: "time",
    steps: [
      { code: "h", symbol: "h", factorToBase: 3_600, fractionDigits: 0 },
      { code: "min", symbol: "m", factorToBase: 60, fractionDigits: 0 },
      { code: "s", symbol: "s", factorToBase: 1, fractionDigits: 1 },
    ],
    aliases: ["h m s", "hms", "hr min s", "h min s", "hours minutes seconds"],
  },
];

const COMPOUND_BY_KEY = HashMap.fromIterable<string, CompoundTargetDef>(
  Arr.flatMap(COMPOUND_TARGETS, (target) => [
    [target.id.toLowerCase(), target] as const,
    [target.label.toLowerCase(), target] as const,
    ...Arr.map(target.aliases, (alias) => [alias.toLowerCase(), target] as const),
  ]),
);

const lookupCompoundTarget = (token: string): Option.Option<CompoundTargetDef> => {
  const normalized = Str.trim(token).toLowerCase().replace(/\s+/gu, " ");

  if (normalized.length === 0) {
    return Option.none();
  }

  return HashMap.get(COMPOUND_BY_KEY, normalized);
};

const compoundTargetsForDimension = (dimension: UnitDimension): ReadonlyArray<CompoundTargetDef> =>
  Arr.filter(COMPOUND_TARGETS, (target) => target.dimension === dimension);

export const CompoundTargetCatalog = {
  all: COMPOUND_TARGETS,
  lookup: lookupCompoundTarget,
  forDimension: compoundTargetsForDimension,
} as const;

const BARE_US_DEFAULT_ALIASES = new Set<string>([
  "gal",
  "gallon",
  "gallons",
  "pt",
  "pint",
  "pints",
  "qt",
  "quart",
  "quarts",
  "fl oz",
  "floz",
  "mpg",
  "ton",
  "tons",
]);

const US_TO_UK_COUNTERPART = HashMap.fromIterable<UnitCode, UnitCode>([
  ["gal_us", "gal_uk"],
  ["pt_us", "pt_uk"],
  ["qt_us", "qt_uk"],
  ["fl_oz_us", "fl_oz_uk"],
  ["mpg_us", "mpg_uk"],
  ["ton_us", "ton_uk"],
]);

const isBareUsDefaultToken = (rawToken: string): boolean =>
  BARE_US_DEFAULT_ALIASES.has(Str.trim(rawToken).toLowerCase().replace(/\s+/gu, " "));

const ukCounterpartForUnit = (code: UnitCode): Option.Option<AnyUnit> =>
  HashMap.get(US_TO_UK_COUNTERPART, code).pipe(Option.flatMap((ukCode) => Units.lookup(ukCode)));

export const RegionalAlternates = {
  isBareUsDefaultToken,
  ukCounterpartForUnit,
} as const;

const groupIntegerDigits = (intPart: string): string => {
  const isNegative = intPart.startsWith("-");
  const digits = isNegative ? intPart.slice(1) : intPart;

  if (digits.length < 4) {
    return intPart;
  }

  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ",");

  return isNegative ? `-${grouped}` : grouped;
};

const formatGroupedDecimalString = (raw: string): string => {
  const parts = Str.split(".")(raw);
  const intPart = Option.getOrElse(Arr.get(parts, 0), () => "0");
  const fracPart = Arr.get(parts, 1);

  return Option.match(fracPart, {
    onNone: () => groupIntegerDigits(intPart),
    onSome: (frac) => `${groupIntegerDigits(intPart)}.${frac}`,
  });
};

const trimTrailingFractionZeros = (raw: string): string => {
  if (!raw.includes(".")) {
    return raw;
  }

  return raw.replace(/\.?0+$/u, "");
};

const normalizeSignedZero = (value: number): number =>
  Object.is(value, -0) || value === 0 ? 0 : value;

const formatAdaptiveNumber = (value: number): string => {
  const normalized = normalizeSignedZero(value);

  if (normalized === 0) {
    return "0";
  }

  const abs = Math.abs(normalized);

  if (
    abs >= ConvertConstants.SCIENTIFIC_UPPER_BOUND ||
    abs < ConvertConstants.SCIENTIFIC_LOWER_BOUND
  ) {
    return NumberFormatter.format(normalized);
  }

  const precise = Number(normalized.toPrecision(6)).toString();

  if (precise.includes("e") || precise.includes("E")) {
    return NumberFormatter.format(normalized);
  }

  return formatGroupedDecimalString(trimTrailingFractionZeros(precise));
};

const formatFixedMinorUnits = (value: number, minorUnits: number): string => {
  const normalized = normalizeSignedZero(value);

  if (normalized === 0) {
    return minorUnits === 0 ? "0" : (0).toFixed(minorUnits);
  }

  const abs = Math.abs(normalized);
  const smallestUnit = Math.pow(10, -minorUnits);

  if (abs < smallestUnit) {
    return formatAdaptiveNumber(normalized);
  }

  const fixed = normalized.toFixed(minorUnits);

  return formatGroupedDecimalString(fixed);
};

const formatFixedDecimals = (value: number, decimals: number): string => {
  const normalized = normalizeSignedZero(value);
  const fixed = normalized.toFixed(decimals);

  return formatGroupedDecimalString(trimTrailingFractionZeros(fixed));
};

const formatMixedRadix = (baseValue: number, target: CompoundTargetDef): string => {
  const normalized = normalizeSignedZero(baseValue);

  if (normalized === 0) {
    const firstStep = Arr.get(target.steps, 0);

    return Option.match(firstStep, {
      onNone: () => "0",
      onSome: (step) => `0 ${step.symbol}`,
    });
  }

  const signPrefix = normalized < 0 ? "-" : "";
  const absBase = Math.abs(normalized);
  const stepCount = target.steps.length;
  const counts: Array<number> = [];
  let remainingBase = absBase;

  for (let i = 0; i < stepCount; i += 1) {
    const stepOpt = Arr.get(target.steps, i);

    if (Option.isNone(stepOpt)) {
      break;
    }

    const step = stepOpt.value;
    const isLast = i === stepCount - 1;

    if (isLast) {
      const scale = Math.pow(10, step.fractionDigits);
      const rounded = Math.round((remainingBase / step.factorToBase) * scale) / scale;

      counts.push(rounded);
    } else {
      const whole = Math.floor(remainingBase / step.factorToBase);

      counts.push(whole);
      remainingBase -= whole * step.factorToBase;
    }
  }

  for (let i = stepCount - 1; i > 0; i -= 1) {
    const currentStepOpt = Arr.get(target.steps, i);
    const parentStepOpt = Arr.get(target.steps, i - 1);
    const currentCount = counts[i];
    const parentCount = counts[i - 1];

    if (
      Option.isSome(currentStepOpt) &&
      Option.isSome(parentStepOpt) &&
      currentCount !== undefined &&
      parentCount !== undefined
    ) {
      const ratio = parentStepOpt.value.factorToBase / currentStepOpt.value.factorToBase;

      if (currentCount >= ratio - 1e-9) {
        const carry = Math.floor((currentCount + 1e-9) / ratio);

        counts[i - 1] = parentCount + carry;
        counts[i] = Math.max(0, currentCount - carry * ratio);
      }
    }
  }

  const parts: Array<string> = [];

  for (let i = 0; i < stepCount; i += 1) {
    const stepOpt = Arr.get(target.steps, i);
    const count = counts[i];

    if (Option.isSome(stepOpt) && count !== undefined) {
      const step = stepOpt.value;
      const isLast = i === stepCount - 1;

      if (count !== 0 || isLast || parts.length > 0) {
        const formattedCount = isLast
          ? formatFixedDecimals(count, step.fractionDigits)
          : groupIntegerDigits(String(Math.round(count)));

        parts.push(`${formattedCount} ${step.symbol}`);
      }
    }
  }

  return `${signPrefix}${parts.join(" ")}`;
};

const formatValue = (value: number, format: ValueFormat): string =>
  ValueFormat.$match(format, {
    AdaptiveSigFigs: () => formatAdaptiveNumber(value),
    FixedMinorUnits: ({ minorUnits }) => formatFixedMinorUnits(value, minorUnits),
    FixedDecimals: ({ decimals }) => formatFixedDecimals(value, decimals),
    MixedRadix: ({ target }) => formatMixedRadix(value, target),
  });

const formatCurrencyRateNumber = (rate: number): string => {
  const abs = Math.abs(rate);

  if (abs >= 100) {
    return formatFixedDecimals(rate, 2);
  }

  if (abs >= 1) {
    return formatFixedDecimals(rate, 4);
  }

  return formatAdaptiveNumber(rate);
};

const formatRateLine = (
  fromSymbol: string,
  toSymbol: string,
  rate: number,
  policy: RateLineFormat,
): Option.Option<string> =>
  RateLineFormat.$match(policy, {
    None: () => Option.none(),
    Formula: ({ text }) => Option.some(text),
    Direct: () => Option.some(`1 ${fromSymbol} = ${formatAdaptiveNumber(rate)} ${toSymbol}`),
    AutoInvertSubUnit: ({ threshold }) => {
      if (rate > 0 && rate < threshold) {
        const inverted = 1 / rate;

        return Option.some(`1 ${toSymbol} = ${formatCurrencyRateNumber(inverted)} ${fromSymbol}`);
      }

      return Option.some(`1 ${fromSymbol} = ${formatCurrencyRateNumber(rate)} ${toSymbol}`);
    },
  });

const formulaForPair = (from: AnyUnit, to: AnyUnit): Option.Option<string> => {
  if (from.code === "C" && to.code === "F") {
    return Option.some("Formula: °F = (°C × 9/5) + 32");
  }

  if (from.code === "F" && to.code === "C") {
    return Option.some("Formula: °C = (°F − 32) × 5/9");
  }

  if (from.code === "C" && to.code === "K") {
    return Option.some("Formula: K = °C + 273.15");
  }

  if (from.code === "K" && to.code === "C") {
    return Option.some("Formula: °C = K − 273.15");
  }

  if (from.code === "F" && to.code === "K") {
    return Option.some("Formula: K = (°F − 32) × 5/9 + 273.15");
  }

  if (from.code === "K" && to.code === "F") {
    return Option.some("Formula: °F = (K − 273.15) × 9/5 + 32");
  }

  if (from.code === "mpg_us" && to.code === "L_100km") {
    return Option.some("Formula: L/100km = 235.214583 ÷ mpg (US)");
  }

  if (from.code === "L_100km" && to.code === "mpg_us") {
    return Option.some("Formula: mpg (US) = 235.214583 ÷ L/100km");
  }

  if (from.code === "mpg_uk" && to.code === "L_100km") {
    return Option.some("Formula: L/100km = 282.480936 ÷ mpg (UK)");
  }

  if (from.code === "L_100km" && to.code === "mpg_uk") {
    return Option.some("Formula: mpg (UK) = 282.480936 ÷ L/100km");
  }

  return Option.none();
};

const policyForCurrency = (to: CurrencyDefinition): DisplayPolicy => ({
  valueFormat: ValueFormat.FixedMinorUnits({ minorUnits: to.minorUnits }),
  rateLineFormat: RateLineFormat.AutoInvertSubUnit({
    threshold: ConvertConstants.AUTO_INVERT_RATE_THRESHOLD,
  }),
});

const policyForUnitPair = (from: AnyUnit, to: AnyUnit): DisplayPolicy => {
  const formulaOpt = formulaForPair(from, to);

  if (Option.isSome(formulaOpt)) {
    return {
      valueFormat: ValueFormat.AdaptiveSigFigs(),
      rateLineFormat: RateLineFormat.Formula({ text: formulaOpt.value }),
    };
  }

  return {
    valueFormat: ValueFormat.AdaptiveSigFigs(),
    rateLineFormat: RateLineFormat.AutoInvertSubUnit({
      threshold: ConvertConstants.AUTO_INVERT_RATE_THRESHOLD,
    }),
  };
};

const policyForCompoundTarget = (target: CompoundTargetDef): DisplayPolicy => ({
  valueFormat: ValueFormat.MixedRadix({ target }),
  rateLineFormat: RateLineFormat.None(),
});

export const DisplayFormatter = {
  formatAdaptiveNumber,
  formatFixedMinorUnits,
  formatFixedDecimals,
  formatMixedRadix,
  formatValue,
  formatRateLine,
  formulaForPair,
  policyForCurrency,
  policyForUnitPair,
  policyForCompoundTarget,
} as const;
