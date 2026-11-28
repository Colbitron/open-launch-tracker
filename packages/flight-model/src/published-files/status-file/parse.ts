import { at, parseJson } from "../../file-json";
import { MalformedTrajectoriesError } from "../../trajectory/well-formed";
import { fail, readObject, readOneOf } from "../../trajectory-file/read-json";
import { readPublishedPath } from "../addresses";
import { LIFECYCLE_STATES } from "../lifecycle-state";
import type { LifecycleState } from "../lifecycle-state";
import { PUBLISHED_FILE_LIMITS } from "../limits";
import {
  readFile,
  readInstantMs,
  readList,
  readMissionClockSeconds,
  readName,
  readRevision,
  readWholeNumber,
} from "../read";
import { STATUS_FILE_FORMAT, STATUS_FILE_VERSION } from "./format";
import {
  HAND_ENTERED_REPORT,
  OUTCOME_KINDS,
  OUTCOME_REPORTERS,
  SOURCE_IDS,
  T_ZERO_PRECISIONS,
  TIMING_SOURCES,
} from "./mission-status";
import type {
  Hold,
  MissionStatus,
  OutcomeReporter,
  ReportedOutcome,
  SourceId,
  TimingSource,
  TrajectoryFileRevision,
  TrajectoryUpgrade,
  TZeroPrecision,
} from "./mission-status";
import { readReportedTime, reportedTimeEndMs } from "./reported-time";

function readHold(value: unknown, path: string): Hold {
  const json = readObject(value, path, ["missionClockSeconds"]);
  const timePath = `${path}.missionClockSeconds`;
  const missionClockSeconds = readMissionClockSeconds(
    json.missionClockSeconds,
    timePath,
  );
  // A hold is a pause before liftoff (GLOSSARY.md, "Hold"), and the mission
  // clock is negative before liftoff; a countdown can stop at zero.
  if (missionClockSeconds > 0) {
    fail(
      timePath,
      `is ${String(missionClockSeconds)}; a hold is before liftoff, so at most 0`,
    );
  }
  const { maxHoldBeforeTZeroSeconds } = PUBLISHED_FILE_LIMITS;
  if (missionClockSeconds < -maxHoldBeforeTZeroSeconds) {
    fail(
      timePath,
      `is ${String(missionClockSeconds)}; a countdown is held at most ${String(maxHoldBeforeTZeroSeconds)} s before T-zero`,
    );
  }
  return { missionClockSeconds };
}

/**
 * Reads who reported an outcome. A value this version does not know is kept
 * as text, so that a new reporter keeps the version.
 */
function readReporter(value: unknown, path: string): OutcomeReporter {
  const text = readName(value, path);
  return (
    OUTCOME_REPORTERS.find((known) => known === text) ?? {
      otherSource: text,
    }
  );
}

/** The keys an outcome of a known kind may hold, beside its kind and reporter. */
const OUTCOME_KEYS = [
  "canceledTZero",
  "vehicleId",
  "missionClockSeconds",
  "event",
  "reportedTime",
] as const;

/**
 * The keys each known kind holds, beside its kind and reporter; a key of
 * another kind is refused, since its meaning would be lost.
 */
const KEYS_OF: Readonly<
  Record<
    (typeof OUTCOME_KINDS)[number],
    readonly (typeof OUTCOME_KEYS)[number][]
  >
> = {
  scrub: ["canceledTZero"],
  "vehicle-lost": ["vehicleId", "missionClockSeconds"],
  "vehicle-as-planned": ["vehicleId", "event", "reportedTime"],
  "vehicle-not-as-planned": ["vehicleId", "reportedTime"],
};

/** The keys each known kind must hold. */
const REQUIRED_KEYS_OF: Readonly<
  Record<
    (typeof OUTCOME_KINDS)[number],
    readonly (typeof OUTCOME_KEYS)[number][]
  >
> = {
  scrub: [],
  "vehicle-lost": ["vehicleId", "missionClockSeconds"],
  "vehicle-as-planned": ["vehicleId", "event"],
  "vehicle-not-as-planned": ["vehicleId"],
};

/** What each known kind is called in a message. */
const CALLED: Readonly<Record<(typeof OUTCOME_KINDS)[number], string>> = {
  scrub: "scrub",
  "vehicle-lost": "lost vehicle",
  "vehicle-as-planned": "vehicle as planned",
  "vehicle-not-as-planned": "vehicle not as planned",
};

/**
 * The kinds the site's own two labels can report, since each names how an
 * outcome got into the data folder: a hand correction corrects a vehicle's
 * trajectory, so it reports a vehicle lost or not as planned and nothing
 * else; a hand-entered report is not a correction, so it reports a scrub
 * or a vehicle as planned, and a vehicle lost or not as planned, which
 * needs its corrected trajectory, comes from a hand correction instead.
 * Every other reporter, known or not, may report any kind, so the rule
 * closes nothing to sources added later.
 */
const KINDS_REPORTED_BY: ReadonlyMap<
  string,
  readonly (typeof OUTCOME_KINDS)[number][]
> = new Map([
  ["hand-correction", ["vehicle-lost", "vehicle-not-as-planned"]],
  [HAND_ENTERED_REPORT, ["scrub", "vehicle-as-planned"]],
]);

function checkReporterOfKind(
  reportedBy: OutcomeReporter,
  kind: (typeof OUTCOME_KINDS)[number],
  path: string,
): void {
  const label =
    typeof reportedBy === "string" ? reportedBy : reportedBy.otherSource;
  const kinds = KINDS_REPORTED_BY.get(label);
  if (kinds !== undefined && !kinds.includes(kind)) {
    fail(
      path,
      `"${label}" reports only ${kinds.map((one) => `"${one}"`).join(" or ")}, not "${kind}"`,
    );
  }
}

function readOutcome(value: unknown, path: string): ReportedOutcome {
  const json = readObject(value, path, ["kind", "reportedBy"], OUTCOME_KEYS);
  const reportedKind = readName(json.kind, `${path}.kind`);
  const reportedBy = readReporter(json.reportedBy, `${path}.reportedBy`);
  const kind = OUTCOME_KINDS.find((known) => known === reportedKind);
  // An outcome of a kind this version does not know is kept, not refused:
  // a page says that something was reported that it cannot describe.
  // Nothing but its kind and reporter is read, since this version cannot
  // know what its other keys mean.
  if (kind === undefined) {
    return { kind: "uninterpreted", reportedKind, reportedBy };
  }
  checkReporterOfKind(reportedBy, kind, `${path}.reportedBy`);
  for (const key of OUTCOME_KEYS) {
    if (!KEYS_OF[kind].includes(key) && key in json) {
      fail(path, `a ${kind} has no "${key}"`);
    }
  }
  for (const key of REQUIRED_KEYS_OF[kind]) {
    if (!(key in json)) fail(path, `a ${CALLED[kind]} needs "${key}"`);
  }
  if (kind === "scrub") {
    return {
      kind,
      reportedBy,
      ...(json.canceledTZero === undefined
        ? {}
        : {
            canceledTZeroMs: readInstantMs(
              json.canceledTZero,
              `${path}.canceledTZero`,
            ),
          }),
    };
  }
  const vehicleId = readName(json.vehicleId, `${path}.vehicleId`);
  if (kind === "vehicle-lost") {
    const timePath = `${path}.missionClockSeconds`;
    const missionClockSeconds = readMissionClockSeconds(
      json.missionClockSeconds,
      timePath,
    );
    // live-mode.md: "Failure after liftoff".
    if (missionClockSeconds < 0) {
      fail(
        timePath,
        `is ${String(missionClockSeconds)}; a vehicle is lost after liftoff, so at least 0`,
      );
    }
    return { kind, reportedBy, vehicleId, missionClockSeconds };
  }
  // A reported time of a precision this version does not know is left out.
  const reportedTime =
    json.reportedTime === undefined
      ? undefined
      : readReportedTime(json.reportedTime, `${path}.reportedTime`);
  const time = reportedTime === undefined ? {} : { reportedTime };
  return kind === "vehicle-as-planned"
    ? {
        kind,
        reportedBy,
        vehicleId,
        event: readName(json.event, `${path}.event`),
        ...time,
      }
    : { kind, reportedBy, vehicleId, ...time };
}

function readOutcomes(
  value: unknown,
  path: string,
  lifecycleState: LifecycleState,
  tZeroMs: number | undefined,
): readonly ReportedOutcome[] {
  const outcomes = readList(value, path, PUBLISHED_FILE_LIMITS.maxVehicles).map(
    (outcome, index) => readOutcome(outcome, at(path, index)),
  );
  const canceledTZerosMs = new Set<number>();
  // Each vehicle's one outcome, by vehicle id, with where it is.
  const ofVehicle = new Map<string, string>();
  outcomes.forEach((outcome, index) => {
    const outcomePath = at(path, index);
    switch (outcome.kind) {
      case "scrub":
        // live-mode.md: "the mission stays Upcoming". A publisher removes
        // the scrubs at liftoff; see the package README.
        if (lifecycleState !== "Upcoming") {
          fail(
            outcomePath,
            "a scrub is reported only while the mission is Upcoming",
          );
        }
        // Each attempt is scrubbed once.
        if (outcome.canceledTZeroMs !== undefined) {
          if (canceledTZerosMs.has(outcome.canceledTZeroMs)) {
            fail(
              `${outcomePath}.canceledTZero`,
              "a second scrub of the attempt at this T-zero",
            );
          }
          canceledTZerosMs.add(outcome.canceledTZeroMs);
        }
        return;
      case "vehicle-lost":
      case "vehicle-as-planned":
      case "vehicle-not-as-planned": {
        // How a vehicle's part ended is known only after liftoff.
        if (lifecycleState === "Upcoming") {
          fail(
            outcomePath,
            outcome.kind === "vehicle-lost"
              ? "a vehicle is lost only after liftoff, so the mission cannot be Upcoming"
              : "a vehicle's part ends only after liftoff, so the mission cannot be Upcoming",
          );
        }
        // A vehicle's part ends once, in one way.
        const earlier = ofVehicle.get(outcome.vehicleId);
        if (earlier !== undefined) {
          fail(
            outcomePath,
            `vehicle "${outcome.vehicleId}" already has an outcome, at ${earlier}`,
          );
        }
        ofVehicle.set(outcome.vehicleId, outcomePath);
        if (
          outcome.kind !== "vehicle-lost" &&
          outcome.reportedTime !== undefined &&
          tZeroMs !== undefined &&
          reportedTimeEndMs(outcome.reportedTime) <= tZeroMs
        ) {
          fail(
            `${outcomePath}.reportedTime`,
            "ends before T-zero; a vehicle's part ends after liftoff",
          );
        }
        return;
      }
      case "uninterpreted":
        return;
    }
  });
  return outcomes;
}

function readUpgrade(
  value: unknown,
  path: string,
  latestRevision: number,
): TrajectoryUpgrade {
  const json = readObject(value, path, ["vehicleId", "revision"]);
  return {
    vehicleId: readName(json.vehicleId, `${path}.vehicleId`),
    // Revision 1 is the first file, so an upgrade comes in revision 2 or
    // later, and no later than the current file.
    revision: readWholeNumber(
      json.revision,
      `${path}.revision`,
      2,
      latestRevision,
    ),
  };
}

function readTrajectoryFile(
  value: unknown,
  path: string,
): TrajectoryFileRevision {
  const json = readObject(value, path, ["path", "revision", "upgraded"]);
  const revision = readRevision(json.revision, `${path}.revision`);
  const upgradedPath = `${path}.upgraded`;
  const vehicleIds = new Set<string>();
  const upgraded = readList(
    json.upgraded,
    upgradedPath,
    PUBLISHED_FILE_LIMITS.maxVehicles,
  ).map((upgrade, index) => {
    const upgradePath = at(upgradedPath, index);
    const read = readUpgrade(upgrade, upgradePath, revision);
    if (vehicleIds.has(read.vehicleId)) {
      fail(upgradePath, `a second entry for vehicle "${read.vehicleId}"`);
    }
    vehicleIds.add(read.vehicleId);
    return read;
  });
  // A revision may upgrade no trajectory: one that changes only events, or
  // removes a vehicle's trajectory, or adds a key, is a new file at a new
  // address with nothing upgraded. So nothing ties `upgraded` to the
  // current revision beyond the range read above (the package README,
  // "The status file").
  return {
    path: readPublishedPath(json.path, `${path}.path`),
    revision,
    upgraded,
  };
}

/**
 * Reads when each source last answered. It is diagnostic, so an entry that
 * cannot be read is left out and the rest are kept, rather than refuse the
 * whole file; a source this reader does not know is ignored.
 */
function readSourcesLastAnswered(
  value: unknown,
  path: string,
): Readonly<Partial<Record<SourceId, number>>> {
  const json = readObject(value, path, [], SOURCE_IDS);
  const lastAnswered: Partial<Record<SourceId, number>> = {};
  for (const source of SOURCE_IDS) {
    if (!(source in json)) continue;
    try {
      lastAnswered[source] = readInstantMs(json[source], `${path}.${source}`);
    } catch (error) {
      if (!(error instanceof MalformedTrajectoriesError)) throw error;
    }
  }
  return lastAnswered;
}

/**
 * T-zero's precision, which a file must give exactly when it gives T-zero,
 * so that a T-zero known only to the minute is never read as one known to
 * the second. A closed set: a precision this reader does not know refuses
 * the file.
 */
function readTZeroPrecision(
  value: unknown,
  tZeroMs: number | undefined,
): TZeroPrecision | undefined {
  if (tZeroMs === undefined) {
    if (value !== undefined) {
      fail("file.tZeroPrecision", 'must be absent when "tZero" is');
    }
    return undefined;
  }
  if (value === undefined) {
    fail("file", 'needs "tZeroPrecision" beside "tZero"');
  }
  return readOneOf(value, "file.tZeroPrecision", T_ZERO_PRECISIONS);
}

/**
 * The rules that tie T-zero, the timing source, a hold and scrubs to the
 * lifecycle state, from live-mode.md ("Timing sources, in order"; "Holds,
 * scrubs and failures") and the glossary.
 */
function checkTiming(
  lifecycleState: LifecycleState,
  timingSource: TimingSource | undefined,
  tZeroMs: number | undefined,
  hold: Hold | undefined,
  outcomes: readonly ReportedOutcome[],
): void {
  if (lifecycleState === "Upcoming") {
    if (timingSource === undefined) {
      fail("file", 'an Upcoming mission needs "timingSource"');
    }
    // "Neither available: show 'live timing unavailable' ... Never guess."
    if (timingSource === "none" && tZeroMs !== undefined) {
      fail("file.tZero", 'must be absent while "timingSource" is "none"');
    }
    if (timingSource !== "none" && tZeroMs === undefined) {
      fail("file", `needs "tZero" while "timingSource" is "${timingSource}"`);
    }
    if (hold === undefined) return;
    // Only SpaceX's countdown has a clock that can be held; Launch Library
    // 2 gives a scheduled time and no held value. The file keeps the
    // countdown's T-zero through the hold, so the page can still place the
    // mission's live window, and carries the new one when it resumes.
    if (timingSource !== "spacex-countdown") {
      fail(
        "file.hold",
        `needs "timingSource" "spacex-countdown", the only source of a held clock value, not "${timingSource}"`,
      );
    }
    // A scrubbed attempt is not held. A scrub of an earlier attempt, at
    // another T-zero, says nothing about this one.
    outcomes.forEach((outcome, index) => {
      if (
        outcome.kind === "scrub" &&
        (outcome.canceledTZeroMs === undefined ||
          outcome.canceledTZeroMs === tZeroMs)
      ) {
        fail(
          "file.hold",
          `cannot be beside file.outcomes[${String(index)}], a scrub that ${outcome.canceledTZeroMs === undefined ? "may concern" : "canceled"} the current T-zero`,
        );
      }
    });
    return;
  }
  // After liftoff T-zero is the actual moment, which is always known and no
  // longer changes.
  if (tZeroMs === undefined) {
    fail("file", `an ${lifecycleState} mission needs "tZero"`);
  }
  if (timingSource === "none") {
    fail(
      "file.timingSource",
      `cannot be "none" once the mission is ${lifecycleState}: its T-zero is known`,
    );
  }
  if (hold !== undefined) {
    fail(
      "file.hold",
      `a hold is a pause before liftoff, so an ${lifecycleState} mission has none`,
    );
  }
}

/**
 * Reads a mission's status file from untrusted text. Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with every path starting at `file`, such as `file.outcomes[0].kind`.
 * Keys it does not know are ignored and never copied; an outcome of a kind
 * it does not know, or from a reporter it does not know, is kept; an entry
 * of `sourcesLastAnswered` it cannot read is left out.
 *
 * It cannot check what lies in other files: that each vehicle id is one of
 * the mission's vehicles, or that the trajectory file exists. See
 * `crossFileInconsistencies`.
 */
export function parseStatusFile(text: string): MissionStatus {
  const { maxStatusFileBytes } = PUBLISHED_FILE_LIMITS;
  // A UTF-16 code unit is at least one byte of UTF-8, so a text longer than
  // this in code units is longer in bytes too.
  if (text.length > maxStatusFileBytes) {
    fail(
      "file",
      `is ${String(text.length)} characters long; a status file is at most ${String(maxStatusFileBytes)} bytes`,
    );
  }
  const file = readFile(
    parseJson(text),
    STATUS_FILE_FORMAT,
    STATUS_FILE_VERSION,
    [
      "lifecycleState",
      "missionFileRevision",
      "outcomes",
      "sourcesLastAnswered",
    ],
    ["tZero", "tZeroPrecision", "hold", "timingSource", "trajectoryFile"],
  );
  const lifecycleState = readOneOf(
    file.lifecycleState,
    "file.lifecycleState",
    LIFECYCLE_STATES,
  );
  const missionFileRevision = readRevision(
    file.missionFileRevision,
    "file.missionFileRevision",
  );
  const tZeroMs =
    file.tZero === undefined
      ? undefined
      : readInstantMs(file.tZero, "file.tZero");
  const hold =
    file.hold === undefined ? undefined : readHold(file.hold, "file.hold");
  const timingSource =
    file.timingSource === undefined
      ? undefined
      : readOneOf(file.timingSource, "file.timingSource", TIMING_SOURCES);
  const outcomes = readOutcomes(
    file.outcomes,
    "file.outcomes",
    lifecycleState,
    tZeroMs,
  );
  checkTiming(lifecycleState, timingSource, tZeroMs, hold, outcomes);
  const tZeroPrecision = readTZeroPrecision(file.tZeroPrecision, tZeroMs);
  const trajectoryFile =
    file.trajectoryFile === undefined
      ? undefined
      : readTrajectoryFile(file.trajectoryFile, "file.trajectoryFile");
  return {
    lifecycleState,
    missionFileRevision,
    ...(tZeroMs === undefined || tZeroPrecision === undefined
      ? {}
      : { tZeroMs, tZeroPrecision }),
    ...(hold === undefined ? {} : { hold }),
    ...(timingSource === undefined ? {} : { timingSource }),
    outcomes,
    ...(trajectoryFile === undefined ? {} : { trajectoryFile }),
    sourcesLastAnsweredMs: readSourcesLastAnswered(
      file.sourcesLastAnswered,
      "file.sourcesLastAnswered",
    ),
  };
}
