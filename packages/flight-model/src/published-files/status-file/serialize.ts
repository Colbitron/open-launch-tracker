import { fail } from "../../trajectory-file/read-json";
import { PUBLISHED_FILE_LIMITS } from "../limits";
import { instantJson, roundedMissionClockSeconds } from "../read";
import type { StatusFileJson, StatusOutcomeJson } from "./format";
import { STATUS_FILE_FORMAT, STATUS_FILE_VERSION } from "./format";
import { OUTCOME_KINDS, OUTCOME_REPORTERS, SOURCE_IDS } from "./mission-status";
import type {
  MissionStatus,
  OutcomeReporter,
  ReportedOutcome,
  SourceId,
} from "./mission-status";
import { parseStatusFile } from "./parse";
import { reportedTimeJson } from "./reported-time";

/**
 * Writes who reported an outcome. A reporter kept as text must not be one
 * this version knows, or the file would read back as a different value.
 */
function reporterJson(reporter: OutcomeReporter, path: string): string {
  if (typeof reporter === "string") return reporter;
  const text = reporter.otherSource;
  if (OUTCOME_REPORTERS.some((known) => known === text)) {
    fail(path, `is a known reporter, "${text}", given as another source`);
  }
  return text;
}

function outcomeJson(
  outcome: ReportedOutcome,
  index: number,
): StatusOutcomeJson {
  const path = `outcomes[${String(index)}]`;
  const reportedBy = reporterJson(outcome.reportedBy, `${path}.reportedBy`);
  switch (outcome.kind) {
    case "scrub":
      return {
        kind: outcome.kind,
        reportedBy,
        ...(outcome.canceledTZeroMs === undefined
          ? {}
          : {
              canceledTZero: instantJson(
                outcome.canceledTZeroMs,
                `${path}.canceledTZeroMs`,
              ),
            }),
      };
    case "vehicle-lost":
      return {
        kind: outcome.kind,
        reportedBy,
        vehicleId: outcome.vehicleId,
        missionClockSeconds: roundedMissionClockSeconds(
          outcome.missionClockSeconds,
        ),
      };
    case "vehicle-as-planned":
    case "vehicle-not-as-planned": {
      const time =
        outcome.reportedTime === undefined
          ? {}
          : {
              reportedTime: reportedTimeJson(
                outcome.reportedTime,
                `${path}.reportedTime`,
              ),
            };
      return outcome.kind === "vehicle-as-planned"
        ? {
            kind: outcome.kind,
            reportedBy,
            vehicleId: outcome.vehicleId,
            event: outcome.event,
            ...time,
          }
        : {
            kind: outcome.kind,
            reportedBy,
            vehicleId: outcome.vehicleId,
            ...time,
          };
    }
    case "uninterpreted":
      // Likewise, a kind kept as text must not be one this version knows.
      if (OUTCOME_KINDS.some((known) => known === outcome.reportedKind)) {
        fail(
          `${path}.reportedKind`,
          `is a kind this version interprets, "${outcome.reportedKind}"`,
        );
      }
      return { kind: outcome.reportedKind, reportedBy };
  }
}

/** The known sources, in a fixed order, so the same status writes the same text. */
function sourcesJson(
  lastAnsweredMs: MissionStatus["sourcesLastAnsweredMs"],
): Partial<Record<SourceId, string>> {
  const json: Partial<Record<SourceId, string>> = {};
  for (const source of SOURCE_IDS) {
    const ms = lastAnsweredMs[source];
    if (ms !== undefined) {
      json[source] = instantJson(ms, `sourcesLastAnsweredMs.${source}`);
    }
  }
  return json;
}

/** The length of a text in bytes of UTF-8. */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    bytes +=
      codePoint < 0x80
        ? 1
        : codePoint < 0x800
          ? 2
          : codePoint < 0x10000
            ? 3
            : 4;
  }
  return bytes;
}

/**
 * Writes a mission's status as a version-1 status file: compact JSON, with
 * mission-clock times rounded to the millisecond and instants written as
 * ISO 8601 UTC date-times. The file holds no time of writing, so a status
 * that has not changed writes the same bytes.
 *
 * Throws a `MalformedTrajectoriesError` rather than write a file no reader
 * would accept: for an instant that is not a whole number of milliseconds
 * in the range the files hold, or text kept from an unknown value that is
 * a known one, or a reported time finer than its precision, naming its
 * path in the status; for a file over
 * `PUBLISHED_FILE_LIMITS.maxStatusFileBytes`; and for anything else the
 * reader refuses, naming its path in the file, found by reading the
 * finished file back.
 */
export function serializeStatusFile(status: MissionStatus): string {
  const { hold, timingSource, trajectoryFile, tZeroMs, tZeroPrecision } =
    status;
  if ((tZeroMs === undefined) !== (tZeroPrecision === undefined)) {
    fail(
      tZeroMs === undefined ? "tZeroPrecision" : "tZeroMs",
      tZeroMs === undefined
        ? 'must be absent when "tZeroMs" is'
        : 'needs "tZeroPrecision" beside it',
    );
  }
  const file: StatusFileJson = {
    format: STATUS_FILE_FORMAT,
    version: STATUS_FILE_VERSION,
    lifecycleState: status.lifecycleState,
    missionFileRevision: status.missionFileRevision,
    ...(tZeroMs === undefined
      ? {}
      : { tZero: instantJson(tZeroMs, "tZeroMs") }),
    ...(tZeroPrecision === undefined ? {} : { tZeroPrecision }),
    ...(hold === undefined
      ? {}
      : {
          hold: {
            missionClockSeconds: roundedMissionClockSeconds(
              hold.missionClockSeconds,
            ),
          },
        }),
    ...(timingSource === undefined ? {} : { timingSource }),
    outcomes: status.outcomes.map(outcomeJson),
    ...(trajectoryFile === undefined
      ? {}
      : {
          trajectoryFile: {
            path: trajectoryFile.path,
            revision: trajectoryFile.revision,
            upgraded: trajectoryFile.upgraded.map(
              ({ vehicleId, revision }) => ({
                vehicleId,
                revision,
              }),
            ),
          },
        }),
    sourcesLastAnswered: sourcesJson(status.sourcesLastAnsweredMs),
  };
  const text = JSON.stringify(file);
  const bytes = utf8ByteLength(text);
  const { maxStatusFileBytes } = PUBLISHED_FILE_LIMITS;
  if (bytes > maxStatusFileBytes) {
    fail(
      "file",
      `would be ${String(bytes)} bytes; a status file is at most ${String(maxStatusFileBytes)}`,
    );
  }
  parseStatusFile(text);
  return text;
}
