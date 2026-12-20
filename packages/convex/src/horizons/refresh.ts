/**
 * The Horizons job's rules, pure:
 *
 * - What an answer means (`readAnswer`): a vector table the flight model's
 *   reader reads, of the target asked, stating its revision and its last
 *   tracking data; anything else stops the source.
 * - Whether a run fetches the tables (`afterProbe`): only when the first
 *   request's header differs from the solution in use, or that solution's
 *   path ends within `REFETCH_WHEN_ENDING_WITHIN_MS`.
 * - Which solution is in use (`solutionInUse`): the data folder's file or
 *   the job's stored one, whichever was fetched later.
 * - How the published states are stored: as 64-bit floats, seven to a
 *   state (`encodeStates`, `decodeStates`), with a digest of their text
 *   (`trackedText`).
 * - Whether the Moon's table is asked for (`moonWanted`): only when the one
 *   in use ends less than `MOON_PAST_PATH_MS` after the mission's path; and
 *   what its answer means (`readMoonAnswer`), its states stored the same
 *   way (`moonText`).
 */
import {
  HorizonsResponseError,
  horizonsApiVersionProblem,
  lastMeasurementMsOf,
  parseHorizonsVectors,
  type HorizonsState,
  type HorizonsVectorTable,
} from "@open-launch-tracker/flight-model";
import { classifyStatus, describeOutcome } from "../source-state";
import {
  MOON_PAST_PATH_MS,
  REFETCH_WHEN_ENDING_WITHIN_MS,
  requestName,
  type RefreshedMission,
  type RequestName,
} from "./requests";

/** What a table's header says of the solution: what makes two solutions the same. */
export interface SolutionHeader {
  revised: string;
  trajectoryStatement: string;
  trajectoryFiles: { name: string; startTdb: string; endTdb: string }[];
}

/** The header as one string, to compare. */
export function headerKey(header: SolutionHeader): string {
  return JSON.stringify([
    header.revised,
    header.trajectoryStatement,
    header.trajectoryFiles.map(({ name, startTdb, endTdb }) => [
      name,
      startTdb,
      endTdb,
    ]),
  ]);
}

/** The header of a table that read. */
export function headerOf(
  table: HorizonsVectorTable & { revised: string; trajectoryStatement: string },
): SolutionHeader {
  return {
    revised: table.revised,
    trajectoryStatement: table.trajectoryStatement,
    trajectoryFiles: table.trajectoryFiles.map(
      ({ name, startTdb, endTdb }) => ({ name, startTdb, endTdb }),
    ),
  };
}

/** What stops the source, as the CelesTrak job's stops are raised. */
export interface Stop {
  kind: "blocked" | "rateLimited" | "stoppedOnAnswer";
  message: string;
}

/** What one request gave, as the job reads it. */
export type AnswerRead =
  | {
      kind: "read";
      table: HorizonsVectorTable;
      header: SolutionHeader;
      lastMeasurementMs: number;
    }
  /** Anything but a table that reads: the source stops. */
  | { kind: "stop"; stop: Stop }
  /** No complete answer: nothing was sent, so nothing stops; the next run tries again. */
  | { kind: "noAnswer"; message: string };

/** What the fetcher received, as `fetchAnswer` gives it. */
export type Received =
  | { kind: "body"; status: number; text: string | null }
  | {
      kind: "status";
      status: number;
      retryAfter: string | null;
      location: string | null;
    }
  | { kind: "tooLarge"; maxBytes: number }
  | { kind: "networkFailure"; reason: string };

const THEN =
  "The last good positions are kept, and fetching from Horizons has stopped until the maintainer clears the stop.";
const MOON_THEN =
  "The Moon's last good positions are kept, and fetching from Horizons has stopped until the maintainer clears the stop.";

/** A table that read, or what stops the run instead. */
type TableRead =
  | { kind: "table"; table: HorizonsVectorTable }
  | Exclude<AnswerRead, { kind: "read" }>;

/**
 * What an answer is, before what is asked of its table: a table the
 * flight model's reader reads, measured from Earth's center. Horizons
 * reports its own errors as text with HTTP status 200 and no table
 * (`parseHorizonsVectors` refuses it, with the text's first lines), so a
 * refused 200 stops the source as any other answer but a table does: a
 * status that is not 200, a redirect, a rate limit, a 503, a body too
 * large or not UTF-8, or of an API version the project does not read
 * (`horizonsApiVersionProblem`). Nothing is asked again in the run.
 */
function readTable(
  what: string,
  received: Received,
  nowMs: number,
  then = THEN,
): TableRead {
  const stop = (message: string, kind: Stop["kind"] = "stoppedOnAnswer") => ({
    kind: "stop" as const,
    stop: { kind, message: `${what}: ${message} ${then}` },
  });
  switch (received.kind) {
    case "networkFailure":
      return {
        kind: "noAnswer",
        message: `${what}: no complete answer (${received.reason}). ${then === THEN ? "The last good positions are kept" : "The Moon's last good positions are kept"}; the next run asks again.`,
      };
    case "tooLarge":
      return stop(
        `the answer is larger than ${String(received.maxBytes)} bytes, so it was not read.`,
      );
    case "status": {
      const outcome = classifyStatus(received.status, received, nowMs);
      if (outcome === "success") {
        return stop(`Horizons answered HTTP ${String(received.status)}.`);
      }
      const kind =
        outcome.kind === "blocked"
          ? "blocked"
          : outcome.kind === "rateLimited"
            ? "rateLimited"
            : "stoppedOnAnswer";
      return stop(
        `${describeOutcome(outcome)}${outcome.kind === "serverError" ? " Horizons may be busy or down for maintenance." : ""}`,
        kind,
      );
    }
    case "body":
      break;
  }
  if (received.status !== 200) {
    return stop(
      `Horizons answered HTTP ${String(received.status)}, a success but not the 200 the job reads.`,
    );
  }
  if (received.text === null) {
    return stop("the answer is not UTF-8 text.");
  }
  // JPL asks every client to check the API's version (the flight-model
  // library's horizons/api-version.ts): another, or none, is refused
  // before the text is read.
  const versionProblem = horizonsApiVersionProblem(received.text);
  if (versionProblem !== undefined) return stop(`${versionProblem}.`);
  let table: HorizonsVectorTable;
  try {
    table = parseHorizonsVectors(received.text);
  } catch (error) {
    if (!(error instanceof HorizonsResponseError)) throw error;
    return stop(
      `Horizons' answer is not a table the reader reads: ${bounded(error.message)}`,
    );
  }
  if (table.center.kind !== "body center") {
    return stop("the table is not measured from Earth's center.");
  }
  return { kind: "table", table };
}

/**
 * What an answer about the mission's payload means: a table that reads
 * (`readTable`), of the target asked, stating its revision and its last
 * tracking data; anything else stops the source.
 */
export function readAnswer(
  mission: RefreshedMission,
  name: RequestName,
  received: Received,
  nowMs: number,
): AnswerRead {
  const what = requestName(mission, name);
  const read = readTable(what, received, nowMs);
  if (read.kind !== "table") return read;
  const { table } = read;
  const stop = (message: string) => ({
    kind: "stop" as const,
    stop: {
      kind: "stoppedOnAnswer" as const,
      message: `${what}: ${message} ${THEN}`,
    },
  });
  if (table.targetId !== mission.targetId) {
    return stop(
      `the table is of target ${bounded(table.targetId)}, not ${mission.targetId}.`,
    );
  }
  const { revised, trajectoryStatement } = table;
  const lastMeasurementMs = lastMeasurementMsOf(table);
  if (
    revised === undefined ||
    trajectoryStatement === undefined ||
    lastMeasurementMs === undefined
  ) {
    return stop(
      'the header no longer states its revision and "Last tracking data was …", which the label of every position takes its date from.',
    );
  }
  return {
    kind: "read",
    table,
    header: headerOf({ ...table, revised, trajectoryStatement }),
    lastMeasurementMs,
  };
}

/** What the Moon's table means, as the job reads it. */
export type MoonRead =
  | { kind: "read"; table: HorizonsVectorTable }
  | Exclude<AnswerRead, { kind: "read" }>;

/**
 * What the answer for the Moon's table means: a table that reads
 * (`readTable`), of the Moon (301), with a state at every step of the span
 * asked for and no other, from its start to its stop (`moonSpan`), which
 * runs past where the Moon is wanted to; anything else stops the source,
 * as for the payload's tables. A state missing from the grid would be
 * filled by interpolating over the gap, which puts the Moon far from
 * where it was.
 */
export function readMoonAnswer(
  mission: RefreshedMission,
  received: Received,
  nowMs: number,
  span: { startMs: number; stopMs: number; stepMs: number },
): MoonRead {
  const what = requestName(mission, "moon");
  const read = readTable(what, received, nowMs, MOON_THEN);
  if (read.kind !== "table") return read;
  const { table } = read;
  const stop = (message: string): MoonRead => ({
    kind: "stop",
    stop: {
      kind: "stoppedOnAnswer",
      message: `${what}: ${message} ${MOON_THEN}`,
    },
  });
  if (table.targetId !== "301") {
    return stop(`the table is of target ${bounded(table.targetId)}, not 301.`);
  }
  const steps = Math.round((span.stopMs - span.startMs) / span.stepMs);
  const onGrid =
    table.states.length === steps + 1 &&
    table.states.every(
      ({ instantMs }, index) =>
        instantMs === span.startMs + index * span.stepMs,
    );
  if (!onGrid) {
    return stop(
      `the table does not give a state every ${String(span.stepMs / 3_600_000)} hours from ${new Date(span.startMs).toISOString()} to ${new Date(span.stopMs).toISOString()}, and no other: it gives ${String(table.states.length)} states, where ${String(steps + 1)} were asked for.`,
    );
  }
  return { kind: "read", table };
}

/**
 * Whether the Moon's table is asked for: only when the one in use, the
 * data folder's or the job's stored one, whichever was fetched later,
 * ends less than `MOON_PAST_PATH_MS` after the end of the mission's path
 * in use, to which it is then wanted.
 */
export function moonWanted(
  pathEndMs: number,
  moonEndMs: number,
): { wanted: false } | { wanted: true; untilMs: number } {
  const untilMs = pathEndMs + MOON_PAST_PATH_MS;
  return moonEndMs >= untilMs ? { wanted: false } : { wanted: true, untilMs };
}

/**
 * The text of the Moon's stored positions, whose SHA-256 is their digest
 * and which joins the data the publisher hashes in place of the data
 * folder's file of them.
 */
export function moonText(states: readonly HorizonsState[]): string {
  return JSON.stringify({
    from: "horizons job",
    bodyId: "moon",
    states: states.map(({ instantMs, positionM, velocityMPerS }) => [
      instantMs,
      ...positionM,
      ...velocityMPerS,
    ]),
  });
}

/** A message from elsewhere, short enough to store. */
function bounded(message: string): string {
  return message.length > 400 ? `${message.slice(0, 400)}…` : message;
}

/** A solution of the Tracked positions: the data folder's or the job's. */
export interface Solution {
  headerKey: string;
  /** The last state's instant. */
  endMs: number;
  /** When its tables were fetched: the latest of them. */
  fetchedAtMs: number;
}

/**
 * The solution the publisher uses and the job compares with: the job's
 * stored one where it was fetched after the data folder's file, which a
 * command writes from tables fetched by hand; otherwise the file's, and
 * the stored one is not read.
 */
export function solutionInUse<S extends Solution>(
  dataFile: Solution,
  stored: S | null,
): { from: "dataFile"; solution: Solution } | { from: "stored"; solution: S } {
  return stored !== null && stored.fetchedAtMs > dataFile.fetchedAtMs
    ? { from: "stored", solution: stored }
    : { from: "dataFile", solution: dataFile };
}

/**
 * Whether the tables are fetched, after the first request: when its header
 * differs from the solution in use, or that solution's path ends within
 * `REFETCH_WHEN_ENDING_WITHIN_MS` of the present.
 */
export function afterProbe(
  inUse: Solution,
  probe: SolutionHeader,
  nowMs: number,
): { fetch: false; why: string } | { fetch: true; why: string } {
  if (headerKey(probe) !== inUse.headerKey) {
    return {
      fetch: true,
      why: `Horizons' header differs from the solution in use: "Revised: ${probe.revised}", "${probe.trajectoryStatement}".`,
    };
  }
  if (inUse.endMs - nowMs < REFETCH_WHEN_ENDING_WITHIN_MS) {
    return {
      fetch: true,
      why: `The header is unchanged, but the path in use ends at ${new Date(inUse.endMs).toISOString()}, within ${String(REFETCH_WHEN_ENDING_WITHIN_MS / 86_400_000)} days.`,
    };
  }
  return {
    fetch: false,
    why: `Horizons' header is the same as the solution in use ("Revised: ${probe.revised}"), and its path runs to ${new Date(inUse.endMs).toISOString()}.`,
  };
}

const VALUES_PER_STATE = 7;

/** The states as 64-bit floats, seven to a state: instant, position, velocity. */
export function encodeStates(states: readonly HorizonsState[]): ArrayBuffer {
  const values = new Float64Array(states.length * VALUES_PER_STATE);
  states.forEach(({ instantMs, positionM, velocityMPerS }, index) => {
    values.set(
      [instantMs, ...positionM, ...velocityMPerS],
      index * VALUES_PER_STATE,
    );
  });
  return values.buffer;
}

/** The states `encodeStates` stored. */
export function decodeStates(bytes: ArrayBuffer): HorizonsState[] {
  const values = new Float64Array(bytes);
  if (values.length % VALUES_PER_STATE !== 0) {
    throw new Error("The stored states are not whole states.");
  }
  const states: HorizonsState[] = [];
  for (let at = 0; at < values.length; at += VALUES_PER_STATE) {
    const [
      instantMs = NaN,
      x = NaN,
      y = NaN,
      z = NaN,
      vx = NaN,
      vy = NaN,
      vz = NaN,
    ] = values.subarray(at, at + VALUES_PER_STATE);
    states.push({
      instantMs,
      positionM: [x, y, z],
      velocityMPerS: [vx, vy, vz],
    });
  }
  return states;
}

/**
 * The text of a stored solution's positions, whose SHA-256 is its digest
 * and which joins the data the publisher hashes in place of the data
 * folder's file: the same positions always give the same text.
 */
export function trackedText(
  lastMeasurementMs: number,
  states: readonly HorizonsState[],
): string {
  return JSON.stringify({
    from: "horizons job",
    lastMeasurementMs,
    states: states.map(({ instantMs, positionM, velocityMPerS }) => [
      instantMs,
      ...positionM,
      ...velocityMPerS,
    ]),
  });
}
