// Turns what the data folder holds for one mission into the files a page
// reads: the trajectory file, the mission file and the status file. Pure:
// it reads nothing and writes nothing, so a build step and a Convex
// function can each call it and do their own reading and writing.

import {
  correctedTrajectoryViolations,
  plannedTrajectoryViolations,
} from "../acceptance/acceptance-bar";
import { coincidenceViolations } from "../acceptance/coincidence";
import { startViolations } from "../acceptance/ends";
import { eventTimeViolations } from "../acceptance/event-times";
import { plausibilityViolations } from "../acceptance/plausibility";
import { ACCEPTANCE_TOLERANCES } from "../acceptance/tolerances";
import type { Violation } from "../acceptance/violation";
import {
  buildCorrectedTrajectory,
  buildPlannedTrajectory,
  buildTrajectoryUntilSeparation,
  correctedTrajectoryFacts,
  plannedTrajectoryFacts,
} from "../builder/build-trajectory";
import type { MissionPlan, PlannedVehicle } from "../plan/mission-plan";
import type { LifecycleOverride } from "../plan/settings";
import { carriedEvents, carriedEventsOf } from "../plan/mission-plan";
import type { VehicleProfile } from "../plan/vehicle-profile";
import { lastSeparationOf, profileVehicleOf } from "../plan/vehicle-profile";
import type {
  DisplayedEvent,
  FlownState,
  MissionDescription,
  MissionVehicle,
} from "../published-files/mission-file/mission-description";
import { VEHICLE_KINDS } from "../published-files/mission-file/mission-description";
import { serializeMissionFile } from "../published-files/mission-file/serialize";
import { readMissionId } from "../published-files/read";
import type {
  MissionStatus,
  TrajectoryUpgrade,
  VehicleOutcome,
} from "../published-files/status-file/mission-status";
import { reportedTimeEndMs } from "../published-files/status-file/reported-time";
import { serializeStatusFile } from "../published-files/status-file/serialize";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import { wholeMilliseconds } from "../trajectory/limits";
import { geodeticFromEarthFixed } from "../geometry/geodesy";
import { distance } from "../geometry/vector";
import {
  sampleTrajectory,
  trajectorySpan,
} from "../trajectory/sample-trajectory";
import type {
  MissionEvent,
  MissionTrajectories,
  Trajectory,
  TrajectoryEnd,
} from "../trajectory/trajectory";
import { assertWellFormedTrajectory } from "../trajectory/well-formed";
import { followedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { flyCapsuleEntry } from "../builder/capsule-entry";
import { PREDICTED } from "../builder/flight";
import { phasesOf } from "../builder/phases";
import type { BodyPositions } from "../horizons/body-positions";
import { bodyPathOf, inertialAxesInIcrf } from "../horizons/body-positions";
import type { TrackedPositions } from "../horizons/tracked-positions";
import {
  MAX_FLIGHT_BACK_SECONDS,
  orientationAxesProblem,
  TRACKED_PHASE_NAME,
  trackedTrajectory,
} from "../horizons/tracked-positions";
import {
  liveWindowEndMissionClockSeconds,
  lifecycleStateAt,
  ROCKET_VEHICLE_KINDS,
} from "./lifecycle";
import type { MissionDisplay } from "./mission-display";
import { missionFilePath, statusFilePath, trajectoryFilePath } from "./paths";
import type { LaunchLibrary2LaunchReport } from "./reported-not-successful";
import { reportedNotSuccessful } from "./reported-not-successful";

/** What the data folder holds for one mission, read by the library's readers. */
export interface MissionToPublish {
  /**
   * The mission's identity, which its page's address and every path of its
   * files use: lowercase letters and digits joined by single hyphens. It is
   * the one the record carries, `display.missionId`; the data folder names
   * each mission record after it (`data/missions/<mission id>.json`).
   */
  readonly missionId: string;
  /** From `readMissionPlan`. */
  readonly plan: MissionPlan;
  /** From `readMissionDisplay`, of the same record. */
  readonly display: MissionDisplay;
  /**
   * The vehicle profile the mission flies, from `vehicleProfileFor`. Needed
   * only when a vehicle has a planned end point, and so a trajectory to
   * build: a plan whose vehicles have none, such as a generated one for a
   * rocket with no profile yet, is published with its events alone, and
   * needs no profile.
   */
  readonly profile?: VehicleProfile;
  /**
   * The maintainer's word on the mission's lifecycle, from the settings file's
   * entry for it (`readSettings`), if it has one: the lifecycle state is
   * worked out with it (`lifecycleStateAt`). Without it, by the rule
   * alone.
   */
  readonly lifecycleOverride?: LifecycleOverride;
  /**
   * The Tracked positions of the mission's followed payload, if any are
   * known: from the data folder's `tracked-positions/<mission id>.json`
   * (`readTrackedPositions`), or from a job that fetches them
   * (`trackedPositionsFromTables`). The payload is then published Followed,
   * with a Tracked trajectory from them (`trackedTrajectory`). Without
   * them, every payload is published as not followed yet, with no
   * trajectory.
   */
  readonly trackedPositions?: TrackedPositions;
  /**
   * The Moon's positions over the mission, if the data folder has them
   * (`data/body-positions/<mission id>.json`, `readBodyPositions`): from
   * NASA/JPL Horizons, turned by the same axes as the mission's followed
   * payload, for the view centered on the Moon. They are published in the
   * trajectory file's `bodies`, and the record's `moon` view center is
   * offered only where they are given.
   */
  readonly bodyPositions?: BodyPositions;
  /**
   * The Launch Library 2 launch matched to the mission, as stored, where
   * one is: a vehicle it reports did not get to its planned end
   * (`reportedNotSuccessful`) is drawn only as far as staging, and the
   * mission file says what was reported. Without it, nothing is.
   */
  readonly launchLibrary2Launch?: LaunchLibrary2LaunchReport;
}

/**
 * The revisions to publish under. The format's rule is that a revision
 * rises each time its file changes, and only the publisher knows what it
 * published before, so it must say: one more than its last for a file
 * whose content changed, the same for one that did not, and in `upgraded`
 * the last list carried forward, with each vehicle for which better data
 * arrived at this revision, and without any vehicle that no longer has a
 * trajectory. A revision that changes only events, removes a trajectory or
 * adds a key upgrades no vehicle. There is no default, so that a publisher
 * that keeps its history, such as the Convex publisher, cannot publish
 * revision 1 for ever by leaving it out. One that keeps nothing, such as
 * the static build, passes `FIRST_REVISIONS` and says why.
 */
export interface Revisions {
  readonly missionFile: number;
  readonly trajectoryFile: number;
  readonly upgraded: readonly TrajectoryUpgrade[];
}

/** The revisions of a mission's first publish. */
export const FIRST_REVISIONS: Revisions = {
  missionFile: 1,
  trajectoryFile: 1,
  upgraded: [],
};

/** What a publisher supplies that is not in the data folder. */
export interface PublishingFacts {
  /**
   * The instant of publishing, in UTC milliseconds since the Unix epoch:
   * the lifecycle state is the one at this instant.
   */
  readonly publishedAtMs: number;
  readonly revisions: Revisions;
}

/**
 * A vehicle whose trajectory is published only as far as its separation:
 * the part it shares with the vehicles it flies with, which ends there.
 * Either the builder cannot yet build it to its planned end, because its
 * vehicle profile does not cover some of its events
 * (`profile-not-yet-written`), or its record draws it only that far,
 * because nothing known gives the rest of its flight
 * (`drawn-to-separation`, flight-model.md's rule 3, "Otherwise show the
 * ascent only as far as staging").
 */
export interface UnfinishedTrajectory {
  readonly vehicleId: string;
  /** The event the published trajectory ends at, where the vehicles separate. */
  readonly endsAtEvent: string;
  readonly why: "profile-not-yet-written" | "drawn-to-separation";
  /**
   * The vehicle's events the profile lists as not yet written; none for a
   * vehicle drawn only to its separation.
   */
  readonly notYetWritten: readonly string[];
}

/** A published file: its path within the published area, and its text. */
export interface PublishedFile {
  readonly path: string;
  readonly text: string;
}

/** One mission's published files, as models and as text. */
export interface PublishedMission {
  readonly missionId: string;
  readonly mission: MissionDescription;
  readonly status: MissionStatus;
  readonly trajectories: MissionTrajectories;
  /** The end of the live window, which the mission list carries. */
  readonly liveWindowEndMissionClockSeconds: number;
  /**
   * The rocket's name, from the mission record (`plan.rocket`), which the
   * mission list carries and the mission file does not.
   */
  readonly rocket: string;
  /**
   * The three files, in the order a publisher must write them: the
   * trajectory file and the mission file before the status file that
   * names them.
   */
  readonly files: readonly [
    trajectoryFile: PublishedFile,
    missionFile: PublishedFile,
    statusFile: PublishedFile,
  ];
  /** Vehicles published only to their separation. */
  readonly unfinished: readonly UnfinishedTrajectory[];
  /**
   * The rocket's own vehicles, its boosters, upper stages and ships,
   * published with no trajectory at all, by id, because the record gives
   * them no planned end point: their events are listed and nothing is
   * drawn. A payload or a payload batch never has a trajectory, and is not
   * listed.
   */
  readonly withoutTrajectory: readonly string[];
}

/** A mission that cannot be published truthfully, and why. */
export class PublishingError extends Error {
  override readonly name = "PublishingError";
}

/**
 * The vehicle profile for a mission, among `profiles`: the one whose `id`
 * the record names (`rocket.vehicleProfileId`), which must be for the
 * record's rocket; or, where the record names none, the one profile for
 * its rocket. A rocket with two profiles, such as a booster landing on a
 * droneship and one returning to its pad, needs the record to name one.
 * Throws a `PublishingError` for a named profile that is not among
 * `profiles` exactly once or is for another rocket, and, with none named,
 * for no profile for the rocket or more than one.
 */
export function vehicleProfileFor(
  plan: MissionPlan,
  profiles: readonly VehicleProfile[],
): VehicleProfile {
  const { vehicleProfileId } = plan;
  if (vehicleProfileId !== undefined) {
    const named = profiles.filter(({ id }) => id === vehicleProfileId);
    const [only] = named;
    if (only === undefined || named.length > 1) {
      throw new PublishingError(
        `${named.length === 0 ? "no" : String(named.length)} vehicle profiles have the id "${vehicleProfileId}", which the record of ${plan.title} names in rocket.vehicleProfileId`,
      );
    }
    if (only.rocket !== plan.rocket) {
      throw new PublishingError(
        `vehicle profile "${vehicleProfileId}", which the record of ${plan.title} names, is for "${only.rocket}", not "${plan.rocket}", the record's rocket`,
      );
    }
    return only;
  }
  const matching = profiles.filter(({ rocket }) => rocket === plan.rocket);
  const [only] = matching;
  if (only === undefined || matching.length > 1) {
    throw new PublishingError(
      matching.length === 0
        ? `no vehicle profile is for "${plan.rocket}", the rocket of ${plan.title}`
        : `${String(matching.length)} vehicle profiles are for "${plan.rocket}" (${matching.map(({ id }) => `"${id}"`).join(", ")}), and the record of ${plan.title} does not say which it flies: name one by its id in the record's rocket.vehicleProfileId`,
    );
  }
  return only;
}

function describe(violations: readonly Violation[]): string {
  return violations.map(({ message }) => message).join("; ");
}

/**
 * The acceptance bar's conditions that still apply to a trajectory cut at
 * its vehicle's separation, as `buildTrajectoryUntilSeparation` builds it:
 * every carried event of the vehicle up to the cut at its published time,
 * and none after it; a start at rest on the launch pad; no jumps and never
 * below the surface; and, until they separate, coincidence with each
 * vehicle it flies with that has a published trajectory. Only the end is
 * not judged, since the trajectory does not reach it.
 */
export function unfinishedTrajectoryViolations(
  plan: MissionPlan,
  trajectory: Trajectory,
  separation: MissionEvent,
  companions: readonly Trajectory[],
): readonly Violation[] {
  assertWellFormedTrajectory(trajectory);
  const tolerances = ACCEPTANCE_TOLERANCES;
  const upToTheCut = carriedEvents(plan).filter(
    ({ missionClockSeconds }) =>
      missionClockSeconds <= separation.missionClockSeconds,
  );
  return [
    ...eventTimeViolations(trajectory, upToTheCut, tolerances),
    ...startViolations(trajectory, plan.launchSite.position, tolerances),
    ...plausibilityViolations(trajectory, tolerances),
    ...companions.flatMap((companion) =>
      coincidenceViolations(
        trajectory,
        companion,
        separation.missionClockSeconds,
        tolerances,
      ),
    ),
  ];
}

interface BuiltTrajectory {
  readonly trajectory: Trajectory;
  /** Where the trajectory is cut at its separation, the event it ends at. */
  readonly unfinished?: UnfinishedTrajectory & {
    readonly separation: MissionEvent;
  };
}

/**
 * A vehicle's best trajectory, as "Best source wins" asks (product.md): the
 * corrected one where the record holds a hand correction for it, and the
 * planned one otherwise, each held to the acceptance bar; or, where the
 * profile does not yet cover the vehicle's flight to its end, or the record
 * draws the vehicle only as far as its separation (`drawn-to-separation`),
 * the part it shares with the vehicles it flies with, to their separation,
 * which `publishMission` holds to the conditions that still apply once
 * every vehicle is built.
 */
function bestTrajectory(
  plan: MissionPlan,
  profile: VehicleProfile,
  vehicle: PlannedVehicle,
  reportedShort: boolean,
): BuiltTrajectory {
  const { id } = vehicle;
  if (plan.handCorrections.some(({ vehicleId }) => vehicleId === id)) {
    const trajectory = buildCorrectedTrajectory(plan, profile, id);
    const violations = correctedTrajectoryViolations(
      trajectory,
      correctedTrajectoryFacts(plan, id),
    );
    if (violations.length > 0) {
      throw new PublishingError(
        `the corrected trajectory of "${id}" does not pass the acceptance bar: ${describe(violations)}`,
      );
    }
    return { trajectory };
  }
  const profileVehicle = profileVehicleOf(vehicle);
  const notYet = profile.afterSeparation.get(profileVehicle)?.notYetWritten;
  const notYetWritten = carriedEventsOf(plan, id)
    .map(({ name }) => name)
    .filter((name) => notYet?.includes(name));
  // A vehicle Launch Library 2 reports did not get to its planned end is
  // drawn only as far as staging, as one whose later flight nothing gives.
  const drawnToSeparation =
    vehicle.plannedEnd?.kind === "drawn-to-separation" || reportedShort;
  if (drawnToSeparation || notYetWritten.length > 0) {
    // The builder checks that the record's separation is the profile's
    // last for the vehicle (`vehicleTimeline`).
    const endsAtEvent = lastSeparationOf(profile, profileVehicle);
    const separation = carriedEventsOf(plan, id).find(
      ({ name }) => name === endsAtEvent,
    );
    if (separation === undefined) {
      throw new PublishingError(
        `"${id}" has no carried event "${endsAtEvent}", at which its vehicle profile separates it`,
      );
    }
    return {
      trajectory: buildTrajectoryUntilSeparation(plan, profile, id),
      unfinished: {
        vehicleId: id,
        endsAtEvent,
        why: drawnToSeparation
          ? "drawn-to-separation"
          : "profile-not-yet-written",
        notYetWritten: drawnToSeparation ? [] : notYetWritten,
        separation,
      },
    };
  }
  const trajectory = buildPlannedTrajectory(plan, profile, id);
  const violations = plannedTrajectoryViolations(
    trajectory,
    plannedTrajectoryFacts(plan, profile, id),
  );
  if (violations.length > 0) {
    throw new PublishingError(
      `the planned trajectory of "${id}" does not pass the acceptance bar: ${describe(violations)}`,
    );
  }
  const end = endOf(vehicle.plannedEnd);
  return {
    trajectory: end === undefined ? trajectory : { ...trajectory, end },
  };
}

/**
 * How a trajectory built to its planned end ends, where that is at rest on
 * the ground: a fixed site, or a droneship with the record's uncertainty
 * and basis. None for any other end, nor for a corrected trajectory, whose
 * hand correction gives only where the flight ended, not on what.
 */
function endOf(
  plannedEnd: PlannedVehicle["plannedEnd"],
): TrajectoryEnd | undefined {
  if (plannedEnd?.kind === "fixed-site") return { kind: "fixed-site" };
  if (plannedEnd?.kind !== "droneship") return undefined;
  const { uncertainty, basis } = plannedEnd;
  return {
    kind: "droneship",
    ...(uncertainty.kind === "radius"
      ? { uncertaintyRadiusM: uncertainty.radiusM }
      : {}),
    basis,
  };
}

/**
 * Holds each trajectory cut at its separation to the conditions that still
 * apply (`unfinishedTrajectoryViolations`), beside the vehicles that the
 * separation event says it flew with.
 */
function checkUnfinished(
  plan: MissionPlan,
  built: readonly BuiltTrajectory[],
): void {
  for (const { trajectory, unfinished } of built) {
    if (unfinished === undefined) continue;
    const { separation } = unfinished;
    const companions = built
      .map((other) => other.trajectory)
      .filter(
        ({ vehicleId }) =>
          vehicleId !== trajectory.vehicleId &&
          separation.vehicleIds.includes(vehicleId),
      );
    const violations = unfinishedTrajectoryViolations(
      plan,
      trajectory,
      separation,
      companions,
    );
    if (violations.length > 0) {
      throw new PublishingError(
        `the trajectory of "${trajectory.vehicleId}", published only to "${separation.name}", does not pass the acceptance bar's conditions that still apply: ${describe(violations)}`,
      );
    }
  }
}

function missionVehicle(
  plan: MissionPlan,
  vehicle: PlannedVehicle,
  display: MissionDisplay,
  tracked: TrackedPositions | undefined,
): MissionVehicle {
  const { id, kind } = vehicle;
  const name = display.vehicleNames.get(id) ?? id;
  switch (kind) {
    case "booster":
    case "upper-stage":
    case "ship":
      return { id, kind, name };
    case "payload-batch": {
      const shownAtEvent = display.shownAtEvents.get(id);
      if (shownAtEvent === undefined) {
        throw new PublishingError(`payload batch "${id}" has no shownAt event`);
      }
      return { id, kind, name, shownAtEvent };
    }
    case "payload": {
      // Followed where its Tracked positions are given, as a mission's
      // single primary spacecraft is by default (product.md, "What is
      // followed"; `checkTracked` holds them to that). Otherwise not
      // Followed, and so with no trajectory: a payload with no measured
      // data would be Predicted on its insertion orbit until it arrives
      // (flight-model.md, "Followed payloads before measured data"), and
      // that is not built.
      if (vehicle.plannedEnd !== undefined) {
        throw new PublishingError(
          `"${id}" is a payload, whose trajectory is never built from a plan, but the record gives it a planned end point`,
        );
      }
      // The mission file has no field naming a payload's event, as
      // `shownAtEvent` names a batch's: its deployment is the one event
      // named `deployment` that concerns it, and no other payload or batch,
      // as `generateEvents` writes it.
      const deployment = plan.events.find(
        ({ name, vehicleIds }) =>
          name === "deployment" && vehicleIds.includes(id),
      );
      if (deployment === undefined) {
        throw new PublishingError(
          `"${id}" is a payload, but no "deployment" event concerns it`,
        );
      }
      const shared = deployment.vehicleIds.filter(
        (other) =>
          other !== id &&
          plan.vehicles.some(
            (one) =>
              one.id === other &&
              (one.kind === "payload" || one.kind === "payload-batch"),
          ),
      );
      if (shared.length > 0) {
        throw new PublishingError(
          `"${id}" is a payload, and its "deployment" also concerns ${shared.map((other) => `"${other}"`).join(", ")}: each payload or payload batch has a deployment of its own`,
        );
      }
      const followed = tracked?.vehicleId === id;
      const arrival = followed ? display.arrivals.get(id) : undefined;
      return {
        id,
        kind,
        name,
        followed,
        ...(arrival === undefined ? {} : { arrivesAtMs: arrival.instantMs }),
      };
    }
    default:
      throw new PublishingError(
        `"${id}" is a ${kind}, which the mission file cannot carry (it carries ${VEHICLE_KINDS.join(", ")})`,
      );
  }
}

/**
 * Checks that Tracked positions belong to this mission and to a payload it
 * may follow: the mission's own, named after its identity; taken in the
 * inertial frame of its T-zero, with axes that are unit vectors at right
 * angles in a right-handed order (`orientationAxesProblem`), so that every
 * position is where the trajectory file says; for its single payload of the `payload` kind, the
 * mission's single primary spacecraft, which product.md follows by default
 * ("What is followed"); and starting no earlier than that payload's
 * deployment, since nothing is measured of it before it leaves the rocket,
 * and no later than `MAX_FLIGHT_BACK_SECONDS` after it, as far as its
 * first state may be flown back; and with a last measurement, or for as-flown data a last measured state,
 * no later than the instant of publishing. Throws a `PublishingError`
 * otherwise.
 */
/**
 * Refuses a body's positions of another mission, or turned with other axes
 * than the record's own Earth orientation at T-zero, or than the followed
 * payload's, which would put the body and the payload apart.
 */
function checkBody(
  plan: MissionPlan,
  missionId: string,
  body: BodyPositions,
  tracked: TrackedPositions | undefined,
): void {
  if (body.missionId !== missionId) {
    throw new PublishingError(
      `the positions of the ${body.bodyId} given are of mission "${body.missionId}", not "${missionId}"`,
    );
  }
  if (body.orientationAtTZero.instantMs !== plan.tZeroMs) {
    throw new PublishingError(
      `the positions of the ${body.bodyId} are turned into the inertial frame of ${new Date(body.orientationAtTZero.instantMs).toISOString()}, not of ${plan.title}'s T-zero, ${new Date(plan.tZeroMs).toISOString()}`,
    );
  }
  const differ = (other: {
    readonly xAxis: readonly number[];
    readonly yAxis: readonly number[];
    readonly zAxis: readonly number[];
  }) =>
    (["xAxis", "yAxis", "zAxis"] as const).some((axis) =>
      other[axis].some(
        (component, index) =>
          component !== body.orientationAtTZero[axis][index],
      ),
    );
  const own = plan.earthOrientationAtTZero;
  if (own !== undefined && differ(own)) {
    throw new PublishingError(
      `the positions of the ${body.bodyId} are turned by other axes than the record's own Earth orientation at T-zero (earthOrientationAtTZero), so the ${body.bodyId} and the mission's vehicles would not agree`,
    );
  }
  if (tracked !== undefined && differ(tracked.orientationAtTZero)) {
    throw new PublishingError(
      `the positions of the ${body.bodyId} are turned by other axes than the Tracked positions of "${tracked.vehicleId}", so the two would not agree`,
    );
  }
}

/**
 * The view centers a mission file offers, of those its record names: L2
 * where a payload is followed, the Moon where its positions are given.
 */
function offeredViewCenters(
  named: MissionDisplay["viewCenters"],
  followed: boolean,
  moonPlaced: boolean,
): { viewCenters?: NonNullable<MissionDisplay["viewCenters"]> } {
  const offered = (named ?? []).filter((center) =>
    center === "moon" ? moonPlaced : followed,
  );
  return offered.length === 0 ? {} : { viewCenters: offered };
}

function checkTracked(
  plan: MissionPlan,
  missionId: string,
  tracked: TrackedPositions,
  publishedAtMs: number,
): void {
  const { vehicleId } = tracked;
  if (
    tracked.lastMeasurementMs !== undefined &&
    tracked.lastMeasurementMs > publishedAtMs
  ) {
    throw new PublishingError(
      `the Tracked positions of "${vehicleId}" give their last measurement as ${new Date(tracked.lastMeasurementMs).toISOString()}, after the instant of publishing, ${new Date(publishedAtMs).toISOString()}`,
    );
  }
  // As-flown data has no date apart from its states: each is measured as
  // of its own moment, so none may be later than the instant of publishing.
  const lastState = tracked.states.at(-1);
  if (
    tracked.asFlownSource !== undefined &&
    lastState !== undefined &&
    lastState.instantMs > publishedAtMs
  ) {
    throw new PublishingError(
      `the as-flown positions of "${vehicleId}" give a measured state at ${new Date(lastState.instantMs).toISOString()}, after the instant of publishing, ${new Date(publishedAtMs).toISOString()}`,
    );
  }
  if (tracked.missionId !== missionId) {
    throw new PublishingError(
      `the Tracked positions given are of mission "${tracked.missionId}", not "${missionId}"`,
    );
  }
  if (tracked.orientationAtTZero.instantMs !== plan.tZeroMs) {
    throw new PublishingError(
      `the Tracked positions of "${vehicleId}" are turned into the inertial frame of ${new Date(tracked.orientationAtTZero.instantMs).toISOString()}, not of ${plan.title}'s T-zero, ${new Date(plan.tZeroMs).toISOString()}`,
    );
  }
  // The data file's reader checks the axes, but positions a job made from
  // fresh tables reach here without it.
  const axesProblem = orientationAxesProblem(tracked.orientationAtTZero);
  if (axesProblem !== undefined) {
    throw new PublishingError(
      `the Tracked positions of "${vehicleId}" give Earth's orientation at T-zero wrongly: ${axesProblem}`,
    );
  }
  // A record that gives Earth's orientation at T-zero turns its own
  // measured state by it, the one its upper stage is aimed at; the
  // payload's states must be turned by the very same axes, or the two
  // would not meet at the deployment.
  const own = plan.earthOrientationAtTZero;
  if (
    own !== undefined &&
    (["xAxis", "yAxis", "zAxis"] as const).some((axis) =>
      own[axis].some(
        (component, index) =>
          component !== tracked.orientationAtTZero[axis][index],
      ),
    )
  ) {
    throw new PublishingError(
      `the Tracked positions of "${vehicleId}" are turned by other axes than the record's own Earth orientation at T-zero (earthOrientationAtTZero), so its states and the state the record aims at would not meet`,
    );
  }
  const payloads = plan.vehicles.filter(({ kind }) => kind === "payload");
  const [only] = payloads;
  if (only?.id !== vehicleId || payloads.length > 1) {
    throw new PublishingError(
      `Tracked positions are given for "${vehicleId}", but only a mission's single payload, its single primary spacecraft, is followed (${plan.title} has ${payloads.length === 0 ? "none" : payloads.map(({ id }) => `"${id}"`).join(", ")})`,
    );
  }
  const deployment = plan.events.find(
    ({ name, vehicleIds }) =>
      name === "deployment" && vehicleIds.includes(vehicleId),
  );
  const first = tracked.states[0];
  if (
    deployment !== undefined &&
    first !== undefined &&
    wholeMilliseconds((first.instantMs - plan.tZeroMs) / 1000) <
      wholeMilliseconds(deployment.missionClockSeconds)
  ) {
    throw new PublishingError(
      `the Tracked positions of "${vehicleId}" start at ${new Date(first.instantMs).toISOString()}, before its deployment at ${String(deployment.missionClockSeconds)} s`,
    );
  }
  if (
    deployment !== undefined &&
    first !== undefined &&
    wholeMilliseconds((first.instantMs - plan.tZeroMs) / 1000) -
      wholeMilliseconds(deployment.missionClockSeconds) >
      MAX_FLIGHT_BACK_SECONDS * 1000
  ) {
    throw new PublishingError(
      `the Tracked positions of "${vehicleId}" start at ${new Date(first.instantMs).toISOString()}, more than ${String(MAX_FLIGHT_BACK_SECONDS)} s after its deployment at ${String(deployment.missionClockSeconds)} s: they may be flown back no further, and a payload Predicted from its deployment until its measured data starts is not built`,
    );
  }
}

/**
 * How far a followed payload's Tracked trajectory may start from the
 * vehicle that carried it, at the deployment: a payload leaves its carrier
 * where the carrier is, so a start much farther off says the file is wrong,
 * not the plan. Roman's, flown back to the deployment, is 89 km from the
 * second stage's Predicted end, the 8.5 s the stage runs ahead of it; 500
 * km leaves room for a carrier's timing off by tens of seconds, and refuses
 * positions of another spacecraft or a file read in kilometers as meters.
 */
const MOST_APART_AT_DEPLOYMENT_M = 500_000;

/**
 * Checks a Tracked trajectory as built: every point above the WGS 84
 * ellipsoid, and its position at the payload's deployment within
 * `MOST_APART_AT_DEPLOYMENT_M` of each carrying vehicle's there, where that
 * vehicle's published trajectory reaches the deployment. Throws a
 * `PublishingError` otherwise.
 */
function checkTrackedTrajectory(
  plan: MissionPlan,
  tracked: Trajectory,
  carriers: readonly Trajectory[],
): void {
  const { vehicleId } = tracked;
  for (const phase of tracked.phases) {
    for (const point of phase.points) {
      // Altitude is the same in either frame, which differ by a turn about
      // Earth's axis.
      const { altitudeM } = geodeticFromEarthFixed(point.positionM);
      if (!(altitudeM >= 0)) {
        throw new PublishingError(
          `the Tracked trajectory of "${vehicleId}" is ${String(Math.round(altitudeM))} m below the surface at ${String(point.missionClockSeconds)} s: its positions are not in meters from Earth's center, or not this vehicle's`,
        );
      }
    }
  }
  const deployment = plan.events.find(
    ({ name, vehicleIds }) =>
      name === "deployment" && vehicleIds.includes(vehicleId),
  );
  if (deployment === undefined) return;
  const payloadAt = sampleTrajectory(tracked, deployment.missionClockSeconds);
  for (const carrier of carriers) {
    if (!deployment.vehicleIds.includes(carrier.vehicleId)) continue;
    const carrierAt = sampleTrajectory(carrier, deployment.missionClockSeconds);
    if (payloadAt === undefined || carrierAt === undefined) continue;
    const apartM = distance(
      payloadAt.earthFixed.positionM,
      carrierAt.earthFixed.positionM,
    );
    if (apartM > MOST_APART_AT_DEPLOYMENT_M) {
      throw new PublishingError(
        `the Tracked trajectory of "${vehicleId}" is ${String(Math.round(apartM / 1000))} km from "${carrier.vehicleId}" at its deployment, more than ${String(MOST_APART_AT_DEPLOYMENT_M / 1000)} km: its positions are not this vehicle's, or not on this mission's clock`,
      );
    }
  }
}

/**
/**
 * The events a followed payload's trajectory carries: the carried events
 * that concern it from its deployment on. Before it the payload rides the
 * vehicle that carries it and has no position of its own, so an earlier
 * event, such as a launch abort system's jettison, is carried by that
 * vehicle's trajectory alone.
 */
function followedEvents(
  plan: MissionPlan,
  vehicleId: string,
): readonly MissionEvent[] {
  const events = carriedEventsOf(plan, vehicleId);
  const deployment = events.find(({ name }) => name === "deployment");
  return events
    .filter(
      ({ missionClockSeconds }) =>
        deployment === undefined ||
        missionClockSeconds >= deployment.missionClockSeconds,
    )
    .map(({ name, missionClockSeconds, vehicleIds }) => ({
      name,
      missionClockSeconds,
      vehicleIds,
    }));
}

/**
 * A followed payload's trajectory: Tracked from its positions
 * (`trackedTrajectory`), and, where its record gives a splashdown,
 * Predicted from its last measured state to the splashdown, its entry
 * flown with the vehicle profile's figures for the capsule
 * (`flyCapsuleEntry`). The Tracked part is checked first
 * (`checkTrackedTrajectory`), and the whole against what a followed
 * payload's trajectory must honor (`followedTrajectoryViolations`).
 * Throws a `PublishingError` for either, for a splashdown with no figures
 * to fly the entry with, and for an entry that cannot be solved.
 */
function followedTrajectory(
  plan: MissionPlan,
  profile: VehicleProfile | undefined,
  tracked: TrackedPositions,
  carriers: readonly Trajectory[],
): Trajectory {
  const { vehicleId } = tracked;
  const events = followedEvents(plan, vehicleId);
  const measured = trackedTrajectory(tracked, events);
  checkTrackedTrajectory(plan, measured, carriers);
  const splashdown = plan.vehicles.find(
    ({ id }) => id === vehicleId,
  )?.splashdown;
  const entry = (): Trajectory["phases"] => {
    if (splashdown === undefined) return [];
    const figures = profile?.capsuleEntry;
    if (figures === undefined) {
      throw new PublishingError(
        `the record gives "${vehicleId}" a splashdown, but no vehicle profile with a capsule's entry figures (capsuleEntry) was given to fly its entry with`,
      );
    }
    const time = (name: string): number =>
      events.find((event) => event.name === name)?.missionClockSeconds ??
      Number.NaN;
    const last = measured.phases.at(-1)?.points.at(-1);
    if (
      last === undefined ||
      !(last.missionClockSeconds < time(splashdown.entryEvent))
    ) {
      throw new PublishingError(
        `the Tracked positions of "${vehicleId}" do not end before its "${splashdown.entryEvent}", from which its entry is flown`,
      );
    }
    const { drafts } = flyCapsuleEntry(
      { missionClockSeconds: last.missionClockSeconds, inertial: last },
      {
        coastName: TRACKED_PHASE_NAME,
        entryEvent: splashdown.entryEvent,
        entrySeconds: time(splashdown.entryEvent),
        entryName: "entry",
        descentName: "descent",
        splashdownEvent: splashdown.event,
        splashdownSeconds: time(splashdown.event),
        site: splashdown.position,
        ...figures,
        label: PREDICTED,
        labelAfterEntry: { kind: "Predicted", approximate: true },
      },
      (failure) => {
        throw new PublishingError(
          `the entry of "${vehicleId}" to its splashdown cannot be flown from its last measured state: ${failure}`,
        );
      },
    );
    return phasesOf(
      drafts,
      new Map(
        events.map(({ name, missionClockSeconds }) => [
          name,
          missionClockSeconds,
        ]),
      ),
    );
  };
  const trajectory: Trajectory = {
    vehicleId,
    phases: [...measured.phases, ...entry()],
  };
  // The state the vehicle that carries the payload is aimed at at the
  // deployment, where the record gives one: the payload's own first
  // measured state, which its trajectory must start at.
  const aimedAt = plan.departureOrbit?.passesThrough;
  const deployment = events.find(({ name }) => name === "deployment");
  const start =
    aimedAt !== undefined &&
    deployment !== undefined &&
    wholeMilliseconds(aimedAt.missionClockSeconds) ===
      wholeMilliseconds(deployment.missionClockSeconds)
      ? {
          missionClockSeconds: aimedAt.missionClockSeconds,
          inertial: aimedAt.inertial,
        }
      : undefined;
  const violations = followedTrajectoryViolations(trajectory, {
    events,
    ...(start === undefined ? {} : { start }),
    ...(splashdown === undefined
      ? {}
      : {
          splashdown: {
            position: splashdown.position,
            missionClockSeconds:
              events.find(({ name }) => name === splashdown.event)
                ?.missionClockSeconds ?? Number.NaN,
          },
        }),
  });
  if (violations.length > 0) {
    throw new PublishingError(
      `the trajectory of "${vehicleId}", a followed payload, does not pass the acceptance bar: ${describe(violations)}`,
    );
  }
  return trajectory;
}

/**
 * Every event as the page lists it, in the record's order: a time only for
 * an event no trajectory carries, the operator's wording, and, for an event
 * a hand correction lists as not flown as planned, whether it did not
 * happen at all or happened otherwise.
 */
function displayedEvents(
  plan: MissionPlan,
  display: MissionDisplay,
): readonly DisplayedEvent[] {
  const flown = new Map<string, boolean>();
  for (const correction of plan.handCorrections) {
    for (const event of correction.eventsNotFlownAsPlanned) {
      flown.set(`${correction.vehicleId}\u0000${event.name}`, event.flown);
    }
  }
  return plan.events.map((event, index) => {
    const known = event.vehicleIds
      .map((id) => flown.get(`${id}\u0000${event.name}`))
      .find((value) => value !== undefined);
    const flownState: FlownState | undefined =
      known === undefined
        ? undefined
        : known
          ? "flown-differently"
          : "not-flown";
    const wording = display.wordings[index];
    return {
      name: event.name,
      vehicleIds: event.vehicleIds,
      ...(event.carried
        ? {}
        : { missionClockSeconds: event.missionClockSeconds }),
      ...(wording === undefined ? {} : { wording }),
      ...(flownState === undefined ? {} : { flownState }),
    };
  });
}

/** An outcome the record reports, with the instant it may be published from. */
interface RecordedOutcome {
  readonly outcome: VehicleOutcome;
  /**
   * The instant, in UTC milliseconds since the Unix epoch, from which the
   * outcome is reported to have happened: the end of its reported time's
   * span, or, with no reported time, the time the record places the
   * vehicle's end at. It is not published before.
   */
  readonly fromMs: number;
}

/**
 * The outcomes the record reports, one for each vehicle it says anything
 * of, in the order they happened (`fromMs`):
 *
 * - **Lost:** a hand correction whose record says its vehicle was lost
 *   (`vehicleLost.lost` true), as `vehicle-lost` by `hand-correction`, at
 *   the correction's end, where its corrected trajectory ends. The time is
 *   the record's `endTime`: a reported time where the record has one, and
 *   otherwise the time the record chose to end the trajectory at, such as
 *   Flight 15's booster's, the observed time of its splashdown. The
 *   status file cannot tell the two apart, and claims neither: the format
 *   makes every loss's time and place approximate.
 * - **Not as planned:** a hand correction whose vehicle was not lost, a
 *   changed plan (live-mode.md, "Holds, scrubs and failures"), as
 *   `vehicle-not-as-planned` by `hand-correction`. Where it ended is its
 *   corrected trajectory, approximate from its departure on. A correction
 *   gives its end as a mission-clock time with no precision, so the
 *   outcome carries no reported time.
 * - **As planned:** a vehicle the record says reached its planned end
 *   (`plannedEndReached`), as `vehicle-as-planned` by
 *   `hand-entered-report`, or by `launch-library-2` where the record says
 *   so (`reportedBy`), naming the planned end's event, with its reported
 *   time where the record gives one a source published.
 *
 * An outcome is published only once it is reported to have happened: from
 * the end of its reported time's span, so a catch reported at "21:20" is
 * published from 21:21:00; with no reported time, from the time the plan
 * or the correction places the vehicle's end at, the planned end's event
 * or the correction's end.
 */
function recordedOutcomes(
  plan: MissionPlan,
  display: MissionDisplay,
): readonly RecordedOutcome[] {
  const at = (missionClockSeconds: number): number =>
    plan.tZeroMs + wholeMilliseconds(missionClockSeconds);
  const corrected = plan.handCorrections.map((correction): RecordedOutcome => {
    const { vehicleId } = correction;
    const lost = display.correctedVehicleLost.get(vehicleId);
    if (lost === undefined) {
      throw new PublishingError(
        `the hand correction of "${vehicleId}" does not say whether the vehicle was lost; the display was not read from this plan's record`,
      );
    }
    const missionClockSeconds = correction.endMissionClockSeconds;
    return {
      outcome: lost
        ? {
            kind: "vehicle-lost",
            reportedBy: "hand-correction",
            vehicleId,
            missionClockSeconds,
          }
        : {
            kind: "vehicle-not-as-planned",
            reportedBy: "hand-correction",
            vehicleId,
          },
      fromMs: at(missionClockSeconds),
    };
  });
  const reached = [...display.plannedEndsReached].map(
    ([vehicleId, { event, reportedTime, reportedBy }]): RecordedOutcome => {
      const end = carriedEventsOf(plan, vehicleId).at(-1);
      if (end?.name !== event) {
        throw new PublishingError(
          `"${vehicleId}" is reported to reach its planned end, "${event}", but ${end === undefined ? "no event of it is carried by a trajectory" : `its last event a trajectory carries is "${end.name}"`}`,
        );
      }
      return {
        outcome: {
          kind: "vehicle-as-planned",
          reportedBy,
          vehicleId,
          event,
          ...(reportedTime === undefined ? {} : { reportedTime }),
        },
        fromMs:
          reportedTime === undefined
            ? at(end.missionClockSeconds)
            : reportedTimeEndMs(reportedTime),
      };
    },
  );
  return [...corrected, ...reached].toSorted((a, b) => a.fromMs - b.fromMs);
}

/**
 * Checks that each outcome to be published agrees with the trajectory
 * published beside it, as the page relies on: a lost vehicle's trajectory
 * ends by the loss; a vehicle not as planned has its corrected
 * trajectory; and a vehicle as planned has a trajectory that ends at its
 * planned end's time, which its reported time's span does not end before.
 * A report that the vehicle got there sooner cannot be published beside a
 * trajectory that carries it there at its planned time: the page would
 * show it still flying after it was reported down. Throws a
 * `PublishingError` otherwise.
 */
function checkAgainstTrajectories(
  plan: MissionPlan,
  outcomes: readonly VehicleOutcome[],
  trajectories: MissionTrajectories,
): void {
  for (const outcome of outcomes) {
    const trajectory = trajectories.trajectories.find(
      ({ vehicleId }) => vehicleId === outcome.vehicleId,
    );
    const end =
      trajectory === undefined
        ? undefined
        : trajectorySpan(trajectory).endMissionClockSeconds;
    const runsTo =
      end === undefined ? "does not exist" : `runs to ${String(end)} s`;
    switch (outcome.kind) {
      case "vehicle-lost":
        // The page shows a loss only where the trajectory ends by then.
        if (
          end === undefined ||
          wholeMilliseconds(end) >
            wholeMilliseconds(outcome.missionClockSeconds)
        ) {
          throw new PublishingError(
            `"${outcome.vehicleId}" is reported lost at ${String(outcome.missionClockSeconds)} s, but its published trajectory ${end === undefined ? "does not exist" : `runs on to ${String(end)} s`}`,
          );
        }
        break;
      case "vehicle-not-as-planned":
        if (end === undefined) {
          throw new PublishingError(
            `"${outcome.vehicleId}" is reported to end not as planned, but its corrected trajectory does not exist`,
          );
        }
        break;
      case "vehicle-as-planned": {
        const planned = carriedEventsOf(plan, outcome.vehicleId).at(-1);
        if (
          planned === undefined ||
          end === undefined ||
          wholeMilliseconds(end) !==
            wholeMilliseconds(planned.missionClockSeconds)
        ) {
          throw new PublishingError(
            `"${outcome.vehicleId}" is reported to reach its planned end, "${outcome.event}", but its published trajectory ${runsTo}${planned === undefined ? "" : `, not to ${String(planned.missionClockSeconds)} s`}`,
          );
        }
        const { reportedTime } = outcome;
        const plannedMs =
          plan.tZeroMs + wholeMilliseconds(planned.missionClockSeconds);
        if (
          reportedTime !== undefined &&
          reportedTimeEndMs(reportedTime) <= plannedMs
        ) {
          throw new PublishingError(
            `"${outcome.vehicleId}" is reported to reach "${outcome.event}" by ${new Date(reportedTimeEndMs(reportedTime)).toISOString()}, before its planned time, ${new Date(plannedMs).toISOString()}, at which its trajectory still carries it there`,
          );
        }
        break;
      }
    }
  }
}

/**
 * Publishes one mission: builds each vehicle's best trajectory and writes
 * the trajectory file, the mission file and the status file, each read
 * back by its own reader. The same inputs give the same files, byte for
 * byte; a T-zero moved changes only the status file's `tZero` (and the
 * lifecycle state, where the instant of publishing falls between the two).
 *
 * - **Trajectories:** see `bestTrajectory`, for each vehicle with a planned
 *   end point, and the followed payload's Tracked trajectory where its
 *   positions are given (`trackedPositions`, checked by `checkTracked`), in
 *   the record's order of vehicles. A vehicle with none has no trajectory:
 *   a payload batch, a payload with no Tracked positions, which is not
 *   followed yet, and a booster, upper stage or ship the record gives no
 *   end, such as a generated record's for a rocket with no profile yet,
 *   which is listed in `withoutTrajectory`. A plan in which no vehicle has
 *   one is published with its events alone, and needs no profile.
 * - **Mission file:** every vehicle, a payload as followed exactly where
 *   its Tracked positions are given; every
 *   event, carried by a trajectory or not, with the operator's wording and
 *   its flown state; `launchDirectionKnownOnlyAs`, only where the record
 *   gives its heading as an estimate whose range is exactly one quadrant
 *   of the compass (`LaunchDirection.estimateRange`), as NROL-97's does;
 *   `launchDirectionEstimatedAs`, only where that range is exactly one half
 *   of the compass, as an Upcoming mission's drawn only as far as staging
 *   is; `drawnOnlyToStaging`, only where some vehicle is drawn only to its
 *   separation (`drawn-to-separation`); `orbitTakenFrom`, only where the
 *   record's target orbit names the similar launch it was taken from
 *   (`targetOrbit.similarLaunch`); `orbitFromMeasurement`, only where
 *   the record's target orbit was corrected from the mission's own
 *   payloads' measured orbit (`targetOrbit.measuredOrbit`,
 *   `correctOrbitFromMeasurement`); `viewCenters`, only where the record
 *   names them and a payload is followed, whose path `sun-earth-l2` draws; `eventTimes`, `generatedFromHistory` and `reviewed` from the
 *   record's `generated` marker, `reviewed` false for any record that has
 *   one, and for a record written by hand, which has none, `published`,
 *   false and true; no stream, which no record holds yet;
 *   and no note that the operator still runs the mission, which is the
 *   settings file's to give once it exists.
 * - **Status file:** the lifecycle state at the instant of publishing
 *   (`lifecycleStateAt`), with the settings file's override where one is
 *   given (`lifecycleOverride`). Before T-zero, a mission record has no live
 *   timing source, so the file says `none` and carries no T-zero, which is
 *   never guessed. From T-zero, it carries the record's T-zero, the
 *   outcomes the record reports that have happened by the instant of
 *   publishing (`recordedOutcomes`), and no hold, scrub or timing source,
 *   since none of them is watched. No source has answered: the record was
 *   written by hand or generated from files fetched before, and nothing
 *   is polled for it.
 *
 * Throws only a `PublishingError`, and the same inputs always throw the
 * same one. Without a `cause`, the mission cannot be published truthfully:
 * a vehicle of a kind the files cannot carry yet, a payload with a planned
 * end point, no deployment or one it shares with another payload or a
 * batch, a profile other than the one the record names, a trajectory the
 * acceptance bar refuses,
 * flown facts before T-zero, a settings file's end before T-zero, Tracked
 * positions that `checkTracked` refuses, an outcome its trajectory does not agree with
 * (`checkAgainstTrajectories`), a vehicle with a planned end point and no
 * profile given to build it with, or no revisions given. With a
 * `MalformedTrajectoriesError` as its `cause`, the builder or a writer
 * refused the data, at the path the message names: bad data, like the
 * first kind. With a `RangeError` as its `cause`, the inputs do not belong
 * together, such as a display read from another record than the plan: the
 * caller's mistake, not the data's. Anything else that escapes is wrapped
 * as its `cause` too.
 */
export function publishMission(
  input: MissionToPublish,
  facts: PublishingFacts,
): PublishedMission {
  try {
    return publish(input, facts);
  } catch (error) {
    if (error instanceof PublishingError) throw error;
    throw new PublishingError(
      error instanceof Error ? error.message : String(error),
      { cause: error },
    );
  }
}

function publish(
  {
    missionId,
    plan,
    display,
    profile,
    lifecycleOverride,
    trackedPositions,
    bodyPositions,
    launchLibrary2Launch,
  }: MissionToPublish,
  { publishedAtMs, revisions }: PublishingFacts,
): PublishedMission {
  readMissionId(missionId, "missionId");
  // Also for a caller the types do not reach, such as plain JavaScript.
  if ((revisions as Revisions | undefined) === undefined) {
    throw new PublishingError(
      `no revisions were given to publish ${plan.title} under; a publisher must say which, as FIRST_REVISIONS for one that keeps no history`,
    );
  }

  if (
    lifecycleOverride?.kind === "end" &&
    lifecycleOverride.endsAtMs < plan.tZeroMs
  ) {
    throw new PublishingError(
      `the settings file ends ${plan.title} at ${new Date(lifecycleOverride.endsAtMs).toISOString()}, before its T-zero, ${new Date(plan.tZeroMs).toISOString()}; a mission is ended from a moment at or after its liftoff`,
    );
  }

  if (trackedPositions !== undefined) {
    checkTracked(plan, missionId, trackedPositions, publishedAtMs);
  }
  if (bodyPositions !== undefined) {
    checkBody(plan, missionId, bodyPositions, trackedPositions);
  }
  const vehicles = plan.vehicles.map((vehicle) =>
    missionVehicle(plan, vehicle, display, trackedPositions),
  );
  const toBuild = plan.vehicles.filter(
    ({ plannedEnd }) => plannedEnd !== undefined,
  );
  const [first] = toBuild;
  if (first !== undefined && profile === undefined) {
    throw new PublishingError(
      `"${first.id}" has a planned end point, and so a trajectory to build, but no vehicle profile was given to build it with`,
    );
  }
  if (
    profile !== undefined &&
    plan.vehicleProfileId !== undefined &&
    profile.id !== plan.vehicleProfileId
  ) {
    throw new PublishingError(
      `the record of ${plan.title} names vehicle profile "${plan.vehicleProfileId}" in rocket.vehicleProfileId, but it was given "${profile.id}"`,
    );
  }
  // A record's hand facts win over Launch Library 2's report.
  const notSuccessful =
    launchLibrary2Launch === undefined
      ? []
      : reportedNotSuccessful(
          plan,
          launchLibrary2Launch,
          new Set([
            ...plan.handCorrections.map(({ vehicleId }) => vehicleId),
            ...display.plannedEndsReached.keys(),
          ]),
        );
  const reportedShort = new Set(
    notSuccessful.map(({ vehicleId }) => vehicleId),
  );
  const built =
    profile === undefined
      ? []
      : toBuild.map((vehicle) =>
          bestTrajectory(plan, profile, vehicle, reportedShort.has(vehicle.id)),
        );
  checkUnfinished(plan, built);
  const returning = plan.vehicles.find(
    ({ id, splashdown }) =>
      splashdown !== undefined && id !== trackedPositions?.vehicleId,
  );
  if (returning !== undefined) {
    throw new PublishingError(
      `the record gives "${returning.id}" a splashdown, but no Tracked positions of it were given: its entry is flown from its last measured state`,
    );
  }
  // In the record's order of vehicles, the followed payload's among them,
  // from its deployment, where its measurements start after it.
  const tracked =
    trackedPositions === undefined
      ? undefined
      : followedTrajectory(
          plan,
          profile,
          trackedPositions,
          built.map(({ trajectory }) => trajectory),
        );
  // A stated arrival must fall within the followed payload's path, which
  // the share of its trip made is measured along.
  if (tracked !== undefined) {
    const arrival = display.arrivals.get(tracked.vehicleId);
    const span = trajectorySpan(tracked);
    const atSeconds =
      arrival === undefined
        ? undefined
        : (arrival.instantMs - plan.tZeroMs) / 1000;
    if (
      atSeconds !== undefined &&
      (atSeconds < span.startMissionClockSeconds ||
        atSeconds > span.endMissionClockSeconds)
    ) {
      throw new PublishingError(
        `the arrival of "${tracked.vehicleId}" falls outside its trajectory, which runs from ${String(span.startMissionClockSeconds)} s to ${String(span.endMissionClockSeconds)} s on the mission clock`,
      );
    }
  }
  const trajectories: MissionTrajectories = {
    events: carriedEvents(plan),
    trajectories: plan.vehicles.flatMap(({ id }) => [
      ...built
        .filter(({ trajectory }) => trajectory.vehicleId === id)
        .map(({ trajectory }) => trajectory),
      ...(tracked?.vehicleId === id ? [tracked] : []),
    ]),
    ...(bodyPositions === undefined
      ? {}
      : {
          bodies: {
            inertialAxesInIcrf: inertialAxesInIcrf(
              bodyPositions.orientationAtTZero,
            ),
            paths: [bodyPathOf(bodyPositions)],
          },
        }),
  };
  const trajectoryText = serializeTrajectoryFile(trajectories);
  const trajectoryPath = trajectoryFilePath(
    missionId,
    revisions.trajectoryFile,
    trajectoryText,
  );

  const lifecycleState = lifecycleStateAt(
    plan,
    publishedAtMs,
    lifecycleOverride,
  );
  const wholeQuadrant = plan.launchDirection?.estimateRange?.wholeQuadrant;
  const wholeHalf = plan.launchDirection?.estimateRange?.wholeHalf;
  const drawnOnlyToStaging = built.some(
    ({ unfinished }) => unfinished?.why === "drawn-to-separation",
  );
  const mission: MissionDescription = {
    missionId,
    revision: revisions.missionFile,
    name: plan.title,
    launchSite: { name: plan.launchSite.name },
    ...(wholeQuadrant === undefined
      ? {}
      : { launchDirectionKnownOnlyAs: wholeQuadrant }),
    ...(wholeHalf === undefined
      ? {}
      : { launchDirectionEstimatedAs: wholeHalf }),
    ...(drawnOnlyToStaging ? { drawnOnlyToStaging: true as const } : {}),
    ...(notSuccessful.length === 0
      ? {}
      : { reportedNotSuccessful: notSuccessful }),
    ...(display.orbitTakenFrom === undefined
      ? {}
      : { orbitTakenFrom: display.orbitTakenFrom }),
    ...(display.orbitFromMeasurement === undefined
      ? {}
      : { orbitFromMeasurement: display.orbitFromMeasurement }),
    // The L2 center draws the paths of the mission's followed payloads
    // about it, so it is offered only where one is followed: a mission
    // published without its Tracked positions offers none. The Moon's is
    // offered only where the Moon is placed, by its positions.
    ...offeredViewCenters(
      display.viewCenters,
      tracked !== undefined,
      bodyPositions?.bodyId === "moon",
    ),
    vehicles,
    eventTimes: display.eventTimes,
    events: displayedEvents(plan, display),
    generatedFromHistory: display.generatedFromHistory,
    reviewed: display.reviewed,
    statusFile: statusFilePath(missionId),
  };

  // Every outcome the record holds is checked, due or not, so that the
  // same data is refused at every instant of publishing rather than from
  // the moment an outcome falls due; only then are those not yet due left
  // out.
  const recorded = recordedOutcomes(plan, display);
  checkAgainstTrajectories(
    plan,
    recorded.map(({ outcome }) => outcome),
    trajectories,
  );
  if (lifecycleState === "Upcoming" && recorded.length > 0) {
    throw new PublishingError(
      `${plan.title} holds facts known as flown, but its T-zero, ${new Date(plan.tZeroMs).toISOString()}, is after the instant of publishing, ${new Date(publishedAtMs).toISOString()}`,
    );
  }
  const outcomes: readonly VehicleOutcome[] = recorded
    .filter(({ fromMs }) => fromMs <= publishedAtMs)
    .map(({ outcome }) => outcome);
  const status: MissionStatus = {
    lifecycleState,
    missionFileRevision: revisions.missionFile,
    ...(lifecycleState === "Upcoming"
      ? { timingSource: "none" }
      : { tZeroMs: plan.tZeroMs, tZeroPrecision: plan.tZeroPrecision }),
    outcomes,
    trajectoryFile: {
      path: trajectoryPath,
      revision: revisions.trajectoryFile,
      upgraded: revisions.upgraded,
    },
    sourcesLastAnsweredMs: {},
  };

  return {
    missionId,
    mission,
    status,
    trajectories,
    liveWindowEndMissionClockSeconds: liveWindowEndMissionClockSeconds(plan),
    rocket: plan.rocket,
    files: [
      { path: trajectoryPath, text: trajectoryText },
      { path: missionFilePath(missionId), text: serializeMissionFile(mission) },
      { path: mission.statusFile, text: serializeStatusFile(status) },
    ],
    unfinished: built.flatMap(({ unfinished }) =>
      unfinished === undefined
        ? []
        : [
            {
              vehicleId: unfinished.vehicleId,
              endsAtEvent: unfinished.endsAtEvent,
              why: unfinished.why,
              notYetWritten: unfinished.notYetWritten,
            },
          ],
    ),
    withoutTrajectory: plan.vehicles
      .filter(
        ({ kind, plannedEnd }) =>
          ROCKET_VEHICLE_KINDS.has(kind) && plannedEnd === undefined,
      )
      .map(({ id }) => id),
  };
}
