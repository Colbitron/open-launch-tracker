import { convertState } from "../geometry/frames";
import type { GeodeticPosition } from "../geometry/geodesy";
import { earthFixedFromGeodetic } from "../geometry/geodesy";
import type { DepartureOrbit, Orbit } from "../geometry/orbit";
import {
  ascendingNodeLongitudeRad,
  departureOrbitOf,
  osculatingOrbit,
} from "../geometry/orbit";
import { distance, length, subtract } from "../geometry/vector";
import type { CartesianState } from "../geometry/vector";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import type {
  Phase,
  Trajectory,
  TrajectoryPoint,
} from "../trajectory/trajectory";
import { earthFixedStateOf } from "./earth-fixed-state";
import type { AcceptanceTolerances } from "./tolerances";
import type { Violation } from "./violation";
import { exceeds, meters, seconds } from "./violation";
import { atan2, cos, sin } from "../math/math";

/**
 * The orbit an orbital vehicle must end on: its size, shape and tilt, and
 * optionally the orientation of its plane.
 */
export interface TargetOrbit extends Orbit {
  /**
   * Where the orbit crosses the equator going north, as the longitude of
   * its ascending node in this library's inertial frame (whose x axis is at
   * longitude 0 at T-zero; see `ascendingNodeLongitudeRad`), and how far the
   * end may be from it. Inclination alone cannot tell a launch to the
   * north-east from one to the south-east; the node can. When it is absent
   * the orbit's plane is not checked. The package README says how to obtain
   * it.
   */
  readonly ascendingNode?: {
    readonly longitudeRad: number;
    readonly toleranceRad: number;
  };
}

/** Where a vehicle's trajectory must end, according to the mission's plan. */
export type PlannedEnd =
  /** A launch pad, landing zone or catch tower, whose position is exact. */
  | { readonly kind: "fixed-site"; readonly position: GeodeticPosition }
  /** A droneship's typical position for this kind of mission. */
  | { readonly kind: "droneship"; readonly position: GeodeticPosition }
  /** The target orbit of an orbital vehicle. */
  | { readonly kind: "orbit"; readonly orbit: TargetOrbit }
  /**
   * The departure orbit of an upper stage whose last burn leaves Earth's
   * orbit: its C3, counted with Earth's oblateness, its perigee and its
   * inclination.
   */
  | { readonly kind: "departure-orbit"; readonly orbit: DepartureOrbit }
  /**
   * The vehicle's last separation, at its published time, for a vehicle
   * whose sources follow it no further: the trajectory ends there,
   * wherever the vehicle then is.
   */
  | { readonly kind: "separation"; readonly missionClockSeconds: number };

interface End {
  readonly point: TrajectoryPoint;
  readonly phase: Phase;
  readonly earthFixed: CartesianState;
}

function startOf(trajectory: Trajectory): End | undefined {
  const phase = trajectory.phases[0];
  const point = phase?.points[0];
  return phase === undefined || point === undefined
    ? undefined
    : { point, phase, earthFixed: earthFixedStateOf(point, phase) };
}

function endOf(trajectory: Trajectory): End | undefined {
  const phase = trajectory.phases.at(-1);
  const point = phase?.points.at(-1);
  return phase === undefined || point === undefined
    ? undefined
    : { point, phase, earthFixed: earthFixedStateOf(point, phase) };
}

function distanceFromM(end: End, place: GeodeticPosition): number {
  return distance(end.earthFixed.positionM, earthFixedFromGeodetic(place));
}

/**
 * The end is at rest relative to the ground, within `atRestMPerS`, as at the
 * launch pad, on a fixed site or on a droneship.
 */
function atRestViolations(
  end: End,
  {
    condition,
    kind,
    what,
  }: Pick<Violation, "condition" | "kind"> & {
    readonly what: string;
  },
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const speedMPerS = length(end.earthFixed.velocityMPerS);
  return exceeds(speedMPerS, tolerances.atRestMPerS)
    ? [
        {
          condition,
          kind,
          message: `${what} moving at ${speedMPerS.toFixed(1)} m/s relative to the ground, not at rest; the limit is ${tolerances.atRestMPerS.toFixed(1)} m/s.`,
        },
      ]
    : [];
}

/** It starts at the launch pad, at rest. */
export function startViolations(
  trajectory: Trajectory,
  launchPad: GeodeticPosition,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const start = startOf(trajectory);
  if (start === undefined) return [];
  const offM = distanceFromM(start, launchPad);
  return [
    ...(exceeds(offM, tolerances.fixedSiteM)
      ? [
          {
            condition: "start",
            kind: "start-position",
            message: `Starts ${meters(offM)} from the launch pad; the limit is ${meters(tolerances.fixedSiteM)}.`,
          } as const,
        ]
      : []),
    ...atRestViolations(
      start,
      { condition: "start", kind: "start-speed", what: "Starts" },
      tolerances,
    ),
  ];
}

function positionViolations(
  end: End,
  place: GeodeticPosition,
  { limitM, what }: { readonly limitM: number; readonly what: string },
): readonly Violation[] {
  const offM = distanceFromM(end, place);
  return exceeds(offM, limitM)
    ? [
        {
          condition: "end",
          kind: "end-position",
          message: `Ends ${meters(offM)} from ${what}; the limit is ${meters(limitM)}.`,
        },
      ]
    : [];
}

function approximateViolations(end: End, why: string): readonly Violation[] {
  return end.point.label.approximate
    ? []
    : [
        {
          condition: "end",
          kind: "end-not-approximate",
          message: `Its end point is not marked approximate, though ${why}.`,
        },
      ];
}

function degrees(rad: number): string {
  return `${((rad * 180) / Math.PI).toFixed(2)}°`;
}

/** The angle from one direction to another, in (−π, π]. */
function angleBetweenRad(fromRad: number, toRad: number): number {
  const differenceRad = toRad - fromRad;
  return atan2(sin(differenceRad), cos(differenceRad));
}

function orbitViolations(
  end: End,
  target: TargetOrbit,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const inertialEnd = convertState(end.point, {
    from: end.phase.frame,
    to: "earth-centered-inertial",
    missionClockSeconds: end.point.missionClockSeconds,
  });
  const orbit = osculatingOrbit(inertialEnd);
  if (orbit === undefined) {
    return [
      {
        condition: "end",
        kind: "end-orbit",
        message: "Ends on no closed orbit.",
      },
    ];
  }
  const misses: string[] = [];
  for (const apsis of ["perigeeAltitudeM", "apogeeAltitudeM"] as const) {
    const offM = orbit[apsis] - target[apsis];
    if (exceeds(Math.abs(offM), tolerances.orbitAltitudeM)) {
      const name = apsis === "perigeeAltitudeM" ? "perigee" : "apogee";
      misses.push(
        `${name} altitude ${(orbit[apsis] / 1000).toFixed(1)} km against ${(target[apsis] / 1000).toFixed(1)} km`,
      );
    }
  }
  const offRad = orbit.inclinationRad - target.inclinationRad;
  if (exceeds(Math.abs(offRad), tolerances.orbitInclinationRad)) {
    misses.push(
      `inclination ${degrees(orbit.inclinationRad)} against ${degrees(target.inclinationRad)}`,
    );
  }
  if (target.ascendingNode !== undefined) {
    const { longitudeRad, toleranceRad } = target.ascendingNode;
    const nodeRad = ascendingNodeLongitudeRad(inertialEnd);
    if (nodeRad === undefined) {
      misses.push(
        `an equatorial orbit, with no ascending node, against one at ${degrees(longitudeRad)}`,
      );
    } else if (
      exceeds(Math.abs(angleBetweenRad(longitudeRad, nodeRad)), toleranceRad)
    ) {
      misses.push(
        `ascending node at ${degrees(nodeRad)} against ${degrees(longitudeRad)}`,
      );
    }
  }
  return misses.length === 0
    ? []
    : [
        {
          condition: "end",
          kind: "end-orbit",
          message: `Ends off the target orbit: ${misses.join("; ")}.`,
        },
      ];
}

/**
 * The end state's departure orbit (`departureOrbitOf`): C3, counted with
 * Earth's oblateness, within `departureC3M2PerS2`, and the osculating
 * perigee and inclination within the orbit's own tolerances, and, where
 * the target gives one, its ascending node within the target's own
 * tolerance, as a target orbit's. Its apogee is not judged: a million
 * kilometers out it is the Sun's, not the stage's. Where the target gives
 * a state the orbit passes through, the trajectory must be at it then, in
 * position within `positionJumpM` and in velocity within
 * `velocityJumpMPerS`, the tolerances for where phases meet: a measured
 * trajectory begins there, and the two are to meet as phases do.
 */
function departureOrbitViolations(
  trajectory: Trajectory,
  end: End,
  target: DepartureOrbit,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  return [
    ...departureOrbitEndViolations(end, target, tolerances),
    ...passesThroughViolations(trajectory, target, tolerances),
  ];
}

/** See `departureOrbitViolations`: the state the orbit passes through. */
function passesThroughViolations(
  trajectory: Trajectory,
  { passesThrough }: DepartureOrbit,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  if (passesThrough === undefined) return [];
  const { missionClockSeconds, inertial } = passesThrough;
  const sample = sampleTrajectory(trajectory, missionClockSeconds);
  if (sample === undefined) {
    return [
      {
        condition: "end",
        kind: "end-orbit",
        message: `Has no position at ${seconds(missionClockSeconds)}, when its departure orbit passes through a given state.`,
      },
    ];
  }
  const there = convertState(sample.earthFixed, {
    from: "earth-fixed",
    to: "earth-centered-inertial",
    missionClockSeconds,
  });
  const offM = distance(there.positionM, inertial.positionM);
  const offMPerS = length(
    subtract(there.velocityMPerS, inertial.velocityMPerS),
  );
  return exceeds(offM, tolerances.positionJumpM) ||
    exceeds(offMPerS, tolerances.velocityJumpMPerS)
    ? [
        {
          condition: "end",
          kind: "end-orbit",
          message: `Is ${meters(offM)} and ${offMPerS.toFixed(3)} m/s from the state its departure orbit passes through at ${seconds(missionClockSeconds)}; the limits are ${meters(tolerances.positionJumpM)} and ${tolerances.velocityJumpMPerS.toFixed(3)} m/s.`,
        },
      ]
    : [];
}

/** See `departureOrbitViolations`: the end state's orbit. */
function departureOrbitEndViolations(
  end: End,
  target: DepartureOrbit,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const inertialEnd = convertState(end.point, {
    from: end.phase.frame,
    to: "earth-centered-inertial",
    missionClockSeconds: end.point.missionClockSeconds,
  });
  const orbit = departureOrbitOf(inertialEnd);
  if (orbit === undefined) {
    return [
      {
        condition: "end",
        kind: "end-orbit",
        message: "Ends with no motion about Earth, on no departure orbit.",
      },
    ];
  }
  const misses: string[] = [];
  const kmSquared = (value: number) => `${(value / 1e6).toFixed(4)} km²/s²`;
  if (
    exceeds(
      Math.abs(orbit.c3WithOblatenessM2PerS2 - target.c3WithOblatenessM2PerS2),
      tolerances.departureC3M2PerS2,
    )
  ) {
    misses.push(
      `C3 ${kmSquared(orbit.c3WithOblatenessM2PerS2)} against ${kmSquared(target.c3WithOblatenessM2PerS2)}`,
    );
  }
  if (
    exceeds(
      Math.abs(orbit.perigeeAltitudeM - target.perigeeAltitudeM),
      tolerances.orbitAltitudeM,
    )
  ) {
    misses.push(
      `perigee altitude ${(orbit.perigeeAltitudeM / 1000).toFixed(1)} km against ${(target.perigeeAltitudeM / 1000).toFixed(1)} km`,
    );
  }
  if (
    exceeds(
      Math.abs(orbit.inclinationRad - target.inclinationRad),
      tolerances.orbitInclinationRad,
    )
  ) {
    misses.push(
      `inclination ${degrees(orbit.inclinationRad)} against ${degrees(target.inclinationRad)}`,
    );
  }
  if (target.ascendingNode !== undefined) {
    // As for a target orbit: the target gives the node and its tolerance.
    const { longitudeRad, toleranceRad } = target.ascendingNode;
    const nodeRad = ascendingNodeLongitudeRad(inertialEnd);
    if (nodeRad === undefined) {
      misses.push(
        `an equatorial orbit, with no ascending node, against one at ${degrees(longitudeRad)}`,
      );
    } else if (
      exceeds(Math.abs(angleBetweenRad(longitudeRad, nodeRad)), toleranceRad)
    ) {
      misses.push(
        `ascending node at ${degrees(nodeRad)} against ${degrees(longitudeRad)}`,
      );
    }
  }
  return misses.length === 0
    ? []
    : [
        {
          condition: "end",
          kind: "end-orbit",
          message: `Ends off the departure orbit: ${misses.join("; ")}.`,
        },
      ];
}

/**
 * It ends exactly at a fixed site, approximately at a droneship (with its
 * end point marked approximate, since a droneship's position is only
 * typical), in either case at rest, on the target orbit for an orbital
 * vehicle, on its departure orbit for an upper stage that leaves Earth's
 * orbit, or at its last separation for one whose sources follow it no
 * further.
 */
export function plannedEndViolations(
  trajectory: Trajectory,
  plannedEnd: PlannedEnd,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const end = endOf(trajectory);
  if (end === undefined) return [];
  switch (plannedEnd.kind) {
    case "fixed-site":
      return [
        ...positionViolations(end, plannedEnd.position, {
          limitM: tolerances.fixedSiteM,
          what: "its fixed site",
        }),
        ...atRestViolations(
          end,
          {
            condition: "end",
            kind: "end-speed",
            what: "Ends on its fixed site",
          },
          tolerances,
        ),
      ];
    case "droneship":
      return [
        ...positionViolations(end, plannedEnd.position, {
          limitM: tolerances.droneshipM,
          what: "the droneship's typical position",
        }),
        ...approximateViolations(end, "a droneship's position is only typical"),
        ...atRestViolations(
          end,
          {
            condition: "end",
            kind: "end-speed",
            what: "Ends on the droneship",
          },
          tolerances,
        ),
      ];
    case "orbit":
      return orbitViolations(end, plannedEnd.orbit, tolerances);
    case "departure-orbit":
      return departureOrbitViolations(
        trajectory,
        end,
        plannedEnd.orbit,
        tolerances,
      );
    case "separation": {
      // Judged at the file's millisecond, as event times are.
      const ms = (value: number) => Math.round(value * 1000) / 1000;
      const offSeconds = Math.abs(
        ms(end.point.missionClockSeconds) - ms(plannedEnd.missionClockSeconds),
      );
      return exceeds(offSeconds, tolerances.eventTimeSeconds)
        ? [
            {
              condition: "end",
              kind: "end-time",
              message: `Ends at ${seconds(end.point.missionClockSeconds)}, not at its last separation at ${seconds(plannedEnd.missionClockSeconds)}; the limit is ${seconds(tolerances.eventTimeSeconds)}.`,
            },
          ]
        : [];
    }
  }
}

/**
 * A trajectory changed by a hand correction ends at the corrected end point,
 * marked approximate.
 */
export function correctedEndViolations(
  trajectory: Trajectory,
  correctedEnd: GeodeticPosition,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const end = endOf(trajectory);
  if (end === undefined) return [];
  return [
    ...positionViolations(end, correctedEnd, {
      limitM: tolerances.fixedSiteM,
      what: "the corrected end point",
    }),
    ...approximateViolations(end, "it is a hand-corrected end point"),
  ];
}
