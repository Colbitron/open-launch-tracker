// Outcomes for a past mission from its Launch Library 2 launch: the rule of
// data-sources.md ("Launch Library 2") applied to each landing the launch
// records, against the vehicles' planned end points, or, for a vehicle with
// none, its planned return from SpaceX's return site. Pure: it fetches and
// writes nothing. Anything the rule cannot settle from the fields it reads
// is reported, and no outcome is given for it: nothing is guessed.

import type { EventCatalog } from "../plan/event-catalog";
import type {
  MissionPlan,
  PlannedEndPoint,
  PlannedVehicle,
} from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import { at, readName } from "../plan/read-data";
import type { SiteCatalog } from "../plan/sites";
import type { MissionDisplay } from "../publishing/mission-display";
import { readMissionDisplay } from "../publishing/mission-display";
import { readWholeNumber } from "../published-files/read";
import {
  readArray,
  readBoolean,
  readObject,
  readString,
} from "../trajectory-file/read-json";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type {
  LandingLocation,
  LandingLocations,
} from "./launch-library-2-landing-locations";
import type { OverlaidMissionRecord } from "./apply-overlay";
import type { GeneratedMissionRecord } from "./assemble-mission-record";
import type { PlannedReturn } from "./planned-return";
import { readPlannedReturns } from "./planned-return";
import type { GenerationReport } from "./reports";
import { report } from "./reports";

/** Launch Library 2's address for one launch, its source in a record. */
export function launchLibrary2LaunchAddress(launchId: string): string {
  return `https://ll.thespacedevs.com/2.3.0/launches/${encodeURIComponent(launchId)}/`;
}

const CREDIT =
  "Launch Library 2, by The Space Devs (https://thespacedevs.com).";

/** The three outcomes of a vehicle (GLOSSARY.md, "Outcome"). */
export type OutcomeKind = "as-planned" | "not-as-planned" | "lost";

/** What the outcome rule needs of the mission: its rocket and its vehicles. */
export interface MissionToJudge {
  /** SpaceX's name for the rocket, the record's `rocket.name`. */
  readonly rocket: string;
  /** The plan's vehicles, with their planned end points where they have one. */
  readonly vehicles: readonly PlannedVehicle[];
  /**
   * The planned returns from SpaceX's return site, by vehicle id
   * (planned-return.ts), judged against only for a vehicle with no planned
   * end point: one given by hand wins.
   */
  readonly plannedReturns: ReadonlyMap<string, PlannedReturn>;
  /** Vehicles with an outcome or a hand correction by hand, which holds. */
  readonly heldByHand: ReadonlySet<string>;
}

/** One outcome given, with the entry for `flown.outcomes` that records it. */
export interface GivenOutcome {
  readonly vehicleId: string;
  readonly kind: OutcomeKind;
  readonly entry: Readonly<Record<string, unknown>>;
}

export interface LaunchLibrary2Outcomes {
  /** In the order of the record's vehicles. */
  readonly outcomes: readonly GivenOutcome[];
  readonly reports: readonly GenerationReport[];
}

// Launch Library 2's launch statuses that are final for a launch that flew.
const SUCCESS = 3;
const FAILURE = 4;
const PARTIAL_FAILURE = 7;

/**
 * Which of the record's vehicles a stage of each type is, by rocket. A
 * launcher stage is matched by its `type`, and a spacecraft stage as
 * `spacecraft`, each only where the launch has exactly one stage of that
 * type. Falcon Heavy's two "Strap-On Booster" stages are not matched:
 * which is side booster 1 and which 2 is not given by either source.
 */
const STAGE_VEHICLES: ReadonlyMap<
  string,
  ReadonlyMap<string, string>
> = new Map([
  ["Falcon 9", new Map([["Core", "booster"]])],
  ["Falcon Heavy", new Map([["Core", "center-core"]])],
  [
    "Starship",
    new Map([
      ["Core", "booster"],
      ["spacecraft", "ship"],
    ]),
  ],
]);

interface Landing {
  readonly attempt: boolean | null;
  readonly success: boolean | null;
  /**
   * Its location: `id` as the service gives it, which every response read
   * so far does, and `undefined` where it is left out, as an excerpt may
   * leave it; such a location is not looked up, and is reported.
   */
  readonly location: {
    readonly id: number | undefined;
    readonly name: string;
  } | null;
}

interface Stage {
  /** A launcher stage's `type`, or `spacecraft`. */
  readonly type: string;
  /** Where the stage's landing is in the launch, such as `rocket.launcher_stage[0].landing`. */
  readonly landingField: string;
  readonly landing: Landing | null;
}

interface Launch {
  readonly id: string;
  readonly status: { readonly id: number; readonly name: string };
  readonly stages: readonly Stage[];
}

const ROOT = "launchLibrary2Launch";

const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);

/** The fields the rule reads, and nothing else. */
function readLaunch(json: unknown): Launch {
  const launch = readObject(json, ROOT, ["id", "status", "rocket"]);
  const status = readObject(launch.status, `${ROOT}.status`, ["id", "name"]);
  const rocket = readObject(
    launch.rocket,
    `${ROOT}.rocket`,
    [],
    ["launcher_stage", "spacecraft_stage"],
  );
  const stagesOf = (key: string, typed: boolean): Stage[] =>
    (
      orNull(rocket[key], (value) =>
        readArray(value, `${ROOT}.rocket.${key}`),
      ) ?? []
    ).map((value, index) => {
      const field = at(`rocket.${key}`, index);
      const path = `${ROOT}.${field}`;
      const stage = readObject(value, path, [], ["type", "landing"]);
      return {
        type: typed
          ? (orNull(stage.type, (type) => readString(type, `${path}.type`)) ??
            "")
          : "spacecraft",
        landingField: `${field}.landing`,
        landing: orNull(stage.landing, (value) => {
          const landingPath = `${path}.landing`;
          const landing = readObject(
            value,
            landingPath,
            [],
            ["attempt", "success", "landing_location"],
          );
          return {
            attempt: orNull(landing.attempt, (attempt) =>
              readBoolean(attempt, `${landingPath}.attempt`),
            ),
            success: orNull(landing.success, (success) =>
              readBoolean(success, `${landingPath}.success`),
            ),
            location: orNull(landing.landing_location, (location) => {
              const locationPath = `${landingPath}.landing_location`;
              const read = readObject(location, locationPath, ["name"], ["id"]);
              return {
                id:
                  read.id === undefined
                    ? undefined
                    : readWholeNumber(
                        read.id,
                        `${locationPath}.id`,
                        0,
                        Number.MAX_SAFE_INTEGER,
                      ),
                name: readString(read.name, `${locationPath}.name`),
              };
            }),
          };
        }),
      };
    });
  return {
    id: readName(launch.id, `${ROOT}.id`),
    status: {
      id: readWholeNumber(
        status.id,
        `${ROOT}.status.id`,
        0,
        Number.MAX_SAFE_INTEGER,
      ),
      name: readString(status.name, `${ROOT}.status.name`),
    },
    stages: [
      ...stagesOf("launcher_stage", true),
      ...stagesOf("spacecraft_stage", false),
    ],
  };
}

/**
 * What a vehicle's landing is judged against: its planned end point, or,
 * where it has none, its planned return from SpaceX's return site.
 */
type Plan =
  | { readonly from: "planned-end-point"; readonly end: PlannedEndPoint }
  | {
      readonly from: "planned-return";
      readonly plannedReturn: PlannedReturn;
    };

/** A plan at which the vehicle lands: on a site, a droneship or the sea. */
const landsAt = (plan: Plan): boolean =>
  plan.from === "planned-end-point"
    ? plan.end.kind !== "orbit" && plan.end.kind !== "separation"
    : plan.plannedReturn.kind !== "no-landing";

/** The site a plan lands the vehicle at, if it is a fixed one. */
const plannedSiteOf = (plan: Plan): string | undefined =>
  plan.from === "planned-end-point"
    ? plan.end.kind === "fixed-site"
      ? plan.end.site.id
      : undefined
    : plan.plannedReturn.kind === "landing-zone"
      ? plan.plannedReturn.site.id
      : undefined;

/** The kind of a planned return, where the plan is one; none for a planned end point. */
const returnKindOf = (plan: Plan): PlannedReturn["kind"] | undefined =>
  plan.from === "planned-return" ? plan.plannedReturn.kind : undefined;

/** The plan, for a report: "planned end point is …" or "planned return is …". */
function describePlan(plan: Plan): string {
  if (plan.from === "planned-end-point") {
    const { end } = plan;
    return `planned end point is ${
      end.kind === "fixed-site"
        ? `a ${end.event} at ${end.site.name} (${end.site.id})`
        : end.kind === "droneship"
          ? `a ${end.event} on a droneship, at a typical position`
          : `its target orbit, at "${end.event}"`
    }`;
  }
  const { plannedReturn } = plan;
  return `planned return, from SpaceX's return site, is ${
    plannedReturn.kind === "landing-zone"
      ? `${plannedReturn.site.name} (${plannedReturn.site.id})`
      : plannedReturn.kind === "droneship"
        ? "a droneship, naming no ship"
        : plannedReturn.kind === "splashdown"
          ? "a splashdown at sea, not recovered"
          : "no landing"
  }`;
}

/**
 * Gives the outcomes Launch Library 2's launch reports for a past mission's
 * vehicles, by the rule in data-sources.md ("Launch Library 2"), as the
 * README of this package describes ("Outcomes from Launch Library 2"). It
 * reads only the launch's `id` and `status`, and each stage's landing: its
 * `attempt`, `success` and `landing_location` (`id` and `name`). For each
 * vehicle a stage is matched to:
 *
 * - a landing attempted and successful, at the place of its plan, is a
 *   vehicle as planned: its planned end point's site, or, with none, its
 *   planned return's landing zone; or any droneship, where the plan is a
 *   droneship, since SpaceX's "Droneship" names no ship;
 * - one attempted and successful somewhere other than planned is not as
 *   planned;
 * - one attempted and not successful is lost. The rule's other case, not
 *   as planned when the source also reports the vehicle intact elsewhere,
 *   is not read: the fields read cannot say a vehicle is intact.
 *
 * Every case the rule cannot settle is reported instead (the README's
 * table), and a vehicle held by hand gets nothing. An outcome as planned
 * against a planned return is for people only, since only a planned end
 * point can be published as reached. It never throws for anything in its
 * inputs.
 */
export function launchLibrary2Outcomes(
  json: unknown,
  mission: MissionToJudge,
  locations: LandingLocations,
): LaunchLibrary2Outcomes {
  let launch: Launch;
  try {
    launch = readLaunch(json);
  } catch (error) {
    if (!(error instanceof MalformedTrajectoriesError)) throw error;
    return {
      outcomes: [],
      reports: [
        report(
          "launch-not-read",
          `the Launch Library 2 launch cannot be read, so no outcome is given from it: ${error.message}`,
        ),
      ],
    };
  }
  const reports: GenerationReport[] = [];
  const statusName = JSON.stringify(launch.status.name);
  const failed =
    launch.status.id === FAILURE || launch.status.id === PARTIAL_FAILURE;
  if (launch.status.id !== SUCCESS && !failed) {
    return {
      outcomes: [],
      reports: [
        report(
          "launch-not-final",
          `Launch Library 2 gives the launch's status as ${statusName} (status ${String(launch.status.id)}), which is not a final one (success, failure or partial failure), so no outcome is given from it`,
        ),
      ],
    };
  }
  if (failed) {
    reports.push(
      report(
        "launch-failure-names-no-vehicle",
        `Launch Library 2 gives the launch's status as ${statusName}, which names no vehicle: no vehicle is said to be lost from the status alone`,
      ),
    );
  }

  const source = launchLibrary2LaunchAddress(launch.id);
  const byType = new Map<string, Stage[]>();
  for (const stage of launch.stages) {
    byType.set(stage.type, [...(byType.get(stage.type) ?? []), stage]);
  }
  const matched = new Map<string, Stage>();
  const ofRocket = STAGE_VEHICLES.get(mission.rocket);
  for (const [type, stages] of byType) {
    const vehicleId = ofRocket?.get(type);
    const [stage, ...others] = stages;
    const vehicle = mission.vehicles.find(({ id }) => id === vehicleId);
    if (stage !== undefined && others.length === 0 && vehicle !== undefined) {
      matched.set(vehicle.id, stage);
      continue;
    }
    for (const unmatched of stages) {
      if (unmatched.landing?.attempt !== true) continue;
      reports.push(
        report(
          "stage-not-matched",
          `Launch Library 2's ${unmatched.landingField} is a landing attempted by a stage of type ${JSON.stringify(type)}, which is not one vehicle of this ${mission.rocket} mission${stages.length > 1 ? `: the launch has ${String(stages.length)} stages of that type, and nothing says which vehicle each is` : ""}; no outcome is given from it`,
        ),
      );
    }
  }

  const outcomes: GivenOutcome[] = [];
  for (const vehicle of mission.vehicles) {
    const stage = matched.get(vehicle.id);
    if (stage === undefined) continue;
    const plannedReturn = mission.plannedReturns.get(vehicle.id);
    // A vehicle drawn only as far as a separation has no end its plan
    // gives, so it is judged against its planned return, as one with no
    // planned end point is.
    const plan: Plan | undefined =
      vehicle.plannedEnd !== undefined &&
      vehicle.plannedEnd.kind !== "drawn-to-separation"
        ? { from: "planned-end-point", end: vehicle.plannedEnd }
        : plannedReturn === undefined
          ? undefined
          : { from: "planned-return", plannedReturn };
    const judged = judge(vehicle, plan, stage, failed, statusName, locations);
    if (judged === undefined) continue;
    const vehicleIds = [vehicle.id];
    if ("problem" in judged) {
      reports.push(
        report(judged.problem, judged.message, {
          vehicleIds,
        }),
      );
      continue;
    }
    if (mission.heldByHand.has(vehicle.id)) {
      reports.push(
        report(
          "outcome-held-by-hand",
          `Launch Library 2's ${stage.landingField} would make "${vehicle.id}" ${judged.kind}, but the record already gives its outcome by hand, which holds`,
          { vehicleIds },
        ),
      );
      continue;
    }
    const sources = [
      {
        source,
        sourceField: stage.landingField,
        quotes: quotesOf(stage),
        credit: CREDIT,
        note: `Launch Library 2's status for the launch is ${statusName}.`,
      },
    ];
    const entry: Record<string, unknown> =
      judged.kind === "as-planned" && plan?.from === "planned-end-point"
        ? {
            vehicleId: vehicle.id,
            outcome: judged.prose,
            outcomeKind: judged.kind,
            plannedEndReached: {
              event: plan.end.event,
              reportedBy: "launch-library-2",
              sources,
            },
          }
        : {
            vehicleId: vehicle.id,
            outcome: judged.prose,
            outcomeKind: judged.kind,
            sources,
            notPublished:
              plan?.from === "planned-return" && judged.kind !== "lost"
                ? "Judged against the vehicle's planned return from SpaceX's return site (vehicles[].plannedReturn), which is not a planned end point: an outcome is published only against a planned end point, with the trajectory built to it, and the record gives none, so the published files do not carry this outcome."
                : "A vehicle lost or not as planned is published only with a hand correction, which ends its trajectory where it ended (docs/spec/live-mode.md, 'Holds, scrubs and failures'); the record has none, so the published files do not carry this outcome.",
          };
    outcomes.push({ vehicleId: vehicle.id, kind: judged.kind, entry });
    if (judged.kind !== "as-planned") {
      reports.push(
        report(
          "outcome-needs-a-hand-correction",
          `Launch Library 2 reports "${vehicle.id}" ${judged.kind === "lost" ? "lost" : "not as planned"}; the record gives the outcome for people, and the published files carry it only once a hand correction gives the vehicle's corrected trajectory`,
          { vehicleIds },
        ),
      );
    }
  }
  return { outcomes, reports };
}

/** The landing's fields, quoted as the service writes them. */
function quotesOf({ landing }: Stage): readonly string[] {
  if (landing === null) return [];
  return [
    `"attempt":${JSON.stringify(landing.attempt)}`,
    `"success":${JSON.stringify(landing.success)}`,
    ...(landing.location === null
      ? []
      : [
          ...(landing.location.id === undefined
            ? []
            : [`"id":${String(landing.location.id)}`]),
          `"name":${JSON.stringify(landing.location.name)}`,
        ]),
  ];
}

type Judged =
  | { readonly kind: OutcomeKind; readonly prose: string }
  | {
      readonly problem: Parameters<typeof report>[0];
      readonly message: string;
    };

/** One vehicle's landing, judged by the rule; nothing where there is nothing to say. */
function judge(
  vehicle: PlannedVehicle,
  plan: Plan | undefined,
  { landing, landingField }: Stage,
  failed: boolean,
  statusName: string,
  locations: LandingLocations,
): Judged | undefined {
  const id = `"${vehicle.id}"`;
  if (landing?.attempt !== true) {
    if (plan === undefined || !landsAt(plan)) return undefined;
    return {
      problem: "planned-landing-not-attempted",
      message: `${id}'s ${describePlan(plan)}, but Launch Library 2's ${landingField} ${landing === null ? "gives no landing" : landing.attempt === false ? "says no landing was attempted" : "does not say whether a landing was attempted"}; no outcome is given`,
    };
  }
  if (plan !== undefined && !landsAt(plan)) {
    return {
      problem: "landing-not-planned",
      message: `${id}'s ${describePlan(plan)}, but Launch Library 2's ${landingField} is a landing attempted; no outcome is given`,
    };
  }
  const location = landing.location;
  const atPlace =
    location === null ? "" : ` at ${JSON.stringify(location.name)}`;
  if (landing.success === null) {
    return {
      problem: "landing-success-not-given",
      message: `Launch Library 2's ${landingField} is a landing attempted${atPlace} whose success it does not give; no outcome is given for ${id}`,
    };
  }
  if (!landing.success) {
    return {
      kind: "lost",
      prose: `Lost, as Launch Library 2 reports it: a landing attempted${atPlace} and not successful (${landingField}). Given by the flight model's addLaunchLibrary2Outcomes, not hand-checked: Launch Library 2's landing fields cannot say whether the vehicle came down intact elsewhere, which would make it not as planned instead.`,
    };
  }
  if (failed) {
    return {
      problem: "landing-succeeded-in-a-failed-launch",
      message: `Launch Library 2's ${landingField} is a landing attempted and successful${atPlace}, but the launch's status is ${statusName}, which says something failed without naming what; whether the two disagree is not settled here, and no outcome is given for ${id}`,
    };
  }
  if (plan === undefined) {
    return {
      problem: "no-planned-end-point",
      message: `Launch Library 2's ${landingField} is a landing attempted and successful${atPlace}, but ${id} has no planned end point, nor a planned return from SpaceX's return site, to say whether that was the planned place; no outcome is given`,
    };
  }
  // Looked up by id alone, never by name: a location known to be a
  // default, such as Orbital Launch Mount B, is left out of the table, and
  // a name could find it another way.
  const place: LandingLocation | undefined =
    location?.id === undefined ? undefined : locations.get(location.id);
  if (location === null || place?.name !== location.name) {
    const which =
      location === null
        ? ", with no location"
        : location.id === undefined
          ? ` at ${JSON.stringify(location.name)}, given with no id, so not looked up`
          : ` at landing location ${String(location.id)}, ${JSON.stringify(location.name)}, which data/launch-library-2-landing-locations.json ${place === undefined ? "does not list" : `lists as ${JSON.stringify(place.name)}`}`;
    return {
      problem: "landing-place-not-matched",
      message: `Launch Library 2's ${landingField} is a landing attempted and successful${which}; whether it was at ${id}'s planned place is not known (its ${describePlan(plan)}), and no outcome is given`,
    };
  }
  const given = `Given by the flight model's addLaunchLibrary2Outcomes, not hand-checked.`;
  // By data/README.md, "Outcomes from Launch Library 2", for a planned return from SpaceX's return site
  // alone: "Droneship" names no ship, so a landing on any droneship is at
  // the planned place; and a splashdown at sea is at any area of ocean.
  const returnKind = returnKindOf(plan);
  if (
    (returnKind === "droneship" && place.kind === "droneship") ||
    (returnKind === "splashdown" && place.kind === "ocean")
  ) {
    return {
      kind: "as-planned",
      prose: `As planned, as Launch Library 2 reports it: a landing attempted and successful ${place.kind === "droneship" ? "on the droneship" : "at sea, in"} ${JSON.stringify(place.name)}, where its ${describePlan(plan)}; ${place.kind === "droneship" ? "a landing on any droneship" : "a splashdown in any area of ocean"} counts as the planned place (${landingField}). ${given}`,
    };
  }
  // A planned end point on a droneship, given by hand, is at a typical
  // position and names no ship either; the rule above is for SpaceX's
  // "Droneship", so this stays for a person to judge.
  if (
    plan.from === "planned-end-point" &&
    plan.end.kind === "droneship" &&
    place.kind === "droneship"
  ) {
    return {
      problem: "landing-place-needs-a-judgment",
      message: `${id}'s planned end point is a droneship at a typical position, which names no ship, and Launch Library 2's ${landingField} is a landing attempted and successful on the droneship ${JSON.stringify(place.name)}; the rule that any droneship counts is for a planned return from SpaceX's return site, not for a planned end point, so whether this is at the planned place is left to a person, and no outcome is given`,
    };
  }
  if (place.kind === "site" && place.siteId === plannedSiteOf(plan)) {
    return {
      kind: "as-planned",
      prose: `As planned, as Launch Library 2 reports it: a landing attempted and successful at ${JSON.stringify(place.name)}, the site of its plan: its ${describePlan(plan)} (${landingField}). ${given}`,
    };
  }
  return {
    kind: "not-as-planned",
    prose: `Not as planned, as Launch Library 2 reports it: a landing attempted and successful at ${JSON.stringify(place.name)}, ${place.kind === "site" ? `the site ${place.siteId}` : `a${place.kind === "ocean" ? "n area of ocean" : " droneship"}`}, where its ${describePlan(plan)} (${landingField}). ${given}`,
  };
}

/** What `addLaunchLibrary2Outcomes` needs of the data folder, read. */
export interface OutcomeReferences {
  /** `readEventCatalog`. */
  readonly eventCatalog: EventCatalog;
  /** `readSites`. */
  readonly sites: SiteCatalog;
  /** `readLaunchLibrary2LandingLocations`. */
  readonly landingLocations: LandingLocations;
}

/** A generated record, as assembled or with its overlay laid over it. */
export interface MissionToGiveOutcomes {
  readonly record: GeneratedMissionRecord | OverlaidMissionRecord;
  readonly plan: MissionPlan;
}

/** A record with its outcomes laid in, with what the readers made of it, or a refusal. */
export type MissionWithOutcomes =
  | {
      readonly refused: false;
      readonly record: Readonly<Record<string, unknown>>;
      readonly plan: MissionPlan;
      readonly display: MissionDisplay;
      /** The outcomes laid in, in the order of the record's vehicles. */
      readonly given: readonly {
        readonly vehicleId: string;
        readonly kind: OutcomeKind;
      }[];
      readonly reports: readonly GenerationReport[];
    }
  | {
      readonly refused: true;
      readonly reports: readonly GenerationReport[];
    };

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Lays the outcomes `launchLibrary2Outcomes` gives into a generated record,
 * under `flown.outcomes`, after any the record holds already, which are
 * its overlay's hand facts and hold: a vehicle with an outcome or a hand
 * correction there gets nothing from Launch Library 2. Run after
 * `applyOverlay`, so that the planned end points the overlay gives are
 * judged against, winning over the planned returns from SpaceX's return
 * site that the record's vehicles hold (`readPlannedReturns`). It ends by reading its own record with the library's
 * readers, and refuses (`outcomes-refused-by-a-reader`) if either does. It
 * never throws for anything in its inputs.
 */
export function addLaunchLibrary2Outcomes(
  { record: input, plan }: MissionToGiveOutcomes,
  launch: unknown,
  { eventCatalog, sites, landingLocations }: OutcomeReferences,
): MissionWithOutcomes {
  // A copy, through JSON as a file would be, that this function may change.
  const record = JSON.parse(JSON.stringify(input)) as Json;
  const flown: Json = isObject(record.flown) ? { ...record.flown } : {};
  const byHand = (key: string): readonly unknown[] =>
    Array.isArray(flown[key]) ? (flown[key] as unknown[]) : [];
  const heldByHand = new Set(
    [...byHand("outcomes"), ...byHand("handCorrections")].flatMap((entry) =>
      isObject(entry) && typeof entry.vehicleId === "string"
        ? [entry.vehicleId]
        : [],
    ),
  );
  const rocket = isObject(record.rocket) ? record.rocket.name : undefined;
  const planned = readPlannedReturns(record.vehicles, sites);
  const judged = launchLibrary2Outcomes(
    launch,
    {
      rocket: typeof rocket === "string" ? rocket : "",
      vehicles: plan.vehicles,
      plannedReturns: planned.plannedReturns,
      heldByHand,
    },
    landingLocations,
  );
  const { outcomes } = judged;
  const reports = [...planned.reports, ...judged.reports];
  const laid = outcomes.map(({ vehicleId, kind }) => ({ vehicleId, kind }));

  if (outcomes.length > 0) {
    const ABOUT =
      "Outcomes from Launch Library 2 follow any by hand: each given by the flight model's addLaunchLibrary2Outcomes from the landing records of the mission's launch, with its outcomeKind and its source, and not hand-checked.";
    const { about, ...rest } = flown;
    record.flown = {
      about:
        typeof about === "string"
          ? `${about} ${ABOUT}`
          : `Facts known as flown. ${ABOUT} Nothing here changes the plan above.`,
      ...rest,
      outcomes: [...byHand("outcomes"), ...outcomes.map(({ entry }) => entry)],
    };
    const recordAbout =
      typeof record.about === "string" ? `${record.about} ` : "";
    record.about = `${recordAbout}Its outcomes were then given from its Launch Library 2 launch by the flight model's addLaunchLibrary2Outcomes (flown.outcomes).`;
  }

  // Through JSON, as a file would be: what is returned is what is read.
  const out = JSON.parse(JSON.stringify(record)) as Json;
  try {
    const readPlan = readMissionPlan(out, { eventCatalog, sites });
    const display = readMissionDisplay(out, readPlan);
    return {
      refused: false,
      record: out,
      plan: readPlan,
      display,
      given: laid,
      reports,
    };
  } catch (error) {
    if (!(error instanceof MalformedTrajectoriesError)) throw error;
    return {
      refused: true,
      reports: [
        ...reports,
        report(
          "outcomes-refused-by-a-reader",
          `the record with its outcomes from Launch Library 2 laid in is refused by the library's readers: ${error.message}`,
        ),
      ],
    };
  }
}
