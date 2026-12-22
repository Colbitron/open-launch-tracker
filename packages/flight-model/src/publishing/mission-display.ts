// What a mission page shows of a mission record that the trajectory builder
// does not need, so `readMissionPlan` leaves it out: the mission's identity
// as the record carries it, whether a generator wrote the record and where
// its event times come from, each vehicle's name,
// the event at which a payload batch is shown, the operator's wording of
// each event, whether each hand-corrected vehicle was lost, and which
// vehicles are reported to have reached their planned end, and when, and the
// earlier launch an Upcoming mission's target orbit was taken from. Read from
// the same parsed record as the plan, and matched to it.
//
// Not the overrides of the lifecycle (ending a mission early, or keeping it
// Active): product.md puts those in the settings file (`plan/settings.ts`),
// never in a mission record.

import type { MissionPlan } from "../plan/mission-plan";
import { readUtcMs } from "../plan/read-mission-plan";
import {
  EVENT_TIMES,
  EXTRA_VIEW_CENTERS,
  ORBIT_FIGURES_BY,
  ORBIT_MEASURERS,
} from "../published-files/mission-file/mission-description";
import type {
  EventTimes,
  ExtraViewCenter,
  OrbitFromMeasurement,
  OrbitTakenFrom,
} from "../published-files/mission-file/mission-description";
import { PUBLISHED_FILE_LIMITS } from "../published-files/limits";
import { readMissionId, readName, readText } from "../published-files/read";
import { TIME_PRECISIONS } from "../published-files/status-file/mission-status";
import type { ReportedTime } from "../published-files/status-file/mission-status";
import { readReportedTime } from "../published-files/status-file/reported-time";
import {
  fail,
  readArray,
  readBoolean,
  readObject,
  readOneOf,
} from "../trajectory-file/read-json";

/** What a mission page shows of a mission record beyond its plan. */
export interface MissionDisplay {
  /**
   * The mission's identity, as the record itself carries it: SpaceX's link
   * for the mission (`mission.spacexLink`), which is what SpaceX's files
   * name it by; or, for a mission SpaceX does not fly and so has no link
   * for, such as NASA's Artemis II, the record's own `mission.id`. The
   * data folder names the record's file after it, and a publisher checks
   * that the two agree, so that a record copied to another name is not
   * published as another mission.
   */
  readonly missionId: string;
  /**
   * Whether the record was generated automatically from history, after the
   * mission flew. False for one generated before it flies, and for a record
   * written by hand, which carries no `generated` marker.
   */
  readonly generatedFromHistory: boolean;
  /**
   * Whether the record has been reviewed: false for every record a
   * generator wrote, from history or before the mission flies, whose page
   * notes that it has not been reviewed (product.md, "MVP missions"); true
   * for a record written by hand, which carries no `generated` marker,
   * unless it says `"reviewed": false`.
   */
  readonly reviewed: boolean;
  /**
   * Where the record's event times come from: the operator's `published`
   * timeline, or the vehicle profile's `typical` times where none was
   * published (flight-model.md, "Vehicle profiles"). `published` for a
   * record written by hand, which holds the operator's timeline.
   */
  readonly eventTimes: EventTimes;
  /** Each vehicle's name, such as "Super Heavy", by vehicle id. */
  readonly vehicleNames: ReadonlyMap<string, string>;
  /** The event at which each payload batch is shown, by vehicle id. */
  readonly shownAtEvents: ReadonlyMap<string, string>;
  /**
   * The arrival a source states for a payload, by vehicle id: the record's
   * `vehicles[].arrival`, its `instantUtc` and its `source`, as NASA is to
   * state Roman's at L2. The page shows the share of the trip made as
   * NASA's "Where Is Webb?" does (distance traveled ÷ total distance to
   * arrival), only once NASA states the arrival moment, in live and replay
   * up to arrival; until then, no percent. Empty for a record that states
   * none, as Roman's does not yet.
   */
  readonly arrivals: ReadonlyMap<
    string,
    { readonly instantMs: number; readonly source: string }
  >;
  /**
   * The operator's own words for each event, in the order of the plan's
   * `events`, where the record gives them.
   */
  readonly wordings: readonly (string | undefined)[];
  /**
   * For each vehicle with a hand correction, by vehicle id, whether the
   * record says it was lost (`vehicleLost.lost`). A correction exists
   * because the vehicle did not reach its planned end, which may be a loss,
   * such as Flight 15's booster breaking apart, or a changed plan, such as
   * a booster diverted to an intact landing elsewhere; only the record can
   * say which.
   */
  readonly correctedVehicleLost: ReadonlyMap<string, boolean>;
  /**
   * The vehicles the record says reached their planned end, such as Flight
   * 15's ship, caught by the tower (`flown.outcomes[].plannedEndReached`),
   * by vehicle id, each with the event of that end and, where a source
   * gives one, the reported time to its precision.
   */
  readonly plannedEndsReached: ReadonlyMap<string, PlannedEndReached>;
  /**
   * The earlier similar launch the record's target orbit was taken from,
   * where rule 1 of "Launch direction and target orbit" laid it in
   * (`targetOrbit.similarLaunch`, `layLaunchDirectionAndOrbit`): its name
   * and T-zero. Absent for every other record.
   */
  readonly orbitTakenFrom?: OrbitTakenFrom;
  /**
   * The payloads' measured orbit the record's target orbit was corrected
   * from, where `correctOrbitFromMeasurement` corrected it
   * (`targetOrbit.measuredOrbit`): who measured it and the sets' epoch.
   * Absent for every other record.
   */
  readonly orbitFromMeasurement?: OrbitFromMeasurement;
  /**
   * The view centers beyond Earth and the vehicles that the mission's page
   * offers, as the record names them (`viewCenters`), such as Roman's
   * `sun-earth-l2`. Absent for a record that names none.
   */
  readonly viewCenters?: readonly ExtraViewCenter[];
}

/** A vehicle's planned end, reported reached. */
export interface PlannedEndReached {
  /** The event of the vehicle's planned end point, such as `catch`. */
  readonly event: string;
  /** When, where the record gives a time a source published. */
  readonly reportedTime?: ReportedTime;
  /**
   * Who reported it: Launch Library 2, where the record says so
   * (`reportedBy`), for an outcome a generator gave from its landing
   * record; otherwise a hand-entered report, entered by hand from
   * published reports.
   */
  readonly reportedBy: PlannedEndReporter;
}

/** The reporters a record may name for a planned end reached. */
const PLANNED_END_REPORTERS = ["launch-library-2"] as const;

export type PlannedEndReporter =
  (typeof PLANNED_END_REPORTERS)[number] | "hand-entered-report";

const ROOT = "missionRecord";

/**
 * The marker a generator writes on a mission record, from its `generated`:
 *
 *     "generated": { "fromHistory": true, "eventTimes": "published" }
 *
 * A record with the marker is not reviewed, whichever its `fromHistory`, and
 * its page notes so. `fromHistory` is true for a mission generated after it
 * flew and false for one generated before it flies. `eventTimes` is
 * `"published"` where the events' times are the operator's timeline,
 * `"typical"` where they are the vehicle profile's, and
 * `"launch-library-2"` where they are Launch Library 2's timeline for the
 * launch, the operator's detail having none. Both are required: a
 * marker that left one out would be refused, never read as a hand-written
 * record's. A record written by hand has no marker, and is read as reviewed,
 * not generated from history, with published times, unless it says
 * `"reviewed": false` because no person has checked it whole yet. Other keys
 * a generator writes there, such as its version or its inputs' digests,
 * are not read.
 */
function readGenerated(
  value: unknown,
  reviewedValue: unknown,
): {
  readonly generatedFromHistory: boolean;
  readonly reviewed: boolean;
  readonly eventTimes: EventTimes;
} {
  const reviewed =
    reviewedValue === undefined ||
    readBoolean(reviewedValue, `${ROOT}.reviewed`);
  if (value === undefined) {
    return {
      generatedFromHistory: false,
      reviewed,
      eventTimes: "published",
    };
  }
  const path = `${ROOT}.generated`;
  const marker = readObject(value, path, ["fromHistory", "eventTimes"]);
  return {
    reviewed: false,
    generatedFromHistory: readBoolean(
      marker.fromHistory,
      `${path}.fromHistory`,
    ),
    eventTimes: readOneOf(marker.eventTimes, `${path}.eventTimes`, EVENT_TIMES),
  };
}

/**
 * The vehicles whose outcome says they reached their planned end, from
 * `flown.outcomes`:
 *
 *     "outcomes": [{ "vehicleId": "ship",
 *                    "plannedEndReached": {
 *                      "event": "catch",
 *                      "sources": [{ "source": "https://…", "quote": "…" }] } }]
 *
 * `event` must be the event of the vehicle's planned end point, and
 * `sources` must name at least one source. `reportedBy`, where given, is
 * `"launch-library-2"`, for an outcome a generator gave from Launch
 * Library 2's landing record; without it, the outcome was entered by hand
 * from published reports. A vehicle with a hand correction
 * did not reach its planned end, and a vehicle is listed once. Where
 * `reportedTime` says `published: true`, its `utc` and `precision` are the
 * reported time, written to that precision (`"2026-11-14T21:20Z"` with
 * `"minute"`); otherwise no time is read. Outcomes without
 * `plannedEndReached` are prose for people, and are not read.
 */
function readPlannedEndsReached(
  flown: unknown,
  plan: MissionPlan,
): ReadonlyMap<string, PlannedEndReached> {
  const reached = new Map<string, PlannedEndReached>();
  if (flown === undefined) return reached;
  const flownPath = `${ROOT}.flown`;
  const outcomesPath = `${flownPath}.outcomes`;
  const { outcomes } = readObject(flown, flownPath, [], ["outcomes"]);
  if (outcomes === undefined) return reached;
  readArray(outcomes, outcomesPath).forEach((value, index) => {
    const path = `${outcomesPath}[${String(index)}]`;
    const outcome = readObject(value, path, [], ["plannedEndReached"]);
    if (outcome.plannedEndReached === undefined) return;
    const { vehicleId } = readObject(value, path, ["vehicleId"]);
    const vehicle = plan.vehicles.find(({ id }) => id === vehicleId);
    if (vehicle === undefined) {
      fail(`${path}.vehicleId`, "must name a vehicle of the mission");
    }
    const reachedPath = `${path}.plannedEndReached`;
    if (vehicle.plannedEnd === undefined) {
      fail(reachedPath, `"${vehicle.id}" has no planned end point to reach`);
    }
    // A "separation" end is only where the vehicle's sources stop following
    // it, not an end it is planned to reach, so nothing can report it
    // reached, as Falcon Heavy's expended center core's is.
    if (vehicle.plannedEnd.kind === "separation") {
      fail(
        reachedPath,
        `"${vehicle.id}"'s planned end is its last separation, where its sources stop following it, not an end it can be reported to have reached`,
      );
    }
    // Nor is the separation a vehicle drawn only as far as staging stops
    // at: its flight goes on.
    if (vehicle.plannedEnd.kind === "drawn-to-separation") {
      fail(
        reachedPath,
        `"${vehicle.id}" is drawn only as far as "${vehicle.plannedEnd.event}", where its flight goes on, not an end it can be reported to have reached`,
      );
    }
    if (plan.handCorrections.some((c) => c.vehicleId === vehicle.id)) {
      fail(
        reachedPath,
        `"${vehicle.id}" has a hand correction, which says it did not reach its planned end`,
      );
    }
    if (reached.has(vehicle.id)) {
      fail(reachedPath, `"${vehicle.id}" is already said to have reached it`);
    }
    const statement = readObject(
      outcome.plannedEndReached,
      reachedPath,
      ["event", "sources"],
      ["reportedTime", "reportedBy"],
    );
    if (statement.event !== vehicle.plannedEnd.event) {
      fail(
        `${reachedPath}.event`,
        `must be "${vehicle.plannedEnd.event}", the event of "${vehicle.id}"'s planned end point`,
      );
    }
    const sourcesPath = `${reachedPath}.sources`;
    const sources = readArray(statement.sources, sourcesPath);
    if (sources.length === 0)
      fail(sourcesPath, "must name at least one source");
    sources.forEach((source, sourceIndex) => {
      const sourcePath = `${sourcesPath}[${String(sourceIndex)}]`;
      readName(
        readObject(source, sourcePath, ["source"]).source,
        `${sourcePath}.source`,
      );
    });
    reached.set(vehicle.id, {
      event: vehicle.plannedEnd.event,
      ...readReportedTimeOf(
        statement.reportedTime,
        `${reachedPath}.reportedTime`,
      ),
      reportedBy:
        statement.reportedBy === undefined
          ? "hand-entered-report"
          : readOneOf(
              statement.reportedBy,
              `${reachedPath}.reportedBy`,
              PLANNED_END_REPORTERS,
            ),
    });
  });
  return reached;
}

/**
 * A reported time in a mission record, where `published` is true: a source
 * gives that time, to that precision. Any other is not read. Nor is one
 * marked `notForPublishing`, with the reason, such as a genuine report of
 * a planned end earlier than its planned time, which cannot be published
 * beside a trajectory that carries the vehicle there at that time: the
 * outcome is then published without a time, from the planned end.
 */
function readReportedTimeOf(
  value: unknown,
  path: string,
): { readonly reportedTime?: ReportedTime } {
  if (value === undefined) return {};
  const { published, notForPublishing } = readObject(
    value,
    path,
    ["published"],
    ["notForPublishing"],
  );
  if (!readBoolean(published, `${path}.published`)) return {};
  if (notForPublishing !== undefined) {
    // Prose for people, of any length; only that a reason is given is read.
    readText(
      notForPublishing,
      `${path}.notForPublishing`,
      Number.MAX_SAFE_INTEGER,
    );
    return {};
  }
  const reportedTime = readReportedTime(value, path);
  if (reportedTime === undefined) {
    fail(
      `${path}.precision`,
      `must be one of ${TIME_PRECISIONS.map((one) => `"${one}"`).join(", ")}`,
    );
  }
  return { reportedTime };
}

/**
 * Whether each hand correction's vehicle was lost, from its `vehicleLost`:
 *
 *     "vehicleLost": { "lost": true,
 *                      "sources": [{ "source": "https://…", "quote": "…" }] }
 *
 * `lost` is required, true for a vehicle destroyed and false for one that
 * came down intact somewhere other than planned; `sources`, where the
 * record can give them, say how that is known, each with its `source`.
 */
function readCorrectedVehicleLost(
  flown: unknown,
  plan: MissionPlan,
): ReadonlyMap<string, boolean> {
  const lost = new Map<string, boolean>();
  if (plan.handCorrections.length === 0) return lost;
  const flownPath = `${ROOT}.flown`;
  const correctionsPath = `${flownPath}.handCorrections`;
  const corrections = readArray(
    readObject(flown, flownPath, ["handCorrections"]).handCorrections,
    correctionsPath,
  );
  if (corrections.length !== plan.handCorrections.length) {
    fail(
      correctionsPath,
      "must be the hand corrections the mission's plan was read from",
    );
  }
  corrections.forEach((value, index) => {
    const path = `${correctionsPath}[${String(index)}]`;
    const planned = plan.handCorrections[index];
    const correction = readObject(value, path, ["vehicleId"], ["vehicleLost"]);
    if (planned === undefined || correction.vehicleId !== planned.vehicleId) {
      fail(
        `${path}.vehicleId`,
        "must be the hand correction the mission's plan read here",
      );
    }
    if (correction.vehicleLost === undefined) {
      fail(
        path,
        'is missing "vehicleLost", which says whether the vehicle was lost or came down intact somewhere other than planned',
      );
    }
    const lostPath = `${path}.vehicleLost`;
    const statement = readObject(
      correction.vehicleLost,
      lostPath,
      ["lost"],
      ["sources"],
    );
    if (statement.sources !== undefined) {
      const sourcesPath = `${lostPath}.sources`;
      const sources = readArray(statement.sources, sourcesPath);
      if (sources.length === 0) {
        fail(sourcesPath, "must name at least one source, or be left out");
      }
      sources.forEach((source, sourceIndex) => {
        const sourcePath = `${sourcesPath}[${String(sourceIndex)}]`;
        readName(
          readObject(source, sourcePath, ["source"]).source,
          `${sourcePath}.source`,
        );
      });
    }
    lost.set(
      planned.vehicleId,
      readBoolean(statement.lost, `${lostPath}.lost`),
    );
  });
  return lost;
}

/**
 * Reads what a mission page shows of a mission record (`data/missions/
 * <mission>.json`, parsed) beyond the plan `readMissionPlan` read from the
 * same record, and matches it to that plan. Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with paths starting `missionRecord`: a vehicle without a `name`; a
 * payload batch without `shownAt.event`, or one naming an event that does
 * not concern it; a `wording` that is empty or longer than a mission file
 * holds; vehicles, events or hand corrections that are not the plan's; or
 * a hand correction without a well-formed `vehicleLost` (see
 * `readCorrectedVehicleLost`); or a malformed `plannedEndReached` (see
 * `readPlannedEndsReached`); or a malformed `generated` marker (see
 * `readGenerated`).
 *
 * A `mission.spacexLink` that is not a mission id is refused too, as is a
 * `mission.id`, which a record may give in its place where SpaceX has no
 * link for the mission, and a record giving both or neither.
 *
 * Keys this reader does not need, such as sources and quotations, are
 * ignored.
 */
export function readMissionDisplay(
  json: unknown,
  plan: MissionPlan,
): MissionDisplay {
  const record = readObject(
    json,
    ROOT,
    ["mission", "vehicles", "events"],
    ["flown", "generated", "reviewed", "targetOrbit", "viewCenters"],
  );
  const missionPath = `${ROOT}.mission`;
  const mission = readObject(
    record.mission,
    missionPath,
    [],
    ["spacexLink", "id"],
  );
  const hasLink = Object.hasOwn(mission, "spacexLink");
  if (hasLink === Object.hasOwn(mission, "id")) {
    fail(
      missionPath,
      hasLink
        ? 'gives both "spacexLink" and "id"; a mission has one identity, SpaceX\'s link for it where it has one'
        : 'gives neither "spacexLink" nor "id"; a mission record names its mission by SpaceX\'s link for it, or by its own id where SpaceX has none',
    );
  }
  const identityKey = hasLink ? "spacexLink" : "id";
  const missionId = readMissionId(
    mission[identityKey],
    `${missionPath}.${identityKey}`,
  );

  const vehiclesPath = `${ROOT}.vehicles`;
  const vehicles = readArray(record.vehicles, vehiclesPath);
  if (vehicles.length !== plan.vehicles.length) {
    fail(vehiclesPath, "must be the vehicles the mission's plan was read from");
  }
  const vehicleNames = new Map<string, string>();
  const shownAtEvents = new Map<string, string>();
  const arrivals = new Map<string, { instantMs: number; source: string }>();
  vehicles.forEach((value, index) => {
    const path = `${vehiclesPath}[${String(index)}]`;
    const planned = plan.vehicles[index];
    const vehicle = readObject(
      value,
      path,
      ["id", "name"],
      ["shownAt", "arrival"],
    );
    if (planned === undefined || vehicle.id !== planned.id) {
      fail(`${path}.id`, "must be the vehicle the mission's plan read here");
    }
    vehicleNames.set(planned.id, readName(vehicle.name, `${path}.name`));
    if (vehicle.arrival !== undefined) {
      const arrivalPath = `${path}.arrival`;
      if (planned.kind !== "payload") {
        fail(arrivalPath, "only a payload's arrival is stated");
      }
      const arrival = readObject(vehicle.arrival, arrivalPath, [
        "instantUtc",
        "source",
      ]);
      arrivals.set(planned.id, {
        instantMs: readUtcMs(arrival.instantUtc, `${arrivalPath}.instantUtc`),
        source: readText(arrival.source, `${arrivalPath}.source`, 2000),
      });
    }
    if (planned.kind !== "payload-batch") return;
    const shownAtPath = `${path}.shownAt`;
    if (vehicle.shownAt === undefined) {
      fail(
        path,
        'is a payload batch, which needs "shownAt", the event at which it is shown',
      );
    }
    const shownAt = readObject(vehicle.shownAt, shownAtPath, ["event"]);
    const event = readName(shownAt.event, `${shownAtPath}.event`);
    if (
      !plan.events.some(
        ({ name, vehicleIds }) =>
          name === event && vehicleIds.includes(planned.id),
      )
    ) {
      fail(
        `${shownAtPath}.event`,
        `no event "${event}" concerns "${planned.id}"`,
      );
    }
    shownAtEvents.set(planned.id, event);
  });

  const eventsPath = `${ROOT}.events`;
  const events = readArray(record.events, eventsPath);
  if (events.length !== plan.events.length) {
    fail(eventsPath, "must be the events the mission's plan was read from");
  }
  const wordings = events.map((value, index) => {
    const path = `${eventsPath}[${String(index)}]`;
    const event = readObject(value, path, ["name"], ["wording"]);
    if (event.name !== plan.events[index]?.name) {
      fail(`${path}.name`, "must be the event the mission's plan read here");
    }
    return event.wording === undefined
      ? undefined
      : readText(
          event.wording,
          `${path}.wording`,
          PUBLISHED_FILE_LIMITS.maxWordingLength,
        );
  });

  return {
    missionId,
    ...readGenerated(record.generated, record.reviewed),
    vehicleNames,
    shownAtEvents,
    arrivals,
    wordings,
    correctedVehicleLost: readCorrectedVehicleLost(record.flown, plan),
    plannedEndsReached: readPlannedEndsReached(record.flown, plan),
    ...readOrbitTakenFrom(record.targetOrbit),
    ...readOrbitFromMeasurement(record.targetOrbit),
    ...readViewCenters(record.viewCenters),
  };
}

/**
 * The extra view centers a record names (`viewCenters`): a list of names
 * from `EXTRA_VIEW_CENTERS`, each once. A record is ours, so a name the
 * library does not know is refused, where a mission file's reader leaves
 * one out.
 */
function readViewCenters(value: unknown): {
  viewCenters?: readonly ExtraViewCenter[];
} {
  if (value === undefined) return {};
  const path = `${ROOT}.viewCenters`;
  const names = readArray(value, path);
  if (names.length === 0) fail(path, "must name a view center, or be left out");
  const centers = names.map((name, index) =>
    readOneOf(name, `${path}[${String(index)}]`, EXTRA_VIEW_CENTERS),
  );
  centers.forEach((center, index) => {
    if (centers.indexOf(center) !== index) {
      fail(`${path}[${String(index)}]`, `names "${center}" a second time`);
    }
  });
  return { viewCenters: centers };
}

/**
 * The payloads' measured orbit a record's target orbit was corrected from,
 * as `correctOrbitFromMeasurement` writes it (`targetOrbit.measuredOrbit`,
 * with its `by` and `epochUtc`); nothing where the record has no target
 * orbit or its orbit is not corrected. A corrected orbit that still names a
 * similar launch is refused: the orbit is then the mission's own.
 */
function readOrbitFromMeasurement(targetOrbit: unknown): {
  orbitFromMeasurement?: OrbitFromMeasurement;
} {
  if (targetOrbit === undefined) return {};
  const orbitPath = `${ROOT}.targetOrbit`;
  const { measuredOrbit, similarLaunch } = readObject(
    targetOrbit,
    orbitPath,
    [],
    ["measuredOrbit", "similarLaunch"],
  );
  if (measuredOrbit === undefined) return {};
  const path = `${orbitPath}.measuredOrbit`;
  if (similarLaunch !== undefined) {
    fail(
      path,
      "is given beside similarLaunch: an orbit corrected from the mission's own payloads is not taken from a similar launch",
    );
  }
  const measured = readObject(
    measuredOrbit,
    path,
    ["by", "epochUtc"],
    ["figuresBy"],
  );
  return {
    orbitFromMeasurement: {
      by: readOneOf(measured.by, `${path}.by`, ORBIT_MEASURERS),
      ...(measured.figuresBy === undefined
        ? {}
        : {
            figuresBy: readOneOf(
              measured.figuresBy,
              `${path}.figuresBy`,
              ORBIT_FIGURES_BY,
            ),
          }),
      epochMs: readUtcMs(measured.epochUtc, `${path}.epochUtc`),
    },
  };
}

/**
 * The similar launch a record's target orbit names, as rule 1 writes it
 * (`targetOrbit.similarLaunch`, with its `name` and `tZeroUtc`); nothing
 * where the record has no target orbit or its orbit names none. The plan's
 * reader reads the orbit itself.
 */
function readOrbitTakenFrom(targetOrbit: unknown): {
  orbitTakenFrom?: OrbitTakenFrom;
} {
  if (targetOrbit === undefined) return {};
  const orbitPath = `${ROOT}.targetOrbit`;
  const { similarLaunch } = readObject(
    targetOrbit,
    orbitPath,
    [],
    ["similarLaunch"],
  );
  if (similarLaunch === undefined) return {};
  const path = `${orbitPath}.similarLaunch`;
  const named = readObject(similarLaunch, path, ["name", "tZeroUtc"]);
  return {
    orbitTakenFrom: {
      name: readName(named.name, `${path}.name`),
      tZeroMs: readUtcMs(named.tZeroUtc, `${path}.tZeroUtc`),
    },
  };
}
