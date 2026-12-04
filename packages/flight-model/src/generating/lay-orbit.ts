// Rules 1 and 2 of "Launch direction and target orbit"
// (docs/spec/flight-model.md) for a generated record, in order: "Use the
// most recent similar mission that has measured orbit data: same pad and
// same mission family, such as the same Starlink group, launched no more
// than 90 days before it." and "Otherwise use the table of known orbits in
// the data folder." An Upcoming Falcon 9
// mission gets a launch direction, a target orbit and planned end points
// for its booster and second stage, with their sources, from the similar
// launch's measured orbit or from the table's row, and is built to them;
// a mission neither rule gives one is left as it is, for rule 3
// (`drawAscentToStaging`). Pure.

import type {
  DirectionFlown,
  DroneshipPositionRow,
  DroneshipPositionTable,
} from "../plan/droneship-positions";
import { typicalDroneshipPosition } from "../plan/droneship-positions";
import type { EventCatalog } from "../plan/event-catalog";
import type { KnownOrbitRow, KnownOrbitTable } from "../plan/known-orbits";
import { knownOrbitFor } from "../plan/known-orbits";
import { launchDirectionFromOrbit } from "../plan/launch-azimuths";
import type { PassAtLaunch } from "../plan/measured-orbit";
import { passAtLaunch } from "../plan/measured-orbit";
import type { LaunchDirection, MissionPlan } from "../plan/mission-plan";
import { carriedEventsOf } from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import type { Orbit } from "../geometry/orbit";
import type { SiteCatalog } from "../plan/sites";
import type { LaunchWithMeasuredOrbit } from "../plan/similar-launch";
import { similarLaunchFor } from "../plan/similar-launch";
import type { VehicleProfile } from "../plan/vehicle-profile";
import type { MissionDisplay } from "../publishing/mission-display";
import { readMissionDisplay } from "../publishing/mission-display";
import {
  FIRST_REVISIONS,
  publishMission,
  vehicleProfileFor,
} from "../publishing/publish-mission";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type { OverlaidMissionRecord } from "./apply-overlay";
import type { GeneratedMissionRecord } from "./assemble-mission-record";
import { spacexMissionDetailAddress } from "./assemble-mission-record";
import { starlinkGroupOfLink } from "./mission-name";
import { readPlannedReturns } from "./planned-return";
import type { GenerationReport } from "./reports";
import { report } from "./reports";

/** The rockets rules 1 and 2 are applied to: Falcon 9, the one rocket with Starlink rows. */
const ROCKETS: ReadonlySet<string> = new Set(["Falcon 9"]);

/**
 * The kind of orbit of the table of typical droneship positions
 * (data/droneship-positions.json, `kindOfOrbit`) that a Starlink group
 * flies from a pad, for a similar launch's droneship, by the rows'
 * `kindOfOrbitDescription`: from SLC-4E, "Starlink Groups 4, 6 and 7 from
 * Vandenberg (2022-23)" and "Starlink Groups 11, 15 and 17 from Vandenberg
 * (2025-26)"; from SLC-40, "Starlink satellites for the 53° shell (in part
 * Group 10)", as the table of known orbits takes it for Group 10, and "for
 * the 43° shell (Group 6)". The project's reading of the table, not a
 * finding. A group not here gets no droneship by rule 1.
 */
const STARLINK_DRONESHIP_KINDS: ReadonlyMap<
  string,
  ReadonlyMap<number, string>
> = new Map([
  [
    "slc-4e",
    new Map([
      [4, "starlink-groups-4-6-7"],
      [6, "starlink-groups-4-6-7"],
      [7, "starlink-groups-4-6-7"],
      [11, "starlink-groups-11-15-17"],
      [15, "starlink-groups-11-15-17"],
      [17, "starlink-groups-11-15-17"],
    ]),
  ],
  [
    "slc-40",
    new Map([
      [6, "starlink-43-degree-shell"],
      [10, "starlink-53-degree-shell"],
    ]),
  ],
]);

/** A generated record, as assembled or with its overlay laid over it. */
export interface MissionToLayOrbit {
  readonly record: GeneratedMissionRecord | OverlaidMissionRecord;
  /** `readMissionPlan` of the record. */
  readonly plan: MissionPlan;
}

/** What rule 1 is given: the earlier launches with measured orbit data. */
export interface LayOrbitFacts {
  /** Each with its measured orbit (`measuredOrbitFromElementSets`); `similarLaunchFor` chooses among them. */
  readonly launchesWithMeasuredOrbits: readonly LaunchWithMeasuredOrbit[];
}

/** What `layLaunchDirectionAndOrbit` needs of the data folder, read. */
export interface LayOrbitReferences {
  /** `readEventCatalog`. */
  readonly eventCatalog: EventCatalog;
  /** `readSites`. */
  readonly sites: SiteCatalog;
  /** `readDroneshipPositions`, for rule 1's droneship. */
  readonly droneshipPositions: DroneshipPositionTable;
  /** `readKnownOrbits`, rule 2's table. */
  readonly knownOrbits: KnownOrbitTable;
  /** `readVehicleProfile` of each vehicle profile, to build the mission with before it is laid in. */
  readonly profiles: readonly VehicleProfile[];
}

/** The similar launch a record's orbit was taken from, as the record names it. */
export interface SimilarLaunchNamed {
  readonly name: string;
  readonly spacexLink: string;
  /** The launch's designator, the part its payloads' international designators share, such as `2026-246`. */
  readonly launchDesignator: string;
  /** T-zero, written as a record's `tZero.utc` is. */
  readonly tZeroUtc: string;
}

/**
 * A record with its launch direction, target orbit and planned end points
 * laid in, by rule 1 (`similar-launch`) or rule 2 (`known-orbit`), or as it
 * was (`laid` false), or a refusal.
 */
export type MissionWithOrbit =
  | {
      readonly refused: false;
      /** Whether a rule was laid in; when false, the record is the one given. */
      readonly laid: boolean;
      /** The rule laid in, where one was. */
      readonly by?: "similar-launch" | "known-orbit";
      /** Rule 1's similar launch, for the page line, published by a separate change. */
      readonly similarLaunch?: SimilarLaunchNamed;
      readonly record: GeneratedMissionRecord | OverlaidMissionRecord;
      readonly plan: MissionPlan;
      readonly display?: MissionDisplay;
      readonly reports: readonly GenerationReport[];
    }
  | {
      readonly refused: true;
      readonly reports: readonly GenerationReport[];
    };

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The sentence `assembleMissionRecord` writes in `about` for a record with no trajectory, as `drawAscentToStaging` replaces it. */
const NO_TRAJECTORY_SENTENCE =
  "No vehicle has a planned end point yet, so no trajectory is built, and the record gives no launch direction or target orbit, which SpaceX's files do not give.";

const RULE_1 =
  "Rule 1 of 'Launch direction and target orbit' in docs/spec/flight-model.md: 'Use the most recent similar mission that has measured orbit data: same pad and same mission family, such as the same Starlink group.'";

const SIMILAR_LAUNCH =
  "A similar launch is one from the same pad with the same Starlink group number (for example Group 15 from SLC-4E), the newest such launch with orbit data, no older than 90 days, and only Starlink groups at first. The orbit is from each payload's first official element sets.";

const RULE_2 =
  "Rule 2 of 'Launch direction and target orbit' in docs/spec/flight-model.md: 'Otherwise use the table of known orbits in the data folder.'";

const DEG_PER_RAD = 180 / Math.PI;

/** Radians as degrees, rounded to a tenth. */
function tenthsOfDegrees(radians: number): number {
  return Math.round(radians * DEG_PER_RAD * 10) / 10;
}

/** Radians as degrees, rounded to a hundredth. */
function hundredthsOfDegrees(radians: number): number {
  return Math.round(radians * DEG_PER_RAD * 100) / 100;
}

/** Radians as degrees, rounded to a millionth, as the records give positions. */
function microdegrees(radians: number): number {
  return Math.round(radians * DEG_PER_RAD * 1e6) / 1e6;
}

/** A UTC instant written as a record's `tZero.utc` is, to the second where it is whole. */
function utcText(ms: number): string {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

/** CelesTrak's first GP data for a launch's designator, the address rule 1's sets came from. */
function celestrakAddress(designator: string): string {
  return `https://celestrak.org/NORAD/elements/gp-first.php?INTDES=${encodeURIComponent(designator)}&FORMAT=CSV`;
}

/** What either rule gives before it is written into the record. */
interface Plan {
  readonly by: "similar-launch" | "known-orbit";
  readonly direction: DirectionFlown;
  readonly orbit: Orbit;
  readonly droneshipRow: DroneshipPositionRow;
  readonly launchDirection: Json;
  readonly targetOrbit: Json;
  readonly droneshipReasoning: string;
  readonly similarLaunch?: SimilarLaunchNamed;
}

/** Why a rule found something and gives no plan, as a note. */
interface NotUsed {
  readonly notUsed: GenerationReport;
}

function words(pass: Exclude<PassAtLaunch, { kind: "known" }>): string {
  switch (pass.reason) {
    case "no-direct-ascent":
      return "its measured inclination cannot be reached by a direct ascent from the pad";
    case "epoch-out-of-range":
      return "its measured orbit's epoch is before its T-zero or more than 30 days after it";
    case "node-off-the-pad":
      return `its measured node at its T-zero lies ${String(tenthsOfDegrees(pass.offRad ?? Number.NaN))}° from the node of either pass over the pad, beyond the 10° tolerance (PASS_NODE_TOLERANCE_RAD)`;
  }
}

/** The droneship row of rule 1: the pad's, for the group's kind of orbit, in the direction flown or any. */
function starlinkDroneshipRow(
  table: DroneshipPositionTable,
  padId: string,
  group: number,
  direction: DirectionFlown,
): DroneshipPositionRow | undefined {
  const kind = STARLINK_DRONESHIP_KINDS.get(padId)?.get(group);
  if (kind === undefined) return undefined;
  const rows = [...table.values()].filter(
    (row) =>
      row.pad.id === padId &&
      row.kindOfOrbit === kind &&
      (row.directionFlown === direction || row.directionFlown === "any"),
  );
  return rows.length === 1 ? rows[0] : undefined;
}

/** Rule 1's plan for the mission, why its similar launch gives none, or none found. */
function similarLaunchPlan(
  plan: MissionPlan,
  link: string,
  facts: LayOrbitFacts,
  references: LayOrbitReferences,
): Plan | NotUsed | undefined {
  const similar = similarLaunchFor(
    {
      spacexLink: link,
      padSiteId: plan.launchSite.id,
      tZeroMs: plan.tZeroMs,
    },
    facts.launchesWithMeasuredOrbits,
  );
  if (similar === undefined) return undefined;
  const named: SimilarLaunchNamed = {
    name: similar.name,
    spacexLink: similar.spacexLink,
    launchDesignator: similar.measured.launchDesignator,
    tZeroUtc: utcText(similar.tZeroMs),
  };
  const notUsed = (why: string): NotUsed => ({
    notUsed: report(
      "similar-launch-not-used",
      `${named.name} (${named.spacexLink}, ${named.launchDesignator}, launched ${named.tZeroUtc}) is the similar launch, but ${why}, so rule 1 is not applied and rule 2 is tried.`,
    ),
  });
  if (similar.query !== "first") {
    return notUsed(
      "its element sets are each payload's latest, not its first, and rule 1 takes each payload's first official element sets",
    );
  }
  const pass = passAtLaunch(similar.measured, {
    pad: plan.launchSite,
    tZeroMs: similar.tZeroMs,
  });
  if (pass.kind === "unknown") return notUsed(words(pass));
  const { orbit, epochMs, elementSetCount, launchDesignator } =
    similar.measured;
  const group = starlinkGroupOfLink(link) ?? Number.NaN;
  const droneshipRow = starlinkDroneshipRow(
    references.droneshipPositions,
    plan.launchSite.id,
    group,
    pass.direction,
  );
  if (droneshipRow === undefined) {
    return notUsed(
      `the table of typical droneship positions has no one row for Starlink Group ${String(group)} from ${plan.launchSite.name} flown ${pass.direction}`,
    );
  }
  const celestrak = celestrakAddress(launchDesignator);
  const measuredSource = {
    source: celestrak,
    credit: "Orbit data from the US Space Force via CelesTrak (celestrak.org).",
    note: `The median over ${String(elementSetCount)} payload element sets of ${named.name}, ${launchDesignator}, at the median epoch ${utcText(epochMs)} (measuredOrbitFromElementSets).`,
  };
  const similarSource = {
    source: spacexMissionDetailAddress(similar.spacexLink),
    note: `${named.name}, the similar launch, from ${plan.launchSite.name}, launched ${named.tZeroUtc} (similarLaunchFor).`,
  };
  const age = Math.round((plan.tZeroMs - similar.tZeroMs) / 86_400_000);
  return {
    by: "similar-launch",
    direction: pass.direction,
    orbit,
    droneshipRow,
    similarLaunch: named,
    droneshipReasoning: `${plan.launchSite.name}, the kind of orbit the table gives Starlink Group ${String(group)} from it (STARLINK_DRONESHIP_KINDS in the flight model's lay-orbit.ts, the project's reading of the rows' kindOfOrbitDescription), and ${pass.direction}, the similar launch's direction, or a row for any direction.`,
    launchDirection: {
      derivation: `The direction ${named.name} flew, the similar launch ${String(age)} days earlier from the same pad: its measured node, carried back from its epoch to its T-zero by the first-order J2 regression, less the Greenwich mean sidereal angle at that T-zero, lies ${String(tenthsOfDegrees(pass.offRad))}° from the node of a direct ascent from ${plan.launchSite.name} heading ${pass.pass} into its measured inclination (passAtLaunch), so it flew ${pass.direction}. The heading is that of a direct ascent into the target orbit below, heading ${pass.pass}: sin Az = cos i / cos φ with the pad's geodetic latitude φ, and over the ground Earth's turning taken away from the orbital speed, as launchAzimuths gives it, rounded to 0.1°.`,
      sources: [measuredSource, similarSource],
    },
    targetOrbit: {
      orbitKind: "insertion",
      derivation: `The measured orbit of ${named.name}, the similar launch: the median over its ${String(elementSetCount)} payload element sets, from each payload's first official element sets, of the two-body perigee and apogee altitudes, a = (GM / n²)^(1/3) with WGS 84's GM and a(1 ∓ e) less WGS 84's equatorial radius (twoBodyApsisAltitudesM), and of the inclination, rounded to the meter and 0.01°. Taken as the orbit this mission's second stage reaches by its payload's deployment: a copied orbit is a prediction like any other.`,
      sources: [measuredSource, similarSource],
      similarLaunch: named,
    },
  };
}

/** Rule 2's plan for the mission, why the row gives none, or none found. */
function knownOrbitPlan(row: KnownOrbitRow): Plan | NotUsed {
  if (row.orbitKind !== "insertion" || row.droneshipRow === undefined) {
    return {
      notUsed: report(
        "known-orbit-not-used",
        row.droneshipRow === undefined
          ? `The table of known orbits has a row for the mission, "${row.id}", but its booster does not land on a droneship, the one booster end the Falcon 9 profile flies, so rule 2 is not applied.`
          : `The table of known orbits has a row for the mission, "${row.id}", but its orbit is one the payloads hold early in their operations (orbitKind "${row.orbitKind}"), which a second stage does not fly to, so rule 2 is not applied.`,
      ),
    };
  }
  const tableSource = {
    source: "data/known-orbits.json",
    rowId: row.id,
    note: "The row's own sources are in the table.",
  };
  return {
    by: "known-orbit",
    direction: row.directionFlown,
    orbit: row.targetOrbit,
    droneshipRow: row.droneshipRow,
    droneshipReasoning: `The droneship row the table of known orbits names for its row "${row.id}" (droneshipRowId).`,
    launchDirection: {
      derivation: `The direction the table of known orbits gives its row "${row.id}", ${row.directionFlown}, the row its pad, family and booster return default to (data/known-orbits.json, defaultReasoning). The heading is that of a direct ascent into the row's orbit from ${row.pad.name} in that direction, as knownOrbitLaunchDirection gives it: sin Az = cos i / cos φ with the pad's geodetic latitude φ, and over the ground Earth's turning taken away from the orbital speed, rounded to 0.1°.`,
      sources: [tableSource],
    },
    targetOrbit: {
      orbitKind: row.orbitKind,
      derivation: `The orbit the table of known orbits gives its row "${row.id}" (data/known-orbits.json, targetOrbit), typical of the family and measured for none of its missions.`,
      sources: [tableSource],
      knownOrbitRowId: row.id,
    },
  };
}

/**
 * Lays rules 1 and 2 into a generated record, in order, for an Upcoming
 * mission of a rocket they are written for (Falcon 9): a launch direction,
 * a target orbit, and planned end points for the booster, on a droneship of
 * the table of typical droneship positions, and the second stage, on the
 * target orbit, each at its last carried event, with their sources.
 *
 * Rule 1 is the similar launch `similarLaunchFor` chooses among
 * `launchesWithMeasuredOrbits`: the direction word it flew
 * (`passAtLaunch`, at its own T-zero), its measured orbit as the target,
 * and the droneship row for its group's kind of orbit from the pad in that
 * direction. The record names it, its name, SpaceX link, designator and
 * T-zero, in `targetOrbit.similarLaunch`, and the result in
 * `similarLaunch`. Rule 2 is the row `knownOrbitFor` gives the mission,
 * with the booster's planned return: its direction, its orbit and its
 * droneship row. Each heading is `launchDirectionFromOrbit`'s, rounded to
 * 0.1°; an inferred droneship is laid along the rounded heading over the
 * ground, as the record gives it.
 *
 * Each rule's record is read with the library's readers, and built and
 * published as the publisher would, at the first revisions before T-zero;
 * a rule whose record cannot be published is passed over with a note
 * (`orbit-not-laid-not-buildable`), so the next rule is tried. A record
 * neither rule gives a plan for is returned as it is, with notes where a
 * rule found something it could not use, so that rule 3,
 * `drawAscentToStaging`, run after it, may draw it; a record laid in by
 * either rule has a launch direction, a target orbit and planned end
 * points, so rule 3 leaves it. It leaves the record as it is, with a note,
 * where the record gives a launch direction, a target orbit or a planned
 * end point already, as an overlay's hand facts may
 * (`orbit-not-laid-plan-given`), and with no note for a rocket it is not
 * written for, or a mission whose booster's planned return is not a
 * droneship's, the one end the Falcon 9 profile flies. It refuses
 * (`orbit-refused-by-a-reader`) only where a reader refuses the laid
 * record. It never throws for anything in its inputs.
 */
export function layLaunchDirectionAndOrbit(
  { record: input, plan }: MissionToLayOrbit,
  facts: LayOrbitFacts,
  references: LayOrbitReferences,
): MissionWithOrbit {
  const unchanged = (
    reports: readonly GenerationReport[],
  ): MissionWithOrbit => ({
    refused: false,
    laid: false,
    record: input,
    plan,
    reports,
  });
  if (!ROCKETS.has(plan.rocket)) return unchanged([]);

  const given = [
    ...(plan.launchDirection === undefined ? [] : ["a launch direction"]),
    ...(plan.targetOrbit === undefined ? [] : ["a target orbit"]),
    ...plan.vehicles.flatMap(({ id, plannedEnd }) =>
      plannedEnd === undefined ? [] : [`a planned end point for "${id}"`],
    ),
  ];
  if (given.length > 0) {
    return unchanged([
      report(
        "orbit-not-laid-plan-given",
        `The record gives ${given.join(", ")}, as hand facts may, so rules 1 and 2, a similar launch's orbit and the table of known orbits, are not applied over them.`,
      ),
    ]);
  }

  const booster = plan.vehicles.find(({ kind }) => kind === "booster");
  const upperStage = plan.vehicles.find(({ kind }) => kind === "upper-stage");
  const boosterEvent =
    booster === undefined
      ? undefined
      : carriedEventsOf(plan, booster.id).at(-1);
  const upperStageEvent =
    upperStage === undefined
      ? undefined
      : carriedEventsOf(plan, upperStage.id).at(-1);
  const plannedReturn =
    booster === undefined
      ? undefined
      : readPlannedReturns(
          (input as Readonly<Record<string, unknown>>).vehicles,
          references.sites,
        ).plannedReturns.get(booster.id);
  if (
    booster === undefined ||
    upperStage === undefined ||
    boosterEvent === undefined ||
    upperStageEvent === undefined ||
    plannedReturn?.kind !== "droneship"
  ) {
    return unchanged([]);
  }

  const link = (input as Partial<GeneratedMissionRecord>).mission?.spacexLink;
  const reports: GenerationReport[] = [];
  const plans: (() => Plan | NotUsed | undefined)[] = [
    () =>
      link === undefined
        ? undefined
        : similarLaunchPlan(plan, link, facts, references),
    () => {
      const lookup = knownOrbitFor(references.knownOrbits, {
        link: link ?? "",
        launchSite: plan.launchSite,
        boosterReturn: plannedReturn.kind,
      });
      return lookup.kind === "row" ? knownOrbitPlan(lookup.row) : undefined;
    },
  ];

  for (const next of plans) {
    const found = next();
    if (found === undefined) continue;
    if ("notUsed" in found) {
      reports.push(found.notUsed);
      continue;
    }
    let launchDirection: LaunchDirection;
    try {
      launchDirection = launchDirectionFromOrbit(
        found.orbit,
        plan.launchSite.position.latitudeRad,
        found.direction,
      );
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      reports.push(
        report(
          found.by === "similar-launch"
            ? "similar-launch-not-used"
            : "known-orbit-not-used",
          `No heading ${found.direction} reaches the orbit from ${plan.launchSite.name}: ${error.message}.`,
        ),
      );
      continue;
    }
    const laid = layPlan(input, plan, found, launchDirection, {
      boosterId: booster.id,
      boosterEvent: boosterEvent.name,
      upperStageId: upperStage.id,
      upperStageEvent: upperStageEvent.name,
    });
    let readPlan: MissionPlan;
    let display: MissionDisplay;
    try {
      readPlan = readMissionPlan(laid, references);
      display = readMissionDisplay(laid, readPlan);
    } catch (error) {
      if (!(error instanceof MalformedTrajectoriesError)) throw error;
      return {
        refused: true,
        reports: [
          ...reports,
          report(
            "orbit-refused-by-a-reader",
            `the record with its launch direction, target orbit and planned end points laid in by ${found.by === "similar-launch" ? "rule 1" : "rule 2"} is refused by the library's readers: ${error.message}`,
          ),
        ],
      };
    }
    // Built as the publisher builds it, at the first revisions before
    // T-zero, where nothing depends on the instant: a rule whose record
    // cannot be published is passed over for the next.
    try {
      publishMission(
        {
          missionId: display.missionId,
          plan: readPlan,
          display,
          profile: vehicleProfileFor(readPlan, references.profiles),
        },
        { publishedAtMs: readPlan.tZeroMs - 1, revisions: FIRST_REVISIONS },
      );
    } catch (error) {
      reports.push(
        report(
          "orbit-not-laid-not-buildable",
          `The mission with ${found.by === "similar-launch" ? "rule 1's similar launch" : "rule 2's row of the table of known orbits"} laid in could not be published, so it is passed over: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
      continue;
    }
    const heading = String(
      tenthsOfDegrees(launchDirection.azimuthGroundRelativeRad),
    );
    const { perigeeAltitudeM, apogeeAltitudeM, inclinationRad } = found.orbit;
    const orbitWords = `${String(Math.round(perigeeAltitudeM / 1000))} by ${String(Math.round(apogeeAltitudeM / 1000))} km at ${String(hundredthsOfDegrees(inclinationRad))}°`;
    return {
      refused: false,
      laid: true,
      by: found.by,
      ...(found.similarLaunch === undefined
        ? {}
        : { similarLaunch: found.similarLaunch }),
      record: laid as GeneratedMissionRecord | OverlaidMissionRecord,
      plan: readPlan,
      display,
      reports: [
        ...reports,
        found.by === "similar-launch"
          ? report(
              "orbit-laid-from-similar-launch",
              `Orbit taken from ${found.similarLaunch?.name ?? ""}, launched ${found.similarLaunch?.tZeroUtc ?? ""}: ${orbitWords}, flown ${found.direction} on a heading of ${heading}° over the ground, the booster to the droneship row "${found.droneshipRow.id}".`,
              { vehicleIds: [booster.id, upperStage.id] },
            )
          : report(
              "orbit-laid-from-known-orbit",
              `Orbit taken from the table of known orbits, row "${String(found.targetOrbit.knownOrbitRowId)}": ${orbitWords}, flown ${found.direction} on a heading of ${heading}° over the ground, the booster to the droneship row "${found.droneshipRow.id}".`,
              { vehicleIds: [booster.id, upperStage.id] },
            ),
      ],
    };
  }
  return unchanged(reports);
}

/** The record with a rule's plan written in, through JSON as a file would be. */
function layPlan(
  input: GeneratedMissionRecord | OverlaidMissionRecord,
  plan: MissionPlan,
  found: Plan,
  launchDirection: LaunchDirection,
  ends: {
    readonly boosterId: string;
    readonly boosterEvent: string;
    readonly upperStageId: string;
    readonly upperStageEvent: string;
  },
): Json {
  const rule = found.by === "similar-launch" ? RULE_1 : RULE_2;
  const given = `Given by the flight model's layLaunchDirectionAndOrbit, not reviewed. ${rule}${found.by === "similar-launch" ? ` ${SIMILAR_LAUNCH}` : ""}`;
  const groundDeg = tenthsOfDegrees(launchDirection.azimuthGroundRelativeRad);
  const record = JSON.parse(JSON.stringify(input)) as Json;
  record.launchDirection = {
    direction: found.direction,
    azimuthGroundRelativeDeg: groundDeg,
    azimuthInertialDeg: tenthsOfDegrees(launchDirection.azimuthInertialRad),
    given,
    ...found.launchDirection,
  };
  record.targetOrbit = {
    perigeeAltitudeM: Math.round(found.orbit.perigeeAltitudeM),
    apogeeAltitudeM: Math.round(found.orbit.apogeeAltitudeM),
    inclinationDeg: hundredthsOfDegrees(found.orbit.inclinationRad),
    given,
    ...found.targetOrbit,
  };
  // An inferred row is laid along the heading over the ground the record
  // gives, rounded, so that the record agrees with itself.
  const droneship = typicalDroneshipPosition(found.droneshipRow, {
    launchSite: plan.launchSite,
    launchDirection: {
      ...launchDirection,
      azimuthGroundRelativeRad: groundDeg / DEG_PER_RAD,
    },
  });
  const { typicalPosition, uncertainty, basis } = droneship;
  const place =
    found.droneshipRow.place.kind === "published-center"
      ? "The row's published center, as the flight model's typicalDroneshipPosition gives it for a published row."
      : `The point ${String(found.droneshipRow.place.downrangeDistanceM / 1000)} km from ${plan.launchSite.name} along the mission's launch direction over the ground, ${String(groundDeg)}°, on the WGS 84 ellipsoid, as the flight model's typicalDroneshipPosition gives it for an inferred row.`;
  const endsById = new Map<string, Json>([
    [
      ends.boosterId,
      {
        kind: "droneship",
        event: ends.boosterEvent,
        typicalPosition: {
          approximate: true,
          latitudeDeg: microdegrees(typicalPosition.latitudeRad),
          longitudeDeg: microdegrees(typicalPosition.longitudeRad),
          height: {
            heightAboveEllipsoidM: typicalPosition.altitudeM,
            published: false,
            source: "data/droneship-positions.json",
            reasoning:
              "The table's one height, a placeholder (data/droneship-positions.json, height).",
          },
          source: "data/droneship-positions.json",
          rowId: found.droneshipRow.id,
          derivation: place,
          uncertainty,
          basis,
        },
        chosenRow: found.droneshipRow.id,
        rowReasoning: found.droneshipReasoning,
        reasoning: given,
      },
    ],
    [
      ends.upperStageId,
      {
        kind: "orbit",
        event: ends.upperStageEvent,
        reasoning: `The stage is not brought down or followed after its payload's deployment, so its trajectory ends at its last event, on the target orbit. ${given}`,
      },
    ],
  ]);
  if (Array.isArray(record.vehicles)) {
    record.vehicles = (record.vehicles as unknown[]).map((vehicle) => {
      if (!isObject(vehicle) || typeof vehicle.id !== "string") return vehicle;
      const end = endsById.get(vehicle.id);
      return end === undefined ? vehicle : { ...vehicle, plannedEndPoint: end };
    });
  }
  const sentence = `Its launch direction, target orbit and planned end points are laid in by the flight model's layLaunchDirectionAndOrbit (launchDirection, targetOrbit, vehicles[].plannedEndPoint), ${found.by === "similar-launch" ? `from ${found.similarLaunch?.name ?? ""}, launched ${found.similarLaunch?.tZeroUtc ?? ""}, by rule 1` : `from the table of known orbits, by rule 2`} of 'Launch direction and target orbit' (docs/spec/flight-model.md).`;
  const about = typeof record.about === "string" ? record.about : "";
  record.about = about.includes(NO_TRAJECTORY_SENTENCE)
    ? about.replace(NO_TRAJECTORY_SENTENCE, sentence)
    : `${about === "" ? "" : `${about} `}${sentence}`;
  return JSON.parse(JSON.stringify(record)) as Json;
}
