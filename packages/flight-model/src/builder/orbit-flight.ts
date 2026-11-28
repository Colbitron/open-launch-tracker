// Flight above the atmosphere: coasts under gravity with Earth's oblateness,
// written in the inertial frame, and burns at constant acceleration, written
// in the Earth-fixed frame, such as the burn that puts a ship on its orbit.

import {
  earthFixedFromInertial,
  inertialFromEarthFixed,
} from "../geometry/frames";
import type { DepartureOrbit, Orbit } from "../geometry/orbit";
import { departureOrbitOf, osculatingOrbit } from "../geometry/orbit";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { add, cross, dot, length, scale, subtract } from "../geometry/vector";
import { WGS84_GM_M3_PER_S2, WGS84_SEMI_MAJOR_AXIS_M } from "../geometry/wgs84";
import type { PositionLabel } from "../trajectory/trajectory";
import type { Forces } from "./dynamics";
import { dragMPerS2, fly, gravityWithOblatenessMPerS2 } from "./dynamics";
import type { Cut, OnBurnFailure, PhaseDraft } from "./flight";
import {
  ENTRY_DRAG_MPER_S2,
  MAX_SOLVED_ACCELERATION_MPER_S2,
  point,
  pointTimes,
  pointTimesThrough,
  PREDICTED,
  splitDraft,
} from "./flight";
import type { TimedState } from "./powered-flight";
import type { SolveResult } from "./solve";
import { solveNewton } from "./solve";
import { acos, asin, atan2, cos, exp, sin } from "../math/math";

/**
 * The widest gap between points of a coast above the atmosphere, in the
 * inertial frame. Cubic Hermite interpolation strays from a low orbit by
 * under half a meter between points this far apart (h⁴ω⁴r/384, with the
 * orbit's angular rate ω about 1.2 × 10⁻³ rad/s), and a day in orbit takes
 * about 1 400 points. Half the acceptance bar's 120 s.
 */
export const ORBIT_POINT_SPACING_SECONDS = 60;

/**
 * The longest integration step above the atmosphere. Fourth-order
 * Runge–Kutta at this step follows a low orbit to well under a meter a
 * day; the steps also sample the gravity's oblateness term finely.
 */
const ORBIT_STEP_SECONDS = 5;

/** Above the atmosphere: gravity with Earth's oblateness, nothing else. */
export const IN_SPACE: Forces = {
  gravity: "oblate",
  maxStepSeconds: ORBIT_STEP_SECONDS,
};

/** An inertial state on the mission clock. */
export interface InertialState {
  readonly missionClockSeconds: number;
  readonly inertial: CartesianState;
}

export function inertialOf({
  missionClockSeconds,
  earthFixed,
}: TimedState): InertialState {
  return {
    missionClockSeconds,
    inertial: inertialFromEarthFixed(earthFixed, missionClockSeconds),
  };
}

export function timedStateOf({
  missionClockSeconds,
  inertial,
}: InertialState): TimedState {
  return {
    missionClockSeconds,
    earthFixed: earthFixedFromInertial(inertial, missionClockSeconds),
  };
}

/**
 * A coast above the atmosphere from a state until a time, under gravity
 * with Earth's oblateness, as one inertial draft with points at most
 * `ORBIT_POINT_SPACING_SECONDS` apart, split at each cut.
 */
export function flyCoast(
  name: string,
  from: InertialState,
  toSeconds: number,
  events: {
    readonly startEvent: string;
    readonly endEvent: string;
    readonly cuts: readonly Cut[];
  },
  label: PositionLabel = PREDICTED,
): { readonly drafts: readonly PhaseDraft[]; readonly end: InertialState } {
  const times = pointTimesThrough(
    from.missionClockSeconds,
    toSeconds,
    events.cuts,
    ORBIT_POINT_SPACING_SECONDS,
  );
  const states = fly(from.inertial, times, IN_SPACE);
  const last = states.at(-1) ?? from.inertial;
  return {
    drafts: splitDraft(
      {
        name,
        frame: "earth-centered-inertial",
        startEvent: events.startEvent,
        endEvent: events.endEvent,
        points: states.map((state, index) =>
          point(times[index] ?? Number.NaN, state, label),
        ),
      },
      events.cuts,
    ),
    end: { missionClockSeconds: toSeconds, inertial: last },
  };
}

/**
 * A burn at a constant inertial acceleration from a state, above the
 * atmosphere, as an Earth-fixed draft at the usual spacing, and its end.
 */
export function flyConstantBurn(
  name: string,
  from: InertialState,
  toSeconds: number,
  accelerationMPerS2: Vector3,
  events: { readonly startEvent: string; readonly endEvent: string },
  label: PositionLabel = PREDICTED,
): { readonly draft: PhaseDraft; readonly end: InertialState } {
  const times = pointTimes(from.missionClockSeconds, toSeconds);
  const states = fly(from.inertial, times, {
    ...IN_SPACE,
    thrust: () => accelerationMPerS2,
  });
  return {
    draft: {
      name,
      frame: "earth-fixed",
      ...events,
      points: states.map((state, index) => {
        const time = times[index] ?? Number.NaN;
        return point(time, earthFixedFromInertial(state, time), label);
      }),
    },
    end: {
      missionClockSeconds: toSeconds,
      inertial: states.at(-1) ?? from.inertial,
    },
  };
}

/** Where a burn's end state lands, for a solve: without drafting points. */
export function constantBurnEnd(
  from: InertialState,
  toSeconds: number,
  accelerationMPerS2: Vector3,
): CartesianState {
  return (
    fly(from.inertial, pointTimes(from.missionClockSeconds, toSeconds), {
      ...IN_SPACE,
      thrust: () => accelerationMPerS2,
    }).at(-1) ?? from.inertial
  );
}

/** How close an insertion must come to the target orbit, per unknown's unit. */
const ORBIT_TOLERANCE = 1e-3;

/**
 * The mean orbit of a vehicle coasting from a state: its osculating
 * semi-major axis, eccentricity vector and inclination averaged over a
 * minute's samples through one revolution of the coast, under gravity with
 * Earth's oblateness. Averaging takes out the swings of some kilometers in
 * perigee and apogee that the oblateness puts into the osculating orbit
 * over each revolution, leaving the orbit that published figures, which
 * come from a mean motion, describe. Undefined when the state is not on a
 * closed orbit.
 */
export function meanOrbit(from: CartesianState): Orbit | undefined {
  return meanElements(from)?.orbit;
}

/**
 * The mean orbit (`meanOrbit`), with the mean semi-major axis and
 * eccentricity vector it comes from, in the inertial frame.
 */
export function meanElements(from: CartesianState):
  | {
      readonly orbit: Orbit;
      readonly semiMajorAxisM: number;
      readonly eccentricity: Vector3;
    }
  | undefined {
  const mu = WGS84_GM_M3_PER_S2;
  const start = osculatingOrbit(from);
  if (start === undefined) return undefined;
  const semiMajorAxisM =
    WGS84_SEMI_MAJOR_AXIS_M +
    (start.perigeeAltitudeM + start.apogeeAltitudeM) / 2;
  const periodSeconds =
    2 *
    Math.PI *
    Math.sqrt((semiMajorAxisM * semiMajorAxisM * semiMajorAxisM) / mu);
  const times = pointTimes(0, periodSeconds, 60).slice(0, -1);
  const states = fly(from, times, IN_SPACE);
  let a = 0;
  let e: Vector3 = [0, 0, 0];
  let inclinationRad = 0;
  for (const { positionM, velocityMPerS } of states) {
    const radiusM = length(positionM);
    const speedSquared = dot(velocityMPerS, velocityMPerS);
    const momentum = cross(positionM, velocityMPerS);
    a += 1 / (2 / radiusM - speedSquared / mu);
    e = add(
      e,
      subtract(
        scale(positionM, speedSquared / mu - 1 / radiusM),
        scale(velocityMPerS, dot(positionM, velocityMPerS) / mu),
      ),
    );
    inclinationRad += acos(momentum[2] / length(momentum));
  }
  const count = states.length;
  const meanA = a / count;
  const meanE = length(e) / count;
  return {
    orbit: {
      perigeeAltitudeM: meanA * (1 - meanE) - WGS84_SEMI_MAJOR_AXIS_M,
      apogeeAltitudeM: meanA * (1 + meanE) - WGS84_SEMI_MAJOR_AXIS_M,
      inclinationRad: inclinationRad / count,
    },
    semiMajorAxisM: meanA,
    eccentricity: scale(e, 1 / count),
  };
}

/**
 * The miss of a coast's mean orbit (`meanOrbit`) from a target, in
 * kilometers of perigee and apogee altitude and milliradians of
 * inclination, so that a solve's tolerance of 10⁻³ means a meter and a
 * microradian.
 */
function orbitMiss(state: CartesianState, target: Orbit): readonly number[] {
  const orbit = meanOrbit(state);
  if (orbit === undefined) return [Number.NaN, Number.NaN, Number.NaN];
  return [
    (orbit.perigeeAltitudeM - target.perigeeAltitudeM) / 1000,
    (orbit.apogeeAltitudeM - target.apogeeAltitudeM) / 1000,
    (orbit.inclinationRad - target.inclinationRad) * 1000,
  ];
}

/**
 * The part of a mean eccentricity vector across the radius of a state, in
 * the orbit's plane, times the mean semi-major axis: in meters, the size
 * of the eccentricity a burn ending at that state still controls.
 */
export function eccentricityAcrossRadiusM(
  state: CartesianState,
  elements: { readonly semiMajorAxisM: number; readonly eccentricity: Vector3 },
): number {
  const { positionM, velocityMPerS } = state;
  const across = cross(cross(positionM, velocityMPerS), positionM);
  return (
    elements.semiMajorAxisM *
    dot(elements.eccentricity, scale(across, 1 / length(across)))
  );
}

/**
 * The miss of a coast's mean orbit from the least eccentric orbit of a
 * target's size and inclination that a burn ending at its state allows:
 * in kilometers of mean semi-major axis, the target's being its mean
 * altitude, (perigee + apogee) / 2; in kilometers of the mean eccentricity
 * vector's part across the radius (`eccentricityAcrossRadiusM`); and in
 * milliradians of inclination.
 *
 * Why that is the least eccentric: for a two-body orbit with semi-major
 * axis a, at radius r, with radial speed v_r and speed across the radius
 * v_t, the eccentricity vector's part along the radius is
 * (1 − r/a) − r·v_r²/μ and its part across the radius, in the plane, is
 * −r·v_r·v_t/μ, so that e² = (1 − r/a)² + r²·v_r²/(μ·a). With a and r
 * fixed, e is least, |1 − r/a|, when v_r is zero, which is when the part
 * across the radius vanishes: when the burn ends at an apsis. So the orbit
 * found is the least eccentric for the radius at which the burn ends; and
 * only approximately in the mean orbit this works in, since the burn
 * moves r slightly as it flies and the mean vector carries the offsets of
 * Earth's oblateness.
 */
function leastEccentricMiss(
  state: CartesianState,
  target: Orbit,
): readonly number[] {
  const elements = meanElements(state);
  if (elements === undefined) return [Number.NaN, Number.NaN, Number.NaN];
  return [
    (elements.semiMajorAxisM -
      (WGS84_SEMI_MAJOR_AXIS_M +
        (target.perigeeAltitudeM + target.apogeeAltitudeM) / 2)) /
      1000,
    eccentricityAcrossRadiusM(state, elements) / 1000,
    (elements.orbit.inclinationRad - target.inclinationRad) * 1000,
  ];
}

/**
 * The constant inertial acceleration that takes a vehicle from a state, by
 * a time, onto a target orbit: the mean perigee, apogee and inclination of
 * the coast after it (`meanOrbit`) match the target's. Three numbers for
 * three conditions; the orbit's orientation in its plane and the plane's
 * longitude follow from where the burn happens. Solved by Newton's method
 * from a burn along the velocity that gives the speed the target orbit has
 * at the vehicle's radius; `onFailure` is called when it cannot be, or
 * when it would exceed `MAX_SOLVED_ACCELERATION_MPER_S2`.
 *
 * A target can be too nearly circular to reach: no orbit of its size from
 * where the burn ends is less eccentric than |1 − r/a| allows (see
 * `leastEccentricMiss`), and a circular target, whose perigee and apogee
 * are one altitude, asks the eccentricity vector to vanish, two conditions
 * besides the size and inclination, with a corner at zero eccentricity that
 * Newton's method cannot follow. So when the target cannot be solved for,
 * the least eccentric orbit of its size and inclination is solved for from
 * the same first guess, and is flown if it is no less spread, apogee less
 * perigee, than the target: then the target lies inside the floor the
 * burn's place sets, and this is the nearest orbit to it. If it is less
 * spread, the target was within reach and the first failure stands.
 * `poweredFlightReport` says which a built burn was flown to.
 */
export function solveInsertion(
  from: InertialState,
  toSeconds: number,
  target: Orbit,
  onFailure: OnBurnFailure,
): Vector3 {
  const seconds = toSeconds - from.missionClockSeconds;
  const { positionM, velocityMPerS } = from.inertial;
  const semiMajorAxisM =
    WGS84_SEMI_MAJOR_AXIS_M +
    (target.perigeeAltitudeM + target.apogeeAltitudeM) / 2;
  const speedMPerS = length(velocityMPerS);
  // Vis-viva: the speed on the target orbit at the vehicle's radius.
  const neededMPerS = Math.sqrt(
    WGS84_GM_M3_PER_S2 * (2 / length(positionM) - 1 / semiMajorAxisM),
  );
  const guess = scale(
    velocityMPerS,
    (neededMPerS - speedMPerS) / speedMPerS / seconds,
  );
  const vectorOf = (x: readonly number[]): Vector3 => [
    x[0] ?? Number.NaN,
    x[1] ?? Number.NaN,
    x[2] ?? Number.NaN,
  ];
  const options = {
    differenceStep: 1e-3,
    tolerance: ORBIT_TOLERANCE,
    maxIterations: 50,
  };
  const end = (x: readonly number[]) =>
    constantBurnEnd(from, toSeconds, vectorOf(x));
  const exact = solveNewton((x) => orbitMiss(end(x), target), guess, options);
  const result = exact.solved
    ? exact
    : leastEccentricIfOutOfReach(
        solveNewton((x) => leastEccentricMiss(end(x), target), guess, options),
        end,
        target,
        exact,
      );
  if (!result.solved) onFailure(result.failure);
  const acceleration = vectorOf(result.x);
  if (!(length(acceleration) <= MAX_SOLVED_ACCELERATION_MPER_S2)) {
    onFailure("too-hard");
  }
  return acceleration;
}

/**
 * The least eccentric orbit's solution where the target lies inside the
 * floor it sets, its spread, apogee less perigee, no less than the
 * target's; otherwise the exact solve's failure.
 */
function leastEccentricIfOutOfReach(
  least: SolveResult,
  end: (x: readonly number[]) => CartesianState,
  target: Orbit,
  failure: SolveResult,
): SolveResult {
  if (!least.solved) return failure;
  const reached = meanOrbit(end(least.x));
  return reached !== undefined &&
    reached.apogeeAltitudeM - reached.perigeeAltitudeM >=
      target.apogeeAltitudeM - target.perigeeAltitudeM
    ? least
    : failure;
}

/** Standard gravity, which a specific impulse is counted in. */
const STANDARD_GRAVITY_MPER_S2 = 9.806_65;

/**
 * How far the thrust of a departure burn turns over the burn, at a steady
 * rate, measured in the frame the vehicle's motion gives at the burn's
 * start (`startFrame`): in the orbit's plane, from the velocity toward the
 * direction away from Earth (`pitchRad`), and out of that plane, toward
 * the orbit's normal (`yawRad`). A burn aimed at a state turns
 * (`solveAimedDepartureBurn`); any other keeps one direction.
 */
export interface BurnTurn {
  readonly pitchRad: number;
  readonly yawRad: number;
}

/**
 * A burn onto a departure orbit: its thrust acceleration at the start, in
 * the inertial frame, which fixes the thrust's direction for the whole
 * burn unless it turns (`turn`), and the specific impulse its growth
 * follows: the engine's, or, for a burn aimed at a state, the one solved
 * for, which the engine's is then checked against.
 */
export interface DepartureBurn {
  readonly startAccelerationMPerS2: Vector3;
  readonly specificImpulseS: number;
  readonly turn?: BurnTurn;
}

/**
 * The frame a turning burn's direction is measured in: the velocity's
 * direction at the burn's start; the direction across it in the orbit's
 * plane, away from Earth; and the orbit's normal. Fixed in the inertial
 * frame for the whole burn.
 */
function startFrame({
  positionM,
  velocityMPerS,
}: CartesianState): readonly [Vector3, Vector3, Vector3] {
  const along = scale(velocityMPerS, 1 / length(velocityMPerS));
  const momentum = cross(positionM, velocityMPerS);
  const normal = scale(momentum, 1 / length(momentum));
  return [along, cross(along, normal), normal];
}

/**
 * The share of its mass a vehicle burns in a departure burn: a steady
 * thrust that accelerates it at a₀ at the start burns its mass at
 * a₀·m₀/(Isp·g₀), so over the burn's T seconds the share is
 * f = a₀·T/(Isp·g₀). Burning the whole vehicle, f ≥ 1, is not a burn.
 */
export function departureBurnShare(
  burn: DepartureBurn,
  seconds: number,
): number {
  return (
    (length(burn.startAccelerationMPerS2) * seconds) /
    (burn.specificImpulseS * STANDARD_GRAVITY_MPER_S2)
  );
}

/**
 * The thrust of a departure burn from a state, as forces for `fly`: steady,
 * on a vehicle that lightens as it burns, so that its acceleration grows as
 * a₀/(1 − fτ) over the fraction τ of the burn, with f its share
 * (`departureBurnShare`); in a fixed inertial direction, or, for a burn
 * that turns, in a direction whose two angles in the burn's start frame
 * (`startFrame`) each change steadily with τ. Undefined for a share of one
 * or more.
 */
function departureThrust(
  from: InertialState,
  toSeconds: number,
  burn: DepartureBurn,
): Forces | undefined {
  const fromSeconds = from.missionClockSeconds;
  const seconds = toSeconds - fromSeconds;
  const share = departureBurnShare(burn, seconds);
  if (!(share < 1)) return undefined;
  const growth = (missionClockSeconds: number) =>
    1 / (1 - (share * (missionClockSeconds - fromSeconds)) / seconds);
  const { turn } = burn;
  if (turn === undefined) {
    return {
      ...IN_SPACE,
      thrust: (missionClockSeconds) =>
        scale(burn.startAccelerationMPerS2, growth(missionClockSeconds)),
    };
  }
  const [along, across, normal] = startFrame(from.inertial);
  const sizeMPerS2 = length(burn.startAccelerationMPerS2);
  const pitchRad = atan2(
    dot(burn.startAccelerationMPerS2, across),
    dot(burn.startAccelerationMPerS2, along),
  );
  const yawRad = asin(dot(burn.startAccelerationMPerS2, normal) / sizeMPerS2);
  return {
    ...IN_SPACE,
    thrust: (missionClockSeconds) => {
      const fraction = (missionClockSeconds - fromSeconds) / seconds;
      const pitch = pitchRad + turn.pitchRad * fraction;
      const yaw = yawRad + turn.yawRad * fraction;
      return scale(
        add(
          add(
            scale(along, cos(yaw) * cos(pitch)),
            scale(across, cos(yaw) * sin(pitch)),
          ),
          scale(normal, sin(yaw)),
        ),
        sizeMPerS2 * growth(missionClockSeconds),
      );
    },
  };
}

/**
 * A departure burn from a state, above the atmosphere, as an Earth-fixed
 * draft at the usual spacing, and its end; the end is undefined for a burn
 * that would burn the whole vehicle.
 */
export function flyDepartureBurn(
  name: string,
  from: InertialState,
  toSeconds: number,
  burn: DepartureBurn,
  events: { readonly startEvent: string; readonly endEvent: string },
  label: PositionLabel = PREDICTED,
): { readonly draft: PhaseDraft; readonly end: InertialState } | undefined {
  const forces = departureThrust(from, toSeconds, burn);
  if (forces === undefined) return undefined;
  const times = pointTimes(from.missionClockSeconds, toSeconds);
  const states = fly(from.inertial, times, forces);
  return {
    draft: {
      name,
      frame: "earth-fixed",
      ...events,
      points: states.map((state, index) => {
        const time = times[index] ?? Number.NaN;
        return point(time, earthFixedFromInertial(state, time), label);
      }),
    },
    end: {
      missionClockSeconds: toSeconds,
      inertial: states.at(-1) ?? from.inertial,
    },
  };
}

/**
 * The miss of a state's departure orbit (`departureOrbitOf`) from a
 * target, in units of 1000 m²/s² of C3, kilometers of perigee altitude and
 * milliradians of inclination, so that a solve's tolerance of 10⁻³ means a
 * square meter per square second, a meter and a microradian.
 */
function departureMiss(
  state: CartesianState | undefined,
  target: DepartureOrbit,
): readonly number[] {
  const orbit = state === undefined ? undefined : departureOrbitOf(state);
  if (orbit === undefined) return [Number.NaN, Number.NaN, Number.NaN];
  return [
    (orbit.c3WithOblatenessM2PerS2 - target.c3WithOblatenessM2PerS2) / 1000,
    (orbit.perigeeAltitudeM - target.perigeeAltitudeM) / 1000,
    (orbit.inclinationRad - target.inclinationRad) * 1000,
  ];
}

/**
 * The departure burn that takes a vehicle from a state, by a time, onto a
 * departure orbit: its thrust's size and its two angles, three numbers,
 * solved by Newton's method so that, after the coasts that follow it to
 * `atSeconds`, the vehicle's last event, its C3, counted with Earth's
 * oblateness and so the same all along the coast, and its osculating
 * perigee and inclination match the target's. The perigee's place in the
 * plane and the plane's longitude follow from where the burn happens. The
 * first guess is a burn along the velocity whose change of speed, by the
 * rocket equation, gives the speed the target's C3 asks at the vehicle's
 * radius. `onFailure` is called when it cannot be solved, when it would
 * burn the whole vehicle ("mass-share-out-of-range"), or when its
 * acceleration at the end, its largest, would exceed
 * `MAX_SOLVED_ACCELERATION_MPER_S2` ("too-hard").
 */
export function solveDepartureBurn(
  from: InertialState,
  toSeconds: number,
  atSeconds: number,
  target: DepartureOrbit,
  specificImpulseS: number,
  onFailure: OnBurnFailure,
): DepartureBurn {
  const seconds = toSeconds - from.missionClockSeconds;
  const { positionM, velocityMPerS } = from.inertial;
  const speedMPerS = length(velocityMPerS);
  const neededMPerS = Math.sqrt(
    Math.max(
      0,
      target.c3WithOblatenessM2PerS2 +
        (2 * WGS84_GM_M3_PER_S2) / length(positionM),
    ),
  );
  const exhaustMPerS = specificImpulseS * STANDARD_GRAVITY_MPER_S2;
  const guessedShare =
    1 - exp(-Math.max(0, neededMPerS - speedMPerS) / exhaustMPerS);
  const guess = scale(
    velocityMPerS,
    (guessedShare * exhaustMPerS) / seconds / speedMPerS,
  );
  const burnOf = (x: readonly number[]): DepartureBurn => ({
    startAccelerationMPerS2: [
      x[0] ?? Number.NaN,
      x[1] ?? Number.NaN,
      x[2] ?? Number.NaN,
    ],
    specificImpulseS,
  });
  const coastTimes = pointTimesThrough(
    toSeconds,
    atSeconds,
    [],
    ORBIT_POINT_SPACING_SECONDS,
  );
  const end = (x: readonly number[]): CartesianState | undefined => {
    const forces = departureThrust(from, toSeconds, burnOf(x));
    if (forces === undefined) return undefined;
    const burnEnd = fly(
      from.inertial,
      pointTimes(from.missionClockSeconds, toSeconds),
      forces,
    ).at(-1);
    return burnEnd === undefined || atSeconds <= toSeconds
      ? burnEnd
      : fly(burnEnd, coastTimes, IN_SPACE).at(-1);
  };
  const result = solveNewton((x) => departureMiss(end(x), target), guess, {
    differenceStep: 1e-3,
    tolerance: ORBIT_TOLERANCE,
    maxIterations: 50,
  });
  if (!result.solved) onFailure(result.failure);
  const burn = burnOf(result.x);
  const share = departureBurnShare(burn, seconds);
  if (!(share < 1)) onFailure("mass-share-out-of-range");
  if (
    !(
      length(burn.startAccelerationMPerS2) / (1 - share) <=
      MAX_SOLVED_ACCELERATION_MPER_S2
    )
  ) {
    onFailure("too-hard");
  }
  return burn;
}

/**
 * A coast flown backward: the state a vehicle coasting under gravity with
 * Earth's oblateness had `seconds` before a state. The field is fixed in
 * the inertial frame, so the flight backward is the flight forward of the
 * same state with its velocity turned around.
 */
function coastedBack(state: CartesianState, seconds: number): CartesianState {
  if (!(seconds > 0)) return state;
  const back = fly(
    {
      positionM: state.positionM,
      velocityMPerS: scale(state.velocityMPerS, -1),
    },
    pointTimes(0, seconds, ORBIT_POINT_SPACING_SECONDS),
    IN_SPACE,
  ).at(-1);
  return back === undefined
    ? state
    : {
        positionM: back.positionM,
        velocityMPerS: scale(back.velocityMPerS, -1),
      };
}

/**
 * A first guess for a burn aimed at a state (`solveAimedDepartureBurn`),
 * as its six unknowns: the thrust a vehicle would need a quarter and three
 * quarters of the way along the cubic path, in time, from the burn's start
 * state to the state the burn must end at, its acceleration along that path
 * less gravity there. The two give a size and a growth, two angles and how
 * far each turns. Where they give no share of mass that a burn could have,
 * the share is the rocket equation's for the engine's specific impulse.
 */
function aimedBurnGuess(
  from: InertialState,
  toSeconds: number,
  end: CartesianState,
  specificImpulseS: number,
): readonly number[] {
  const seconds = toSeconds - from.missionClockSeconds;
  const { positionM: r0, velocityMPerS: v0 } = from.inertial;
  const { positionM: r1, velocityMPerS: v1 } = end;
  const [along, across, normal] = startFrame(from.inertial);
  const thrustAt = (t: number) => {
    const positionM = add(
      add(
        scale(r0, 2 * t * t * t - 3 * t * t + 1),
        scale(v0, seconds * (t * t * t - 2 * t * t + t)),
      ),
      add(
        scale(r1, 3 * t * t - 2 * t * t * t),
        scale(v1, seconds * (t * t * t - t * t)),
      ),
    );
    const accelerationMPerS2 = scale(
      add(
        add(scale(r0, 12 * t - 6), scale(v0, seconds * (6 * t - 4))),
        add(scale(r1, 6 - 12 * t), scale(v1, seconds * (6 * t - 2))),
      ),
      1 / (seconds * seconds),
    );
    const thrust = subtract(
      accelerationMPerS2,
      gravityWithOblatenessMPerS2(positionM),
    );
    const sizeMPerS2 = length(thrust);
    return {
      sizeMPerS2,
      pitchRad: atan2(dot(thrust, across), dot(thrust, along)),
      yawRad: asin(dot(thrust, normal) / sizeMPerS2),
    };
  };
  const early = thrustAt(0.25);
  const late = thrustAt(0.75);
  const pitchTurnRad = 2 * (late.pitchRad - early.pitchRad);
  const yawTurnRad = 2 * (late.yawRad - early.yawRad);
  const pitchRad = early.pitchRad - pitchTurnRad / 4;
  const yawRad = early.yawRad - yawTurnRad / 4;
  // a₀/(1 − f/4) and a₀/(1 − 3f/4) are the two sizes.
  const grown =
    (4 * (late.sizeMPerS2 - early.sizeMPerS2)) /
    (3 * late.sizeMPerS2 - early.sizeMPerS2);
  const share =
    grown > 0 && grown < 0.9
      ? grown
      : 1 -
        exp(
          (-((early.sizeMPerS2 + late.sizeMPerS2) / 2) * seconds) /
            (specificImpulseS * STANDARD_GRAVITY_MPER_S2),
        );
  const sizeMPerS2 = early.sizeMPerS2 * (1 - share / 4);
  return [
    sizeMPerS2 * cos(yawRad) * cos(pitchRad),
    sizeMPerS2 * cos(yawRad) * sin(pitchRad),
    sizeMPerS2 * sin(yawRad),
    share,
    pitchTurnRad,
    yawTurnRad,
  ];
}

/**
 * How close an aimed burn must bring the vehicle to the state it is aimed
 * at: a centimeter, and a hundredth of a millimeter per second, the
 * residual being in meters and millimeters per second.
 */
const AIM_TOLERANCE = 1e-2;

/**
 * The departure burn that takes a vehicle from a state, by a time, to a
 * given state at a later time, `at`, after the coast that follows the
 * burn: where a measured trajectory begins, as Orion's does at its
 * deployment from SLS's upper stage. The state is six conditions, so the
 * burn has six unknowns, solved by Newton's method: its thrust
 * acceleration at the start, a size and two angles; the share of its mass
 * the vehicle burns, which sets how the acceleration grows, a₀/(1 − fτ);
 * and how far each angle turns over the burn, at a steady rate
 * (`BurnTurn`). The times of the burn are the plan's and are not solved.
 * The specific impulse the solved share implies, a₀T/(f·g₀), is the burn's
 * (`DepartureBurn.specificImpulseS`); `specificImpulseS` here, the
 * engine's, only shapes the first guess (`aimedBurnGuess`), and a caller
 * that knows the engine checks the solved one against it. `onFailure` is
 * called when the burn cannot be solved, when the share of its mass it
 * burns is not between none and all of it ("mass-share-out-of-range"), or
 * when its acceleration at the end, its largest, would exceed
 * `MAX_SOLVED_ACCELERATION_MPER_S2` ("too-hard").
 */
export function solveAimedDepartureBurn(
  from: InertialState,
  toSeconds: number,
  at: InertialState,
  specificImpulseS: number,
  onFailure: OnBurnFailure,
): DepartureBurn {
  const seconds = toSeconds - from.missionClockSeconds;
  const [along, across, normal] = startFrame(from.inertial);
  const burnOf = (x: readonly number[]): DepartureBurn => {
    const startAccelerationMPerS2 = add(
      add(scale(along, x[0] ?? Number.NaN), scale(across, x[1] ?? Number.NaN)),
      scale(normal, x[2] ?? Number.NaN),
    );
    return {
      startAccelerationMPerS2,
      specificImpulseS:
        (length(startAccelerationMPerS2) * seconds) /
        ((x[3] ?? Number.NaN) * STANDARD_GRAVITY_MPER_S2),
      turn: { pitchRad: x[4] ?? Number.NaN, yawRad: x[5] ?? Number.NaN },
    };
  };
  const coastTimes = pointTimesThrough(
    toSeconds,
    at.missionClockSeconds,
    [],
    ORBIT_POINT_SPACING_SECONDS,
  );
  const miss = (x: readonly number[]): readonly number[] => {
    const forces = departureThrust(from, toSeconds, burnOf(x));
    const burnEnd =
      forces === undefined
        ? undefined
        : fly(
            from.inertial,
            pointTimes(from.missionClockSeconds, toSeconds),
            forces,
          ).at(-1);
    const arrived =
      burnEnd === undefined || at.missionClockSeconds <= toSeconds
        ? burnEnd
        : fly(burnEnd, coastTimes, IN_SPACE).at(-1);
    if (arrived === undefined) return new Array<number>(6).fill(Number.NaN);
    return [
      ...subtract(arrived.positionM, at.inertial.positionM),
      ...scale(subtract(arrived.velocityMPerS, at.inertial.velocityMPerS), 1e3),
    ];
  };
  const result = solveNewton(
    miss,
    aimedBurnGuess(
      from,
      toSeconds,
      coastedBack(at.inertial, at.missionClockSeconds - toSeconds),
      specificImpulseS,
    ),
    {
      differenceStep: [1e-6, 1e-6, 1e-6, 1e-7, 1e-7, 1e-7],
      tolerance: AIM_TOLERANCE,
      maxIterations: 50,
      largestStep: [0.5, 0.5, 0.5, 0.1, 0.5, 0.5],
    },
  );
  if (!result.solved) onFailure(result.failure);
  const burn = burnOf(result.x);
  const share = departureBurnShare(burn, seconds);
  if (!(share > 0 && share < 1)) onFailure("mass-share-out-of-range");
  if (
    !(
      length(burn.startAccelerationMPerS2) / (1 - share) <=
      MAX_SOLVED_ACCELERATION_MPER_S2
    )
  ) {
    onFailure("too-hard");
  }
  return burn;
}

/**
 * Powered flight from one known state to another as a stage burns, for a
 * profile's powered stretch that asks for steady thrust (`SteadyThrust`):
 * thrust of one size on a vehicle that lightens as it burns, its direction
 * turning at a steady rate, solved so that the flight passes through both
 * states. It is `solveAimedDepartureBurn` with the state it is aimed at put
 * at the burn's own end, so no coast follows: the same six unknowns for
 * the end state's six numbers, and the same burn flown
 * (`flyDepartureBurn`), as an Earth-fixed draft at the usual spacing. Both
 * ends are the given states exactly, as a powered stretch's are, rather
 * than the solve's arithmetic for them, a centimeter off at most
 * (`AIM_TOLERANCE`).
 *
 * The burn is flown without air. `onFailure` is called when it cannot be
 * solved, as for the aimed burn, and with "through-the-air" when the air
 * would slow the vehicle, at the stretch's ballistic coefficient, by more
 * than `ENTRY_DRAG_MPER_S2` at any point of it: the most a coast, which is
 * flown without air too, may be slowed.
 */
export function flySteadyThrustBetween(
  name: string,
  from: TimedState,
  to: TimedState,
  stretch: {
    readonly specificImpulseS: number;
    readonly ballisticCoefficientKgPerM2: number;
  },
  events: { readonly startEvent: string; readonly endEvent: string },
  label: PositionLabel,
  onFailure: OnBurnFailure,
): { readonly draft: PhaseDraft; readonly burn: DepartureBurn } {
  const start = inertialOf(from);
  const burn = solveAimedDepartureBurn(
    start,
    to.missionClockSeconds,
    inertialOf(to),
    stretch.specificImpulseS,
    onFailure,
  );
  const flown = flyDepartureBurn(
    name,
    start,
    to.missionClockSeconds,
    burn,
    events,
    label,
  );
  if (flown === undefined) return onFailure("mass-share-out-of-range");
  const { points } = flown.draft;
  if (
    points.some(
      (one) =>
        length(
          dragMPerS2(
            inertialFromEarthFixed(one, one.missionClockSeconds),
            stretch.ballisticCoefficientKgPerM2,
          ),
        ) > ENTRY_DRAG_MPER_S2,
    )
  ) {
    onFailure("through-the-air");
  }
  return {
    draft: {
      ...flown.draft,
      points: points.map((one, index) =>
        index === 0
          ? point(one.missionClockSeconds, from.earthFixed, label)
          : index === points.length - 1
            ? point(one.missionClockSeconds, to.earthFixed, label)
            : one,
      ),
    },
    burn,
  };
}
