import { Array as Arr, HashMap, Option, Order, String as Str } from "effect";
import type { AutocompleteChoice } from "./autocomplete";
import { BaseCatalog } from "./base";
import { ColorCatalog } from "./color";
import { ComplexCatalog } from "./complex";
import { ConvertConstants } from "./constants";
import { CurrencyCatalog } from "./currency";
import { TimeZoneCatalog } from "./timezone";
import { Units } from "./units";
import type { UnitDimension } from "./units";

export interface HelpCategoryEntry {
  readonly code: string;
  readonly label: string;
  readonly priority: number;
  readonly aliases: ReadonlyArray<string>;
}

const DIMENSION_LABELS: Readonly<Record<UnitDimension, string>> = {
  distance: "Distance & Length",
  speed: "Speed & Velocity",
  area: "Area",
  volume: "Volume",
  mass: "Mass & Weight",
  temperature: "Temperature",
  energy: "Energy",
  time: "Time",
  angle: "Angles",
  angular_velocity: "Angular Velocity",
  pressure: "Pressure",
  power: "Power",
  force: "Force",
  torque: "Torque",
  data_storage: "Data Storage (SI & IEC)",
  data_transfer: "Data Transfer & Bandwidth",
  sound: "Sound & Ratio",
  resolution: "Digital Resolution",
  css: "CSS Units",
  frequency: "Frequency & Wavelength",
  fuel: "Fuel Consumption",
  electric_current: "Electric Current",
  electric_potential: "Electric Potential",
  electric_resistance: "Electric Resistance",
  electric_charge: "Electric Charge",
  electric_capacitance: "Electric Capacitance",
  acceleration: "Acceleration",
  density: "Density",
  flow: "Volumetric Flow",
  magnetic_flux_density: "Magnetic Flux Density",
  inductance: "Inductance",
  luminance: "Luminance",
  illuminance: "Illuminance",
  radiation_dose: "Radiation Dose",
  radiation_activity: "Radiation Activity",
  thermal_conductivity: "Thermal Conductivity",
};

const SPECIAL_CATEGORIES: ReadonlyArray<HelpCategoryEntry> = [
  {
    code: "currency",
    label: "Live Currency (Frankfurter v2)",
    priority: 1,
    aliases: ["currencies", "fx", "money", "forex"],
  },
  {
    code: "color",
    label: "Colors (HEX, INT, RGB, HSL, HSV, CMYK, OKLCH)",
    priority: 2,
    aliases: ["colour", "colors", "colours", "hex", "rgb"],
  },
  {
    code: "base",
    label: "Number Bases (Radix 2-36)",
    priority: 3,
    aliases: ["bases", "radix", "binary", "hexadecimal"],
  },
  {
    code: "timezone",
    label: "Timezones (IANA, Abbreviations & UTC Offsets)",
    priority: 4,
    aliases: ["tz", "timezones", "time zone", "clock"],
  },
  {
    code: "complex",
    label: "Complex Numbers (Algebraic, Trig, Polar, Euler)",
    priority: 5,
    aliases: ["complex numbers", "phasor", "polar", "trig", "algebraic"],
  },
];

const DIMENSION_LIST: ReadonlyArray<UnitDimension> = [
  "distance",
  "mass",
  "temperature",
  "volume",
  "area",
  "speed",
  "time",
  "data_storage",
  "data_transfer",
  "angle",
  "angular_velocity",
  "pressure",
  "power",
  "energy",
  "force",
  "torque",
  "frequency",
  "fuel",
  "sound",
  "resolution",
  "css",
  "electric_current",
  "electric_potential",
  "electric_resistance",
  "electric_charge",
  "electric_capacitance",
  "acceleration",
  "density",
  "flow",
  "magnetic_flux_density",
  "inductance",
  "luminance",
  "illuminance",
  "radiation_dose",
  "radiation_activity",
  "thermal_conductivity",
];

const DIMENSION_CATEGORIES: ReadonlyArray<HelpCategoryEntry> = Arr.map(
  DIMENSION_LIST,
  (dim, index) => ({
    code: dim,
    label: DIMENSION_LABELS[dim],
    priority: 10 + index,
    aliases: [dim.replaceAll("_", " "), DIMENSION_LABELS[dim].toLowerCase()],
  }),
);

const ALL_CATEGORIES: ReadonlyArray<HelpCategoryEntry> = [
  ...SPECIAL_CATEGORIES,
  ...DIMENSION_CATEGORIES,
];

const CATEGORY_BY_LOWER = HashMap.fromIterable<string, HelpCategoryEntry>(
  Arr.flatMap(ALL_CATEGORIES, (cat) => [
    [cat.code.toLowerCase(), cat] as const,
    [cat.label.toLowerCase(), cat] as const,
    ...Arr.map(cat.aliases, (alias) => [alias.toLowerCase(), cat] as const),
  ]),
);

const DIMENSION_BY_CODE = HashMap.fromIterable<string, UnitDimension>(
  Arr.map(DIMENSION_LIST, (dim) => [dim, dim] as const),
);

const matchesCategory = (entry: HelpCategoryEntry, queryLower: string): boolean => {
  if (queryLower.length === 0) {
    return true;
  }

  return (
    entry.code.toLowerCase().includes(queryLower) ||
    entry.label.toLowerCase().includes(queryLower) ||
    Arr.some(entry.aliases, (alias) => alias.toLowerCase().includes(queryLower))
  );
};

const scoreCategory = (entry: HelpCategoryEntry, queryLower: string): number => {
  const codeLower = entry.code.toLowerCase();

  if (codeLower === queryLower) {
    return entry.priority;
  }

  if (codeLower.startsWith(queryLower)) {
    return 1_000 + entry.priority;
  }

  if (entry.label.toLowerCase().startsWith(queryLower)) {
    return 2_000 + entry.priority;
  }

  return 3_000 + entry.priority;
};

const orderCategory = (queryLower: string): Order.Order<HelpCategoryEntry> =>
  Order.mapInput(Order.Number, (entry: HelpCategoryEntry) => scoreCategory(entry, queryLower));

const suggestCategories = (query: string): ReadonlyArray<AutocompleteChoice> => {
  const queryLower = Str.trim(query).toLowerCase();
  const matched = Arr.filter(ALL_CATEGORIES, (entry) => matchesCategory(entry, queryLower));
  const ranked = Arr.sort(matched, orderCategory(queryLower));

  return Arr.map(ranked.slice(0, ConvertConstants.AUTOCOMPLETE_LIMIT), (entry) => ({
    name: `${entry.label} (${entry.code})`.slice(0, ConvertConstants.AUTOCOMPLETE_LABEL_MAX),
    value: entry.code,
  }));
};

export interface HelpEmbedContent {
  readonly title: string;
  readonly description: string;
  readonly isError: boolean;
}

const renderOverview = (): HelpEmbedContent => {
  const dimSummary = Arr.map(
    DIMENSION_LIST,
    (dim) => `\`${dim}\` (${Units.byDimension[dim].length})`,
  ).join(" · ");

  const description = [
    "Use `/convert unit value:<input> unit:<from -> to>` for structured pairs or `/convert expression query:<expr>` for natural expressions (e.g. `5'10\" -> cm`, `178 cm -> ft in`, `$100 -> VND`):",
    "",
    `**Physical Units** (${DIMENSION_LIST.length} categories · ${Units.all.length} units)`,
    dimSummary,
    "",
    `**Live Currency** (\`currency\` · ${CurrencyCatalog.all.length} ISO codes via Frankfurter v2)`,
    "e.g. `100` `USD -> VND`, `50` `EUR -> JPY`",
    "",
    `**Colors** (\`color\` · ${ColorCatalog.all.length} formats with live swatch preview)`,
    "Codes: `chex` (`hex`), `int`, `rgb`, `hsl`, `hsv`, `cmyk`, `oklch` — e.g. `#5865F2` `hex -> int`",
    "",
    `**Number Bases** (\`base\` · ${BaseCatalog.all.length} radices, BigInt precision)`,
    "Codes: `bin`, `ter`, `oct`, `dec`, `hex`, `roman`, `b12`, `b32`, `b36`, `b4`..`b35` — e.g. `0xFF` `hex -> dec`, `MMXXVI` `roman -> dec`",
    "",
    `**Timezones** (\`timezone\` · ${TimeZoneCatalog.all.length} curated + any IANA / \`UTC±HH:MM\`)`,
    "Accepts `now`, `14:30`, `9:30pm`, `YYYY-MM-DD HH:MM`, Unix sec/ms, or `<t:unix>` — e.g. `14:30` `ICT -> EST`",
    "",
    `**Complex Numbers** (\`complex\` · ${ComplexCatalog.all.length} forms)`,
    "Codes: `alg`, `trig_deg` (`trig`), `trig_rad`, `polar_deg` (`polar`), `polar_rad`, `exp_rad` (`exp`), `exp_deg` — e.g. `3+4i` `alg -> trig`, `5 @ 45` `polar -> alg`",
    "",
    "-# Tip: Run `/convert help category:<name>` to list every unit in a specific category.",
  ].join("\n");

  return {
    title: "Supported /convert Categories",
    description,
    isError: false,
  };
};

const renderDimension = (dimension: UnitDimension): HelpEmbedContent => {
  const units = Units.byDimension[dimension];
  const lines = Arr.map(units, (u) => `\`${u.code}\` (${u.symbol}) — ${u.name} [${u.system}]`);

  return {
    title: `${DIMENSION_LABELS[dimension]} (${units.length} units)`,
    description: `${lines.join("\n")}\n\n-# Use \`/convert unit value:<number> unit:<from -> to>\``,
    isError: false,
  };
};

const renderSpecialCategory = (code: string): Option.Option<HelpEmbedContent> => {
  if (code === "currency") {
    const codes = Arr.map(CurrencyCatalog.all, (c) => `\`${c.code}\` (${c.symbol})`).join(" · ");

    return Option.some({
      title: `Live Currency (${CurrencyCatalog.all.length} currencies)`,
      description: `${codes}\n\n-# Live ECB/Frankfurter v2 rates cached for 1 hour · Example: \`/convert unit value:100 unit:USD -> VND\``,
      isError: false,
    });
  }

  if (code === "color") {
    const lines = Arr.map(ColorCatalog.all, (c) => `\`${c.code}\` (${c.label}) — ${c.name}`);

    return Option.some({
      title: `Colors (${ColorCatalog.all.length} formats)`,
      description: `${lines.join("\n")}\n\n-# Tip: \`hex -> int\` and \`hex -> rgb\` work directly · Example: \`/convert unit value:#5865F2 unit:hex -> int\``,
      isError: false,
    });
  }

  if (code === "base") {
    const common = Arr.map(BaseCatalog.all.slice(0, 9), (b) => `\`${b.code}\` — ${b.name}`).join(
      "\n",
    );

    return Option.some({
      title: `Number Bases (${BaseCatalog.all.length} radices: 2-36)`,
      description: `${common}\n\nPlus \`b4\` through \`b35\` for every other radix from 2 to 36.\n-# Supports arbitrary-precision BigInt, signs, \`_\` separators, and \`0x\`/\`0b\`/\`0o\` prefixes.`,
      isError: false,
    });
  }

  if (code === "timezone") {
    const zones = Arr.map(TimeZoneCatalog.all, (z) => `\`${z.code}\``).join(" · ");

    return Option.some({
      title: `Timezones (${TimeZoneCatalog.all.length} curated + dynamic IANA/UTC)`,
      description: `${zones}\n\nAlso accepts any valid IANA zone (e.g. \`Asia/Tokyo\`) or fixed offset (e.g. \`UTC+05:30\`).\n-# Value accepts \`now\`, \`14:30\`, \`9:30pm\`, \`YYYY-MM-DD HH:MM\`, Unix sec/ms, or \`<t:unix>\`.`,
      isError: false,
    });
  }

  if (code === "complex") {
    const lines = Arr.map(ComplexCatalog.all, (c) => `\`${c.code}\` (${c.label}) — ${c.name}`);

    return Option.some({
      title: `Complex Numbers (${ComplexCatalog.all.length} forms)`,
      description: `${lines.join("\n")}\n\n-# Accepts \`i\` or \`j\` (\`3+4i\`, \`3+4j\`), easy angle input \`5 @ 45\` / \`5 < 45\` / \`5∠45°\`, \`5(cos 45° + i sin 45°)\`, or \`5e^(0.785i)\`.`,
      isError: false,
    });
  }

  return Option.none();
};

const render = (categoryOpt: Option.Option<string>): HelpEmbedContent =>
  Option.match(categoryOpt, {
    onNone: () => renderOverview(),
    onSome: (rawCategory) => {
      const cleaned = Str.trim(rawCategory).toLowerCase();

      if (cleaned.length === 0) {
        return renderOverview();
      }

      return Option.match(HashMap.get(CATEGORY_BY_LOWER, cleaned), {
        onNone: () => ({
          title: "Unknown Help Category",
          description: `Unrecognized category \`${rawCategory.slice(0, 40)}\`. Pick a category from \`/convert help\` autocomplete.`,
          isError: true,
        }),
        onSome: (entry) =>
          Option.match(renderSpecialCategory(entry.code), {
            onSome: (content) => content,
            onNone: () =>
              Option.match(HashMap.get(DIMENSION_BY_CODE, entry.code), {
                onSome: (dim) => renderDimension(dim),
                onNone: () => renderOverview(),
              }),
          }),
      });
    },
  });

export const ConvertHelp = {
  categories: ALL_CATEGORIES,
  suggestCategories,
  render,
} as const;
