import { Data, Schema } from "effect";

export const UnitDimensionSchema = Schema.Literals([
  "distance",
  "speed",
  "area",
  "volume",
  "mass",
  "temperature",
  "energy",
  "time",
  "angle",
  "angular_velocity",
  "pressure",
  "power",
  "force",
  "torque",
  "data_storage",
  "data_transfer",
  "sound",
  "resolution",
  "css",
  "frequency",
  "fuel",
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
]);

export type UnitDimension = typeof UnitDimensionSchema.Type;

export const UnitSystemSchema = Schema.Literals([
  "SI",
  "IEC",
  "Imperial",
  "Scientific",
  "Astronomical",
  "Nautical",
  "Computing",
  "CSS",
  "Logarithmic",
]);

export type UnitSystem = typeof UnitSystemSchema.Type;

export const DistanceCodeSchema = Schema.Literals([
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

export const SpeedCodeSchema = Schema.Literals(["m_s", "km_h", "mph", "ft_s", "kn", "mach", "c"]);

export const AreaCodeSchema = Schema.Literals([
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

export const VolumeCodeSchema = Schema.Literals([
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
  "pt_uk",
  "qt_us",
  "qt_uk",
  "gal_us",
  "gal_uk",
]);

export const MassCodeSchema = Schema.Literals([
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

export const TemperatureCodeSchema = Schema.Literals(["C", "F", "K", "R"]);

export const EnergyCodeSchema = Schema.Literals([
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

export const TimeCodeSchema = Schema.Literals([
  "ps",
  "ns",
  "us",
  "ms",
  "s",
  "min",
  "h",
  "d",
  "wk",
  "mo",
  "yr",
  "decade",
  "century",
  "millennium",
]);

export const AngleCodeSchema = Schema.Literals(["deg", "rad", "grad", "arcmin", "arcsec", "turn"]);

export const AngularVelocityCodeSchema = Schema.Literals([
  "rad_s",
  "rad_min",
  "rad_h",
  "rad_d",
  "deg_s",
  "deg_min",
  "deg_h",
  "deg_d",
  "r_s",
  "rpm",
  "r_h",
  "r_d",
]);

export const PressureCodeSchema = Schema.Literals([
  "Pa",
  "hPa",
  "kPa",
  "MPa",
  "GPa",
  "bar",
  "mbar",
  "atm",
  "psi",
  "torr",
]);

export const PowerCodeSchema = Schema.Literals(["mW", "W", "kW", "MW", "GW", "hp", "PS", "BTU_h"]);

export const ForceCodeSchema = Schema.Literals(["N", "kN", "MN", "dyn", "lbf", "kgf"]);

export const TorqueCodeSchema = Schema.Literals(["Nm", "lb_ft", "lb_in", "kgf_m"]);

export const DataStorageCodeSchema = Schema.Literals([
  "bit",
  "nibble",
  "kbit",
  "Mbit",
  "Gbit",
  "Tbit",
  "Pbit",
  "Kibit",
  "Mibit",
  "Gibit",
  "B",
  "KB",
  "MB",
  "GB",
  "TB",
  "PB",
  "EB",
  "ZB",
  "YB",
  "KiB",
  "MiB",
  "GiB",
  "TiB",
  "PiB",
  "EiB",
  "ZiB",
  "YiB",
]);

export const DataTransferCodeSchema = Schema.Literals([
  "bps",
  "kbps",
  "Mbps",
  "Gbps",
  "Tbps",
  "Bps",
  "KBps",
  "MBps",
  "GBps",
  "TBps",
  "KiBps",
  "MiBps",
  "GiBps",
]);

export const SoundCodeSchema = Schema.Literals(["dB", "Bel", "Np"]);

export const ResolutionCodeSchema = Schema.Literals(["dot_m", "dot_mm", "dpi", "ppi"]);

export const CssCodeSchema = Schema.Literals(["px", "pt", "pc_css", "rem", "em", "vw", "vh"]);

export const FrequencyCodeSchema = Schema.Literals([
  "Hz",
  "kHz",
  "MHz",
  "GHz",
  "THz",
  "wl_m",
  "wl_cm",
  "wl_mm",
  "wl_um",
  "wl_nm",
  "wl_A",
]);

export const FuelCodeSchema = Schema.Literals(["km_L", "mpg_us", "mpg_uk", "L_100km"]);

export const ElectricCurrentCodeSchema = Schema.Literals(["uA", "mA", "amp", "kA"]);

export const ElectricPotentialCodeSchema = Schema.Literals(["mV", "V", "kV", "MV"]);

export const ElectricResistanceCodeSchema = Schema.Literals(["mOhm", "Ohm", "kOhm", "MOhm"]);

export const ElectricChargeCodeSchema = Schema.Literals(["uC", "mC", "coul", "mAh", "Ah"]);

export const ElectricCapacitanceCodeSchema = Schema.Literals(["pF", "nF", "uF", "mF", "farad"]);

export const AccelerationCodeSchema = Schema.Literals(["m_s2", "g0", "ft_s2", "gal_acc"]);

export const DensityCodeSchema = Schema.Literals(["kg_m3", "g_cm3", "g_L", "lb_ft3", "lb_gal"]);

export const FlowCodeSchema = Schema.Literals(["L_s", "L_min", "m3_s", "m3_h", "gpm_us", "cfm"]);

export const MagneticFluxDensityCodeSchema = Schema.Literals(["T", "mT", "uT", "G"]);

export const InductanceCodeSchema = Schema.Literals(["H", "mH", "uH", "nH"]);

export const LuminanceCodeSchema = Schema.Literals(["nit", "fL", "sb"]);

export const IlluminanceCodeSchema = Schema.Literals(["lx", "fc", "ph"]);

export const RadiationDoseCodeSchema = Schema.Literals(["Sv", "mSv", "uSv", "rem_rad"]);

export const RadiationActivityCodeSchema = Schema.Literals(["Bq", "kBq", "MBq", "GBq", "Ci"]);

export const ThermalConductivityCodeSchema = Schema.Literals(["W_mK", "BTU_hftF", "cal_scmC"]);

export type UnitCodeByDimension = {
  readonly distance: typeof DistanceCodeSchema.Type;
  readonly speed: typeof SpeedCodeSchema.Type;
  readonly area: typeof AreaCodeSchema.Type;
  readonly volume: typeof VolumeCodeSchema.Type;
  readonly mass: typeof MassCodeSchema.Type;
  readonly temperature: typeof TemperatureCodeSchema.Type;
  readonly energy: typeof EnergyCodeSchema.Type;
  readonly time: typeof TimeCodeSchema.Type;
  readonly angle: typeof AngleCodeSchema.Type;
  readonly angular_velocity: typeof AngularVelocityCodeSchema.Type;
  readonly pressure: typeof PressureCodeSchema.Type;
  readonly power: typeof PowerCodeSchema.Type;
  readonly force: typeof ForceCodeSchema.Type;
  readonly torque: typeof TorqueCodeSchema.Type;
  readonly data_storage: typeof DataStorageCodeSchema.Type;
  readonly data_transfer: typeof DataTransferCodeSchema.Type;
  readonly sound: typeof SoundCodeSchema.Type;
  readonly resolution: typeof ResolutionCodeSchema.Type;
  readonly css: typeof CssCodeSchema.Type;
  readonly frequency: typeof FrequencyCodeSchema.Type;
  readonly fuel: typeof FuelCodeSchema.Type;
  readonly electric_current: typeof ElectricCurrentCodeSchema.Type;
  readonly electric_potential: typeof ElectricPotentialCodeSchema.Type;
  readonly electric_resistance: typeof ElectricResistanceCodeSchema.Type;
  readonly electric_charge: typeof ElectricChargeCodeSchema.Type;
  readonly electric_capacitance: typeof ElectricCapacitanceCodeSchema.Type;
  readonly acceleration: typeof AccelerationCodeSchema.Type;
  readonly density: typeof DensityCodeSchema.Type;
  readonly flow: typeof FlowCodeSchema.Type;
  readonly magnetic_flux_density: typeof MagneticFluxDensityCodeSchema.Type;
  readonly inductance: typeof InductanceCodeSchema.Type;
  readonly luminance: typeof LuminanceCodeSchema.Type;
  readonly illuminance: typeof IlluminanceCodeSchema.Type;
  readonly radiation_dose: typeof RadiationDoseCodeSchema.Type;
  readonly radiation_activity: typeof RadiationActivityCodeSchema.Type;
  readonly thermal_conductivity: typeof ThermalConductivityCodeSchema.Type;
};

export type UnitCode = UnitCodeByDimension[UnitDimension];

export type UnitConversion = Data.TaggedEnum<{
  readonly Linear: {
    readonly factorToBase: number;
  };
  readonly Affine: {
    readonly toBase: (value: number) => number;
    readonly fromBase: (base: number) => number;
  };
  readonly Reciprocal: {
    readonly numerator: number;
  };
}>;

export const UnitConversion = Data.taggedEnum<UnitConversion>();

export interface UnitDefinition<D extends UnitDimension> {
  readonly code: UnitCodeByDimension[D];
  readonly symbol: string;
  readonly name: string;
  readonly dimension: D;
  readonly system: UnitSystem;
  readonly priority: number;
  readonly aliases: ReadonlyArray<string>;
  readonly conversion: UnitConversion;
}

export type AnyUnit = { readonly [D in UnitDimension]: UnitDefinition<D> }[UnitDimension];

export type SameDimensionPair = {
  readonly [D in UnitDimension]: {
    readonly dimension: D;
    readonly from: UnitDefinition<D>;
    readonly to: UnitDefinition<D>;
  };
}[UnitDimension];

export const linear = <D extends UnitDimension>(spec: {
  readonly code: UnitCodeByDimension[D];
  readonly symbol: string;
  readonly name: string;
  readonly dimension: D;
  readonly system: UnitSystem;
  readonly priority: number;
  readonly aliases?: ReadonlyArray<string>;
  readonly factorToBase: number;
}): UnitDefinition<D> => ({
  code: spec.code,
  symbol: spec.symbol,
  name: spec.name,
  dimension: spec.dimension,
  system: spec.system,
  priority: spec.priority,
  aliases: spec.aliases ?? [],
  conversion: UnitConversion.Linear({ factorToBase: spec.factorToBase }),
});

export const affine = <D extends UnitDimension>(spec: {
  readonly code: UnitCodeByDimension[D];
  readonly symbol: string;
  readonly name: string;
  readonly dimension: D;
  readonly system: UnitSystem;
  readonly priority: number;
  readonly aliases?: ReadonlyArray<string>;
  readonly toBase: (value: number) => number;
  readonly fromBase: (base: number) => number;
}): UnitDefinition<D> => ({
  code: spec.code,
  symbol: spec.symbol,
  name: spec.name,
  dimension: spec.dimension,
  system: spec.system,
  priority: spec.priority,
  aliases: spec.aliases ?? [],
  conversion: UnitConversion.Affine({ toBase: spec.toBase, fromBase: spec.fromBase }),
});
