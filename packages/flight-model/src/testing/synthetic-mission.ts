// Small synthetic trajectories for the tests, defined by formulas rather than
// by this library, so the tests can check the library against them. Both
// vehicles fly over the equator from a pad at latitude 0, longitude 0, where
// "up" is the Earth-fixed x axis and geodetic altitude is radius less the
// WGS 84 equatorial radius. They climb together, sharing the same points,
// until stage separation. Points are 10 s apart in Earth-fixed phases and
// 60 s apart in the inertial one, within the acceptance bar's spacing.

import type { GeodeticPosition } from "../geometry/geodesy";
import type { Vector3 } from "../geometry/vector";
import {
  WGS84_EARTH_ROTATION_RATE_RAD_PER_S as OMEGA,
  WGS84_GM_M3_PER_S2 as MU,
  WGS84_SEMI_MAJOR_AXIS_M as A,
} from "../geometry/wgs84";
import type {
  MissionEvent,
  MissionTrajectories,
  Phase,
  PositionLabel,
  Trajectory,
  TrajectoryPoint,
} from "../trajectory/trajectory";
import { cos, sin } from "../math/math";

export const PREDICTED: PositionLabel = {
  kind: "Predicted",
  approximate: false,
};

export const LAUNCH_PAD: GeodeticPosition = {
  latitudeRad: 0,
  longitudeRad: 0,
  altitudeM: 0,
};

export const STAGE_SEPARATION_SECONDS = 100;

export const EVENTS: readonly MissionEvent[] = [
  { name: "Liftoff", missionClockSeconds: 0, vehicleIds: ["booster", "ship"] },
  {
    name: "Stage separation",
    missionClockSeconds: STAGE_SEPARATION_SECONDS,
    vehicleIds: ["booster", "ship"],
  },
  {
    name: "Landing burn start",
    missionClockSeconds: 300,
    vehicleIds: ["booster"],
  },
  { name: "Landing", missionClockSeconds: 400, vehicleIds: ["booster"] },
  { name: "Orbit insertion", missionClockSeconds: 600, vehicleIds: ["ship"] },
];

function times(fromSeconds: number, toSeconds: number, stepSeconds: number) {
  const result: number[] = [];
  for (let t = fromSeconds; t <= toSeconds; t += stepSeconds) result.push(t);
  return result;
}

/** A vertical motion along the x axis: altitude and vertical speed. */
function verticalPoint(
  missionClockSeconds: number,
  altitudeM: number,
  verticalSpeedMPerS: number,
): TrajectoryPoint {
  return {
    missionClockSeconds,
    positionM: [A + altitudeM, 0, 0],
    velocityMPerS: [verticalSpeedMPerS, 0, 0],
    label: PREDICTED,
  };
}

/**
 * The two vehicles together climb straight up at 20 m/s² for 100 s, to
 * 100 km at 2000 m/s.
 */
const STACK_ASCENT: Phase = {
  name: "ascent",
  frame: "earth-fixed",
  startEvent: "Liftoff",
  endEvent: "Stage separation",
  points: times(0, STAGE_SEPARATION_SECONDS, 10).map((t) =>
    verticalPoint(t, 10 * t * t, 20 * t),
  ),
};

/**
 * A booster that climbs with the ship, then coasts up and back down to
 * 100 km while slowing at 20 m/s², and brakes at 20 m/s² to land on the pad
 * at 400 s. Altitude is quadratic in time within each phase, which cubic
 * Hermite interpolation reproduces exactly.
 */
export const BOOSTER: Trajectory = {
  vehicleId: "booster",
  phases: [
    STACK_ASCENT,
    {
      name: "coast",
      frame: "earth-fixed",
      points: times(100, 300, 10).map((t) => {
        const tau = t - 100;
        return verticalPoint(
          t,
          100_000 + 2000 * tau - 10 * tau * tau,
          2000 - 20 * tau,
        );
      }),
    },
    {
      name: "landing",
      frame: "earth-fixed",
      startEvent: "Landing burn start",
      endEvent: "Landing",
      points: times(300, 400, 10).map((t) => {
        const sigma = t - 300;
        return verticalPoint(
          t,
          10 * (sigma - 100) * (sigma - 100),
          -2000 + 20 * sigma,
        );
      }),
    },
  ],
};

export const SHIP_ORBIT_ALTITUDE_M = 200_000;
const ORBIT_INSERTION_SECONDS = 600;
const SHIP_ASCENT_SECONDS = ORBIT_INSERTION_SECONDS - STAGE_SEPARATION_SECONDS;
const ORBIT_RADIUS_M = A + SHIP_ORBIT_ALTITUDE_M;
/** Angular rate of a circular orbit at that radius, in inertial space. */
const ORBIT_RATE_RAD_PER_S = Math.sqrt(
  MU / (ORBIT_RADIUS_M * ORBIT_RADIUS_M * ORBIT_RADIUS_M),
);
/** The same rate relative to the ground, which turns beneath the orbit. */
const GROUND_RATE_RAD_PER_S = ORBIT_RATE_RAD_PER_S - OMEGA;

function equatorialState(
  radiusM: number,
  radialSpeedMPerS: number,
  angleRad: number,
  angularRateRadPerS: number,
): { positionM: Vector3; velocityMPerS: Vector3 } {
  const cosAngle = cos(angleRad);
  const sinAngle = sin(angleRad);
  const tangentialMPerS = radiusM * angularRateRadPerS;
  return {
    positionM: [radiusM * cosAngle, radiusM * sinAngle, 0],
    velocityMPerS: [
      radialSpeedMPerS * cosAngle - tangentialMPerS * sinAngle,
      radialSpeedMPerS * sinAngle + tangentialMPerS * cosAngle,
      0,
    ],
  };
}

/**
 * The ship's own ascent in the Earth-fixed frame, from stage separation to a
 * circular 200 km equatorial orbit. Altitude follows the one cubic in time
 * from 100 km rising at 2000 m/s to 200 km at rest, overshooting to about
 * 280 km on the way. The eastward angular rate eases from none to the
 * orbit's rate less Earth's.
 */
function shipAscentPoint(t: number): TrajectoryPoint {
  const s = (t - STAGE_SEPARATION_SECONDS) / SHIP_ASCENT_SECONDS;
  const startAltitudeM = 100_000;
  const startClimbMPerS = 2000;
  const s2 = s * s;
  const s3 = s2 * s;
  const altitudeM =
    (2 * s3 - 3 * s2 + 1) * startAltitudeM +
    (s3 - 2 * s2 + s) * SHIP_ASCENT_SECONDS * startClimbMPerS +
    (-2 * s3 + 3 * s2) * SHIP_ORBIT_ALTITUDE_M;
  const climbMPerS =
    ((6 * s2 - 6 * s) * startAltitudeM +
      (3 * s2 - 4 * s + 1) * SHIP_ASCENT_SECONDS * startClimbMPerS +
      (-6 * s2 + 6 * s) * SHIP_ORBIT_ALTITUDE_M) /
    SHIP_ASCENT_SECONDS;
  return {
    missionClockSeconds: t,
    ...equatorialState(
      A + altitudeM,
      climbMPerS,
      GROUND_RATE_RAD_PER_S * SHIP_ASCENT_SECONDS * (s3 - (s2 * s2) / 2),
      GROUND_RATE_RAD_PER_S * (3 * s2 - 2 * s3),
    ),
    label: PREDICTED,
  };
}

/** The ship on its circular orbit, in the inertial frame. */
function shipOrbitPoint(t: number): TrajectoryPoint {
  // Inertial angle is Earth-fixed longitude plus Earth's turn since T-zero.
  const longitudeAtInsertionRad =
    GROUND_RATE_RAD_PER_S * SHIP_ASCENT_SECONDS * 0.5;
  const angleAtInsertionRad =
    longitudeAtInsertionRad + OMEGA * ORBIT_INSERTION_SECONDS;
  return {
    missionClockSeconds: t,
    ...equatorialState(
      ORBIT_RADIUS_M,
      0,
      angleAtInsertionRad +
        ORBIT_RATE_RAD_PER_S * (t - ORBIT_INSERTION_SECONDS),
      ORBIT_RATE_RAD_PER_S,
    ),
    label: PREDICTED,
  };
}

export const SHIP: Trajectory = {
  vehicleId: "ship",
  phases: [
    STACK_ASCENT,
    {
      name: "ascent",
      frame: "earth-fixed",
      startEvent: "Stage separation",
      endEvent: "Orbit insertion",
      points: times(STAGE_SEPARATION_SECONDS, ORBIT_INSERTION_SECONDS, 10).map(
        shipAscentPoint,
      ),
    },
    {
      name: "orbit",
      frame: "earth-centered-inertial",
      startEvent: "Orbit insertion",
      points: times(ORBIT_INSERTION_SECONDS, 3600, 60).map(shipOrbitPoint),
    },
  ],
};

export const MISSION: MissionTrajectories = {
  events: EVENTS,
  trajectories: [BOOSTER, SHIP],
};

/** A copy of a trajectory with one phase replaced. */
export function withPhase(
  trajectory: Trajectory,
  index: number,
  change: (phase: Phase) => Phase,
): Trajectory {
  return {
    ...trajectory,
    phases: trajectory.phases.map((phase, i) =>
      i === index ? change(phase) : phase,
    ),
  };
}

/** A copy of a phase with one point replaced. */
export function withPoint(
  phase: Phase,
  index: number,
  change: (point: TrajectoryPoint) => TrajectoryPoint,
): Phase {
  const at = index < 0 ? phase.points.length + index : index;
  return {
    ...phase,
    points: phase.points.map((point, i) => (i === at ? change(point) : point)),
  };
}
