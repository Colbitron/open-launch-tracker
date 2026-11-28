// A small mission for the tests of the view centers, built with the
// flight-model library's types. From a pad at latitude 0, longitude 0, a
// booster and a ship climb together for 100 s. The booster then flies out
// east and back, turning round at 250 s, and lands on the pad at 400 s. The
// ship climbs on, in the Earth-fixed frame, to a circular orbit 200 km up,
// which it joins at 200 s and follows, in the inertial frame, to 6200 s,
// where its trajectory ends with it still in orbit.
import {
  earthFixedFromInertial,
  WGS84_EARTH_ROTATION_RATE_RAD_PER_S as OMEGA,
  WGS84_GM_M3_PER_S2 as MU,
  WGS84_SEMI_MAJOR_AXIS_M as A,
} from "@open-launch-tracker/flight-model";
import type {
  PositionLabel,
  Trajectory,
  TrajectoryPoint,
  Vector3,
} from "@open-launch-tracker/flight-model";

const PREDICTED: PositionLabel = { kind: "Predicted", approximate: false };
export const SEPARATION_SECONDS = 100;
/** Where the ship's Earth-fixed ascent meets its inertial orbit. */
export const INSERTION_SECONDS = 200;
export const TURN_ROUND_SECONDS = 250;
export const LANDING_SECONDS = 400;
export const ORBIT_END_SECONDS = 6200;
export const ORBIT_ALTITUDE_M = 200_000;
const ORBIT_RADIUS_M = A + ORBIT_ALTITUDE_M;
const ORBIT_RATE_RAD_PER_S = Math.sqrt(MU / ORBIT_RADIUS_M ** 3);

function times(from: number, to: number, spacing: number): number[] {
  const result: number[] = [];
  for (let t = from; t <= to; t += spacing) result.push(t);
  return result;
}

/** A point above the pad and east of it, in the Earth-fixed frame. */
function nearPad(
  missionClockSeconds: number,
  [upM, climbMPerS]: readonly [number, number],
  [eastM, eastMPerS]: readonly [number, number] = [0, 0],
): TrajectoryPoint {
  return {
    missionClockSeconds,
    positionM: [A + upM, eastM, 0],
    velocityMPerS: [climbMPerS, eastMPerS, 0],
    label: PREDICTED,
  };
}

const together = times(0, SEPARATION_SECONDS, 10).map((t) =>
  nearPad(t, [10 * t * t, 20 * t]),
);

/** The booster's height after separation: up to 122.5 km, and down to the pad. */
function fall(t: number): readonly [number, number] {
  const s = (t - SEPARATION_SECONDS) / (LANDING_SECONDS - SEPARATION_SECONDS);
  return [
    100_000 * (1 - s) * (1 + 3 * s) * (1 - s),
    (100_000 * (1 - s) * (1 - 9 * s)) / (LANDING_SECONDS - SEPARATION_SECONDS),
  ];
}

/** How far east of the pad the booster is: out 45 km, and back. */
function outAndBack(t: number): readonly [number, number] {
  const span = LANDING_SECONDS - SEPARATION_SECONDS;
  const s = (t - SEPARATION_SECONDS) / span;
  return [
    720_000 * s * s * (1 - s) * (1 - s),
    (1_440_000 * s * (1 - s) * (1 - 2 * s)) / span,
  ];
}

export const BOOSTER: Trajectory = {
  vehicleId: "booster",
  phases: [
    { name: "ascent", frame: "earth-fixed", points: together },
    {
      name: "boostback",
      frame: "earth-fixed",
      points: times(SEPARATION_SECONDS, LANDING_SECONDS, 10).map((t) =>
        nearPad(t, fall(t), outAndBack(t)),
      ),
    },
  ],
};

/** The ship after separation, in the inertial frame, over the equator. */
function shipInertial(t: number): {
  positionM: Vector3;
  velocityMPerS: Vector3;
} {
  const s = Math.min((t - SEPARATION_SECONDS) / 100, 1);
  const startRadiusM = A + 100_000;
  const radiusM =
    startRadiusM + (ORBIT_RADIUS_M - startRadiusM) * (3 * s ** 2 - 2 * s ** 3);
  const climbMPerS =
    ((ORBIT_RADIUS_M - startRadiusM) * (6 * s - 6 * s ** 2)) / 100;
  // It leaves the pad turning with Earth and eases up to the orbit's rate.
  const gain = ORBIT_RATE_RAD_PER_S - OMEGA;
  const angleRad =
    OMEGA * Math.min(t, INSERTION_SECONDS) +
    gain * 100 * (s ** 3 - s ** 4 / 2) +
    ORBIT_RATE_RAD_PER_S * Math.max(t - INSERTION_SECONDS, 0);
  const rateRadPerS =
    t < INSERTION_SECONDS
      ? OMEGA + gain * (3 * s ** 2 - 2 * s ** 3)
      : ORBIT_RATE_RAD_PER_S;
  const [cos, sin] = [Math.cos(angleRad), Math.sin(angleRad)];
  return {
    positionM: [radiusM * cos, radiusM * sin, 0],
    velocityMPerS: [
      climbMPerS * cos - radiusM * rateRadPerS * sin,
      climbMPerS * sin + radiusM * rateRadPerS * cos,
      0,
    ],
  };
}

export const SHIP: Trajectory = {
  vehicleId: "ship",
  phases: [
    { name: "ascent", frame: "earth-fixed", points: together },
    {
      name: "ascent",
      frame: "earth-fixed",
      points: times(SEPARATION_SECONDS, INSERTION_SECONDS, 10).map((t) => ({
        missionClockSeconds: t,
        ...earthFixedFromInertial(shipInertial(t), t),
        label: PREDICTED,
      })),
    },
    {
      name: "orbit",
      frame: "earth-centered-inertial",
      points: times(INSERTION_SECONDS, ORBIT_END_SECONDS, 60).map((t) => ({
        missionClockSeconds: t,
        ...shipInertial(t),
        label: PREDICTED,
      })),
    },
  ],
};
