import { Array as Arr, HashMap, Option, Order } from "effect";
import { CSS_UNITS, DATA_STORAGE_UNITS, DATA_TRANSFER_UNITS, RESOLUTION_UNITS } from "./computing";
import {
  ENERGY_UNITS,
  FORCE_UNITS,
  FUEL_UNITS,
  MASS_UNITS,
  POWER_UNITS,
  PRESSURE_UNITS,
  TEMPERATURE_UNITS,
  TIME_UNITS,
  TORQUE_UNITS,
} from "./mechanics";
import {
  ELECTRIC_CAPACITANCE_UNITS,
  ELECTRIC_CHARGE_UNITS,
  ELECTRIC_CURRENT_UNITS,
  ELECTRIC_POTENTIAL_UNITS,
  ELECTRIC_RESISTANCE_UNITS,
  FREQUENCY_UNITS,
  SOUND_UNITS,
} from "./physics";
import type { AnyUnit, SameDimensionPair, UnitDimension, UnitDefinition } from "./schema";
import {
  ANGLE_UNITS,
  ANGULAR_VELOCITY_UNITS,
  AREA_UNITS,
  DISTANCE_UNITS,
  SPEED_UNITS,
  VOLUME_UNITS,
} from "./spatial";

export { UnitConversion, UnitDimensionSchema, UnitSystemSchema } from "./schema";

export type {
  AnyUnit,
  SameDimensionPair,
  UnitCode,
  UnitCodeByDimension,
  UnitDefinition,
  UnitDimension,
  UnitSystem,
} from "./schema";

const byPriority: Order.Order<AnyUnit> = Order.mapInput(
  Order.Number,
  (unit: AnyUnit) => unit.priority,
);

const BY_DIMENSION = {
  distance: Arr.sort(DISTANCE_UNITS, byPriority),
  speed: Arr.sort(SPEED_UNITS, byPriority),
  area: Arr.sort(AREA_UNITS, byPriority),
  volume: Arr.sort(VOLUME_UNITS, byPriority),
  mass: Arr.sort(MASS_UNITS, byPriority),
  temperature: Arr.sort(TEMPERATURE_UNITS, byPriority),
  energy: Arr.sort(ENERGY_UNITS, byPriority),
  time: Arr.sort(TIME_UNITS, byPriority),
  angle: Arr.sort(ANGLE_UNITS, byPriority),
  angular_velocity: Arr.sort(ANGULAR_VELOCITY_UNITS, byPriority),
  pressure: Arr.sort(PRESSURE_UNITS, byPriority),
  power: Arr.sort(POWER_UNITS, byPriority),
  force: Arr.sort(FORCE_UNITS, byPriority),
  torque: Arr.sort(TORQUE_UNITS, byPriority),
  data_storage: Arr.sort(DATA_STORAGE_UNITS, byPriority),
  data_transfer: Arr.sort(DATA_TRANSFER_UNITS, byPriority),
  sound: Arr.sort(SOUND_UNITS, byPriority),
  resolution: Arr.sort(RESOLUTION_UNITS, byPriority),
  css: Arr.sort(CSS_UNITS, byPriority),
  frequency: Arr.sort(FREQUENCY_UNITS, byPriority),
  fuel: Arr.sort(FUEL_UNITS, byPriority),
  electric_current: Arr.sort(ELECTRIC_CURRENT_UNITS, byPriority),
  electric_potential: Arr.sort(ELECTRIC_POTENTIAL_UNITS, byPriority),
  electric_resistance: Arr.sort(ELECTRIC_RESISTANCE_UNITS, byPriority),
  electric_charge: Arr.sort(ELECTRIC_CHARGE_UNITS, byPriority),
  electric_capacitance: Arr.sort(ELECTRIC_CAPACITANCE_UNITS, byPriority),
} satisfies { readonly [D in UnitDimension]: ReadonlyArray<UnitDefinition<D>> };

const ALL_UNITS: ReadonlyArray<AnyUnit> = [
  ...BY_DIMENSION.distance,
  ...BY_DIMENSION.speed,
  ...BY_DIMENSION.area,
  ...BY_DIMENSION.volume,
  ...BY_DIMENSION.mass,
  ...BY_DIMENSION.temperature,
  ...BY_DIMENSION.energy,
  ...BY_DIMENSION.time,
  ...BY_DIMENSION.angle,
  ...BY_DIMENSION.angular_velocity,
  ...BY_DIMENSION.pressure,
  ...BY_DIMENSION.power,
  ...BY_DIMENSION.force,
  ...BY_DIMENSION.torque,
  ...BY_DIMENSION.data_storage,
  ...BY_DIMENSION.data_transfer,
  ...BY_DIMENSION.sound,
  ...BY_DIMENSION.resolution,
  ...BY_DIMENSION.css,
  ...BY_DIMENSION.frequency,
  ...BY_DIMENSION.fuel,
  ...BY_DIMENSION.electric_current,
  ...BY_DIMENSION.electric_potential,
  ...BY_DIMENSION.electric_resistance,
  ...BY_DIMENSION.electric_charge,
  ...BY_DIMENSION.electric_capacitance,
];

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

const sameDimension = (from: AnyUnit, to: AnyUnit): Option.Option<SameDimensionPair> => {
  const spatialOrMechanics: Option.Option<SameDimensionPair> = matchDimension(
    "distance",
    BY_DIMENSION.distance,
    from,
    to,
  ).pipe(
    Option.orElse(() => matchDimension("speed", BY_DIMENSION.speed, from, to)),
    Option.orElse(() => matchDimension("area", BY_DIMENSION.area, from, to)),
    Option.orElse(() => matchDimension("volume", BY_DIMENSION.volume, from, to)),
    Option.orElse(() => matchDimension("mass", BY_DIMENSION.mass, from, to)),
    Option.orElse(() => matchDimension("temperature", BY_DIMENSION.temperature, from, to)),
    Option.orElse(() => matchDimension("energy", BY_DIMENSION.energy, from, to)),
    Option.orElse(() => matchDimension("time", BY_DIMENSION.time, from, to)),
    Option.orElse(() => matchDimension("angle", BY_DIMENSION.angle, from, to)),
    Option.orElse(() =>
      matchDimension("angular_velocity", BY_DIMENSION.angular_velocity, from, to),
    ),
    Option.orElse(() => matchDimension("pressure", BY_DIMENSION.pressure, from, to)),
    Option.orElse(() => matchDimension("power", BY_DIMENSION.power, from, to)),
    Option.orElse(() => matchDimension("force", BY_DIMENSION.force, from, to)),
    Option.orElse(() => matchDimension("torque", BY_DIMENSION.torque, from, to)),
    Option.orElse(() => matchDimension("fuel", BY_DIMENSION.fuel, from, to)),
  );

  return spatialOrMechanics.pipe(
    Option.orElse(() => matchDimension("data_storage", BY_DIMENSION.data_storage, from, to)),
    Option.orElse(() => matchDimension("data_transfer", BY_DIMENSION.data_transfer, from, to)),
    Option.orElse(() => matchDimension("sound", BY_DIMENSION.sound, from, to)),
    Option.orElse(() => matchDimension("resolution", BY_DIMENSION.resolution, from, to)),
    Option.orElse(() => matchDimension("css", BY_DIMENSION.css, from, to)),
    Option.orElse(() => matchDimension("frequency", BY_DIMENSION.frequency, from, to)),
    Option.orElse(() =>
      matchDimension("electric_current", BY_DIMENSION.electric_current, from, to),
    ),
    Option.orElse(() =>
      matchDimension("electric_potential", BY_DIMENSION.electric_potential, from, to),
    ),
    Option.orElse(() =>
      matchDimension("electric_resistance", BY_DIMENSION.electric_resistance, from, to),
    ),
    Option.orElse(() => matchDimension("electric_charge", BY_DIMENSION.electric_charge, from, to)),
    Option.orElse(() =>
      matchDimension("electric_capacitance", BY_DIMENSION.electric_capacitance, from, to),
    ),
  );
};

export const Units = {
  all: ALL_UNITS,
  byDimension: BY_DIMENSION,
  lookup,
  compatibleTargets,
  sameDimension,
} as const;
