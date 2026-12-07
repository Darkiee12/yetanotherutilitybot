import type { CurrencyCode } from "./currency";
import type { UnitCode } from "./units";

type DefaultPairCode = UnitCode | CurrencyCode;

const DEFAULT_PAIRS: ReadonlyArray<readonly [DefaultPairCode, DefaultPairCode]> = [
  ["km", "mi"],
  ["mi", "km"],
  ["m", "ft"],
  ["ft", "m"],
  ["cm", "in"],
  ["in", "cm"],
  ["kg", "lb"],
  ["lb", "kg"],
  ["g", "oz"],
  ["oz", "g"],
  ["C", "F"],
  ["F", "C"],
  ["C", "K"],
  ["L", "gal_us"],
  ["mL", "fl_oz_us"],
  ["m2", "ft2"],
  ["km_h", "mph"],
  ["GB", "GiB"],
  ["MiB", "MB"],
  ["Mbps", "MBps"],
  ["MBps", "Mbps"],
  ["deg", "rad"],
  ["USD", "EUR"],
  ["USD", "VND"],
  ["EUR", "USD"],
];

export const ConvertConstants = {
  COMMAND_NAME: "convert",
  CUSTOM_ID_PREFIX: "convert:",
  OPTION_VALUE: "value",
  OPTION_UNIT: "unit",
  OPTION_EPHEMERAL: "ephemeral",
  AUTOCOMPLETE_LIMIT: 25,
  AUTOCOMPLETE_LABEL_MAX: 100,
  SINGLE_QUERY_SOURCE_LIMIT: 5,
  PAIR_QUERY_SOURCE_LIMIT: 4,
  EMBED_COLOR_SUCCESS: 0x2b8a3e,
  EMBED_COLOR_ERROR: 0xd9480f,
  SCIENTIFIC_UPPER_BOUND: 1e12,
  SCIENTIFIC_LOWER_BOUND: 1e-4,
  SCIENTIFIC_FRACTION_DIGITS: 6,
  DISPLAY_SIGNIFICANT_DIGITS: 10,
  DEFAULT_PAIRS,
} as const;
