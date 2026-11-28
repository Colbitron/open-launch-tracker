// "For a past mission, use its own payloads' measured orbit where one
// exists" and "After launch, correct the carrying stage's Predicted orbit
// from the payloads' measured orbit when it arrives" ("Launch direction and
// target orbit", docs/spec/flight-model.md), for a flown mission whose
// record has a second stage flying to its target orbit: the target orbit is
// replaced by the median orbit of the mission's own payloads' first official
// element sets, and the mission is built to it, still Predicted. Pure.

import type { MeasuredOrbit } from "../plan/measured-orbit";
import type { MissionPlan } from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import type { EventCatalog } from "../plan/event-catalog";
import type { SiteCatalog } from "../plan/sites";
import type { VehicleProfile } from "../plan/vehicle-profile";
import type { MissionDisplay } from "../publishing/mission-display";
import { readMissionDisplay } from "../publishing/mission-display";
import {
  FIRST_REVISIONS,
  publishMission,
  vehicleProfileFor,
} from "../publishing/publish-mission";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type { GenerationReport } from "./reports";
import { report } from "./reports";

const DAY_MS = 86_400_000;
const DEG_PER_RAD = 180 / Math.PI;

/**
 * The latest a measured orbit's epoch may lie after the mission's T-zero
 * for it to be taken as the orbit the second stage left its payloads on:
 * 7 days. Official element sets appear 10 to 65 hours after liftoff
 * (docs/spec/data-sources.md, "CelesTrak"); the first sets fetched on
 * 2026-11-18 and 19 had median epochs 2.12 to 5.44 days after T-zero.
 * Three Starlink Group 15 launches' sets, at 2.69 to 3.25 days, lay within
 * 10 km of one another, about 257 to 266 km, rising a little with age
 * (whether by raising or by scatter is not known); Starlink Group 10-42's,
 * the oldest at 5.44 days, lay at 279.2 by 280.7 km, the 279 km its record
 * takes from another source, so they had not moved from it, if that
 * figure is the insertion altitude (the source does not say). The bound
 * leaves about a day and a half over the oldest seen; within it the orbit
 * is taken as where the stage left them. Later than that, Starlink
 * satellites, the payloads this was built for, may have begun raising
 * their orbits, and their median no longer says where the stage left them,
 * so the correction is refused rather than guessed. An epoch before
 * T-zero is refused too.
 */
export const MEASURED_ORBIT_MAX_EPOCH_AGE_MS = 7 * DAY_MS;

/** CelesTrak's first GP data for a launch's designator, where the sets came from. */
export function celestrakFirstSetsAddress(designator: string): string {
  return `https://celestrak.org/NORAD/elements/gp-first.php?INTDES=${encodeURIComponent(designator)}&FORMAT=CSV`;
}

/** The credit CelesTrak's orbit data is published with. */
export const CELESTRAK_CREDIT =
  "Orbit data from the US Space Force via CelesTrak (celestrak.org).";

/** A mission record, as written by hand or generated, with its plan. */
export interface MissionToCorrectOrbit {
  readonly record: unknown;
  /** `readMissionPlan` of the record. */
  readonly plan: MissionPlan;
}

/** What the correction is given: the mission's own payloads' measured orbit, and the present. */
export interface OrbitCorrectionFacts {
  /**
   * `measuredOrbitFromElementSets` over the mission's own payloads' first
   * official element sets, never their latest.
   */
  readonly measured: MeasuredOrbit;
  /**
   * The launch designator the sets were asked by, which they must be of:
   * the record's own, or the one its launch was matched to.
   */
  readonly launchDesignator: string;
  /** The instant of publishing; the correction is made after liftoff only. */
  readonly publishedAtMs: number;
}

/** What the correction needs of the data folder, read. */
export interface OrbitCorrectionReferences {
  readonly eventCatalog: EventCatalog;
  readonly sites: SiteCatalog;
  /** `readVehicleProfile` of each vehicle profile, to build the corrected mission with. */
  readonly profiles: readonly VehicleProfile[];
}

/**
 * The record with its second stage's target orbit corrected, read and
 * built, or the reason it is not, in a note. A record not corrected is the
 * caller's to keep as it was.
 */
export type MissionWithCorrectedOrbit =
  | {
      readonly corrected: true;
      readonly record: unknown;
      readonly plan: MissionPlan;
      readonly display: MissionDisplay;
      readonly report: GenerationReport;
    }
  | { readonly corrected: false; readonly report: GenerationReport };

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A UTC instant written as a record's `tZero.utc` is, to the second where it is whole. */
function utcText(ms: number): string {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

/** Radians as degrees, rounded to a hundredth. */
function hundredthsOfDegrees(radians: number): number {
  return Math.round(radians * DEG_PER_RAD * 100) / 100;
}

/**
 * Replaces a flown mission's second stage's target orbit with its own
 * payloads' measured orbit, as `measuredOrbitFromElementSets` gives it
 * over their first official element sets: the median two-body perigee and
 * apogee altitudes, rounded to the meter, and the median inclination,
 * rounded to 0.01°, as rule 1 lays a similar launch's in. Everything else
 * is kept: the launch direction, the vehicles' planned ends, the events.
 * The trajectories stay Predicted, built from the plan by the vehicle
 * profile; the measurement is of the payloads, not of the stage
 * (docs/spec/product.md).
 *
 * The record's `targetOrbit` gets the measured figures, their source, the
 * CelesTrak address the sets came from, with its credit, epoch and count
 * (`measuredOrbit`), and the orbit it replaces whole (`correctedFrom`), so
 * that a similar launch's `similarLaunch` is kept there and no longer read
 * as where the orbit was taken from. The mission file then says the orbit
 * is from the payloads' measured orbit (`orbitFromMeasurement`).
 *
 * It refuses, in a note, and the caller keeps the record as it was: a
 * mission before its T-zero; sets of another launch than the one given; an
 * epoch before T-zero or more than `MEASURED_ORBIT_MAX_EPOCH_AGE_MS` after
 * it; a record with no target orbit, no launch direction, a departure
 * orbit (its target orbit is then a parking orbit, not where the payloads
 * were left), no second stage that flies to the target orbit, or one
 * corrected already; and a corrected record the readers refuse or the
 * library cannot publish, so that a correction that does not build is
 * reported and nothing is lost. What the readers or the library refuse
 * comes back as a report; any other error is rethrown.
 */
export function correctOrbitFromMeasurement(
  { record, plan }: MissionToCorrectOrbit,
  { measured, launchDesignator, publishedAtMs }: OrbitCorrectionFacts,
  references: OrbitCorrectionReferences,
): MissionWithCorrectedOrbit {
  const notCorrected = (why: string): MissionWithCorrectedOrbit => ({
    corrected: false,
    report: report(
      "orbit-not-corrected",
      `The second stage's target orbit is not corrected from the payloads' measured orbit (${launchDesignator}): ${why}.`,
    ),
  });
  if (publishedAtMs < plan.tZeroMs) {
    return notCorrected("the mission has not lifted off");
  }
  if (measured.launchDesignator !== launchDesignator) {
    return notCorrected(
      `the measured orbit is of launch ${measured.launchDesignator}, not of ${launchDesignator}`,
    );
  }
  const ageMs = measured.epochMs - plan.tZeroMs;
  if (!(ageMs >= 0) || !(ageMs <= MEASURED_ORBIT_MAX_EPOCH_AGE_MS)) {
    return notCorrected(
      `the sets' median epoch, ${utcText(measured.epochMs)}, is ${String(Math.round((ageMs / DAY_MS) * 100) / 100)} days after T-zero, outside 0 to ${String(MEASURED_ORBIT_MAX_EPOCH_AGE_MS / DAY_MS)} days (MEASURED_ORBIT_MAX_EPOCH_AGE_MS), so it may not be where the stage left them`,
    );
  }
  if (plan.targetOrbit === undefined || plan.launchDirection === undefined) {
    return notCorrected("the record gives no target orbit or launch direction");
  }
  if (plan.departureOrbit !== undefined) {
    return notCorrected(
      "the record gives a departure orbit, so its target orbit is a parking orbit the stage leaves, not where its payloads were left",
    );
  }
  const upperStage = plan.vehicles.find(
    ({ kind, plannedEnd }) =>
      kind === "upper-stage" && plannedEnd?.kind === "orbit",
  );
  if (upperStage === undefined) {
    return notCorrected("no second stage flies to the target orbit");
  }
  const json = JSON.parse(JSON.stringify(record)) as unknown;
  if (!isObject(json) || !isObject(json.targetOrbit)) {
    return notCorrected("the record's target orbit is not an object");
  }
  if (json.targetOrbit.measuredOrbit !== undefined) {
    return notCorrected("the record's target orbit is corrected already");
  }

  const { orbit, epochMs, elementSetCount } = measured;
  const address = celestrakFirstSetsAddress(launchDesignator);
  const epochUtc = utcText(epochMs);
  const corrected: Json = {
    perigeeAltitudeM: Math.round(orbit.perigeeAltitudeM),
    apogeeAltitudeM: Math.round(orbit.apogeeAltitudeM),
    inclinationDeg: hundredthsOfDegrees(orbit.inclinationRad),
    orbitKind: "insertion",
    given:
      "Corrected by the flight model's correctOrbitFromMeasurement, by Convex's publisher, after liftoff; not reviewed. 'Launch direction and target orbit' in docs/spec/flight-model.md: 'For a past mission, use its own payloads' measured orbit where one exists.' Still Predicted: the measurement is of the payloads (docs/spec/product.md).",
    source: address,
    credit: CELESTRAK_CREDIT,
    derivation: `The median over ${String(elementSetCount)} of the mission's own payloads' first official element sets, at the median epoch ${epochUtc}, of the two-body perigee and apogee altitudes, a = (GM / n²)^(1/3) with WGS 84's GM and a(1 ∓ e) less WGS 84's equatorial radius, and of the inclination (measuredOrbitFromElementSets), rounded to the meter and 0.01°. Taken as the orbit the second stage reached by its payloads' deployment; the launch direction is kept as the record gives it.`,
    measuredOrbit: {
      by: "celestrak",
      launchDesignator,
      source: address,
      credit: CELESTRAK_CREDIT,
      epochUtc,
      elementSetCount,
    },
    correctedFrom: json.targetOrbit,
  };
  json.targetOrbit = corrected;
  const sentence = `Its second stage's target orbit is corrected from its own payloads' measured orbit, ${launchDesignator}'s first element sets from CelesTrak, by the flight model's correctOrbitFromMeasurement (targetOrbit.measuredOrbit; the orbit it replaces is in targetOrbit.correctedFrom).`;
  json.about =
    typeof json.about === "string" && json.about !== ""
      ? `${json.about} ${sentence}`
      : sentence;

  let readPlan: MissionPlan;
  let display: MissionDisplay;
  try {
    readPlan = readMissionPlan(json, references);
    display = readMissionDisplay(json, readPlan);
  } catch (error) {
    if (!(error instanceof MalformedTrajectoriesError)) throw error;
    return notCorrected(
      `the corrected record is refused by the library's readers: ${error.message}`,
    );
  }
  try {
    publishMission(
      {
        missionId: display.missionId,
        plan: readPlan,
        display,
        profile: vehicleProfileFor(readPlan, references.profiles),
      },
      { publishedAtMs, revisions: FIRST_REVISIONS },
    );
  } catch (error) {
    return notCorrected(
      `the corrected mission could not be published: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const was = plan.targetOrbit;
  const km = (m: number) => String(Math.round(m / 100) / 10);
  return {
    corrected: true,
    record: json,
    plan: readPlan,
    display,
    report: report(
      "orbit-corrected-from-measurement",
      `Orbit from its satellites' measured orbit (CelesTrak): ${km(orbit.perigeeAltitudeM)} by ${km(orbit.apogeeAltitudeM)} km at ${String(hundredthsOfDegrees(orbit.inclinationRad))}°, the median of ${String(elementSetCount)} first element sets of ${launchDesignator} at ${epochUtc}, in place of ${km(was.perigeeAltitudeM)} by ${km(was.apogeeAltitudeM)} km at ${String(hundredthsOfDegrees(was.inclinationRad))}°.`,
      { vehicleIds: [upperStage.id] },
    ),
  };
}
