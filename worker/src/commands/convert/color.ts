import {
  Array as Arr,
  Data,
  HashMap,
  Option,
  Order,
  RegExp as EffectRegExp,
  String as Str,
} from "effect";

export type ColorFormatCode = "chex" | "int" | "rgb" | "hsl" | "hsv" | "cmyk" | "oklch";

export interface ColorFormatDefinition {
  readonly code: ColorFormatCode;
  readonly label: string;
  readonly name: string;
  readonly priority: number;
  readonly aliases: ReadonlyArray<string>;
}

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const ALL_COLOR_FORMATS: ReadonlyArray<ColorFormatDefinition> = [
  {
    code: "chex",
    label: "HEX",
    name: "Hex Color (#RRGGBB)",
    priority: 1,
    aliases: ["hex", "#hex", "hexcolor", "hex_color", "color hex", "colour hex"],
  },
  {
    code: "int",
    label: "INT",
    name: "24-bit Color Integer (Discord)",
    priority: 2,
    aliases: ["integer", "color_int", "discord", "rgb int", "decimal color", "colour int"],
  },
  {
    code: "rgb",
    label: "RGB",
    name: "RGB (Red, Green, Blue)",
    priority: 3,
    aliases: ["rgb()", "srgb"],
  },
  {
    code: "hsl",
    label: "HSL",
    name: "HSL (Hue, Saturation, Lightness)",
    priority: 4,
    aliases: ["hsl()"],
  },
  {
    code: "hsv",
    label: "HSV",
    name: "HSV / HSB (Hue, Saturation, Value)",
    priority: 5,
    aliases: ["hsb", "hsv()", "hsb()"],
  },
  {
    code: "cmyk",
    label: "CMYK",
    name: "CMYK (Print Process)",
    priority: 6,
    aliases: ["cmyk()"],
  },
  {
    code: "oklch",
    label: "OKLCH",
    name: "OKLCH (CSS Color 4 Perceptual)",
    priority: 7,
    aliases: ["oklch()"],
  },
];

const BY_EXACT_CODE = HashMap.fromIterable<string, ColorFormatDefinition>(
  Arr.map(ALL_COLOR_FORMATS, (c) => [c.code, c] as const),
);

const BY_LOWER_TOKEN = HashMap.fromIterable<string, ColorFormatDefinition>(
  Arr.flatMap(ALL_COLOR_FORMATS, (c) => [
    [c.code.toLowerCase(), c] as const,
    [c.label.toLowerCase(), c] as const,
    [c.name.toLowerCase(), c] as const,
    ...Arr.map(c.aliases, (alias) => [alias.toLowerCase(), c] as const),
  ]),
);

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const clampByte = (value: number): number => clamp(Math.round(value), 0, 255);

const roundTo = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;

  return Math.round(value * factor) / factor;
};

const captureGroup = (matched: RegExpMatchArray, index: number): string =>
  Option.getOrElse(Option.flatMap(Arr.get(matched, index), Option.fromNullishOr), () => "");

const HEX_COLOR_REGEX = EffectRegExp.RegExp("^(?:#|0x)?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$", "u");

const parseHexColor = (raw: string): Option.Option<RgbColor> =>
  Str.match(HEX_COLOR_REGEX)(Str.trim(raw)).pipe(
    Option.map((matched) => {
      const digits = captureGroup(matched, 1);

      const expanded =
        digits.length === 3
          ? `${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`
          : digits;

      const value = Number.parseInt(expanded, 16);

      return {
        r: (value >> 16) & 0xff,
        g: (value >> 8) & 0xff,
        b: value & 0xff,
      };
    }),
  );

const INT_COLOR_REGEX = EffectRegExp.RegExp("^(?:0x([0-9a-fA-F]{1,6})|(\\d{1,8}))$", "iu");

const parseIntColor = (raw: string): Option.Option<RgbColor> => {
  const cleaned = Str.trim(raw).replaceAll("_", "").replaceAll(",", "");

  return Str.match(INT_COLOR_REGEX)(cleaned).pipe(
    Option.flatMap((matched) => {
      const hexPart = captureGroup(matched, 1);
      const decPart = captureGroup(matched, 2);

      const value =
        hexPart.length > 0 ? Number.parseInt(hexPart, 16) : Number.parseInt(decPart, 10);

      if (!Number.isInteger(value) || value < 0 || value > 0xffffff) {
        return Option.none();
      }

      return Option.some({
        r: (value >> 16) & 0xff,
        g: (value >> 8) & 0xff,
        b: value & 0xff,
      });
    }),
  );
};

const THREE_NUM_REGEX = EffectRegExp.RegExp(
  "^(?:[a-z]+\\s*\\(\\s*)?([+-]?\\d+(?:\\.\\d+)?)(%)?(?:\\s*,\\s*|\\s+)([+-]?\\d+(?:\\.\\d+)?)(%)?(?:\\s*,\\s*|\\s+)([+-]?\\d+(?:\\.\\d+)?)(%)?(?:\\s*\\))?$",
  "iu",
);

const FOUR_NUM_REGEX = EffectRegExp.RegExp(
  "^(?:cmyk\\s*\\(\\s*)?([+-]?\\d+(?:\\.\\d+)?)%?(?:\\s*,\\s*|\\s+)([+-]?\\d+(?:\\.\\d+)?)%?(?:\\s*,\\s*|\\s+)([+-]?\\d+(?:\\.\\d+)?)%?(?:\\s*,\\s*|\\s+)([+-]?\\d+(?:\\.\\d+)?)%?(?:\\s*\\))?$",
  "iu",
);

const parseRgbColor = (raw: string): Option.Option<RgbColor> =>
  Str.match(THREE_NUM_REGEX)(Str.trim(raw)).pipe(
    Option.flatMap((matched) => {
      const r = Number(captureGroup(matched, 1));
      const g = Number(captureGroup(matched, 3));
      const b = Number(captureGroup(matched, 5));

      if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) {
        return Option.none();
      }

      return Option.some({ r: clampByte(r), g: clampByte(g), b: clampByte(b) });
    }),
  );

const hslToRgb = (h: number, sPct: number, lPct: number): RgbColor => {
  const hue = ((h % 360) + 360) % 360;
  const s = sPct / 100;
  const l = lPct / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;

  const [r1, g1, b1] =
    hue < 60
      ? [c, x, 0]
      : hue < 120
        ? [x, c, 0]
        : hue < 180
          ? [0, c, x]
          : hue < 240
            ? [0, x, c]
            : hue < 300
              ? [x, 0, c]
              : [c, 0, x];

  return {
    r: clampByte((r1 + m) * 255),
    g: clampByte((g1 + m) * 255),
    b: clampByte((b1 + m) * 255),
  };
};

const parseHslColor = (raw: string): Option.Option<RgbColor> =>
  Str.match(THREE_NUM_REGEX)(Str.trim(raw)).pipe(
    Option.flatMap((matched) => {
      const h = Number(captureGroup(matched, 1));
      const s = Number(captureGroup(matched, 3));
      const l = Number(captureGroup(matched, 5));

      if (h < 0 || h > 360 || s < 0 || s > 100 || l < 0 || l > 100) {
        return Option.none();
      }

      return Option.some(hslToRgb(h, s, l));
    }),
  );

const hsvToRgb = (h: number, sPct: number, vPct: number): RgbColor => {
  const hue = ((h % 360) + 360) % 360;
  const s = sPct / 100;
  const v = vPct / 100;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;

  const [r1, g1, b1] =
    hue < 60
      ? [c, x, 0]
      : hue < 120
        ? [x, c, 0]
        : hue < 180
          ? [0, c, x]
          : hue < 240
            ? [0, x, c]
            : hue < 300
              ? [x, 0, c]
              : [c, 0, x];

  return {
    r: clampByte((r1 + m) * 255),
    g: clampByte((g1 + m) * 255),
    b: clampByte((b1 + m) * 255),
  };
};

const parseHsvColor = (raw: string): Option.Option<RgbColor> =>
  Str.match(THREE_NUM_REGEX)(Str.trim(raw)).pipe(
    Option.flatMap((matched) => {
      const h = Number(captureGroup(matched, 1));
      const s = Number(captureGroup(matched, 3));
      const v = Number(captureGroup(matched, 5));

      if (h < 0 || h > 360 || s < 0 || s > 100 || v < 0 || v > 100) {
        return Option.none();
      }

      return Option.some(hsvToRgb(h, s, v));
    }),
  );

const parseCmykColor = (raw: string): Option.Option<RgbColor> =>
  Str.match(FOUR_NUM_REGEX)(Str.trim(raw)).pipe(
    Option.flatMap((matched) => {
      const c = Number(captureGroup(matched, 1));
      const m = Number(captureGroup(matched, 2));
      const y = Number(captureGroup(matched, 3));
      const k = Number(captureGroup(matched, 4));

      if (c < 0 || c > 100 || m < 0 || m > 100 || y < 0 || y > 100 || k < 0 || k > 100) {
        return Option.none();
      }

      const kFactor = 1 - k / 100;

      return Option.some({
        r: clampByte(255 * (1 - c / 100) * kFactor),
        g: clampByte(255 * (1 - m / 100) * kFactor),
        b: clampByte(255 * (1 - y / 100) * kFactor),
      });
    }),
  );

const srgbToLinear = (channelByte: number): number => {
  const c = channelByte / 255;

  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const linearToSrgb = (c: number): number => {
  const clamped = clamp(c, 0, 1);

  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
};

const oklchToRgb = (l: number, c: number, hDeg: number): RgbColor => {
  const hRad = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(hRad);
  const b = c * Math.sin(hRad);

  const lComp = l + 0.3963377774 * a + 0.2158037573 * b;
  const mComp = l - 0.1055613458 * a - 0.0638541728 * b;
  const sComp = l - 0.0894841775 * a - 1.291485548 * b;

  const l3 = lComp ** 3;
  const m3 = mComp ** 3;
  const s3 = sComp ** 3;

  const rLin = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const gLin = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const bLin = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;

  return {
    r: clampByte(linearToSrgb(rLin) * 255),
    g: clampByte(linearToSrgb(gLin) * 255),
    b: clampByte(linearToSrgb(bLin) * 255),
  };
};

const parseOklchColor = (raw: string): Option.Option<RgbColor> =>
  Str.match(THREE_NUM_REGEX)(Str.trim(raw)).pipe(
    Option.flatMap((matched) => {
      const rawL = Number(captureGroup(matched, 1));
      const lIsPct = captureGroup(matched, 2) === "%";
      const l = lIsPct ? rawL / 100 : rawL;
      const c = Number(captureGroup(matched, 3));
      const h = Number(captureGroup(matched, 5));

      if (l < 0 || l > 1 || c < 0 || c > 0.5 || h < 0 || h > 360) {
        return Option.none();
      }

      return Option.some(oklchToRgb(l, c, h));
    }),
  );

const parseColor = (raw: string, format: ColorFormatCode): Option.Option<RgbColor> => {
  switch (format) {
    case "chex":
      return parseHexColor(raw);
    case "int":
      return parseIntColor(raw);
    case "rgb":
      return parseRgbColor(raw);
    case "hsl":
      return parseHslColor(raw);
    case "hsv":
      return parseHsvColor(raw);
    case "cmyk":
      return parseCmykColor(raw);
    case "oklch":
      return parseOklchColor(raw);
  }
};

const toRgbInt = (rgb: RgbColor): number => (rgb.r << 16) | (rgb.g << 8) | rgb.b;

const formatHex = (rgb: RgbColor): string =>
  `#${toRgbInt(rgb).toString(16).padStart(6, "0").toUpperCase()}`;

const formatHsl = (rgb: RgbColor): string => {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;

  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));

  const h =
    delta === 0
      ? 0
      : max === r
        ? 60 * (((g - b) / delta) % 6)
        : max === g
          ? 60 * ((b - r) / delta + 2)
          : 60 * ((r - g) / delta + 4);

  const normalizedH = ((h % 360) + 360) % 360;

  return `hsl(${Math.round(normalizedH)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
};

const formatHsv = (rgb: RgbColor): string => {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  const s = max === 0 ? 0 : delta / max;

  const h =
    delta === 0
      ? 0
      : max === r
        ? 60 * (((g - b) / delta) % 6)
        : max === g
          ? 60 * ((b - r) / delta + 2)
          : 60 * ((r - g) / delta + 4);

  const normalizedH = ((h % 360) + 360) % 360;

  return `hsv(${Math.round(normalizedH)}, ${Math.round(s * 100)}%, ${Math.round(max * 100)}%)`;
};

const formatCmyk = (rgb: RgbColor): string => {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const k = 1 - Math.max(r, g, b);

  if (k >= 1) {
    return "cmyk(0%, 0%, 0%, 100%)";
  }

  const c = (1 - r - k) / (1 - k);
  const m = (1 - g - k) / (1 - k);
  const y = (1 - b - k) / (1 - k);

  return `cmyk(${Math.round(c * 100)}%, ${Math.round(m * 100)}%, ${Math.round(y * 100)}%, ${Math.round(k * 100)}%)`;
};

const formatOklch = (rgb: RgbColor): string => {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const okL = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const okA = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const okB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const chroma = Math.hypot(okA, okB);
  const rawHue = chroma < 1e-6 ? 0 : (Math.atan2(okB, okA) * 180) / Math.PI;
  const hue = ((rawHue % 360) + 360) % 360;

  return `oklch(${roundTo(okL, 3)} ${roundTo(chroma, 3)} ${roundTo(hue, 1)})`;
};

const formatColor = (rgb: RgbColor, format: ColorFormatCode): string => {
  switch (format) {
    case "chex":
      return formatHex(rgb);
    case "int":
      return String(toRgbInt(rgb));
    case "rgb":
      return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
    case "hsl":
      return formatHsl(rgb);
    case "hsv":
      return formatHsv(rgb);
    case "cmyk":
      return formatCmyk(rgb);
    case "oklch":
      return formatOklch(rgb);
  }
};

export type ColorConversionOutcome = Data.TaggedEnum<{
  readonly Success: {
    readonly inputFormatted: string;
    readonly outputFormatted: string;
    readonly rgbInt: number;
    readonly from: ColorFormatDefinition;
    readonly to: ColorFormatDefinition;
  };
  readonly InvalidValueType: {
    readonly raw: string;
    readonly from: ColorFormatDefinition;
    readonly to: ColorFormatDefinition;
  };
}>;

export const ColorConversionOutcome = Data.taggedEnum<ColorConversionOutcome>();

const convert = (
  rawValue: string,
  from: ColorFormatDefinition,
  to: ColorFormatDefinition,
): ColorConversionOutcome =>
  Option.match(parseColor(rawValue, from.code), {
    onNone: () => ColorConversionOutcome.InvalidValueType({ raw: rawValue, from, to }),
    onSome: (rgb) =>
      ColorConversionOutcome.Success({
        inputFormatted: formatColor(rgb, from.code),
        outputFormatted: formatColor(rgb, to.code),
        rgbInt: toRgbInt(rgb),
        from,
        to,
      }),
  });

const lookup = (token: string): Option.Option<ColorFormatDefinition> => {
  const trimmed = Str.trim(token);

  if (trimmed.length === 0) {
    return Option.none();
  }

  return HashMap.get(BY_EXACT_CODE, trimmed).pipe(
    Option.orElse(() => HashMap.get(BY_LOWER_TOKEN, trimmed.toLowerCase())),
  );
};

const compatibleTargets = (from: ColorFormatDefinition): ReadonlyArray<ColorFormatDefinition> =>
  Arr.filter(ALL_COLOR_FORMATS, (candidate) => candidate.code !== from.code);

const matchesQuery = (entry: ColorFormatDefinition, queryLower: string): boolean => {
  if (queryLower.length === 0) {
    return true;
  }

  return (
    entry.code.toLowerCase().includes(queryLower) ||
    entry.label.toLowerCase().includes(queryLower) ||
    entry.name.toLowerCase().includes(queryLower) ||
    "color".includes(queryLower) ||
    "colour".includes(queryLower) ||
    Arr.some(entry.aliases, (alias) => alias.toLowerCase().includes(queryLower))
  );
};

const scoreColor = (entry: ColorFormatDefinition, queryLower: string): number => {
  const codeLower = entry.code.toLowerCase();
  const labelLower = entry.label.toLowerCase();

  if (codeLower === queryLower || labelLower === queryLower) {
    return entry.priority;
  }

  if (codeLower.startsWith(queryLower) || labelLower.startsWith(queryLower)) {
    return 1_000 + entry.priority;
  }

  if (entry.name.toLowerCase().startsWith(queryLower)) {
    return 2_000 + entry.priority;
  }

  return 3_000 + entry.priority;
};

const orderByScore = (queryLower: string): Order.Order<ColorFormatDefinition> =>
  Order.mapInput(Order.Number, (entry: ColorFormatDefinition) => scoreColor(entry, queryLower));

const search = (query: string): ReadonlyArray<ColorFormatDefinition> => {
  const queryLower = Str.trim(query).toLowerCase();
  const matched = Arr.filter(ALL_COLOR_FORMATS, (entry) => matchesQuery(entry, queryLower));

  return Arr.sort(matched, orderByScore(queryLower));
};

const formatEquation = (inputFormatted: string, outputFormatted: string): string =>
  `${inputFormatted} = ${outputFormatted}`;

const formatLegend = (from: ColorFormatDefinition, to: ColorFormatDefinition): string =>
  `-# ${from.label}: ${from.name} · ${to.label}: ${to.name}`;

export const ColorCatalog = {
  all: ALL_COLOR_FORMATS,
  lookup,
  compatibleTargets,
  matchesQuery,
  scoreColor,
  orderByScore,
  search,
} as const;

export const ColorConverter = {
  convert,
  formatEquation,
  formatLegend,
} as const;
