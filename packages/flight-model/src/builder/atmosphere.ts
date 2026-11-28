import { exp, log } from "../math/math";

/**
 * Air density at 10 km steps of geometric altitude, from 0 to 120 km, from
 * the U.S. Standard Atmosphere, 1976 (NOAA, NASA and the U.S. Air Force,
 * NOAA-S/T 76-1562), Table I. Between steps density is interpolated
 * log-linearly, as if each 10 km layer had one scale height. That is far
 * closer to the standard than the ballistic coefficients it is used with
 * are to the truth. Above 120 km and below 0 km the nearest layer's trend is
 * extended.
 */
const DENSITY_KG_PER_M3_EVERY_10_KM = [
  1.225, 4.135e-1, 8.891e-2, 1.841e-2, 3.996e-3, 1.027e-3, 3.097e-4, 8.283e-5,
  1.846e-5, 3.416e-6, 5.604e-7, 9.708e-8, 2.222e-8,
] as const;

const STEP_M = 10_000;
const LOG_DENSITIES = DENSITY_KG_PER_M3_EVERY_10_KM.map(log);

/**
 * Air density at an altitude above the WGS 84 ellipsoid, for the drag on a
 * vehicle in unpowered flight. There is no weather and no wind: the air
 * turns with the Earth.
 */
export function airDensityKgPerM3(altitudeM: number): number {
  const lastStep = LOG_DENSITIES.length - 1;
  const step = Math.min(
    Math.max(Math.floor(altitudeM / STEP_M), 0),
    lastStep - 1,
  );
  const below = LOG_DENSITIES[step] ?? 0;
  const above = LOG_DENSITIES[step + 1] ?? 0;
  const fraction = altitudeM / STEP_M - step;
  return exp(below + (above - below) * fraction);
}

/**
 * The U.S. Standard Atmosphere, 1976's temperature profile up to 86 km, as
 * base altitude, base temperature and lapse rate for each layer, taken here
 * at geometric rather than geopotential altitude, which shifts it by under
 * 1.4 % of the altitude: much less than the flight's own uncertainty.
 */
const TEMPERATURE_LAYERS = [
  { baseM: 0, baseK: 288.15, lapseKPerM: -0.0065 },
  { baseM: 11_000, baseK: 216.65, lapseKPerM: 0 },
  { baseM: 20_000, baseK: 216.65, lapseKPerM: 0.001 },
  { baseM: 32_000, baseK: 228.65, lapseKPerM: 0.0028 },
  { baseM: 47_000, baseK: 270.65, lapseKPerM: 0 },
  { baseM: 51_000, baseK: 270.65, lapseKPerM: -0.0028 },
  { baseM: 71_000, baseK: 214.65, lapseKPerM: -0.002 },
] as const;

/** The top of the temperature profile's layers. */
const TOP_OF_LAYERS_M = 86_000;

/** Air's ratio of specific heats and specific gas constant, J/(kg·K). */
const HEAT_CAPACITY_RATIO = 1.4;
const AIR_GAS_CONSTANT = 287.053;

/**
 * The speed of sound at an altitude above the WGS 84 ellipsoid, √(γRT),
 * from the standard atmosphere's temperature: about 340 m/s at sea level
 * and 295 m/s from 11 to 20 km. Below 0 km the lowest layer's lapse rate
 * is extended. Above 86 km, where the standard's temperature no longer
 * follows layers like these and sound hardly matters to a vehicle, the
 * temperature at 86 km is kept.
 */
export function speedOfSoundMPerS(altitudeM: number): number {
  const heightM = Math.min(altitudeM, TOP_OF_LAYERS_M);
  const layer =
    TEMPERATURE_LAYERS.findLast(({ baseM }) => heightM >= baseM) ??
    TEMPERATURE_LAYERS[0];
  const temperatureK = layer.baseK + layer.lapseKPerM * (heightM - layer.baseM);
  return Math.sqrt(HEAT_CAPACITY_RATIO * AIR_GAS_CONSTANT * temperatureK);
}
