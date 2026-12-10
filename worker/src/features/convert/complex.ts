import {
  Array as Arr,
  Data,
  HashMap,
  Option,
  Order,
  RegExp as EffectRegExp,
  String as Str,
} from "effect";
import { NumberFormatter } from "./format";

export type ComplexFormatCode =
  | "alg"
  | "trig_deg"
  | "trig_rad"
  | "polar_deg"
  | "polar_rad"
  | "exp_rad"
  | "exp_deg";

export interface ComplexFormatDefinition {
  readonly code: ComplexFormatCode;
  readonly label: string;
  readonly name: string;
  readonly priority: number;
  readonly aliases: ReadonlyArray<string>;
}

export interface ComplexNumber {
  readonly re: number;
  readonly im: number;
}

const ALL_COMPLEX_FORMATS: ReadonlyArray<ComplexFormatDefinition> = [
  {
    code: "alg",
    label: "a+bi",
    name: "Algebraic / Rectangular (a + bi)",
    priority: 1,
    aliases: ["algebraic", "rect", "rectangular", "cartesian", "complex", "a+bi", "a+bj"],
  },
  {
    code: "trig_deg",
    label: "trig°",
    name: "Trigonometric (Degrees)",
    priority: 2,
    aliases: ["trig", "trigonometric", "cis_deg", "trig deg"],
  },
  {
    code: "trig_rad",
    label: "trig rad",
    name: "Trigonometric (Radians)",
    priority: 3,
    aliases: ["trigonometric rad", "cis_rad", "cis", "trig radians"],
  },
  {
    code: "polar_deg",
    label: "r∠θ°",
    name: "Polar / Phasor (Degrees)",
    priority: 4,
    aliases: ["polar", "phasor", "polar deg", "phasor deg"],
  },
  {
    code: "polar_rad",
    label: "r∠θ rad",
    name: "Polar / Phasor (Radians)",
    priority: 5,
    aliases: ["polar rad", "phasor rad"],
  },
  {
    code: "exp_rad",
    label: "r·e^(iθ)",
    name: "Exponential / Euler (Radians)",
    priority: 6,
    aliases: ["exp", "euler", "exponential", "euler rad"],
  },
  {
    code: "exp_deg",
    label: "r·e^(iθ°)",
    name: "Exponential / Euler (Degrees)",
    priority: 7,
    aliases: ["exp deg", "euler deg"],
  },
];

const BY_EXACT_CODE = HashMap.fromIterable<string, ComplexFormatDefinition>(
  Arr.map(ALL_COMPLEX_FORMATS, (c) => [c.code, c] as const),
);

const BY_LOWER_TOKEN = HashMap.fromIterable<string, ComplexFormatDefinition>(
  Arr.flatMap(ALL_COMPLEX_FORMATS, (c) => [
    [c.code.toLowerCase(), c] as const,
    [c.label.toLowerCase(), c] as const,
    [c.name.toLowerCase(), c] as const,
    ...Arr.map(c.aliases, (alias) => [alias.toLowerCase(), c] as const),
  ]),
);

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EPSILON = 1e-12;

const captureGroup = (matched: RegExpMatchArray, index: number): string =>
  Option.getOrElse(Option.flatMap(Arr.get(matched, index), Option.fromNullishOr), () => "");

const snapNearZero = (value: number, scale: number): number => {
  if (Math.abs(value) <= EPSILON * Math.max(1, scale)) {
    return 0;
  }

  return Object.is(value, -0) ? 0 : value;
};

const formatClean = (value: number): string => {
  const snapped = snapNearZero(value, 1);

  if (snapped === 0) {
    return "0";
  }

  return NumberFormatter.format(Number(snapped.toPrecision(7)));
};

const NUM = "(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";

const PURE_REAL_REGEX = EffectRegExp.RegExp(`^([+-]?${NUM})$`, "u");
const PURE_IMAG_REGEX = EffectRegExp.RegExp(`^([+-]?)(${NUM})?[ij]$`, "iu");

const ALG_REAL_FIRST_REGEX = EffectRegExp.RegExp(
  `^([+-]?${NUM})\\s*([+-])\\s*(${NUM})?[ij]$`,
  "iu",
);

const ALG_IMAG_FIRST_REGEX = EffectRegExp.RegExp(
  `^([+-]?)(${NUM})?[ij]\\s*([+-])\\s*(${NUM})$`,
  "iu",
);

const PAIR_COMMA_REGEX = EffectRegExp.RegExp(`^([+-]?${NUM})\\s*,\\s*([+-]?${NUM})$`, "u");

const parseAlgebraic = (raw: string): Option.Option<ComplexNumber> => {
  const trimmed = Str.trim(raw);

  const realFirst = Str.match(ALG_REAL_FIRST_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const re = Number(captureGroup(m, 1));
      const sign = captureGroup(m, 2) === "-" ? -1 : 1;
      const magStr = captureGroup(m, 3);
      const im = sign * (magStr.length === 0 ? 1 : Number(magStr));

      return Number.isFinite(re) && Number.isFinite(im) ? Option.some({ re, im }) : Option.none();
    }),
  );

  if (Option.isSome(realFirst)) {
    return realFirst;
  }

  const imagFirst = Str.match(ALG_IMAG_FIRST_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const imagSign = captureGroup(m, 1) === "-" ? -1 : 1;
      const magStr = captureGroup(m, 2);
      const im = imagSign * (magStr.length === 0 ? 1 : Number(magStr));
      const realSign = captureGroup(m, 3) === "-" ? -1 : 1;
      const re = realSign * Number(captureGroup(m, 4));

      return Number.isFinite(re) && Number.isFinite(im) ? Option.some({ re, im }) : Option.none();
    }),
  );

  if (Option.isSome(imagFirst)) {
    return imagFirst;
  }

  const pureImag = Str.match(PURE_IMAG_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const sign = captureGroup(m, 1) === "-" ? -1 : 1;
      const magStr = captureGroup(m, 2);
      const im = sign * (magStr.length === 0 ? 1 : Number(magStr));

      return Number.isFinite(im) ? Option.some({ re: 0, im }) : Option.none();
    }),
  );

  if (Option.isSome(pureImag)) {
    return pureImag;
  }

  const pureReal = Str.match(PURE_REAL_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const re = Number(captureGroup(m, 1));

      return Number.isFinite(re) ? Option.some({ re, im: 0 }) : Option.none();
    }),
  );

  if (Option.isSome(pureReal)) {
    return pureReal;
  }

  return Str.match(PAIR_COMMA_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const re = Number(captureGroup(m, 1));
      const im = Number(captureGroup(m, 2));

      return Number.isFinite(re) && Number.isFinite(im) ? Option.some({ re, im }) : Option.none();
    }),
  );
};

const toRadians = (angle: number, explicitUnit: string, defaultIsDeg: boolean): number => {
  const lower = explicitUnit.toLowerCase();

  if (lower === "rad") {
    return angle;
  }

  if (lower === "deg" || lower === "°") {
    return angle * DEG_TO_RAD;
  }

  return defaultIsDeg ? angle * DEG_TO_RAD : angle;
};

const fromPolar = (r: number, thetaRad: number): Option.Option<ComplexNumber> => {
  if (!Number.isFinite(r) || !Number.isFinite(thetaRad)) {
    return Option.none();
  }

  const re = snapNearZero(r * Math.cos(thetaRad), Math.abs(r));
  const im = snapNearZero(r * Math.sin(thetaRad), Math.abs(r));

  return Option.some({ re, im });
};

const ANGLE_UNIT = "(deg|rad|°)?";

const POLAR_REGEX = EffectRegExp.RegExp(
  `^([+-]?${NUM})\\s*(?:∠|@|<|,)\\s*([+-]?${NUM})\\s*${ANGLE_UNIT}$`,
  "iu",
);

const TRIG_REGEX = EffectRegExp.RegExp(
  `^([+-]?${NUM})?\\s*\\*?\\s*\\(\\s*cos\\s*\\(?\\s*([+-]?${NUM})\\s*${ANGLE_UNIT}\\s*\\)?\\s*\\+\\s*[ij]\\s*\\*?\\s*sin\\s*\\(?\\s*([+-]?${NUM})\\s*${ANGLE_UNIT}\\s*\\)?\\s*\\)$`,
  "iu",
);

const CIS_REGEX = EffectRegExp.RegExp(
  `^([+-]?${NUM})?\\s*\\*?\\s*cis\\s*\\(?\\s*([+-]?${NUM})\\s*${ANGLE_UNIT}\\s*\\)?$`,
  "iu",
);

const EXP_REGEX = EffectRegExp.RegExp(
  `^([+-]?${NUM})?\\s*[·*]?\\s*e\\s*\\^\\s*\\(?\\s*(?:([ij])\\s*\\*?\\s*([+-]?${NUM})\\s*${ANGLE_UNIT}|([+-]?${NUM})\\s*${ANGLE_UNIT}\\s*\\*?\\s*([ij]))\\s*\\)?$`,
  "iu",
);

const parsePolarLike = (raw: string, defaultIsDeg: boolean): Option.Option<ComplexNumber> => {
  const trimmed = Str.trim(raw);

  const polar = Str.match(POLAR_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const r = Number(captureGroup(m, 1));
      const angle = Number(captureGroup(m, 2));
      const unit = captureGroup(m, 3);

      return fromPolar(r, toRadians(angle, unit, defaultIsDeg));
    }),
  );

  if (Option.isSome(polar)) {
    return polar;
  }

  const trig = Str.match(TRIG_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const rStr = captureGroup(m, 1);
      const r = rStr.length === 0 ? 1 : Number(rStr);
      const a1 = Number(captureGroup(m, 2));
      const u1 = captureGroup(m, 3);
      const a2 = Number(captureGroup(m, 4));
      const u2 = captureGroup(m, 5);

      const rad1 = toRadians(a1, u1, defaultIsDeg);
      const rad2 = toRadians(a2, u2, defaultIsDeg);

      if (Math.abs(rad1 - rad2) > 1e-3) {
        return Option.none();
      }

      return fromPolar(r, rad1);
    }),
  );

  if (Option.isSome(trig)) {
    return trig;
  }

  const cis = Str.match(CIS_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const rStr = captureGroup(m, 1);
      const r = rStr.length === 0 ? 1 : Number(rStr);
      const angle = Number(captureGroup(m, 2));
      const unit = captureGroup(m, 3);

      return fromPolar(r, toRadians(angle, unit, defaultIsDeg));
    }),
  );

  if (Option.isSome(cis)) {
    return cis;
  }

  return Str.match(EXP_REGEX)(trimmed).pipe(
    Option.flatMap((m) => {
      const rStr = captureGroup(m, 1);
      const r = rStr.length === 0 ? 1 : Number(rStr);
      const hasLeadingI = captureGroup(m, 2).length > 0;
      const angle = Number(hasLeadingI ? captureGroup(m, 3) : captureGroup(m, 5));
      const unit = hasLeadingI ? captureGroup(m, 4) : captureGroup(m, 6);

      return fromPolar(r, toRadians(angle, unit, defaultIsDeg));
    }),
  );
};

const isDegreeFormat = (format: ComplexFormatCode): boolean =>
  format === "trig_deg" || format === "polar_deg" || format === "exp_deg";

const parseComplex = (raw: string, format: ComplexFormatCode): Option.Option<ComplexNumber> => {
  if (format === "alg") {
    return parseAlgebraic(raw);
  }

  return parsePolarLike(raw, isDegreeFormat(format));
};

const formatAlgebraic = (z: ComplexNumber): string => {
  const re = snapNearZero(z.re, Math.hypot(z.re, z.im));
  const im = snapNearZero(z.im, Math.hypot(z.re, z.im));

  if (im === 0) {
    return formatClean(re);
  }

  const absIm = Math.abs(im);
  const imagMag = Math.abs(absIm - 1) <= EPSILON ? "i" : `${formatClean(absIm)}i`;

  if (re === 0) {
    return im < 0 ? `-${imagMag}` : imagMag;
  }

  const sign = im < 0 ? "-" : "+";

  return `${formatClean(re)} ${sign} ${imagMag}`;
};

const formatComplex = (z: ComplexNumber, format: ComplexFormatCode): string => {
  if (format === "alg") {
    return formatAlgebraic(z);
  }

  const r = Math.hypot(z.re, z.im);
  const thetaRad = r === 0 ? 0 : Math.atan2(z.im, z.re);
  const thetaDeg = thetaRad * RAD_TO_DEG;
  const rStr = formatClean(r);
  const degStr = formatClean(thetaDeg);
  const radStr = formatClean(thetaRad);

  switch (format) {
    case "trig_deg":
      return `${rStr}(cos ${degStr}° + i sin ${degStr}°)`;
    case "trig_rad":
      return `${rStr}(cos ${radStr} rad + i sin ${radStr} rad)`;
    case "polar_deg":
      return `${rStr}∠${degStr}°`;
    case "polar_rad":
      return `${rStr}∠${radStr} rad`;
    case "exp_rad":
      return `${rStr}·e^(${radStr}i)`;
    case "exp_deg":
      return `${rStr}·e^(${degStr}°i)`;
  }
};

export type ComplexConversionOutcome = Data.TaggedEnum<{
  readonly Success: {
    readonly inputFormatted: string;
    readonly outputFormatted: string;
    readonly from: ComplexFormatDefinition;
    readonly to: ComplexFormatDefinition;
  };
  readonly InvalidValueType: {
    readonly raw: string;
    readonly from: ComplexFormatDefinition;
    readonly to: ComplexFormatDefinition;
  };
}>;

export const ComplexConversionOutcome = Data.taggedEnum<ComplexConversionOutcome>();

const convert = (
  rawValue: string,
  from: ComplexFormatDefinition,
  to: ComplexFormatDefinition,
): ComplexConversionOutcome =>
  Option.match(parseComplex(rawValue, from.code), {
    onNone: () => ComplexConversionOutcome.InvalidValueType({ raw: rawValue, from, to }),
    onSome: (z) =>
      ComplexConversionOutcome.Success({
        inputFormatted: formatComplex(z, from.code),
        outputFormatted: formatComplex(z, to.code),
        from,
        to,
      }),
  });

const lookup = (token: string): Option.Option<ComplexFormatDefinition> => {
  const trimmed = Str.trim(token);

  if (trimmed.length === 0) {
    return Option.none();
  }

  return HashMap.get(BY_EXACT_CODE, trimmed).pipe(
    Option.orElse(() => HashMap.get(BY_LOWER_TOKEN, trimmed.toLowerCase())),
  );
};

const compatibleTargets = (from: ComplexFormatDefinition): ReadonlyArray<ComplexFormatDefinition> =>
  Arr.filter(ALL_COMPLEX_FORMATS, (candidate) => candidate.code !== from.code);

const matchesQuery = (entry: ComplexFormatDefinition, queryLower: string): boolean => {
  if (queryLower.length === 0) {
    return true;
  }

  return (
    entry.code.toLowerCase().includes(queryLower) ||
    entry.label.toLowerCase().includes(queryLower) ||
    entry.name.toLowerCase().includes(queryLower) ||
    "complex".includes(queryLower) ||
    Arr.some(entry.aliases, (alias) => alias.toLowerCase().includes(queryLower))
  );
};

const scoreComplex = (entry: ComplexFormatDefinition, queryLower: string): number => {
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

const orderByScore = (queryLower: string): Order.Order<ComplexFormatDefinition> =>
  Order.mapInput(Order.Number, (entry: ComplexFormatDefinition) => scoreComplex(entry, queryLower));

const search = (query: string): ReadonlyArray<ComplexFormatDefinition> => {
  const queryLower = Str.trim(query).toLowerCase();
  const matched = Arr.filter(ALL_COMPLEX_FORMATS, (entry) => matchesQuery(entry, queryLower));

  return Arr.sort(matched, orderByScore(queryLower));
};

const formatEquation = (inputFormatted: string, outputFormatted: string): string =>
  `${inputFormatted} = ${outputFormatted}`;

const formatLegend = (from: ComplexFormatDefinition, to: ComplexFormatDefinition): string =>
  `-# ${from.label}: ${from.name} · ${to.label}: ${to.name}`;

export const ComplexCatalog = {
  all: ALL_COMPLEX_FORMATS,
  lookup,
  compatibleTargets,
  matchesQuery,
  scoreComplex,
  orderByScore,
  search,
} as const;

export const ComplexConverter = {
  convert,
  formatEquation,
  formatLegend,
} as const;
