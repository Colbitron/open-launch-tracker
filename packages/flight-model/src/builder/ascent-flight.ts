// A powered ascent to orbit defined by its thrust: engines burning
// propellant at a steady rate, so the acceleration grows as the vehicle
// lightens until the engines throttle to hold it, steered so that the coast
// after the ascent reaches the target orbit's altitude, at its highest, when
// the burn into orbit starts.

import {
  earthFixedFromInertial,
  inertialFromEarthFixed,
} from "../geometry/frames";
import type { Orbit } from "../geometry/orbit";
import { osculatingOrbit } from "../geometry/orbit";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { add, cross, dot, length, scale, subtract } from "../geometry/vector";
import {
  WGS84_EARTH_ROTATION_RATE_RAD_PER_S,
  WGS84_GM_M3_PER_S2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "../geometry/wgs84";
import type { ThrustLaw } from "../plan/vehicle-profile";
import type { PositionLabel } from "../trajectory/trajectory";
import { fly, gravityWithOblatenessMPerS2 } from "./dynamics";
import type { Cut, OnBurnFailure, PhaseDraft } from "./flight";
import {
  point,
  pointTimes,
  pointTimesThrough,
  PREDICTED,
  splitDraft,
} from "./flight";
import type { LaunchPlane } from "./launch-plane";
import {
  earthFixedStateInLaunchPlane,
  launchPlaneCoordinates,
} from "./launch-plane";
import { IN_SPACE, ORBIT_POINT_SPACING_SECONDS } from "./orbit-flight";
import type { TimedState } from "./powered-flight";
import { steadyPath } from "./powered-flight";
import { solveByContinuation } from "./solve";
import { asin, atan2, cos, sin } from "../math/math";

/** Standard gravity, which a thrust-to-weight ratio is measured against. */
export const STANDARD_GRAVITY_MPER_S2 = 9.806_65;

/**
 * The thrust acceleration at a fraction τ of the burn: the thrust at the
 * start over the mass left, a₀ / (1 − fτ), until it reaches the ceiling,
 * where the engines throttle to hold it.
 */
export function thrustAccelerationMPerS2(
  law: ThrustLaw,
  ceilingMPerS2: number,
  fraction: number,
): number {
  const atStart = law.thrustToWeightAtStart * STANDARD_GRAVITY_MPER_S2;
  return Math.min(
    atStart / (1 - law.propellantFractionBurned * fraction),
    ceilingMPerS2,
  );
}

/** Up, east and north at a position, of the sphere through it. */
function localAxes(positionM: Vector3) {
  const up = scale(positionM, 1 / length(positionM));
  const eastRaw = cross([0, 0, 1], up);
  const east = scale(eastRaw, 1 / length(eastRaw));
  return { up, east, north: cross(up, east) };
}

/**
 * The direction pitched above the local horizontal and headed clockwise
 * from north. North and east are those of the sphere through the position,
 * which differ from the ellipsoid's by a fraction of a degree; the steering
 * is solved, so the difference only moves the solved angles.
 */
function direction(
  positionM: Vector3,
  pitchRad: number,
  headingRad: number,
): Vector3 {
  const { up, east, north } = localAxes(positionM);
  const horizontal = add(
    scale(east, sin(headingRad)),
    scale(north, cos(headingRad)),
  );
  return add(scale(horizontal, cos(pitchRad)), scale(up, sin(pitchRad)));
}

/** The pitch above the local horizontal and the heading of a vector. */
function pitchAndHeading(
  positionM: Vector3,
  vector: Vector3,
): readonly [number, number] {
  const { up, east, north } = localAxes(positionM);
  return [
    asin(dot(vector, up) / length(vector)),
    atan2(dot(vector, east), dot(vector, north)),
  ];
}

/** The solved steering and throttle of an ascent. */
export interface SolvedAscent {
  /** Pitch above the horizontal, linear in τ: at the start, and its change. */
  readonly pitchRad: readonly [number, number];
  /** Heading, linear in τ: at the start, and its change. */
  readonly headingRad: readonly [number, number];
  /** The thrust acceleration the engines throttle to hold. */
  readonly ceilingMPerS2: number;
}

function solvedOf(x: readonly number[]): SolvedAscent {
  return {
    pitchRad: [x[0] ?? Number.NaN, x[1] ?? Number.NaN],
    headingRad: [x[2] ?? Number.NaN, x[3] ?? Number.NaN],
    ceilingMPerS2: x[4] ?? Number.NaN,
  };
}

export interface AscentToOrbit {
  readonly name: string;
  readonly startEvent: string;
  readonly endEvent: string;
  readonly endSeconds: number;
  /** The altitude at which the ascent ends. */
  readonly endAltitudeM: number;
  /** When the burn into orbit starts, at the end of the coast after. */
  readonly burnSeconds: number;
  readonly target: Orbit;
  /** The launch plane, which the ascent ends in. */
  readonly plane: LaunchPlane;
  readonly law: ThrustLaw;
  readonly ballisticCoefficientKgPerM2: number;
  readonly label?: PositionLabel;
  /**
   * Events the ascent passes, such as a fairing separation, at which its
   * phase is split: each is a point of the ascent at its published time,
   * and the thrust and steering go on through it unchanged.
   */
  readonly cuts?: readonly Cut[];
}

/**
 * How many steps the continuation takes from where the first guess ends to
 * the target. Each moves it by a few tens of kilometers at most.
 */
const CONTINUATION_STEPS = 4;

/** The burn's total change of speed, with no losses, for a ceiling. */
function burnedMPerS(
  law: ThrustLaw,
  ceilingMPerS2: number,
  durationSeconds: number,
): number {
  let total = 0;
  for (let k = 0; k < 100; k += 1) {
    total += thrustAccelerationMPerS2(law, ceilingMPerS2, (k + 0.5) / 100);
  }
  return (total / 100) * durationSeconds;
}

/**
 * A first guess at where the ascent ends along the launch plane: level,
 * at the speed of an orbit whose apogee is the target's mean altitude less
 * a rough share of Earth's turn, and as far downrange as the ascent would
 * get if its speed over the ground grew in step with the thrust's burn,
 * with no losses.
 */
function guessedEnd(
  from: TimedState,
  ascent: AscentToOrbit,
  ceilingMPerS2: number,
): TimedState {
  const duration = ascent.endSeconds - from.missionClockSeconds;
  const start = launchPlaneCoordinates(ascent.plane, from.earthFixed.positionM);
  const apogeeRadiusM =
    WGS84_SEMI_MAJOR_AXIS_M +
    (ascent.target.perigeeAltitudeM + ascent.target.apogeeAltitudeM) / 2;
  const radiusM = WGS84_SEMI_MAJOR_AXIS_M + ascent.endAltitudeM;
  const endSpeedMPerS =
    Math.sqrt(
      (2 * WGS84_GM_M3_PER_S2 * apogeeRadiusM) /
        (radiusM * (radiusM + apogeeRadiusM)),
    ) -
    WGS84_EARTH_ROTATION_RATE_RAD_PER_S * radiusM * 0.85;
  const startSpeedMPerS = length(from.earthFixed.velocityMPerS);
  const steps = 100;
  const burned: number[] = [0];
  for (let k = 0; k < steps; k += 1) {
    burned.push(
      (burned.at(-1) ?? 0) +
        thrustAccelerationMPerS2(ascent.law, ceilingMPerS2, (k + 0.5) / steps),
    );
  }
  const total = burned.at(-1) ?? 1;
  let distanceM = 0;
  for (let k = 0; k < steps; k += 1) {
    const share = ((burned[k] ?? 0) + (burned[k + 1] ?? 0)) / 2 / total;
    distanceM +=
      ((startSpeedMPerS + (endSpeedMPerS - startSpeedMPerS) * share) *
        duration) /
      steps;
  }
  return {
    missionClockSeconds: ascent.endSeconds,
    earthFixed: earthFixedStateInLaunchPlane(ascent.plane, {
      altitudeM: ascent.endAltitudeM,
      downrangeDistanceM: start.downrangeDistanceM + distanceM,
      groundRelativeSpeedMPerS: endSpeedMPerS,
      flightPathAngleRad: 0,
    }),
  };
}

/**
 * The change of inertial speed from the ascent's start to a guessed end:
 * no less than what the burn must give, since gravity and steering only
 * take from it.
 */
function guessedSpeedChangeMPerS(
  from: TimedState,
  ascent: AscentToOrbit,
): number {
  const roughEnd = guessedEnd(from, ascent, Infinity);
  return (
    length(
      inertialFromEarthFixed(roughEnd.earthFixed, ascent.endSeconds)
        .velocityMPerS,
    ) -
    length(
      inertialFromEarthFixed(from.earthFixed, from.missionClockSeconds)
        .velocityMPerS,
    )
  );
}

/**
 * A first guess for the steering and throttle: the throttle's ceiling that
 * gives the burn, with no losses, the change of speed a guessed end needs;
 * and the direction of the thrust that the smooth path to that end (the
 * cubic of `steadyPath`) would need at its start and its end, as a linear
 * pitch and heading.
 */
function guessedSteering(
  from: TimedState,
  ascent: AscentToOrbit,
): readonly number[] {
  const fromSeconds = from.missionClockSeconds;
  const duration = ascent.endSeconds - fromSeconds;
  const speedChangeMPerS = guessedSpeedChangeMPerS(from, ascent);
  let ceilingMPerS2 = thrustAccelerationMPerS2(ascent.law, Infinity, 0);
  while (
    burnedMPerS(ascent.law, ceilingMPerS2, duration) < speedChangeMPerS &&
    ceilingMPerS2 < 20 * STANDARD_GRAVITY_MPER_S2
  ) {
    ceilingMPerS2 += 0.1;
  }
  const end = guessedEnd(from, ascent, ceilingMPerS2);
  const path = steadyPath(from, end);
  const omega = WGS84_EARTH_ROTATION_RATE_RAD_PER_S;
  const thrustAt = (time: number): Vector3 => {
    const step = 0.01;
    const before = Math.max(fromSeconds, time - step);
    const after = Math.min(ascent.endSeconds, time + step);
    const { positionM, velocityMPerS } = path(time);
    const accelerationMPerS2 = scale(
      subtract(path(after).velocityMPerS, path(before).velocityMPerS),
      1 / (after - before),
    );
    const [x, y] = positionM;
    const [vx, vy] = velocityMPerS;
    return subtract(
      add(accelerationMPerS2, [
        -2 * omega * vy - omega * omega * x,
        2 * omega * vx - omega * omega * y,
        0,
      ]),
      gravityWithOblatenessMPerS2(positionM),
    );
  };
  const [p0, h0] = pitchAndHeading(
    from.earthFixed.positionM,
    thrustAt(fromSeconds),
  );
  const [p1, h1] = pitchAndHeading(
    end.earthFixed.positionM,
    thrustAt(ascent.endSeconds),
  );
  return [p0, p1 - p0, h0, atan2(sin(h1 - h0), cos(h1 - h0)), ceilingMPerS2];
}

/**
 * Flies a powered ascent to orbit: thrust from `thrustAccelerationMPerS2`,
 * steered by a pitch above the local horizontal and a heading, each linear
 * in the fraction τ of the burn, with gravity (and Earth's oblateness) and
 * drag. Five numbers, the four steering coefficients and the throttle's
 * ceiling, are solved by Newton's method, by continuation from a guess, for
 * five conditions: the ascent ends at the given altitude, in the launch
 * plane, on an orbit of the target's inclination, from which the coast,
 * under gravity with Earth's oblateness, reaches its highest point at the
 * target's mean altitude, (perigee + apogee) / 2, at the time the burn into
 * orbit starts. How far downrange the ascent ends, and at what speed,
 * follow. `onFailure` is called when the burn, unthrottled, cannot give
 * the change of speed the end needs, by a guess that counts no losses or
 * because the search failed with its ceiling at or above the thrust's
 * peak; when it cannot be solved otherwise; or when
 * the solved ceiling is no higher than the thrust at the start: then the
 * profile's thrust is more than the ascent can use, as the engines would
 * have to throttle from the start.
 *
 * Gives the ascent as one Earth-fixed draft at the usual spacing, its end,
 * and what was solved.
 */
export function flyAscentToOrbit(
  from: TimedState,
  ascent: AscentToOrbit,
  onFailure: OnBurnFailure,
): {
  readonly drafts: readonly PhaseDraft[];
  readonly end: TimedState;
  readonly solved: SolvedAscent;
} {
  const fromSeconds = from.missionClockSeconds;
  const duration = ascent.endSeconds - fromSeconds;
  const cuts = ascent.cuts ?? [];
  const times = pointTimesThrough(fromSeconds, ascent.endSeconds, cuts);
  const coastTimes = pointTimes(
    ascent.endSeconds,
    ascent.burnSeconds,
    ORBIT_POINT_SPACING_SECONDS,
  );
  const start = inertialFromEarthFixed(from.earthFixed, fromSeconds);
  const apogeeRadiusM =
    WGS84_SEMI_MAJOR_AXIS_M +
    (ascent.target.perigeeAltitudeM + ascent.target.apogeeAltitudeM) / 2;
  const flown = (x: readonly number[]): readonly CartesianState[] => {
    const { pitchRad, headingRad, ceilingMPerS2 } = solvedOf(x);
    return fly(start, times, {
      ballisticCoefficientKgPerM2: ascent.ballisticCoefficientKgPerM2,
      gravity: "oblate",
      thrust: (missionClockSeconds, inertial) => {
        const tau = (missionClockSeconds - fromSeconds) / duration;
        return scale(
          direction(
            inertial.positionM,
            pitchRad[0] + pitchRad[1] * tau,
            headingRad[0] + headingRad[1] * tau,
          ),
          thrustAccelerationMPerS2(ascent.law, ceilingMPerS2, tau),
        );
      },
    });
  };
  const miss = (x: readonly number[]): readonly number[] => {
    const end = flown(x).at(-1) ?? start;
    const earthFixed = earthFixedFromInertial(end, ascent.endSeconds);
    const where = launchPlaneCoordinates(ascent.plane, earthFixed.positionM);
    const coastEnd = fly(end, coastTimes, IN_SPACE).at(-1) ?? end;
    const radiusM = length(coastEnd.positionM);
    return [
      // Kilometers, meters per second over ten, and milliradians.
      (where.altitudeM - ascent.endAltitudeM) / 1000,
      where.crossrangeDistanceM / 1000,
      (radiusM - apogeeRadiusM) / 1000,
      dot(coastEnd.positionM, coastEnd.velocityMPerS) / radiusM / 10,
      ((osculatingOrbit(end)?.inclinationRad ?? Number.NaN) -
        ascent.target.inclinationRad) *
        1000,
    ];
  };
  if (
    burnedMPerS(ascent.law, Infinity, duration) <
    guessedSpeedChangeMPerS(from, ascent)
  ) {
    onFailure("too-little-thrust");
  }
  const guess = guessedSteering(from, ascent);
  const guessMiss = miss(guess);
  const result = solveByContinuation(
    (x, fraction) =>
      miss(x).map((value, i) => value - (1 - fraction) * (guessMiss[i] ?? 0)),
    guess,
    CONTINUATION_STEPS,
    {
      differenceStep: [1e-6, 1e-6, 1e-6, 1e-6, 1e-4],
      tolerance: 1e-6,
      maxIterations: 50,
    },
  );
  if (!result.solved) {
    // Above the thrust law's peak, a₀ / (1 − f), at the burn's end, the
    // ceiling no longer changes the thrust, and the search can only fail:
    // the burn has run out of thrust, not of a solvable steering.
    if (
      solvedOf(result.x).ceilingMPerS2 >=
      thrustAccelerationMPerS2(ascent.law, Infinity, 1)
    ) {
      onFailure("too-little-thrust");
    }
    onFailure(result.failure);
  }
  const solved = solvedOf(result.x);
  if (
    !(solved.ceilingMPerS2 > thrustAccelerationMPerS2(ascent.law, Infinity, 0))
  ) {
    onFailure("too-much-thrust");
  }
  const label = ascent.label ?? PREDICTED;
  const states = flown(result.x);
  const points = times.map((time, index) =>
    index === 0
      ? point(time, from.earthFixed, label)
      : point(
          time,
          earthFixedFromInertial(states[index] ?? start, time),
          label,
        ),
  );
  const last = points.at(-1);
  return {
    drafts: splitDraft(
      {
        name: ascent.name,
        frame: "earth-fixed",
        startEvent: ascent.startEvent,
        endEvent: ascent.endEvent,
        points,
      },
      cuts,
    ),
    end: {
      missionClockSeconds: ascent.endSeconds,
      earthFixed: {
        positionM: last?.positionM ?? [NaN, NaN, NaN],
        velocityMPerS: last?.velocityMPerS ?? [NaN, NaN, NaN],
      },
    },
    solved,
  };
}
