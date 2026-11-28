// A reader for CCSDS Orbit Ephemeris Messages in their text form (KVN),
// versions 2.0 and 3.0: the form of NASA's as-flown trajectory of Artemis I's
// Orion and of its best estimated trajectory of Artemis II's
// (packages/flight-model/README.md, "Orion's Tracked positions"). It gives
// each segment's states in the form the Horizons reader gives a table's, so
// that one machinery chooses which to publish and turns them into the
// inertial frame.

import type { HorizonsState } from "./parse-vectors";

/** One segment of an ephemeris message: a metadata block and its states. */
export interface OemSegment {
  /** `OBJECT_NAME`, as written, such as "EM2". */
  readonly objectName: string;
  /** `OBJECT_ID`, as written, such as "24". */
  readonly objectId: string;
  /**
   * The segment's `COMMENT` lines, in its metadata and before its states,
   * as written, without the keyword.
   */
  readonly comments: readonly string[];
  /** `START_TIME` and `STOP_TIME`, in UTC milliseconds since the Unix epoch. */
  readonly startMs: number;
  readonly stopMs: number;
  /** `USEABLE_START_TIME` and `USEABLE_STOP_TIME`, where the segment gives them. */
  readonly useableStartMs?: number;
  readonly useableStopMs?: number;
  /**
   * The segment's states within its useable span, in strictly increasing
   * time: geocentric, in EME2000, in meters and meters per second.
   */
  readonly states: readonly HorizonsState[];
  /** How many covariance records the segment holds; they are not read. */
  readonly covarianceRecords: number;
}

/** What an ephemeris message says, read from its text. */
export interface OemEphemeris {
  /** `CCSDS_OEM_VERS`. */
  readonly version: "2.0" | "3.0";
  /** `ORIGINATOR`, as written, such as "JSC/FOD/GNC/NAV". */
  readonly originator: string;
  /** `CREATION_DATE`, as written. */
  readonly creationDate: string;
  /** The header's `COMMENT` lines, as written, without the keyword. */
  readonly comments: readonly string[];
  readonly segments: readonly OemSegment[];
}

/** The text was not an ephemeris message this reader can use. */
export class OemError extends Error {
  override readonly name = "OemError";
}

const METERS_PER_KILOMETER = 1000;

/** The versions of the message this reader knows. */
const VERSIONS = ["2.0", "3.0"] as const;

/**
 * What a segment's metadata must say for its states to be read as
 * geocentric states in UTC in Earth's mean equator and equinox of J2000,
 * the only kind the library turns into its inertial frame (README, "The
 * frame").
 */
const REQUIRED = {
  CENTER_NAME: "EARTH",
  REF_FRAME: "EME2000",
  TIME_SYSTEM: "UTC",
} as const;

/** The metadata keywords read; a segment's others are let through unread. */
const KEY_VALUE = /^([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/;

// An epoch such as 2026-04-02T01:58:21.397: a calendar date and time, with
// any fraction of a second, and an optional Z. The standard's other form,
// a day of the year, is refused.
const EPOCH = String.raw`(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z?`;
const EPOCH_ONLY = new RegExp(`^${EPOCH}$`);
// A number such as -2706.474978000000 or 2.50573549e+03.
const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;
// A state: an epoch, a position and a velocity, and, where the message
// gives them, three accelerations, which are not read.
const STATE_LINE = new RegExp(
  String.raw`^(${EPOCH})${String.raw`\s+(${NUMBER})`.repeat(6)}(?:${String.raw`\s+${NUMBER}`.repeat(3)})?$`,
);

/**
 * The most significant digits a number may have. A decimal of up to 20
 * converts to the same double in every runtime; past that, ECMAScript lets
 * an implementation round either way (its `StringToNumber`).
 */
const MOST_SIGNIFICANT_DIGITS = 20;

function fail(lineNumber: number, problem: string): never {
  throw new OemError(`Line ${String(lineNumber)}: ${problem}`);
}

/**
 * The UTC instant of an epoch, in whole milliseconds. Refuses a date the
 * calendar does not have, a second of 60, and a fraction finer than a
 * millisecond, which the trajectory model's instants cannot hold.
 */
function epochMs(text: string, lineNumber: number): number {
  const match = EPOCH_ONLY.exec(text);
  if (match === null) {
    fail(
      lineNumber,
      `"${text}" is not an epoch as a calendar date and time, such as 2026-04-02T01:58:21.397.`,
    );
  }
  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map(Number);
  const fraction = match[7] ?? "";
  if (/[^0]/.test(fraction.slice(3))) {
    fail(lineNumber, `the epoch "${text}" is finer than a millisecond.`);
  }
  const instantMs = Date.UTC(
    year ?? NaN,
    (month ?? NaN) - 1,
    day ?? NaN,
    hour ?? NaN,
    minute ?? NaN,
    second ?? NaN,
    Number(fraction.slice(0, 3).padEnd(3, "0")),
  );
  // A date that does not exist, or a leap second, would roll over.
  const back = Number.isFinite(instantMs)
    ? new Date(instantMs).toISOString()
    : "";
  if (back.slice(0, 19) !== text.slice(0, 19)) {
    fail(lineNumber, `the epoch "${text}" is not a real UTC date and time.`);
  }
  return instantMs;
}

/** A number of the message, as a double every runtime agrees on. */
function number(text: string, lineNumber: number): number {
  const digits = text
    .replace(/[eE].*$/, "")
    .replace(/[-+.]/g, "")
    .replace(/^0+/, "");
  if (digits.length > MOST_SIGNIFICANT_DIGITS) {
    fail(
      lineNumber,
      `the number ${text} has more than ${String(MOST_SIGNIFICANT_DIGITS)} significant digits.`,
    );
  }
  const value = Number(text);
  if (!Number.isFinite(value)) fail(lineNumber, `${text} is not a number.`);
  return value;
}

interface Line {
  readonly text: string;
  readonly lineNumber: number;
}

/**
 * Reads a CCSDS Orbit Ephemeris Message in its text form, version 2.0 or
 * 3.0: the header, and each segment's metadata and states. Covariance
 * records are counted and skipped, and accelerations, where a state gives
 * them, are not read. Positions and velocities, in kilometers and
 * kilometers per second, are given in meters and meters per second.
 *
 * It refuses, with an `OemError` naming the line: a version it does not
 * know; a segment whose `CENTER_NAME`, `REF_FRAME` or `TIME_SYSTEM` is not
 * `EARTH`, `EME2000` and `UTC`, or that lacks one of them, its object's
 * name or id, or its start or stop time; an epoch that is not a calendar
 * date and time, is not a real one, or is finer than a millisecond; a
 * number of more than 20 significant digits; a state outside its segment's
 * start and stop times, or not later than the state before it; a useable
 * span outside the segment's start and stop times; a state after the
 * segment's covariance; a segment with no state; a line it does not know;
 * and a message with no segment or cut short. States outside a segment's
 * useable span are left out, as the standard asks of a reader.
 *
 * The layout is the standard's (CCSDS 502.0-B) as known to the project,
 * which did not read it in this work: both of NASA's files read by it,
 * every line.
 */
export function parseOem(text: string): OemEphemeris {
  const lines: Line[] = text
    .split(/\r?\n/)
    .map((line, index) => ({ text: line.trim(), lineNumber: index + 1 }))
    .filter((line) => line.text !== "");
  let index = 0;
  const peek = (): Line | undefined => lines[index];
  const last = lines.at(-1)?.lineNumber ?? 1;

  if (lines[0]?.text.startsWith("CCSDS_OEM_VERS") !== true) {
    fail(
      lines[0]?.lineNumber ?? 1,
      "the text does not start with CCSDS_OEM_VERS, so it is not an ephemeris message.",
    );
  }
  const header = new Map<string, string>();
  const comments: string[] = [];
  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || line.text === "META_START") break;
    if (line.text.startsWith("COMMENT")) {
      comments.push(line.text.slice("COMMENT".length).trim());
      continue;
    }
    const pair = KEY_VALUE.exec(line.text);
    if (pair === null) {
      fail(line.lineNumber, `"${line.text}" is not a line of the header.`);
    }
    header.set(pair[1] ?? "", (pair[2] ?? "").trim());
  }
  const version = header.get("CCSDS_OEM_VERS");
  if (version !== "2.0" && version !== "3.0") {
    fail(
      1,
      `this reader knows versions ${VERSIONS.join(" and ")} of the message, not ${String(version)}.`,
    );
  }
  const originator = header.get("ORIGINATOR");
  const creationDate = header.get("CREATION_DATE");
  if (originator === undefined || creationDate === undefined) {
    fail(1, "the header gives no ORIGINATOR or no CREATION_DATE.");
  }

  const segments: OemSegment[] = [];
  while (index < lines.length) {
    segments.push(readSegment());
  }
  if (segments.length === 0) fail(last, "the message holds no segment.");
  return { version, originator, creationDate, comments, segments };

  function readSegment(): OemSegment {
    const start = peek();
    if (start?.text !== "META_START") {
      fail(
        start?.lineNumber ?? last,
        `expected META_START, got "${start?.text ?? ""}".`,
      );
    }
    index += 1;
    const metadata = new Map<string, Line>();
    const segmentComments: string[] = [];
    for (; ; index += 1) {
      const line = peek();
      if (line === undefined) {
        fail(last, "the message ends within a segment's metadata.");
      }
      if (line.text === "META_STOP") break;
      if (line.text.startsWith("COMMENT")) {
        segmentComments.push(line.text.slice("COMMENT".length).trim());
        continue;
      }
      const pair = KEY_VALUE.exec(line.text);
      if (pair === null) {
        fail(line.lineNumber, `"${line.text}" is not a line of metadata.`);
      }
      metadata.set(pair[1] ?? "", {
        text: (pair[2] ?? "").trim(),
        lineNumber: line.lineNumber,
      });
    }
    const stopLine = peek()?.lineNumber ?? last;
    index += 1;

    const value = (key: string): Line => {
      const found = metadata.get(key);
      if (found === undefined) {
        fail(stopLine, `the segment's metadata gives no ${key}.`);
      }
      return found;
    };
    for (const [key, required] of Object.entries(REQUIRED)) {
      const found = value(key);
      if (found.text !== required) {
        fail(
          found.lineNumber,
          `${key} is ${found.text}; this reader takes ${required} only.`,
        );
      }
    }
    const time = (key: string): number => {
      const found = value(key);
      return epochMs(found.text, found.lineNumber);
    };
    const optionalTime = (key: string): number | undefined =>
      metadata.has(key) ? time(key) : undefined;
    const startMs = time("START_TIME");
    const stopMs = time("STOP_TIME");
    const useableStartMs = optionalTime("USEABLE_START_TIME");
    const useableStopMs = optionalTime("USEABLE_STOP_TIME");
    for (const [key, useableMs] of [
      ["USEABLE_START_TIME", useableStartMs],
      ["USEABLE_STOP_TIME", useableStopMs],
    ] as const) {
      if (
        useableMs !== undefined &&
        (useableMs < startMs || useableMs > stopMs)
      ) {
        fail(
          value(key).lineNumber,
          `${key} is outside the segment's START_TIME and STOP_TIME.`,
        );
      }
    }
    if (
      useableStartMs !== undefined &&
      useableStopMs !== undefined &&
      !(useableStopMs > useableStartMs)
    ) {
      fail(
        value("USEABLE_STOP_TIME").lineNumber,
        "USEABLE_STOP_TIME is not later than USEABLE_START_TIME.",
      );
    }

    const states: HorizonsState[] = [];
    let covarianceRecords = 0;
    // The standard puts a segment's covariance after its states.
    let afterCovariance = false;
    let previousMs = Number.NEGATIVE_INFINITY;
    for (; ; index += 1) {
      const line = peek();
      if (line === undefined || line.text === "META_START") break;
      if (line.text.startsWith("COMMENT")) {
        segmentComments.push(line.text.slice("COMMENT".length).trim());
        continue;
      }
      if (line.text === "COVARIANCE_START") {
        for (index += 1; ; index += 1) {
          const inside = peek();
          if (inside === undefined) {
            fail(last, "the message ends within a covariance block.");
          }
          if (inside.text === "COVARIANCE_STOP") break;
          if (inside.text.startsWith("EPOCH")) covarianceRecords += 1;
        }
        afterCovariance = true;
        continue;
      }
      if (afterCovariance) {
        fail(
          line.lineNumber,
          "a segment's states must come before its covariance, not after COVARIANCE_STOP.",
        );
      }
      const state = STATE_LINE.exec(line.text);
      if (state === null) {
        fail(
          line.lineNumber,
          `"${line.text.slice(0, 80)}" is not a state: an epoch, a position and a velocity.`,
        );
      }
      const instantMs = epochMs(
        (state[1] ?? "").replace(/Z$/, ""),
        line.lineNumber,
      );
      if (!(instantMs > previousMs)) {
        fail(line.lineNumber, "the state is not later than the one before it.");
      }
      if (instantMs < startMs || instantMs > stopMs) {
        fail(
          line.lineNumber,
          "the state is outside its segment's START_TIME and STOP_TIME.",
        );
      }
      previousMs = instantMs;
      if (
        (useableStartMs !== undefined && instantMs < useableStartMs) ||
        (useableStopMs !== undefined && instantMs > useableStopMs)
      ) {
        continue;
      }
      const values = state
        .slice(9, 15)
        .map((text) => number(text, line.lineNumber) * METERS_PER_KILOMETER);
      states.push({
        instantMs,
        positionM: [values[0] ?? NaN, values[1] ?? NaN, values[2] ?? NaN],
        velocityMPerS: [values[3] ?? NaN, values[4] ?? NaN, values[5] ?? NaN],
      });
    }
    if (states.length === 0) {
      fail(stopLine, "the segment holds no state in its useable span.");
    }
    return {
      objectName: value("OBJECT_NAME").text,
      objectId: value("OBJECT_ID").text,
      comments: segmentComments,
      startMs,
      stopMs,
      ...(useableStartMs === undefined ? {} : { useableStartMs }),
      ...(useableStopMs === undefined ? {} : { useableStopMs }),
      states,
      covarianceRecords,
    };
  }
}

/**
 * The longest time between two consecutive states of a message, within a
 * segment or across a gap between two, that `oemStates` lets through: 360 s.
 * The longest in NASA's two files is 299.357 s, in Artemis I's from
 * 2022-11-24 01:02:43.643 UTC, where one solution is joined to the next;
 * Artemis I's states are otherwise 240 s apart or closer, and Artemis II's
 * 60 s, its widest gap between segments 59.8 s and its widest step 69.4 s.
 * So 360 s is the longest found and a minute more, and less than two of
 * Artemis I's steps, 480 s: a single state missing from it is refused, as is
 * any block missing from Artemis II's longer than five minutes. A file
 * missing less, at Artemis II's cadence, is not caught.
 */
export const OEM_LONGEST_STEP_SECONDS = 360;

/**
 * Every state of an ephemeris message, in time order: its segments' states,
 * one after another. Refuses, with an `OemError`, segments of different
 * objects; a segment that does not start after the one before it ends,
 * since which of two overlapping segments holds would be the reader's
 * guess; and two consecutive states further apart than
 * `OEM_LONGEST_STEP_SECONDS`, so that a missing block is never crossed by a
 * curve unnoticed.
 */
export function oemStates(ephemeris: OemEphemeris): HorizonsState[] {
  const [first] = ephemeris.segments;
  const states: HorizonsState[] = [];
  ephemeris.segments.forEach((segment, index) => {
    if (
      segment.objectName !== first?.objectName ||
      segment.objectId !== first.objectId
    ) {
      throw new OemError(
        `Segment ${String(index + 1)} is of ${segment.objectName} (${segment.objectId}), not ${String(first?.objectName)} (${String(first?.objectId)}).`,
      );
    }
    const before = states.at(-1);
    const [start] = segment.states;
    if (
      before !== undefined &&
      start !== undefined &&
      !(start.instantMs > before.instantMs)
    ) {
      throw new OemError(
        `Segment ${String(index + 1)} starts at ${new Date(start.instantMs).toISOString()}, not after the segment before it ends.`,
      );
    }
    states.push(...segment.states);
  });
  states.forEach((state, index) => {
    const before = states[index - 1];
    if (
      before !== undefined &&
      state.instantMs - before.instantMs > OEM_LONGEST_STEP_SECONDS * 1000
    ) {
      throw new OemError(
        `The states at ${new Date(before.instantMs).toISOString()} and ${new Date(state.instantMs).toISOString()} are ${String((state.instantMs - before.instantMs) / 1000)} s apart, more than the ${String(OEM_LONGEST_STEP_SECONDS)} s this reader crosses: a block may be missing.`,
      );
    }
  });
  return states;
}
