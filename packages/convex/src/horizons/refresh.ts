/**
 * The Horizons job's rules, pure (README.md, "The Horizons job"):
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
 */
import {
  HorizonsResponseError,
  lastMeasurementMsOf,
  parseHorizonsVectors,
  type HorizonsState,
  type HorizonsVectorTable,
} from "@open-launch-tracker/flight-model";
import { classifyStatus, describeOutcome } from "../source-state";
import {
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

/**
 * What an answer means. Horizons reports its own errors as text with HTTP
 * status 200 and no table (`parseHorizonsVectors` refuses it, with the
 * text's first lines), so a refused 200 stops the source as any other
 * answer but a table does: a status that is not 200, a redirect, a 503, a
 * body too large or not UTF-8, or a table of another target, or with no
 * revision or no "Last tracking data was …" statement.
 */
export function readAnswer(
  mission: RefreshedMission,
  name: RequestName,
  received: Received,
  nowMs: number,
): AnswerRead {
  const what = requestName(mission, name);
  const stop = (message: string, kind: Stop["kind"] = "stoppedOnAnswer") => ({
    kind: "stop" as const,
    stop: { kind, message: `${what}: ${message} ${THEN}` },
  });
  switch (received.kind) {
    case "networkFailure":
      return {
        kind: "noAnswer",
        message: `${what}: no complete answer (${received.reason}). The last good positions are kept; the next run asks again.`,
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
  let table: HorizonsVectorTable;
  try {
    table = parseHorizonsVectors(received.text);
  } catch (error) {
    if (!(error instanceof HorizonsResponseError)) throw error;
    return stop(
      `Horizons' answer is not a table the reader reads: ${bounded(error.message)}`,
    );
  }
  if (table.targetId !== mission.targetId) {
    return stop(
      `the table is of target ${bounded(table.targetId)}, not ${mission.targetId}.`,
    );
  }
  if (table.center.kind !== "body center") {
    return stop("the table is not measured from Earth's center.");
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
