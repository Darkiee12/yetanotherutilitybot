import { Array as Arr, HashMap, Option, String as Str } from "effect";
import { ConvertConstants } from "./constants";
import type { CurrencyDefinition } from "./currency";
import type { AnyUnit } from "./units";

const SUPERSCRIPT_MAP = HashMap.fromIterable<string, string>([
  ["-", "⁻"],
  ["0", "⁰"],
  ["1", "¹"],
  ["2", "²"],
  ["3", "³"],
  ["4", "⁴"],
  ["5", "⁵"],
  ["6", "⁶"],
  ["7", "⁷"],
  ["8", "⁸"],
  ["9", "⁹"],
] as const);

const toSuperscript = (exponent: number): string =>
  Arr.map(Str.split("")(String(exponent)), (ch) =>
    Option.getOrElse(HashMap.get(SUPERSCRIPT_MAP, ch), () => ch),
  ).join("");

const trimTrailingZeros = (mantissa: string): string => {
  if (!mantissa.includes(".")) {
    return mantissa;
  }

  return mantissa.replace(/\.?0+$/u, "");
};

const formatScientific = (value: number): string => {
  const parts = Str.split("e")(value.toExponential(ConvertConstants.SCIENTIFIC_FRACTION_DIGITS));
  const rawMantissa = Option.getOrElse(Arr.get(parts, 0), () => "0");
  const rawExponent = Option.getOrElse(Arr.get(parts, 1), () => "0");
  const mantissa = trimTrailingZeros(rawMantissa);
  const exponent = Number.parseInt(rawExponent, 10);

  return `${mantissa} · 10${toSuperscript(exponent)}`;
};

const format = (value: number): string => {
  if (Object.is(value, -0) || value === 0) {
    return "0";
  }

  const abs = Math.abs(value);

  if (
    abs >= ConvertConstants.SCIENTIFIC_UPPER_BOUND ||
    abs < ConvertConstants.SCIENTIFIC_LOWER_BOUND
  ) {
    return formatScientific(value);
  }

  return Number(value.toPrecision(ConvertConstants.DISPLAY_SIGNIFICANT_DIGITS)).toString();
};

const formatEquation = (input: number, output: number, from: AnyUnit, to: AnyUnit): string =>
  `${format(input)} ${from.symbol} = ${format(output)} ${to.symbol}`;

const formatUnitLegend = (from: AnyUnit, to: AnyUnit): string =>
  `-# ${from.symbol}: ${from.name} (${from.system}) · ${to.symbol}: ${to.name} (${to.system})`;

const formatCurrencyEquation = (
  input: number,
  output: number,
  from: CurrencyDefinition,
  to: CurrencyDefinition,
): string => `${format(input)} ${from.code} = ${format(output)} ${to.code}`;

const formatCurrencyLegend = (
  from: CurrencyDefinition,
  to: CurrencyDefinition,
  rateDate: string,
): string =>
  `-# ${from.code}: ${from.name} (${from.symbol}) · ${to.code}: ${to.name} (${to.symbol}) · Rate as of ${rateDate} (Frankfurter)`;

export const NumberFormatter = {
  toSuperscript,
  format,
  formatEquation,
  formatUnitLegend,
  formatCurrencyEquation,
  formatCurrencyLegend,
} as const;
