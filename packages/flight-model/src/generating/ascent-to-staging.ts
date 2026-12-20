// Rule 3 of "Launch direction and target orbit" (docs/spec/flight-model.md)
// for a generated record: "Otherwise show the ascent only as far as
// staging". A Falcon 9 or Starship mission whose record gives no orbit, which
// rules 1 and 2 (`layLaunchDirectionAndOrbit`, run before it) did not lay
// one into, gets an estimated launch direction (approximateLaunchDirection)
// and has its booster and its second stage or ship drawn only as far as
// staging (`drawn-to-separation`), its later events listed and not drawn.
// Pure.

import {
  FIRST_REVISIONS,
  publishMission,
  vehicleProfileFor,
} from "../publishing/publish-mission";
import type { EventCatalog } from "../plan/event-catalog";
import type { KnownOrbitTable } from "../plan/known-orbits";
import { knownOrbitFor } from "../plan/known-orbits";
import type { MissionPlan } from "../plan/mission-plan";
import { carriedEventsOf } from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import type { SiteCatalog } from "../plan/sites";
import type {
  ApproximateLaunchDirection,
  UsualLaunchDirectionTable,
} from "../plan/usual-launch-directions";
import {
  approximateLaunchDirection,
  ORBIT_TYPE_ALTITUDE_M,
} from "../plan/usual-launch-directions";
import type { VehicleProfile } from "../plan/vehicle-profile";
import type { MissionDisplay } from "../publishing/mission-display";
import { readMissionDisplay } from "../publishing/mission-display";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type { OverlaidMissionRecord } from "./apply-overlay";
import type { GeneratedMissionRecord } from "./assemble-mission-record";
import { launchLibrary2LaunchAddress } from "./launch-library-2-outcomes";
import { readPlannedReturns } from "./planned-return";
import type { GenerationReport } from "./reports";
import { report } from "./reports";

/** How a rocket is drawn only as far as staging. */
interface Staging {
  /** The separation its stages are drawn as far as. */
  readonly event: string;
  /** The kinds of vehicle drawn: the rocket's own stages. */
  readonly kinds: readonly [string, string];
  /** Those stages, named in the record's `about`. */
  readonly stages: string;
}

/**
 * The rockets rule 3 is applied to: Falcon 9, whose booster and second
 * stage part at stage separation, and Starship, whose booster and ship part
 * at hot staging.
 */
const STAGING: ReadonlyMap<string, Staging> = new Map([
  [
    "Falcon 9",
    {
      event: "stage-separation",
      kinds: ["booster", "upper-stage"],
      stages: "booster and second stage",
    },
  ],
  [
    "Starship",
    {
      event: "hot-staging",
      kinds: ["booster", "ship"],
      stages: "booster and ship",
    },
  ],
]);

/** A generated record, as assembled or with its overlay laid over it. */
export interface MissionToDrawToStaging {
  readonly record: GeneratedMissionRecord | OverlaidMissionRecord;
  /** `readMissionPlan` of the record. */
  readonly plan: MissionPlan;
}

/** What is known of the mission's launch from Launch Library 2, if it is matched. */
export interface AscentToStagingFacts {
  /** The id of the launch matched to the mission, which names its address as a source. */
  readonly launchId?: string;
  /** The launch's `mission.orbit.abbrev`, such as `LEO`, `SSO` or `PO`, where given. */
  readonly orbitType?: string;
}

/** What `drawAscentToStaging` needs of the data folder, read. */
export interface AscentToStagingReferences {
  /** `readEventCatalog`. */
  readonly eventCatalog: EventCatalog;
  /** `readSites`. */
  readonly sites: SiteCatalog;
  /** `readUsualLaunchDirections`. */
  readonly usualLaunchDirections: UsualLaunchDirectionTable;
  /**
   * `readKnownOrbits`, rule 2's table: a mission it has a row for reaches
   * rule 3 only where rule 2 passed over the row, which the planned ends'
   * reasoning then says.
   */
  readonly knownOrbits: KnownOrbitTable;
  /** `readVehicleProfile` of each vehicle profile, to build the ascent with before it is laid in. */
  readonly profiles: readonly VehicleProfile[];
}

/** A record with its ascent to staging laid in, or as it was, or a refusal. */
export type MissionDrawnToStaging =
  | {
      readonly refused: false;
      /** Whether the ascent was laid in; when false, the record is the one given. */
      readonly drawn: boolean;
      readonly record: Readonly<Record<string, unknown>>;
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

/** The sentence `assembleMissionRecord` writes in `about` for a record with no trajectory. */
const NO_TRAJECTORY_SENTENCE =
  "No vehicle has a planned end point yet, so no trajectory is built, and the record gives no launch direction or target orbit, which SpaceX's files do not give.";

const RULE =
  "Rule 3 of 'Launch direction and target orbit' in docs/spec/flight-model.md: 'Otherwise show the ascent only as far as staging.'";

const APPROXIMATE_HEADING =
  "An ascent drawn only to staging takes an approximate heading from Launch Library 2's orbit type when it names one, otherwise from the pad's usual direction, and the page marks it approximate: the project's choice.";

function degrees(radians: number): number {
  return Math.round((radians * 180 * 10) / Math.PI) / 10;
}

/** The launch direction as the record holds it, with its sources and how it was found. */
function launchDirectionJson(
  estimate: ApproximateLaunchDirection,
  facts: AscentToStagingFacts,
): Json {
  const { launchDirection, half, usual, from } = estimate;
  const { fromRad, toRad } = launchDirection.estimateRange;
  const pad = usual.pad.name;
  const derivation =
    from.kind === "orbit-type"
      ? `Launch Library 2 gives the launch's orbit type as ${from.orbitType}, ${from.orbitType === "SSO" ? "a sun-synchronous orbit" : "a polar orbit"}, with no inclination or altitude. The heading is that of a direct ascent from ${pad} into ${from.orbitType === "SSO" ? `a circular sun-synchronous orbit at ${String(ORBIT_TYPE_ALTITUDE_M / 1000)} km, inclined ${String(degrees(from.orbit.inclinationRad))}° by the rate at which Earth's oblateness turns its plane` : `a circular polar orbit at ${String(ORBIT_TYPE_ALTITUDE_M / 1000)} km, inclined 90°`}, the one of its two headings that lies in the pad's usual half of the compass, ${half} (data/usual-launch-directions.json): sin Az = cos i / cos φ with the pad's geodetic latitude φ, and over the ground Earth's turning taken away from the orbital speed, as launchAzimuths gives it, rounded to 0.1°. The altitude is the project's choice; the heading over the ground moves by less than 3° between 300 and 800 km.`
      : `No source gives the launch's heading${facts.orbitType === undefined ? ", and Launch Library 2 gives no orbit type for it" : `, and Launch Library 2's orbit type for it, ${facts.orbitType}, implies none from the pad`}. The heading is the middle of the pad's usual half of the compass, ${half} (data/usual-launch-directions.json), over the ground and inertial alike, as NROL-97's quadrant's middle is.`;
  return {
    azimuthGroundRelativeDeg: degrees(launchDirection.azimuthGroundRelativeRad),
    azimuthInertialDeg: degrees(launchDirection.azimuthInertialRad),
    source: "estimate",
    estimateRange: {
      fromDeg: degrees(fromRad),
      toDeg: degrees(toRad),
      reasoning: `The pad's usual half of the compass, ${half}, which holds every direction the table's source gives for launches from ${pad}. The flight model reads it: every point the heading shapes is marked approximate, and the mission file says the heading is estimated only as ${half}ward (launchDirectionEstimatedAs).`,
    },
    given: `Given by the flight model's drawAscentToStaging, not reviewed. ${RULE} ${APPROXIMATE_HEADING}`,
    derivation,
    sources: [
      {
        source: usual.source,
        file: "data/usual-launch-directions.json",
        note: `The pad's usual half of the compass, from its entry for ${usual.pad.id}.`,
      },
      ...(facts.orbitType === undefined || facts.launchId === undefined
        ? []
        : [
            {
              source: launchLibrary2LaunchAddress(facts.launchId),
              sourceField: "mission.orbit.abbrev",
              value: facts.orbitType,
              note: "The field and its value, as the fetch job stored the launch.",
            },
          ]),
    ],
  };
}

/**
 * Lays rule 3 into a generated record, for a mission of a rocket it is
 * written for (Falcon 9 or Starship): a launch direction estimated from
 * Launch Library 2's orbit type or the pad's usual half of the compass
 * (`approximateLaunchDirection`), always marked as an estimate whose range
 * is that half, and, for the booster and the second stage or ship, a
 * planned end of the kind `drawn-to-separation` at staging (stage
 * separation, or Starship's hot staging), so that each is drawn only as
 * far as staging and its later events are listed and not drawn. No target
 * orbit is given, and nothing after staging is invented.
 *
 * It leaves the record as it is, with a note, where the record gives a
 * launch direction, a target orbit or a planned end point already, as an
 * overlay's hand facts may, or rules 1 and 2 laid in before it
 * (`ascent-not-drawn-plan-given`); where the booster or the second stage
 * or ship does not carry staging (`ascent-not-drawn-no-staging`); where the pad has no usual direction
 * (`ascent-not-drawn-no-heading`); and where the ascent, built with the
 * rocket's vehicle profile and held to the acceptance bar's conditions that
 * still apply, cannot be published (`ascent-not-drawn-not-buildable`), so
 * that the mission keeps its events rather than lose them. A rocket it is
 * not written for is left as it is, with no note. Where it lays the ascent
 * in it says so (`ascent-drawn-to-staging`). It ends by reading its own
 * record with the library's readers, and refuses
 * (`ascent-refused-by-a-reader`) if either does. It never throws for
 * anything in its inputs.
 *
 * Run after `layLaunchDirectionAndOrbit`, as the generation job runs it, a
 * mission the table of known orbits has a row for reaches it with no plan
 * only where rule 2 passed over that row (that function's notes say why,
 * such as `orbit-not-laid-not-buildable`), and it is drawn as any other,
 * its planned ends' reasoning naming the row passed over.
 */
export function drawAscentToStaging(
  { record: input, plan }: MissionToDrawToStaging,
  facts: AscentToStagingFacts,
  references: AscentToStagingReferences,
): MissionDrawnToStaging {
  const unchanged = (
    reports: readonly GenerationReport[],
  ): MissionDrawnToStaging => ({
    refused: false,
    drawn: false,
    record: input as Readonly<Record<string, unknown>>,
    plan,
    reports,
  });
  const rocketStaging = STAGING.get(plan.rocket);
  if (rocketStaging === undefined) return unchanged([]);
  const { event: staging, kinds, stages } = rocketStaging;
  const notDrawn = (
    code:
      | "ascent-not-drawn-plan-given"
      | "ascent-not-drawn-no-staging"
      | "ascent-not-drawn-no-heading"
      | "ascent-not-drawn-not-buildable",
    message: string,
  ) => unchanged([report(code, message)]);

  const given = [
    ...(plan.launchDirection === undefined ? [] : ["a launch direction"]),
    ...(plan.targetOrbit === undefined ? [] : ["a target orbit"]),
    ...plan.vehicles.flatMap(({ id, plannedEnd }) =>
      plannedEnd === undefined ? [] : [`a planned end point for "${id}"`],
    ),
  ];
  if (given.length > 0) {
    return notDrawn(
      "ascent-not-drawn-plan-given",
      `The record gives ${given.join(", ")}, as an overlay's hand facts may, or rules 1 and 2 (layLaunchDirectionAndOrbit) laid in before rule 3, so rule 3, the ascent only as far as staging, is not applied over them.`,
    );
  }

  // A row of the table of known orbits that rule 2 passed over: the
  // mission is drawn, and its planned ends say which row was not used.
  const booster = plan.vehicles.find(({ kind }) => kind === "booster");
  const plannedReturn =
    booster === undefined
      ? undefined
      : readPlannedReturns(
          (input as Readonly<Record<string, unknown>>).vehicles,
          references.sites,
        ).plannedReturns.get(booster.id);
  const lookup =
    plannedReturn === undefined
      ? undefined
      : knownOrbitFor(references.knownOrbits, {
          link:
            (input as Partial<GeneratedMissionRecord>).mission?.spacexLink ??
            "",
          launchSite: plan.launchSite,
          boosterReturn: plannedReturn.kind,
        });
  const rowPassedOver = lookup?.kind === "row" ? lookup.row.id : undefined;

  const drawn = plan.vehicles.filter(({ kind }) => kinds.includes(kind));
  const without = drawn.filter(
    ({ id }) => !carriedEventsOf(plan, id).some(({ name }) => name === staging),
  );
  if (drawn.length === 0 || without.length > 0) {
    return notDrawn(
      "ascent-not-drawn-no-staging",
      drawn.length === 0
        ? `The record has no ${stages.replace(" and ", " or ")} to draw as far as "${staging}".`
        : `${without.map(({ id }) => `"${id}"`).join(" and ")} carries no "${staging}", the separation the ascent is drawn as far as.`,
    );
  }

  const estimate = approximateLaunchDirection(
    {
      launchSite: plan.launchSite,
      ...(facts.orbitType === undefined ? {} : { orbitType: facts.orbitType }),
    },
    references.usualLaunchDirections,
  );
  if (estimate === undefined) {
    return notDrawn(
      "ascent-not-drawn-no-heading",
      `No source gives the launch's heading, and the table of usual launch directions (data/usual-launch-directions.json) has no entry for ${plan.launchSite.name}, so there is no heading to draw the ascent on, and the mission keeps its events alone.`,
    );
  }

  // A copy, through JSON as a file would be, that this function may change.
  const record = JSON.parse(JSON.stringify(input)) as Json;
  record.launchDirection = launchDirectionJson(estimate, facts);
  const ids = new Set(drawn.map(({ id }) => id));
  if (Array.isArray(record.vehicles)) {
    record.vehicles = (record.vehicles as unknown[]).map((vehicle) =>
      isObject(vehicle) && typeof vehicle.id === "string" && ids.has(vehicle.id)
        ? {
            ...vehicle,
            plannedEndPoint: {
              kind: "drawn-to-separation",
              event: staging,
              reasoning: `Drawn only as far as ${staging}: no source gives the mission's orbit, and ${rowPassedOver === undefined ? "the table of known orbits has no row for it" : `the table of known orbits' row for it, "${rowPassedOver}", could not be laid in by rule 2 (layLaunchDirectionAndOrbit's notes say why)`}, so nothing known gives the flight after staging. Its later events are listed and not drawn; nothing after staging is invented. Given by the flight model's drawAscentToStaging. ${RULE}`,
            },
          }
        : vehicle,
    );
  }
  const DRAWN_SENTENCE = `Its ${stages} are drawn only as far as ${staging}, on an estimated launch direction, by the flight model's drawAscentToStaging (launchDirection, vehicles[].plannedEndPoint), by rule 3 of 'Launch direction and target orbit' (docs/spec/flight-model.md); it gives no target orbit, which no source gives.`;
  const about = typeof record.about === "string" ? record.about : "";
  record.about = about.includes(NO_TRAJECTORY_SENTENCE)
    ? about.replace(NO_TRAJECTORY_SENTENCE, DRAWN_SENTENCE)
    : `${about === "" ? "" : `${about} `}${DRAWN_SENTENCE}`;

  // Through JSON, as a file would be: what is returned is what is read.
  const out = JSON.parse(JSON.stringify(record)) as Json;
  let readPlan: MissionPlan;
  let display: MissionDisplay;
  try {
    readPlan = readMissionPlan(out, references);
    display = readMissionDisplay(out, readPlan);
  } catch (error) {
    if (!(error instanceof MalformedTrajectoriesError)) throw error;
    return {
      refused: true,
      reports: [
        report(
          "ascent-refused-by-a-reader",
          `the record with its ascent as far as staging laid in is refused by the library's readers: ${error.message}`,
        ),
      ],
    };
  }

  // Built as the publisher builds it, at the first revisions before T-zero,
  // where nothing depends on the instant: a mission whose ascent cannot be
  // published keeps its events alone rather than lose them.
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
    return notDrawn(
      "ascent-not-drawn-not-buildable",
      `The ascent as far as ${staging} could not be published, so the mission keeps its events alone: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const how =
    estimate.from.kind === "orbit-type"
      ? `from Launch Library 2's orbit type, ${estimate.from.orbitType}`
      : `the middle of ${plan.launchSite.name}'s usual half of the compass`;
  return {
    refused: false,
    drawn: true,
    record: out,
    plan: readPlan,
    display,
    reports: [
      report(
        "ascent-drawn-to-staging",
        `${[...ids].map((id) => `"${id}"`).join(" and ")} drawn only as far as ${staging}, on an estimated heading of ${String(degrees(estimate.launchDirection.azimuthGroundRelativeRad))}° over the ground, ${how}, within the ${estimate.half}ern half of the compass, every point but the first marked approximate. No target orbit is given.`,
        { vehicleIds: [...ids] },
      ),
    ],
  };
}
