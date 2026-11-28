// The acceptance bar of docs/spec/flight-model.md, as pure functions. An
// empty list of violations means the trajectory is accepted. These are the
// machinery of the flight model's permanent tests.

import { earthFixedFromInertial } from "../geometry/frames";
import type { GeodeticPosition } from "../geometry/geodesy";
import {
  earthFixedFromGeodetic,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import type { CartesianState } from "../geometry/vector";
import { distance } from "../geometry/vector";
import type { MissionEvent, Trajectory } from "../trajectory/trajectory";
import { assertWellFormedTrajectory } from "../trajectory/well-formed";
import type { PlannedEnd } from "./ends";
import {
  correctedEndViolations,
  plannedEndViolations,
  startViolations,
} from "./ends";
import { earthFixedStateOf } from "./earth-fixed-state";
import { eventTimeViolations } from "./event-times";
import { boundaryViolations, plausibilityViolations } from "./plausibility";
import type { AcceptanceTolerances } from "./tolerances";
import { ACCEPTANCE_TOLERANCES } from "./tolerances";
import {
  assertUsableEvents,
  assertUsablePlace,
  assertUsablePlannedEnd,
  assertUsableTolerances,
} from "./usable-input";
import type { Violation } from "./violation";
import { exceeds, meters, seconds } from "./violation";

/** What a trajectory built from the plan must honor. */
export interface PlannedTrajectoryFacts {
  /** The mission's events at their published mission-clock times. */
  readonly events: readonly MissionEvent[];
  readonly launchPad: GeodeticPosition;
  readonly plannedEnd: PlannedEnd;
}

/** What a trajectory changed by a hand correction must honor. */
export interface CorrectedTrajectoryFacts {
  /** The mission's events at their published mission-clock times. */
  readonly events: readonly MissionEvent[];
  readonly launchPad: GeodeticPosition;
  /** Where the correction puts the end, such as a diverted splashdown. */
  readonly correctedEnd: GeodeticPosition;
}

/**
 * Judges a trajectory built from the plan: every event at its published
 * time; starts at the launch pad; ends exactly at a fixed site,
 * approximately at a droneship, or on the target orbit; and physically
 * plausible in between.
 *
 * Refuses to judge what it cannot: throws a `MalformedTrajectoriesError` for
 * a trajectory or events too malformed to judge, such as a trajectory with
 * no points, and a `RangeError` naming the fact or tolerance that is not a
 * usable number, such as a NaN launch pad.
 */
export function plannedTrajectoryViolations(
  trajectory: Trajectory,
  facts: PlannedTrajectoryFacts,
  tolerances: AcceptanceTolerances = ACCEPTANCE_TOLERANCES,
): readonly Violation[] {
  assertWellFormedTrajectory(trajectory);
  assertUsableEvents(facts.events, "facts.events");
  assertUsablePlace(facts.launchPad, "facts.launchPad");
  assertUsablePlannedEnd(facts.plannedEnd, "facts.plannedEnd");
  assertUsableTolerances(tolerances);
  return [
    ...eventTimeViolations(trajectory, facts.events, tolerances),
    ...startViolations(trajectory, facts.launchPad, tolerances),
    ...plannedEndViolations(trajectory, facts.plannedEnd, tolerances),
    ...plausibilityViolations(trajectory, tolerances),
  ];
}

/**
 * Judges a trajectory changed by a hand correction, such as Flight 15's
 * diverted booster. It keeps the first, second and fourth conditions of the
 * planned bar; its end is the corrected one, marked approximate. Throws like
 * `plannedTrajectoryViolations` for a trajectory, events, facts or
 * tolerances it cannot judge.
 */
export function correctedTrajectoryViolations(
  trajectory: Trajectory,
  facts: CorrectedTrajectoryFacts,
  tolerances: AcceptanceTolerances = ACCEPTANCE_TOLERANCES,
): readonly Violation[] {
  assertWellFormedTrajectory(trajectory);
  assertUsableEvents(facts.events, "facts.events");
  assertUsablePlace(facts.launchPad, "facts.launchPad");
  assertUsablePlace(facts.correctedEnd, "facts.correctedEnd");
  assertUsableTolerances(tolerances);
  return [
    ...eventTimeViolations(trajectory, facts.events, tolerances),
    ...startViolations(trajectory, facts.launchPad, tolerances),
    ...correctedEndViolations(trajectory, facts.correctedEnd, tolerances),
    ...plausibilityViolations(trajectory, tolerances),
  ];
}

/**
 * What the trajectory of a followed payload must honor: one that is Tracked
 * from its deployment and, where the payload returns, Predicted from its
 * last measured state to its splashdown, as Orion's is.
 */
export interface FollowedTrajectoryFacts {
  /**
   * The mission's events that concern the payload from its deployment on,
   * at their published mission-clock times: the ones its trajectory
   * carries, which begins there.
   */
  readonly events: readonly MissionEvent[];
  /**
   * The state the trajectory must start at, in the inertial frame, where
   * the plan gives one: the state the carrying vehicle is aimed to be at
   * at the deployment, the payload's first measured one.
   */
  readonly start?: {
    readonly missionClockSeconds: number;
    readonly inertial: CartesianState;
  };
  /**
   * Where and when the payload comes down, where it returns: the point,
   * which is approximate, and the splashdown's time.
   */
  readonly splashdown?: {
    readonly position: GeodeticPosition;
    readonly missionClockSeconds: number;
  };
}

/**
 * Judges the trajectory of a followed payload, as far as a measured
 * trajectory can be judged against a plan:
 *
 * - **Events:** every event given is carried at its published time, as for
 *   a planned trajectory.
 * - **Start:** where a start is given, the first point is at it, at its
 *   time, in position within `positionJumpM` and in velocity within
 *   `velocityJumpMPerS`, the tolerances for where phases meet: the payload
 *   leaves the vehicle that carried it where that vehicle is.
 * - **The Predicted part,** the phases from the first Predicted point on:
 *   it begins where the Tracked part ends, within the same two tolerances,
 *   and is physically plausible, as a planned trajectory is
 *   (`plausibilityViolations`).
 * - **End:** where a splashdown is given, the last point is at its time,
 *   within `eventTimeSeconds`; within `droneshipM` of its point, which, like
 *   a droneship's, is known only roughly, so that the tolerance is fidelity
 *   to the point the record gives; within `belowEllipsoidM` of the
 *   ellipsoid, above or below, where the sea lies; and marked approximate.
 *
 * The Tracked part's own plausibility is not judged: the spacing limit and
 * the hold to Earth's gravity describe what the builder makes from a plan,
 * and measured states far from Earth, hours apart and near the Moon, would
 * fail both honestly (packages/flight-model/README.md, "Orion's Tracked
 * positions"). Throws like `plannedTrajectoryViolations` for what it cannot
 * judge.
 */
export function followedTrajectoryViolations(
  trajectory: Trajectory,
  facts: FollowedTrajectoryFacts,
  tolerances: AcceptanceTolerances = ACCEPTANCE_TOLERANCES,
): readonly Violation[] {
  assertWellFormedTrajectory(trajectory);
  assertUsableEvents(facts.events, "facts.events");
  if (facts.splashdown !== undefined) {
    assertUsablePlace(facts.splashdown.position, "facts.splashdown.position");
  }
  assertUsableTolerances(tolerances);
  const violations: Violation[] = [
    ...eventTimeViolations(trajectory, facts.events, tolerances),
  ];

  const firstPhase = trajectory.phases[0];
  const first = firstPhase?.points[0];
  if (
    facts.start !== undefined &&
    firstPhase !== undefined &&
    first !== undefined
  ) {
    const offSeconds = Math.abs(
      first.missionClockSeconds - facts.start.missionClockSeconds,
    );
    const given = earthFixedFromInertial(
      facts.start.inertial,
      facts.start.missionClockSeconds,
    );
    const own = earthFixedStateOf(first, firstPhase);
    const offM = distance(own.positionM, given.positionM);
    const offMPerS = distance(own.velocityMPerS, given.velocityMPerS);
    if (
      exceeds(offSeconds, tolerances.eventTimeSeconds) ||
      exceeds(offM, tolerances.positionJumpM)
    ) {
      violations.push({
        condition: "start",
        kind: "start-position",
        message: `Starts at ${seconds(first.missionClockSeconds)}, ${meters(offM)} from the state the vehicle that carried it is aimed at at ${seconds(facts.start.missionClockSeconds)}; the limits are ${seconds(tolerances.eventTimeSeconds)} and ${meters(tolerances.positionJumpM)}.`,
      });
    }
    if (exceeds(offMPerS, tolerances.velocityJumpMPerS)) {
      violations.push({
        condition: "start",
        kind: "start-speed",
        message: `Starts ${offMPerS.toFixed(3)} m/s from the velocity the vehicle that carried it is aimed at; the limit is ${tolerances.velocityJumpMPerS.toFixed(1)} m/s.`,
      });
    }
  }

  const firstPredicted = trajectory.phases.findIndex(({ points }) =>
    points.some(({ label }) => label.kind === "Predicted"),
  );
  if (firstPredicted !== -1) {
    const before = trajectory.phases[firstPredicted - 1];
    const predicted = trajectory.phases.slice(firstPredicted);
    const [start] = predicted;
    if (before !== undefined && start !== undefined) {
      violations.push(...boundaryViolations(before, start, tolerances));
    }
    violations.push(
      ...plausibilityViolations(
        { vehicleId: trajectory.vehicleId, phases: predicted },
        tolerances,
      ),
    );
  }

  const lastPhase = trajectory.phases.at(-1);
  const last = lastPhase?.points.at(-1);
  if (
    facts.splashdown !== undefined &&
    lastPhase !== undefined &&
    last !== undefined
  ) {
    const { position, missionClockSeconds } = facts.splashdown;
    const ms = (value: number) => Math.round(value * 1000) / 1000;
    const offSeconds = Math.abs(
      ms(last.missionClockSeconds) - ms(missionClockSeconds),
    );
    if (exceeds(offSeconds, tolerances.eventTimeSeconds)) {
      violations.push({
        condition: "end",
        kind: "end-time",
        message: `Ends at ${seconds(last.missionClockSeconds)}, not at its splashdown at ${seconds(missionClockSeconds)}; the limit is ${seconds(tolerances.eventTimeSeconds)}.`,
      });
    }
    const end = earthFixedStateOf(last, lastPhase);
    const offM = distance(end.positionM, earthFixedFromGeodetic(position));
    const altitudeM = geodeticFromEarthFixed(end.positionM).altitudeM;
    if (
      exceeds(offM, tolerances.droneshipM) ||
      exceeds(Math.abs(altitudeM), tolerances.belowEllipsoidM)
    ) {
      violations.push({
        condition: "end",
        kind: "end-position",
        message: `Ends ${meters(offM)} from its splashdown point, ${meters(altitudeM)} above the ellipsoid; the limits are ${meters(tolerances.droneshipM)} and ${meters(tolerances.belowEllipsoidM)} either side of it.`,
      });
    }
    if (!last.label.approximate) {
      violations.push({
        condition: "end",
        kind: "end-not-approximate",
        message:
          "Its end point is not marked approximate, though a splashdown point is known only roughly.",
      });
    }
  }
  return violations;
}
