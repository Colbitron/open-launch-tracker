// Flight under gravity, drag and lift, with or without thrust, integrated
// in the inertial frame, where gravity is simplest and the acceptance bar
// holds coasts to it.

import { geodeticFromEarthFixed } from "../geometry/geodesy";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { add, cross, dot, length, scale, subtract } from "../geometry/vector";
import {
  WGS84_EARTH_ROTATION_RATE_RAD_PER_S,
  WGS84_GM_M3_PER_S2,
  WGS84_J2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "../geometry/wgs84";
import { airDensityKgPerM3 } from "./atmosphere";
import { cos, hypot, sin } from "../math/math";

/**
 * The longest step of the integration unless a flight asks for another.
 * Fourth-order Runge–Kutta at this step follows a booster's fall through
 * the lower atmosphere, where drag changes fastest, to well under a meter.
 */
const MAX_STEP_SECONDS = 0.25;

/**
 * Earth's point-mass gravity at a position, μ/r² towards its center, in the
 * frame the position is given in.
 */
export function gravityMPerS2(positionM: Vector3): Vector3 {
  const radiusM = length(positionM);
  return scale(positionM, -WGS84_GM_M3_PER_S2 / (radiusM * radiusM * radiusM));
}

/**
 * Earth's gravity with its oblateness: the point-mass term and the J2 term
 * of the WGS 84 field, in the inertial frame or the Earth-fixed one, whose
 * z axes agree. J2 adds up to about 0.03 m/s² in low orbit, within the
 * acceptance bar's 0.2 m/s² of gravity residual, but over a day it turns a
 * low orbit's plane by several degrees, which moves its path over the
 * ground by hundreds of kilometers.
 */
export function gravityWithOblatenessMPerS2(positionM: Vector3): Vector3 {
  const radiusM = length(positionM);
  const [x, y, z] = positionM;
  const zOverR = z / radiusM;
  const zOverRSquared = zOverR * zOverR;
  const radiusSquared = radiusM * radiusM;
  const factor =
    (-1.5 *
      WGS84_J2 *
      WGS84_GM_M3_PER_S2 *
      WGS84_SEMI_MAJOR_AXIS_M *
      WGS84_SEMI_MAJOR_AXIS_M) /
    (radiusSquared * radiusSquared * radiusM);
  return add(gravityMPerS2(positionM), [
    factor * x * (1 - 5 * zOverRSquared),
    factor * y * (1 - 5 * zOverRSquared),
    factor * z * (3 - 5 * zOverRSquared),
  ]);
}

/** Velocity relative to the air, which turns with the Earth: v − ω × r. */
function airRelativeVelocityMPerS({
  positionM,
  velocityMPerS,
}: CartesianState): Vector3 {
  const omega = WGS84_EARTH_ROTATION_RATE_RAD_PER_S;
  return [
    velocityMPerS[0] + omega * positionM[1],
    velocityMPerS[1] - omega * positionM[0],
    velocityMPerS[2],
  ];
}

/**
 * The drag on a vehicle, −ρ|v|v / 2β, for its velocity v relative to the
 * air and its ballistic coefficient β = m / (C_D A), in the frame v is given
 * in. Altitude does not depend on Earth's turn, so a position in either
 * frame gives it.
 */
export function dragFromAirVelocityMPerS2(
  positionM: Vector3,
  airMPerS: Vector3,
  ballisticCoefficientKgPerM2: number,
): Vector3 {
  const densityKgPerM3 = airDensityKgPerM3(
    geodeticFromEarthFixed(positionM).altitudeM,
  );
  return scale(
    airMPerS,
    (-densityKgPerM3 * length(airMPerS)) / (2 * ballisticCoefficientKgPerM2),
  );
}

/** The drag on a vehicle with an inertial state, in the inertial frame. */
export function dragMPerS2(
  inertial: CartesianState,
  ballisticCoefficientKgPerM2: number,
): Vector3 {
  return dragFromAirVelocityMPerS2(
    inertial.positionM,
    airRelativeVelocityMPerS(inertial),
    ballisticCoefficientKgPerM2,
  );
}

/**
 * Lift as fractions of the drag: a vehicle gliding at a lift-to-drag ratio
 * L/D, banked by an angle σ, has `upward` = (L/D)·cos σ and `sideways` =
 * (L/D)·sin σ. Lift is perpendicular to the velocity relative to the air:
 * `upward` along the part of the local vertical perpendicular to it, and
 * `sideways` to the right of it, seen from above.
 */
export interface LiftFractions {
  readonly upward: number;
  readonly sideways: number;
  /**
   * The speed relative to the air at which the shares have fallen to half,
   * as v²/(v² + v½²): a vehicle that pitches up to fall broadside as it
   * slows, as a ship does, loses its lift. Absent for lift that holds at
   * every speed.
   */
  readonly halfLiftSpeedMPerS?: number;
}

/**
 * The lift on a vehicle gliding with its velocity v relative to the air,
 * given the size of its drag there and the local vertical (the ellipsoid's
 * normal), in the frame v is given in. Its climb, which the damping acts
 * on, is measured against that vertical, as altitude is.
 */
export function liftMPerS2(
  verticalUnit: Vector3,
  airMPerS: Vector3,
  dragSizeMPerS2: number,
  { upward, sideways, halfLiftSpeedMPerS }: LiftFractions,
): Vector3 {
  const speedMPerS = length(airMPerS);
  if (speedMPerS === 0 || dragSizeMPerS2 === 0) return [0, 0, 0];
  const share =
    halfLiftSpeedMPerS === undefined
      ? 1
      : (speedMPerS * speedMPerS) /
        (speedMPerS * speedMPerS + halfLiftSpeedMPerS * halfLiftSpeedMPerS);
  const along = scale(airMPerS, 1 / speedMPerS);
  const up = subtract(verticalUnit, scale(along, dot(verticalUnit, along)));
  const upUnit = scale(up, 1 / length(up));
  const right = cross(along, upUnit);
  return add(
    scale(upUnit, share * upward * dragSizeMPerS2),
    scale(right, share * sideways * dragSizeMPerS2),
  );
}

/**
 * The drag and lift on a gliding vehicle with an inertial state. The
 * ellipsoid's normal at the vehicle has the latitude of its geodetic
 * position and, in the inertial frame, the longitude of the position's own
 * x and y.
 */
function aerodynamicMPerS2(
  inertial: CartesianState,
  ballisticCoefficientKgPerM2: number,
  lift: LiftFractions,
): Vector3 {
  const air = airRelativeVelocityMPerS(inertial);
  const { positionM } = inertial;
  const place = geodeticFromEarthFixed(positionM);
  // Below the ellipsoid the air is held at its density there: a solved
  // glide never goes below the ground, but a search's guess may, and the
  // atmosphere's trend extended downward would make its flight there
  // explode rather than fall on.
  const drag = scale(
    air,
    (-airDensityKgPerM3(Math.max(0, place.altitudeM)) * length(air)) /
      (2 * ballisticCoefficientKgPerM2),
  );
  const across = hypot(positionM[0], positionM[1]);
  const cosLatitude = cos(place.latitudeRad);
  const vertical: Vector3 = [
    (cosLatitude * positionM[0]) / across,
    (cosLatitude * positionM[1]) / across,
    sin(place.latitudeRad),
  ];
  return add(drag, liftMPerS2(vertical, air, length(drag), lift));
}

/**
 * The distance from Earth's center beyond which the model has no air: 150 km
 * above the equator, so at least 150 km up anywhere. The standard
 * atmosphere's trend puts the density there near 3 × 10⁻¹⁰ kg/m³, a drag of
 * a few times 10⁻⁵ m/s² on a vehicle from orbit; skipping it spares the
 * altitude's arithmetic on a long coast.
 */
const TOP_OF_AIR_RADIUS_M = WGS84_SEMI_MAJOR_AXIS_M + 150_000;

/**
 * A thrust acceleration in the inertial frame at a mission-clock time and
 * the vehicle's inertial state then, for thrust steered by where the
 * vehicle is; none for unpowered flight.
 */
export type InertialThrust = (
  missionClockSeconds: number,
  inertial: CartesianState,
) => Vector3;

/** Earth's point-mass gravity, or that and its oblateness (J2). */
export type GravityModel = "point-mass" | "oblate";

/**
 * What acts on a vehicle besides point-mass gravity. With no ballistic
 * coefficient there is no air at all, as for a vehicle in orbit; lift needs
 * one.
 */
export interface Forces {
  readonly ballisticCoefficientKgPerM2?: number;
  readonly thrust?: InertialThrust;
  readonly lift?: LiftFractions;
  /** Point-mass gravity unless given. */
  readonly gravity?: GravityModel;
  /** The longest integration step: `MAX_STEP_SECONDS` unless given. */
  readonly maxStepSeconds?: number;
}

/**
 * The air's pull on a vehicle with an inertial state under given forces:
 * drag, and lift if it glides; none without a ballistic coefficient or
 * above the air.
 */
export function airMPerS2(
  state: CartesianState,
  { ballisticCoefficientKgPerM2, lift }: Forces,
): Vector3 | undefined {
  if (
    ballisticCoefficientKgPerM2 === undefined ||
    length(state.positionM) > TOP_OF_AIR_RADIUS_M
  ) {
    return undefined;
  }
  return lift === undefined
    ? dragMPerS2(state, ballisticCoefficientKgPerM2)
    : aerodynamicMPerS2(state, ballisticCoefficientKgPerM2, lift);
}

function naturalMPerS2(state: CartesianState, forces: Forces): Vector3 {
  const gravityNow =
    forces.gravity === "oblate"
      ? gravityWithOblatenessMPerS2(state.positionM)
      : gravityMPerS2(state.positionM);
  const air = airMPerS2(state, forces);
  return air === undefined ? gravityNow : add(gravityNow, air);
}

function derivative(
  state: CartesianState,
  missionClockSeconds: number,
  forces: Forces,
): CartesianState {
  const natural = naturalMPerS2(state, forces);
  const { thrust } = forces;
  return {
    positionM: state.velocityMPerS,
    velocityMPerS:
      thrust === undefined
        ? natural
        : add(natural, thrust(missionClockSeconds, state)),
  };
}

function step(
  state: CartesianState,
  rate: CartesianState,
  seconds: number,
): CartesianState {
  return {
    positionM: add(state.positionM, scale(rate.positionM, seconds)),
    velocityMPerS: add(state.velocityMPerS, scale(rate.velocityMPerS, seconds)),
  };
}

/** One fourth-order Runge–Kutta step from a mission-clock time. */
function rungeKuttaStep(
  state: CartesianState,
  fromSeconds: number,
  seconds: number,
  forces: Forces,
): CartesianState {
  const half = fromSeconds + seconds / 2;
  const k1 = derivative(state, fromSeconds, forces);
  const k2 = derivative(step(state, k1, seconds / 2), half, forces);
  const k3 = derivative(step(state, k2, seconds / 2), half, forces);
  const k4 = derivative(
    step(state, k3, seconds),
    fromSeconds + seconds,
    forces,
  );
  const combined = (pick: (rate: CartesianState) => Vector3): Vector3 =>
    scale(
      add(add(pick(k1), scale(pick(k2), 2)), add(scale(pick(k3), 2), pick(k4))),
      1 / 6,
    );
  return step(
    state,
    {
      positionM: combined((rate) => rate.positionM),
      velocityMPerS: combined((rate) => rate.velocityMPerS),
    },
    seconds,
  );
}

/**
 * The inertial states of a vehicle under gravity and the given forces at a
 * list of mission-clock times, in increasing order, the first being the
 * time of the given start state. Between listed times the flight is
 * integrated in equal steps of at most `MAX_STEP_SECONDS`, or the forces'
 * own longest step, so the result is the same whatever the times' origin.
 */
export function fly(
  startInertial: CartesianState,
  missionClockSeconds: readonly number[],
  forces: Forces,
): readonly CartesianState[] {
  const states: CartesianState[] = [startInertial];
  let state = startInertial;
  for (let index = 1; index < missionClockSeconds.length; index += 1) {
    const fromSeconds = missionClockSeconds[index - 1] ?? Number.NaN;
    const intervalSeconds =
      (missionClockSeconds[index] ?? Number.NaN) - fromSeconds;
    const steps = Math.max(
      1,
      Math.ceil(intervalSeconds / (forces.maxStepSeconds ?? MAX_STEP_SECONDS)),
    );
    for (let n = 0; n < steps; n += 1) {
      state = rungeKuttaStep(
        state,
        fromSeconds + (intervalSeconds * n) / steps,
        intervalSeconds / steps,
        forces,
      );
    }
    states.push(state);
  }
  return states;
}
