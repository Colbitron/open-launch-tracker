import { distance } from "../geometry/vector";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import type { Trajectory } from "../trajectory/trajectory";
import { assertWellFormedTrajectory } from "../trajectory/well-formed";
import type { AcceptanceTolerances } from "./tolerances";
import { ACCEPTANCE_TOLERANCES } from "./tolerances";
import { assertUsableTolerances } from "./usable-input";
import type { Violation } from "./violation";
import { exceeds, meters, seconds } from "./violation";

/** The times to compare two trajectories at, in increasing order. */
function comparisonTimes(
  first: Trajectory,
  second: Trajectory,
  separationMissionClockSeconds: number,
): readonly number[] {
  const pointTimes = [first, second].flatMap((trajectory) =>
    trajectory.phases.flatMap((phase) =>
      phase.points
        .map((point) => point.missionClockSeconds)
        .filter((time) => time <= separationMissionClockSeconds),
    ),
  );
  const times = [
    ...new Set([...pointTimes, separationMissionClockSeconds]),
  ].sort((a, b) => a - b);
  // Midpoints too: two trajectories with the same points but phases in
  // different frames agree at the points and part between them.
  return times.flatMap((time, index) => {
    const next = times[index + 1];
    return next === undefined ? [time] : [time, (time + next) / 2];
  });
}

interface Stretch {
  fromSeconds: number;
  toSeconds: number;
  largestGapM: number;
  largestVelocityGapMPerS: number;
  missing: Set<string>;
}

/**
 * Before vehicles separate, their trajectories coincide (see the glossary's
 * Trajectory). Given two trajectories and the mission-clock time at which
 * their vehicles separate, reports each stretch before it, separation
 * included, where they differ: where either has no position, or where they
 * are further apart than `coincidenceM` or their velocities differ by more
 * than `coincidenceMPerS`, compared in the Earth-fixed frame. They are
 * compared at every point time of either trajectory, at the separation and
 * midway between those times, from the earlier of their starts.
 *
 * Throws a `MalformedTrajectoriesError` for a trajectory too malformed to
 * judge, and a `RangeError` for a separation time that is not finite or for
 * unusable tolerances.
 */
export function coincidenceViolations(
  first: Trajectory,
  second: Trajectory,
  separationMissionClockSeconds: number,
  tolerances: AcceptanceTolerances = ACCEPTANCE_TOLERANCES,
): readonly Violation[] {
  assertWellFormedTrajectory(first);
  assertWellFormedTrajectory(second);
  if (!Number.isFinite(separationMissionClockSeconds)) {
    throw new RangeError(
      `separationMissionClockSeconds: must be a finite number, got ${String(separationMissionClockSeconds)}`,
    );
  }
  assertUsableTolerances(tolerances);

  const stretches: Stretch[] = [];
  let current: Stretch | undefined;
  for (const time of comparisonTimes(
    first,
    second,
    separationMissionClockSeconds,
  )) {
    const a = sampleTrajectory(first, time);
    const b = sampleTrajectory(second, time);
    const missing = [
      ...(a === undefined ? [first.vehicleId] : []),
      ...(b === undefined ? [second.vehicleId] : []),
    ];
    const gapM =
      a && b ? distance(a.earthFixed.positionM, b.earthFixed.positionM) : 0;
    const velocityGapMPerS =
      a && b
        ? distance(a.earthFixed.velocityMPerS, b.earthFixed.velocityMPerS)
        : 0;
    const differ =
      missing.length > 0 ||
      exceeds(gapM, tolerances.coincidenceM) ||
      exceeds(velocityGapMPerS, tolerances.coincidenceMPerS);
    if (!differ) {
      current = undefined;
      continue;
    }
    if (current === undefined) {
      current = {
        fromSeconds: time,
        toSeconds: time,
        largestGapM: 0,
        largestVelocityGapMPerS: 0,
        missing: new Set(),
      };
      stretches.push(current);
    }
    current.toSeconds = time;
    current.largestGapM = Math.max(current.largestGapM, gapM);
    current.largestVelocityGapMPerS = Math.max(
      current.largestVelocityGapMPerS,
      velocityGapMPerS,
    );
    for (const vehicleId of missing) current.missing.add(vehicleId);
  }

  return stretches.map((stretch) => {
    const how = [
      ...[...stretch.missing].map(
        (vehicleId) => `"${vehicleId}" has no position`,
      ),
      ...(stretch.largestGapM > 0 || stretch.largestVelocityGapMPerS > 0
        ? [
            `they are up to ${meters(stretch.largestGapM)} and ${stretch.largestVelocityGapMPerS.toFixed(1)} m/s apart`,
          ]
        : []),
    ];
    return {
      condition: "coincidence",
      kind: "not-coincident",
      message: `Before separating at ${seconds(separationMissionClockSeconds)}, "${first.vehicleId}" and "${second.vehicleId}" differ from ${seconds(stretch.fromSeconds)} to ${seconds(stretch.toSeconds)}: ${how.join("; ")}.`,
    };
  });
}
