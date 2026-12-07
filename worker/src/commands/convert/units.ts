import { Array as Arr, Data, HashMap, Option, Order, Schema } from "effect";

export const UnitDimension = Schema.Literals([
  "distance",
  "speed",
  "area",
  "volume",
  "mass",
  "temperature",
  "energy",
]);

export type UnitDimension = typeof UnitDimension.Type;

export const UnitSystem = Schema.Literals(["SI", "Imperial", "Astronomical", "Scientific"]);

export type UnitSystem = typeof UnitSystem.Type;

export const DistanceUnitCode = Schema.Literals([
  "Qm",
  "Rm",
  "Ym",
  "Zm",
  "Em",
  "Pm",
  "Tm",
  "Gm",
  "Mm",
  "km",
  "hm",
  "dam",
  "m",
  "dm",
  "cm",
  "mm",
  "um",
  "nm",
  "pm",
  "fm",
  "am",
  "zm",
  "ym",
  "rm",
  "qm",
  "in",
  "ft",
  "yd",
  "rd",
  "ch",
  "fur",
  "mi",
  "nmi",
  "lea",
  "A",
  "au",
  "ly",
  "pc",
]);

export const SpeedUnitCode = Schema.Literals(["m_s", "km_h", "mph", "ft_s", "kn", "mach", "c"]);

export const AreaUnitCode = Schema.Literals([
  "mm2",
  "cm2",
  "dm2",
  "m2",
  "a",
  "ha",
  "km2",
  "in2",
  "ft2",
  "yd2",
  "ac",
  "mi2",
]);

export const VolumeUnitCode = Schema.Literals([
  "mm3",
  "cm3",
  "mL",
  "dm3",
  "L",
  "m3",
  "fl_oz_us",
  "fl_oz_uk",
  "tsp",
  "tbsp",
  "cup",
  "pt_us",
  "qt_us",
  "gal_us",
  "gal_uk",
]);

export const MassUnitCode = Schema.Literals([
  "ug",
  "mg",
  "g",
  "kg",
  "t",
  "gr",
  "oz",
  "lb",
  "st",
  "ton_us",
  "ton_uk",
]);

export const TemperatureUnitCode = Schema.Literals(["C", "F", "K", "R"]);

export const EnergyUnitCode = Schema.Literals([
  "J",
  "kJ",
  "MJ",
  "GJ",
  "cal",
  "kcal",
  "Wh",
  "kWh",
  "eV",
  "BTU",
  "ft_lbf",
]);

export const UnitCode = Schema.Union([
  DistanceUnitCode,
  SpeedUnitCode,
  AreaUnitCode,
  VolumeUnitCode,
  MassUnitCode,
  TemperatureUnitCode,
  EnergyUnitCode,
]);

export type UnitCode = typeof UnitCode.Type;

export type UnitCodeMap = {
  readonly distance: typeof DistanceUnitCode.Type;
  readonly speed: typeof SpeedUnitCode.Type;
  readonly area: typeof AreaUnitCode.Type;
  readonly volume: typeof VolumeUnitCode.Type;
  readonly mass: typeof MassUnitCode.Type;
  readonly temperature: typeof TemperatureUnitCode.Type;
  readonly energy: typeof EnergyUnitCode.Type;
};

export type UnitConversion = Data.TaggedEnum<{
  readonly Linear: { readonly factorToBase: number };
  readonly Affine: {
    readonly toBase: (value: number) => number;
    readonly fromBase: (value: number) => number;
  };
}>;

export const UnitConversion = Data.taggedEnum<UnitConversion>();

export interface UnitDefinition<D extends UnitDimension = UnitDimension> {
  readonly code: UnitCodeMap[D];
  readonly symbol: string;
  readonly name: string;
  readonly dimension: D;
  readonly system: UnitSystem;
  readonly aliases: ReadonlyArray<string>;
  readonly priority: number;
  readonly conversion: UnitConversion;
}

export type AnyUnit = { [D in UnitDimension]: UnitDefinition<D> }[UnitDimension];

export type SameDimensionPair = {
  [D in UnitDimension]: {
    readonly dimension: D;
    readonly from: UnitDefinition<D>;
    readonly to: UnitDefinition<D>;
  };
}[UnitDimension];

interface LinearUnitInput<D extends UnitDimension> {
  readonly code: UnitCodeMap[D];
  readonly symbol: string;
  readonly name: string;
  readonly dimension: D;
  readonly system: UnitSystem;
  readonly factorToBase: number;
  readonly aliases?: ReadonlyArray<string>;
  readonly priority?: number;
}

interface AffineUnitInput<D extends UnitDimension> {
  readonly code: UnitCodeMap[D];
  readonly symbol: string;
  readonly name: string;
  readonly dimension: D;
  readonly system: UnitSystem;
  readonly aliases?: ReadonlyArray<string>;
  readonly priority?: number;
  readonly toBase: (value: number) => number;
  readonly fromBase: (value: number) => number;
}

const linear = <D extends UnitDimension>(input: LinearUnitInput<D>): UnitDefinition<D> => ({
  code: input.code,
  symbol: input.symbol,
  name: input.name,
  dimension: input.dimension,
  system: input.system,
  aliases: input.aliases ?? [],
  priority: input.priority ?? 100,
  conversion: UnitConversion.Linear({ factorToBase: input.factorToBase }),
});

const affine = <D extends UnitDimension>(input: AffineUnitInput<D>): UnitDefinition<D> => ({
  code: input.code,
  symbol: input.symbol,
  name: input.name,
  dimension: input.dimension,
  system: input.system,
  aliases: input.aliases ?? [],
  priority: input.priority ?? 100,
  conversion: UnitConversion.Affine({
    toBase: input.toBase,
    fromBase: input.fromBase,
  }),
});

const DISTANCE_UNITS: ReadonlyArray<UnitDefinition<"distance">> = [
  linear({
    code: "Qm",
    symbol: "Qm",
    name: "Quettameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e30,
    priority: 95,
  }),
  linear({
    code: "Rm",
    symbol: "Rm",
    name: "Ronnameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e27,
    priority: 94,
  }),
  linear({
    code: "Ym",
    symbol: "Ym",
    name: "Yottameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e24,
    priority: 93,
  }),
  linear({
    code: "Zm",
    symbol: "Zm",
    name: "Zettameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e21,
    priority: 92,
  }),
  linear({
    code: "Em",
    symbol: "Em",
    name: "Exameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e18,
    priority: 91,
  }),
  linear({
    code: "Pm",
    symbol: "Pm",
    name: "Petameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e15,
    priority: 90,
  }),
  linear({
    code: "Tm",
    symbol: "Tm",
    name: "Terameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e12,
    priority: 65,
  }),
  linear({
    code: "Gm",
    symbol: "Gm",
    name: "Gigameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e9,
    priority: 64,
  }),
  linear({
    code: "Mm",
    symbol: "Mm",
    name: "Megameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e6,
    priority: 60,
  }),
  linear({
    code: "km",
    symbol: "km",
    name: "Kilometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1_000,
    aliases: ["kilometer", "kilometers", "kilometre", "kilometres"],
    priority: 1,
  }),
  linear({
    code: "hm",
    symbol: "hm",
    name: "Hectometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 100,
    priority: 55,
  }),
  linear({
    code: "dam",
    symbol: "dam",
    name: "Decameter",
    dimension: "distance",
    system: "SI",
    factorToBase: 10,
    priority: 54,
  }),
  linear({
    code: "m",
    symbol: "m",
    name: "Meter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1,
    aliases: ["meter", "meters", "metre", "metres"],
    priority: 2,
  }),
  linear({
    code: "dm",
    symbol: "dm",
    name: "Decimeter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-1,
    priority: 30,
  }),
  linear({
    code: "cm",
    symbol: "cm",
    name: "Centimeter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-2,
    aliases: ["centimeter", "centimeters", "centimetre", "centimetres"],
    priority: 5,
  }),
  linear({
    code: "mm",
    symbol: "mm",
    name: "Millimeter",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-3,
    aliases: ["millimeter", "millimeters", "millimetre", "millimetres"],
    priority: 8,
  }),
  linear({
    code: "um",
    symbol: "µm",
    name: "Micrometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-6,
    aliases: ["micron", "microns", "micrometer", "micrometers", "µm"],
    priority: 25,
  }),
  linear({
    code: "nm",
    symbol: "nm",
    name: "Nanometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-9,
    aliases: ["nanometer", "nanometers"],
    priority: 24,
  }),
  linear({
    code: "pm",
    symbol: "pm",
    name: "Picometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-12,
    priority: 70,
  }),
  linear({
    code: "fm",
    symbol: "fm",
    name: "Femtometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-15,
    aliases: ["fermi"],
    priority: 75,
  }),
  linear({
    code: "am",
    symbol: "am",
    name: "Attometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-18,
    priority: 85,
  }),
  linear({
    code: "zm",
    symbol: "zm",
    name: "Zeptometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-21,
    priority: 86,
  }),
  linear({
    code: "ym",
    symbol: "ym",
    name: "Yoctometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-24,
    priority: 87,
  }),
  linear({
    code: "rm",
    symbol: "rm",
    name: "Rontometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-27,
    priority: 88,
  }),
  linear({
    code: "qm",
    symbol: "qm",
    name: "Quectometer",
    dimension: "distance",
    system: "SI",
    factorToBase: 1e-30,
    priority: 89,
  }),
  linear({
    code: "in",
    symbol: "in",
    name: "Inch",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 0.0254,
    aliases: ["inch", "inches"],
    priority: 6,
  }),
  linear({
    code: "ft",
    symbol: "ft",
    name: "Foot",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 0.3048,
    aliases: ["foot", "feet"],
    priority: 4,
  }),
  linear({
    code: "yd",
    symbol: "yd",
    name: "Yard",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 0.9144,
    aliases: ["yard", "yards"],
    priority: 9,
  }),
  linear({
    code: "rd",
    symbol: "rd",
    name: "Rod",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 5.0292,
    aliases: ["rod", "rods"],
    priority: 72,
  }),
  linear({
    code: "ch",
    symbol: "ch",
    name: "Chain",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 20.1168,
    aliases: ["chain", "chains"],
    priority: 73,
  }),
  linear({
    code: "fur",
    symbol: "fur",
    name: "Furlong",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 201.168,
    aliases: ["furlong", "furlongs"],
    priority: 71,
  }),
  linear({
    code: "mi",
    symbol: "mi",
    name: "Mile",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 1_609.344,
    aliases: ["mile", "miles"],
    priority: 3,
  }),
  linear({
    code: "nmi",
    symbol: "nmi",
    name: "Nautical Mile",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 1_852,
    aliases: ["nmile", "nautical"],
    priority: 12,
  }),
  linear({
    code: "lea",
    symbol: "lea",
    name: "League",
    dimension: "distance",
    system: "Imperial",
    factorToBase: 4_828.032,
    aliases: ["league", "leagues"],
    priority: 74,
  }),
  linear({
    code: "A",
    symbol: "Å",
    name: "Angstrom",
    dimension: "distance",
    system: "Scientific",
    factorToBase: 1e-10,
    aliases: ["angstrom", "angstroms", "armstrong", "å"],
    priority: 20,
  }),
  linear({
    code: "au",
    symbol: "AU",
    name: "Astronomical Unit",
    dimension: "distance",
    system: "Astronomical",
    factorToBase: 149_597_870_700,
    aliases: ["astronomical"],
    priority: 22,
  }),
  linear({
    code: "ly",
    symbol: "ly",
    name: "Light-year",
    dimension: "distance",
    system: "Astronomical",
    factorToBase: 9_460_730_472_580_800,
    aliases: ["lightyear", "lightyears", "light-year", "light-years"],
    priority: 15,
  }),
  linear({
    code: "pc",
    symbol: "pc",
    name: "Parsec",
    dimension: "distance",
    system: "Astronomical",
    factorToBase: 3.085_677_581_491_367e16,
    aliases: ["parsec", "parsecs"],
    priority: 23,
  }),
];

const SPEED_UNITS: ReadonlyArray<UnitDefinition<"speed">> = [
  linear({
    code: "m_s",
    symbol: "m/s",
    name: "Meters per second",
    dimension: "speed",
    system: "SI",
    factorToBase: 1,
    aliases: ["mps", "m/s"],
    priority: 2,
  }),
  linear({
    code: "km_h",
    symbol: "km/h",
    name: "Kilometers per hour",
    dimension: "speed",
    system: "SI",
    factorToBase: 1_000 / 3_600,
    aliases: ["kph", "kmh", "km/h"],
    priority: 1,
  }),
  linear({
    code: "mph",
    symbol: "mph",
    name: "Miles per hour",
    dimension: "speed",
    system: "Imperial",
    factorToBase: 1_609.344 / 3_600,
    aliases: ["mi/h"],
    priority: 3,
  }),
  linear({
    code: "ft_s",
    symbol: "ft/s",
    name: "Feet per second",
    dimension: "speed",
    system: "Imperial",
    factorToBase: 0.3048,
    aliases: ["fps", "ft/s"],
    priority: 6,
  }),
  linear({
    code: "kn",
    symbol: "kn",
    name: "Knot",
    dimension: "speed",
    system: "Imperial",
    factorToBase: 1_852 / 3_600,
    aliases: ["kt", "kts", "knot", "knots"],
    priority: 4,
  }),
  linear({
    code: "mach",
    symbol: "Mach",
    name: "Mach (sea level)",
    dimension: "speed",
    system: "Scientific",
    factorToBase: 340.29,
    aliases: ["mach"],
    priority: 7,
  }),
  linear({
    code: "c",
    symbol: "c",
    name: "Speed of light",
    dimension: "speed",
    system: "Scientific",
    factorToBase: 299_792_458,
    aliases: ["lightspeed"],
    priority: 8,
  }),
];

const AREA_UNITS: ReadonlyArray<UnitDefinition<"area">> = [
  linear({
    code: "mm2",
    symbol: "mm²",
    name: "Square millimeter",
    dimension: "area",
    system: "SI",
    factorToBase: 1e-6,
    aliases: ["sqmm", "mm²"],
    priority: 12,
  }),
  linear({
    code: "cm2",
    symbol: "cm²",
    name: "Square centimeter",
    dimension: "area",
    system: "SI",
    factorToBase: 1e-4,
    aliases: ["sqcm", "cm²"],
    priority: 8,
  }),
  linear({
    code: "dm2",
    symbol: "dm²",
    name: "Square decimeter",
    dimension: "area",
    system: "SI",
    factorToBase: 1e-2,
    aliases: ["sqdm", "dm²"],
    priority: 15,
  }),
  linear({
    code: "m2",
    symbol: "m²",
    name: "Square meter",
    dimension: "area",
    system: "SI",
    factorToBase: 1,
    aliases: ["sqm", "m²"],
    priority: 1,
  }),
  linear({
    code: "a",
    symbol: "a",
    name: "Are",
    dimension: "area",
    system: "SI",
    factorToBase: 100,
    aliases: ["are", "ares"],
    priority: 14,
  }),
  linear({
    code: "ha",
    symbol: "ha",
    name: "Hectare",
    dimension: "area",
    system: "SI",
    factorToBase: 10_000,
    aliases: ["hectare", "hectares"],
    priority: 4,
  }),
  linear({
    code: "km2",
    symbol: "km²",
    name: "Square kilometer",
    dimension: "area",
    system: "SI",
    factorToBase: 1e6,
    aliases: ["sqkm", "km²"],
    priority: 5,
  }),
  linear({
    code: "in2",
    symbol: "in²",
    name: "Square inch",
    dimension: "area",
    system: "Imperial",
    factorToBase: 0.000_645_16,
    aliases: ["sqin", "in²"],
    priority: 9,
  }),
  linear({
    code: "ft2",
    symbol: "ft²",
    name: "Square foot",
    dimension: "area",
    system: "Imperial",
    factorToBase: 0.092_903_04,
    aliases: ["sqft", "ft²"],
    priority: 2,
  }),
  linear({
    code: "yd2",
    symbol: "yd²",
    name: "Square yard",
    dimension: "area",
    system: "Imperial",
    factorToBase: 0.836_127_36,
    aliases: ["sqyd", "yd²"],
    priority: 6,
  }),
  linear({
    code: "ac",
    symbol: "ac",
    name: "Acre",
    dimension: "area",
    system: "Imperial",
    factorToBase: 4_046.856_422_4,
    aliases: ["acre", "acres"],
    priority: 3,
  }),
  linear({
    code: "mi2",
    symbol: "mi²",
    name: "Square mile",
    dimension: "area",
    system: "Imperial",
    factorToBase: 2_589_988.110_336,
    aliases: ["sqmi", "mi²"],
    priority: 7,
  }),
];

const VOLUME_UNITS: ReadonlyArray<UnitDefinition<"volume">> = [
  linear({
    code: "mm3",
    symbol: "mm³",
    name: "Cubic millimeter",
    dimension: "volume",
    system: "SI",
    factorToBase: 1e-9,
    aliases: ["mm³"],
    priority: 15,
  }),
  linear({
    code: "cm3",
    symbol: "cm³",
    name: "Cubic centimeter",
    dimension: "volume",
    system: "SI",
    factorToBase: 1e-6,
    aliases: ["cc", "cm³"],
    priority: 8,
  }),
  linear({
    code: "mL",
    symbol: "mL",
    name: "Milliliter",
    dimension: "volume",
    system: "SI",
    factorToBase: 1e-6,
    aliases: ["ml", "milliliter", "millilitre"],
    priority: 2,
  }),
  linear({
    code: "dm3",
    symbol: "dm³",
    name: "Cubic decimeter",
    dimension: "volume",
    system: "SI",
    factorToBase: 1e-3,
    aliases: ["dm³"],
    priority: 7,
  }),
  linear({
    code: "L",
    symbol: "L",
    name: "Liter",
    dimension: "volume",
    system: "SI",
    factorToBase: 1e-3,
    aliases: ["l", "liter", "liters", "litre", "litres"],
    priority: 1,
  }),
  linear({
    code: "m3",
    symbol: "m³",
    name: "Cubic meter",
    dimension: "volume",
    system: "SI",
    factorToBase: 1,
    aliases: ["m³", "cbm"],
    priority: 4,
  }),
  linear({
    code: "fl_oz_us",
    symbol: "fl oz (US)",
    name: "US Fluid Ounce",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 2.957_352_956_25e-5,
    aliases: ["floz", "oz_fl", "usfloz"],
    priority: 3,
  }),
  linear({
    code: "fl_oz_uk",
    symbol: "fl oz (UK)",
    name: "Imperial Fluid Ounce",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 2.841_306_25e-5,
    aliases: ["ukfloz", "impfloz"],
    priority: 11,
  }),
  linear({
    code: "tsp",
    symbol: "tsp",
    name: "US Teaspoon",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 4.928_921_593_75e-6,
    aliases: ["teaspoon", "teaspoons"],
    priority: 13,
  }),
  linear({
    code: "tbsp",
    symbol: "tbsp",
    name: "US Tablespoon",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 1.478_676_478_125e-5,
    aliases: ["tablespoon", "tablespoons"],
    priority: 12,
  }),
  linear({
    code: "cup",
    symbol: "cup",
    name: "US Cup",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 2.365_882_365e-4,
    aliases: ["cups"],
    priority: 6,
  }),
  linear({
    code: "pt_us",
    symbol: "pt (US)",
    name: "US Pint",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 4.731_764_73e-4,
    aliases: ["pint", "pints"],
    priority: 9,
  }),
  linear({
    code: "qt_us",
    symbol: "qt (US)",
    name: "US Quart",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 9.463_529_46e-4,
    aliases: ["quart", "quarts"],
    priority: 10,
  }),
  linear({
    code: "gal_us",
    symbol: "gal (US)",
    name: "US Gallon",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 3.785_411_784e-3,
    aliases: ["gallon", "gallons", "gal"],
    priority: 5,
  }),
  linear({
    code: "gal_uk",
    symbol: "gal (UK)",
    name: "Imperial Gallon",
    dimension: "volume",
    system: "Imperial",
    factorToBase: 4.546_09e-3,
    aliases: ["ukgal", "impgal"],
    priority: 14,
  }),
];

const MASS_UNITS: ReadonlyArray<UnitDefinition<"mass">> = [
  linear({
    code: "ug",
    symbol: "µg",
    name: "Microgram",
    dimension: "mass",
    system: "SI",
    factorToBase: 1e-9,
    aliases: ["mcg", "µg", "microgram"],
    priority: 10,
  }),
  linear({
    code: "mg",
    symbol: "mg",
    name: "Milligram",
    dimension: "mass",
    system: "SI",
    factorToBase: 1e-6,
    aliases: ["milligram", "milligrams"],
    priority: 6,
  }),
  linear({
    code: "g",
    symbol: "g",
    name: "Gram",
    dimension: "mass",
    system: "SI",
    factorToBase: 1e-3,
    aliases: ["gram", "grams"],
    priority: 3,
  }),
  linear({
    code: "kg",
    symbol: "kg",
    name: "Kilogram",
    dimension: "mass",
    system: "SI",
    factorToBase: 1,
    aliases: ["kilogram", "kilograms", "kilo", "kilos"],
    priority: 1,
  }),
  linear({
    code: "t",
    symbol: "t",
    name: "Metric Tonne",
    dimension: "mass",
    system: "SI",
    factorToBase: 1_000,
    aliases: ["tonne", "tonnes", "mt"],
    priority: 7,
  }),
  linear({
    code: "gr",
    symbol: "gr",
    name: "Grain",
    dimension: "mass",
    system: "Imperial",
    factorToBase: 6.479_891e-5,
    aliases: ["grain", "grains"],
    priority: 12,
  }),
  linear({
    code: "oz",
    symbol: "oz",
    name: "Ounce (weight)",
    dimension: "mass",
    system: "Imperial",
    factorToBase: 0.028_349_523_125,
    aliases: ["ounce", "ounces"],
    priority: 4,
  }),
  linear({
    code: "lb",
    symbol: "lb",
    name: "Pound",
    dimension: "mass",
    system: "Imperial",
    factorToBase: 0.453_592_37,
    aliases: ["lbs", "pound", "pounds"],
    priority: 2,
  }),
  linear({
    code: "st",
    symbol: "st",
    name: "Stone",
    dimension: "mass",
    system: "Imperial",
    factorToBase: 6.350_293_18,
    aliases: ["stone", "stones"],
    priority: 8,
  }),
  linear({
    code: "ton_us",
    symbol: "ton (US)",
    name: "Short Ton (US)",
    dimension: "mass",
    system: "Imperial",
    factorToBase: 907.184_74,
    aliases: ["shortton", "uston"],
    priority: 9,
  }),
  linear({
    code: "ton_uk",
    symbol: "ton (UK)",
    name: "Long Ton (UK)",
    dimension: "mass",
    system: "Imperial",
    factorToBase: 1_016.046_908_8,
    aliases: ["longton", "ukton"],
    priority: 11,
  }),
];

const TEMPERATURE_UNITS: ReadonlyArray<UnitDefinition<"temperature">> = [
  affine({
    code: "C",
    symbol: "°C",
    name: "Celsius",
    dimension: "temperature",
    system: "SI",
    aliases: ["c", "celsius", "centigrade", "°c"],
    priority: 1,
    toBase: (v) => v + 273.15,
    fromBase: (k) => k - 273.15,
  }),
  affine({
    code: "F",
    symbol: "°F",
    name: "Fahrenheit",
    dimension: "temperature",
    system: "Imperial",
    aliases: ["f", "fahrenheit", "°f"],
    priority: 2,
    toBase: (v) => ((v - 32) * 5) / 9 + 273.15,
    fromBase: (k) => ((k - 273.15) * 9) / 5 + 32,
  }),
  affine({
    code: "K",
    symbol: "K",
    name: "Kelvin",
    dimension: "temperature",
    system: "SI",
    aliases: ["k", "kelvin"],
    priority: 3,
    toBase: (v) => v,
    fromBase: (k) => k,
  }),
  affine({
    code: "R",
    symbol: "°R",
    name: "Rankine",
    dimension: "temperature",
    system: "Imperial",
    aliases: ["r", "rankine", "°r"],
    priority: 4,
    toBase: (v) => (v * 5) / 9,
    fromBase: (k) => (k * 9) / 5,
  }),
];

const ENERGY_UNITS: ReadonlyArray<UnitDefinition<"energy">> = [
  linear({
    code: "J",
    symbol: "J",
    name: "Joule",
    dimension: "energy",
    system: "SI",
    factorToBase: 1,
    aliases: ["joule", "joules"],
    priority: 1,
  }),
  linear({
    code: "kJ",
    symbol: "kJ",
    name: "Kilojoule",
    dimension: "energy",
    system: "SI",
    factorToBase: 1_000,
    aliases: ["kilojoule", "kilojoules"],
    priority: 2,
  }),
  linear({
    code: "MJ",
    symbol: "MJ",
    name: "Megajoule",
    dimension: "energy",
    system: "SI",
    factorToBase: 1e6,
    aliases: ["megajoule"],
    priority: 7,
  }),
  linear({
    code: "GJ",
    symbol: "GJ",
    name: "Gigajoule",
    dimension: "energy",
    system: "SI",
    factorToBase: 1e9,
    aliases: ["gigajoule"],
    priority: 10,
  }),
  linear({
    code: "cal",
    symbol: "cal",
    name: "calorie (small / thermochemical)",
    dimension: "energy",
    system: "Scientific",
    factorToBase: 4.184,
    aliases: ["calorie", "calories"],
    priority: 4,
  }),
  linear({
    code: "kcal",
    symbol: "kcal",
    name: "Calorie (food / kilocalorie)",
    dimension: "energy",
    system: "Scientific",
    factorToBase: 4_184,
    aliases: ["Cal", "Calorie", "Calories", "kilocalorie", "foodcal"],
    priority: 3,
  }),
  linear({
    code: "Wh",
    symbol: "Wh",
    name: "Watt-hour",
    dimension: "energy",
    system: "SI",
    factorToBase: 3_600,
    aliases: ["watthour"],
    priority: 6,
  }),
  linear({
    code: "kWh",
    symbol: "kWh",
    name: "Kilowatt-hour",
    dimension: "energy",
    system: "SI",
    factorToBase: 3_600_000,
    aliases: ["kilowatthour"],
    priority: 5,
  }),
  linear({
    code: "eV",
    symbol: "eV",
    name: "Electronvolt",
    dimension: "energy",
    system: "Scientific",
    factorToBase: 1.602_176_634e-19,
    aliases: ["electronvolt", "electronvolts"],
    priority: 9,
  }),
  linear({
    code: "BTU",
    symbol: "BTU",
    name: "British Thermal Unit",
    dimension: "energy",
    system: "Imperial",
    factorToBase: 1_055.055_852_62,
    aliases: ["btu"],
    priority: 8,
  }),
  linear({
    code: "ft_lbf",
    symbol: "ft·lbf",
    name: "Foot-pound force",
    dimension: "energy",
    system: "Imperial",
    factorToBase: 1.355_817_948_331_4,
    aliases: ["ftlbf", "footpound"],
    priority: 11,
  }),
];

const ALL_UNITS: ReadonlyArray<AnyUnit> = [
  ...DISTANCE_UNITS,
  ...SPEED_UNITS,
  ...AREA_UNITS,
  ...VOLUME_UNITS,
  ...MASS_UNITS,
  ...TEMPERATURE_UNITS,
  ...ENERGY_UNITS,
];

const byPriority: Order.Order<AnyUnit> = Order.mapInput(
  Order.Number,
  (unit: AnyUnit) => unit.priority,
);

const BY_EXACT_CODE = HashMap.fromIterable<string, AnyUnit>(
  Arr.map(ALL_UNITS, (u) => [u.code, u] as const),
);

const BY_LOWER_TOKEN = HashMap.fromIterable<string, AnyUnit>(
  Arr.flatMap(ALL_UNITS, (u) => [
    [u.code.toLowerCase(), u] as const,
    [u.symbol.toLowerCase(), u] as const,
    [u.name.toLowerCase(), u] as const,
    ...Arr.map(u.aliases, (alias) => [alias.toLowerCase(), u] as const),
  ]),
);

const BY_DIMENSION = {
  distance: Arr.sort(DISTANCE_UNITS, byPriority),
  speed: Arr.sort(SPEED_UNITS, byPriority),
  area: Arr.sort(AREA_UNITS, byPriority),
  volume: Arr.sort(VOLUME_UNITS, byPriority),
  mass: Arr.sort(MASS_UNITS, byPriority),
  temperature: Arr.sort(TEMPERATURE_UNITS, byPriority),
  energy: Arr.sort(ENERGY_UNITS, byPriority),
} satisfies { readonly [D in UnitDimension]: ReadonlyArray<UnitDefinition<D>> };

const lookup = (token: string): Option.Option<AnyUnit> => {
  const trimmed = token.trim();

  if (trimmed.length === 0) {
    return Option.none();
  }

  return HashMap.get(BY_EXACT_CODE, trimmed).pipe(
    Option.orElse(() => HashMap.get(BY_LOWER_TOKEN, trimmed.toLowerCase())),
  );
};

const compatibleTargets = (from: AnyUnit): ReadonlyArray<AnyUnit> =>
  Arr.filter(
    ALL_UNITS,
    (candidate) => candidate.dimension === from.dimension && candidate.code !== from.code,
  );

const matchDimension = <D extends UnitDimension>(
  dimension: D,
  pool: ReadonlyArray<UnitDefinition<D>>,
  from: AnyUnit,
  to: AnyUnit,
): Option.Option<{
  readonly dimension: D;
  readonly from: UnitDefinition<D>;
  readonly to: UnitDefinition<D>;
}> => {
  if (from.dimension !== dimension || to.dimension !== dimension) {
    return Option.none();
  }

  const fromTyped = Arr.findFirst(pool, (u) => u.code === from.code);
  const toTyped = Arr.findFirst(pool, (u) => u.code === to.code);

  return Option.all([fromTyped, toTyped]).pipe(
    Option.map(([resolvedFrom, resolvedTo]) => ({
      dimension,
      from: resolvedFrom,
      to: resolvedTo,
    })),
  );
};

const sameDimension = (from: AnyUnit, to: AnyUnit): Option.Option<SameDimensionPair> =>
  matchDimension("distance", BY_DIMENSION.distance, from, to).pipe(
    Option.orElse(() => matchDimension("speed", BY_DIMENSION.speed, from, to)),
    Option.orElse(() => matchDimension("area", BY_DIMENSION.area, from, to)),
    Option.orElse(() => matchDimension("volume", BY_DIMENSION.volume, from, to)),
    Option.orElse(() => matchDimension("mass", BY_DIMENSION.mass, from, to)),
    Option.orElse(() => matchDimension("temperature", BY_DIMENSION.temperature, from, to)),
    Option.orElse(() => matchDimension("energy", BY_DIMENSION.energy, from, to)),
  );

export const Units = {
  all: ALL_UNITS,
  byDimension: BY_DIMENSION,
  lookup,
  compatibleTargets,
  sameDimension,
} as const;
