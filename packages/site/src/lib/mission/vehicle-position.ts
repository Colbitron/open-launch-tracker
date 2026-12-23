// Where a vehicle is shown at a mission-clock time, inside its trajectory's
// span and outside it. The 3D view and the text view both ask here, so a
// vehicle that has a marker on the globe has a position in the text view,
// and one without has none in either.
//
// Inside the span the answer is the flight-model library's sample. Outside
// it the rule is docs/published-files.md's ("The trajectory file"):
// before the start the vehicle stands at its first point only if the
// trajectory starts at rest on the ground, as a rocket's does on its pad,
// and otherwise has no position, as a followed payload has none of its own
// before its Tracked trajectory starts, after its deployment; after the end
// it stays at its last point only if the trajectory ends at rest on the
// ground, as its `end` says, and otherwise has no position. A vehicle at
// rest where another of the mission's vehicles comes to rest later, as a
// Super Heavy caught at the tower its ship is caught at, stays only for an
// hour (`planMissionVehicles`).
//
// A vehicle reported lost is stopped at the reported time, as live-mode.md
// asks ("Failure after liftoff"): from that time on it is lost, and has no
// position, whatever its trajectory says. Its trajectory ends there (the
// mission page shows no mission whose lost vehicle's trajectory runs on;
// mission-from-files.ts), so the end of its line is the place of the loss,
// which, like the time, is approximate. It is never "at rest": a corrected
// trajectory, such as Starship Flight 15's booster's, ends at rest at the
// sea's surface only because the model has no end for a break-up, and a
// marker standing there would say that the vehicle landed.
import {
  ACCEPTANCE_TOLERANCES,
  endsAtRest,
  sampleTrajectory,
  trajectorySpan,
} from "@open-launch-tracker/flight-model";
import type {
  MissionClockSpan,
  MissionTrajectories,
  Trajectory,
  TrajectorySample,
} from "@open-launch-tracker/flight-model";
import type { ReportedLoss } from "#lib/mission/mission-to-show.js";

/** The library's own figure for "at rest", so this and the acceptance bar agree. */
const AT_REST_M_PER_S = ACCEPTANCE_TOLERANCES.atRestMPerS;
/**
 * A trajectory that starts at rest relative to the ground below this
 * altitude is taken to start on the ground: above every launch site, and
 * far below a geostationary orbit, the one other place a vehicle is at rest
 * relative to the ground. Every trajectory the builder makes starts at
 * rest on its pad.
 *
 * How a trajectory ends is no guess: a trajectory built
 * to end at rest on a fixed site or a droneship says so (its `end`). The
 * same guess stands for an end only in a file in which no trajectory has
 * an `end`: every file published before that, and any newer one with no
 * vehicle built to an end at rest, as Artemis I's and II's and the history
 * runner's missions drawn only to staging. There it cannot tell a vehicle
 * resting on a droneship from one that came down in the sea and whose
 * trajectory was built ending at rest, which would be shown floating where
 * it came down.
 */
const ON_THE_GROUND_BELOW_M = 10_000;

/**
 * Whether a mission's trajectory file says how its trajectories end: true
 * where any one of them has an `end`. Then a trajectory with none does not
 * end at rest; otherwise the end is guessed from the last point
 * (`planVehiclePositions`).
 */
export function endsGiven(mission: MissionTrajectories): boolean {
  return mission.trajectories.some(({ end }) => end !== undefined);
}

/** What is worked out once for a trajectory, to answer for any time. */
export interface VehiclePositions {
  readonly trajectory: Trajectory;
  readonly span: MissionClockSpan;
  /** The trajectory's first point. */
  readonly atStart: TrajectorySample;
  /**
   * Whether the vehicle stands at its first point before its trajectory
   * starts: only if that looks like rest on the ground, by the same guess
   * as `afterEnd`. A payload's trajectory starts in space, at its
   * deployment, and before it the payload has no position of its own: it
   * rides with the vehicle carrying it.
   */
  readonly standsBeforeStart: boolean;
  /**
   * Where it stays after its trajectory ends, if that looks like rest on
   * the ground (see ON_THE_GROUND_BELOW_M, which says why this is a guess).
   * Otherwise, as for an orbit, the trajectory says nothing more and no
   * position is shown.
   */
  readonly afterEnd: TrajectorySample | undefined;
  /**
   * From when it is no longer shown at its last point, on the mission
   * clock, as another vehicle comes to rest there later
   * (`planMissionVehicles`). Without one it stays.
   */
  readonly clearedAtSeconds?: number;
  /**
   * Whether it ends at rest on a droneship, as its trajectory's `end`
   * says: the deck is drawn under it (3d-view/droneship-deck.ts) and the
   * text view says so. Never guessed.
   */
  readonly onDroneship: boolean;
  /** The vehicle's reported loss, if one is reported. */
  readonly loss: ReportedLoss | undefined;
}

/**
 * A vehicle's position at a time: standing at its first point before a
 * trajectory that starts on the ground, flying, at rest at the end of its
 * trajectory, or with no position, before the start of a trajectory that
 * starts anywhere else, past the end of a trajectory that ends anywhere
 * else or once cleared from where it came to rest, or from the time it was
 * reported lost.
 */
export type VehiclePosition =
  | {
      readonly state: "at-start" | "flying" | "at-rest";
      readonly sample: TrajectorySample;
    }
  | { readonly state: "before-start" }
  | { readonly state: "past-end" }
  | { readonly state: "lost"; readonly loss: ReportedLoss };

function sampleInside(
  trajectory: Trajectory,
  missionClockSeconds: number,
): TrajectorySample {
  const sample = sampleTrajectory(trajectory, missionClockSeconds);
  if (sample === undefined) {
    throw new RangeError(
      `Vehicle ${trajectory.vehicleId} has no position at ${String(missionClockSeconds)} s, inside its own span.`,
    );
  }
  return sample;
}

/**
 * Works out what does not change with time. It samples the trajectory at
 * its two ends, so call it once for a trajectory and keep the result.
 * Throws for a trajectory that is not well formed. `loss` is the vehicle's
 * reported loss, if any. `fromEnd` is whether its file says how
 * trajectories end (`endsGiven`), so that its `end`, or the lack of one,
 * decides whether it stays at its last point; otherwise that is guessed.
 * By default, whether this trajectory has an `end`.
 */
export function planVehiclePositions(
  trajectory: Trajectory,
  loss?: ReportedLoss,
  fromEnd = trajectory.end !== undefined,
): VehiclePositions {
  const span = trajectorySpan(trajectory);
  const atStart = sampleInside(trajectory, span.startMissionClockSeconds);
  const atEnd = sampleInside(trajectory, span.endMissionClockSeconds);
  const onTheGround = (sample: TrajectorySample) =>
    sample.groundRelativeSpeedMPerS <= AT_REST_M_PER_S &&
    sample.altitudeM <= ON_THE_GROUND_BELOW_M;
  const endsOnTheGround = fromEnd
    ? endsAtRest(trajectory.end)
    : onTheGround(atEnd);
  return {
    trajectory,
    span,
    atStart,
    standsBeforeStart: onTheGround(atStart),
    afterEnd: endsOnTheGround ? atEnd : undefined,
    onDroneship: trajectory.end?.kind === "droneship",
    loss,
  };
}

/**
 * How long a vehicle is shown at rest in a place that another vehicle of
 * its mission comes to rest in later: the project's choice, as the data the
 * site uses does not say when a caught booster is moved off its tower.
 */
export const CLEARED_AFTER_SECONDS = 3600;

/**
 * Plans the positions of all of a mission's vehicles together, in the order
 * of its trajectories. Two vehicles may end in one place, as Starship's
 * booster and ship do, caught at one tower most of a day apart: the first
 * is cleared from it CLEARED_AFTER_SECONDS after it came to rest, so that
 * the second does not come down on it. Two that come to rest there closer
 * together than that both stay.
 */
export function planMissionVehicles(
  mission: MissionTrajectories,
  losses: readonly ReportedLoss[] = [],
): readonly VehiclePositions[] {
  const fromEnd = endsGiven(mission);
  const vehicles = mission.trajectories.map((trajectory) =>
    planVehiclePositions(
      trajectory,
      losses.find(({ vehicleId }) => vehicleId === trajectory.vehicleId),
      fromEnd,
    ),
  );
  return vehicles.map((vehicle) => {
    const { afterEnd, span } = vehicle;
    if (afterEnd === undefined) return vehicle;
    const clearedAtSeconds =
      span.endMissionClockSeconds + CLEARED_AFTER_SECONDS;
    const placeNeeded = vehicles.some(
      (other) =>
        other.afterEnd !== undefined &&
        other.span.endMissionClockSeconds > clearedAtSeconds &&
        samePlace(afterEnd, other.afterEnd),
    );
    return placeNeeded ? { ...vehicle, clearedAtSeconds } : vehicle;
  });
}

/** Whether two samples are in one place, by the library's own figure for it. */
function samePlace(a: TrajectorySample, b: TrajectorySample): boolean {
  const [x, y, z] = a.earthFixed.positionM;
  const [u, v, w] = b.earthFixed.positionM;
  return Math.hypot(x - u, y - v, z - w) <= ACCEPTANCE_TOLERANCES.coincidenceM;
}

/** Where a vehicle is shown at a mission-clock time, which must be finite. */
export function vehiclePositionAt(
  positions: VehiclePositions,
  missionClockSeconds: number,
): VehiclePosition {
  const {
    span,
    atStart,
    standsBeforeStart,
    afterEnd,
    clearedAtSeconds = Number.POSITIVE_INFINITY,
    trajectory,
    loss,
  } = positions;
  if (loss !== undefined && missionClockSeconds >= loss.missionClockSeconds) {
    return { state: "lost", loss };
  }
  if (missionClockSeconds < span.startMissionClockSeconds) {
    return standsBeforeStart
      ? { state: "at-start", sample: atStart }
      : { state: "before-start" };
  }
  if (missionClockSeconds > span.endMissionClockSeconds) {
    return afterEnd === undefined || missionClockSeconds >= clearedAtSeconds
      ? { state: "past-end" }
      : { state: "at-rest", sample: afterEnd };
  }
  return {
    state: "flying",
    sample: sampleInside(trajectory, missionClockSeconds),
  };
}
