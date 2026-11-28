// A followed payload's Tracked positions from NASA/JPL Horizons, or from an
// as-flown ephemeris message of NASA's: the states of its ephemeris chosen
// for publishing, with Earth's orientation at the mission's T-zero that
// turns them into this library's inertial frame and the date of the last
// measurement behind them, or, for as-flown data, who gave it. The data
// folder keeps them in `data/tracked-positions/<mission id>.json`, which a
// script writes from Horizons' tables or NASA's file
// (packages/flight-model/README.md, "Roman's Tracked positions" and
// "Orion's Tracked positions"); the Convex package's Horizons job, run once
// a day, gives `publishMission` the same model from fresh tables,
// through `trackedPositionsFromTables` (packages/convex/README.md, "The
// Horizons job").

import { fly } from "../builder/dynamics";
import { IN_SPACE } from "../builder/orbit-flight";
import { cross, distance, dot, scale } from "../geometry/vector";
import type { Vector3 } from "../geometry/vector";
import { missionClockSeconds } from "../mission-clock";
import { at } from "../plan/read-data";
import { LIMITS, MAX_DATE_MS, wholeMilliseconds } from "../trajectory/limits";
import type {
  PositionLabel,
  Trajectory,
  TrajectoryPoint,
} from "../trajectory/trajectory";
import {
  describeValue,
  fail,
  readArray,
  readNumberWithin,
  readObject,
  readString,
} from "../trajectory-file/read-json";
import type { EarthOrientation } from "./icrf";
import { inertialFromIcrf } from "./icrf";
import type { OemEphemeris } from "./parse-oem";
import { OemError, oemStates } from "./parse-oem";
import type { HorizonsState, HorizonsVectorTable } from "./parse-vectors";
import { HorizonsResponseError, MONTHS } from "./parse-vectors";
import { selectPublishedPoints } from "./select-points";

/**
 * The phase a Tracked trajectory from an ephemeris is published as: one
 * phase, in the inertial frame, named `coast` after the glossary's Phase
 * ("such as ascent, boostback, coast, entry or landing") and the coasts the
 * builder already publishes. A spacecraft on its way to L2 coasts under
 * gravity but for its own burns, which the ephemeris carries within the
 * phase; nothing names them, so the phase is not split at them, nor at the
 * ephemeris' jumps (packages/flight-model/README.md, "Roman's Tracked
 * positions").
 */
export const TRACKED_PHASE_NAME = "coast";

/**
 * The phase of a measured stretch in which the spacecraft's velocity
 * changes by more than gravity gives: it was thrusting. Which burn it was,
 * where a source names it, is the data file's to say; the phase is named
 * for the kind of motion alone, as the glossary's Phase is.
 */
export const TRACKED_BURN_PHASE_NAME = "burn";

/** The names a Tracked trajectory's phases may have. */
export const TRACKED_PHASE_NAMES = [
  TRACKED_PHASE_NAME,
  TRACKED_BURN_PHASE_NAME,
] as const;

/**
 * Where a phase of a Tracked trajectory starts: at one of its states. A
 * phase ends where the next starts, at a state both hold, and the last at
 * the last state.
 */
export interface TrackedPhaseStart {
  readonly name: (typeof TRACKED_PHASE_NAMES)[number];
  readonly startsAtMs: number;
}

/**
 * How a followed payload's Tracked positions are known, which its label
 * says: measured up to a stated instant and projected forward from it, as
 * Horizons' ephemeris of a spacecraft still flying is, or as-flown data of
 * a flight that is over, from a named source, in which every position is
 * measured as of its own moment and none has a date apart from it.
 */
export type TrackedBasis =
  | {
      /**
       * The last measurement behind every state, in UTC milliseconds since
       * the Unix epoch: each position is Tracked, measured up to it and
       * projected forward from it after.
       */
      readonly lastMeasurementMs: number;
      /** A basis is one or the other, never both. */
      readonly asFlownSource?: never;
    }
  | {
      /** Who gave the as-flown data, such as "NASA". */
      readonly asFlownSource: string;
      readonly lastMeasurementMs?: never;
    };

/** A followed payload's Tracked positions, as published. */
export type TrackedPositions = TrackedBasis & {
  /** The mission's identity, which the data file is named after. */
  readonly missionId: string;
  /** The payload's id in the mission record. */
  readonly vehicleId: string;
  /** Earth's orientation at T-zero, which turns the states into the inertial frame. */
  readonly orientationAtTZero: EarthOrientation;
  /**
   * The source's geocentric states in the ICRF, as it gave them, in meters
   * and meters per second, in strictly increasing time: the ones chosen
   * for publishing. NASA's as-flown files name their frame EME2000, which
   * is taken as the ICRF (README, "The frame").
   */
  readonly states: readonly HorizonsState[];
  /**
   * The trajectory's phases, in order, the first starting at the first
   * state. Without them it is one `coast` (`TRACKED_PHASE_NAME`).
   */
  readonly phases?: readonly TrackedPhaseStart[];
};

/**
 * Every state of several Horizons tables of one target, in time order, each
 * instant once: the tables may overlap, at different spacings, and wherever
 * two give a state at the same instant they must give the same state, or the
 * tables are refused. Each must be geocentric.
 */
export function mergedHorizonsStates(
  tables: readonly HorizonsVectorTable[],
): HorizonsState[] {
  const [first] = tables;
  if (first === undefined) return [];
  const byInstant = new Map<number, HorizonsState>();
  for (const table of tables) {
    if (table.targetId !== first.targetId) {
      throw new HorizonsResponseError(
        `The tables are of different targets, ${first.targetId} and ${table.targetId}.`,
      );
    }
    if (table.center.kind !== "body center") {
      throw new HorizonsResponseError(
        "Every table must be measured from Earth's center.",
      );
    }
    for (const state of table.states) {
      const same = byInstant.get(state.instantMs);
      if (same === undefined) {
        byInstant.set(state.instantMs, state);
      } else if (
        distance(same.positionM, state.positionM) !== 0 ||
        distance(same.velocityMPerS, state.velocityMPerS) !== 0
      ) {
        throw new HorizonsResponseError(
          `Two tables give different states at ${new Date(state.instantMs).toISOString()}.`,
        );
      }
    }
  }
  return [...byInstant.values()].toSorted((a, b) => a.instantMs - b.instantMs);
}

/**
 * The instant of the last measurement a table's header states: "Last
 * tracking data was November 08." gives a month and a day, with no year and
 * no time of day. The year is the revision's ("Revised: Nov 10, 2026"), or
 * the year before where that day would fall after the revision, since the
 * header cannot state a measurement later than itself; the instant is 00:00
 * UTC of that day, since no time of day is given. The project's reading,
 * not Horizons' (packages/flight-model/README.md, "Roman's Tracked
 * positions"). Undefined where the header gives no such date or no
 * revision.
 */
export function lastMeasurementMsOf(
  table: HorizonsVectorTable,
): number | undefined {
  const { lastTrackingData, revised } = table;
  if (lastTrackingData === undefined || revised === undefined) return undefined;
  const match = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(revised);
  const month = MONTHS.findIndex((name) => name === match?.[1]);
  if (match === null || month < 0) return undefined;
  const revisedMs = Date.UTC(Number(match[3]), month, Number(match[2]));
  const sameYear = Date.UTC(
    Number(match[3]),
    lastTrackingData.month - 1,
    lastTrackingData.day,
  );
  return sameYear <= revisedMs
    ? sameYear
    : Date.UTC(
        Number(match[3]) - 1,
        lastTrackingData.month - 1,
        lastTrackingData.day,
      );
}

/**
 * States in this library's inertial frame, as trajectory points on the
 * mission clock, each with the label given.
 */
function inertialPoints(
  states: readonly HorizonsState[],
  orientationAtTZero: EarthOrientation,
  label: PositionLabel,
): TrajectoryPoint[] {
  return states.map((state) => ({
    missionClockSeconds: missionClockSeconds({
      instantMs: state.instantMs,
      tZeroMs: orientationAtTZero.instantMs,
    }),
    ...inertialFromIcrf(state, orientationAtTZero),
    label,
  }));
}

function trackedLabel(basis: TrackedBasis): PositionLabel {
  return basis.asFlownSource !== undefined
    ? {
        kind: "Tracked",
        approximate: false,
        asFlownSource: basis.asFlownSource,
      }
    : {
        kind: "Tracked",
        approximate: false,
        lastMeasurementMs: basis.lastMeasurementMs,
      };
}

/**
 * The states of an ephemeris to publish: as few as keep the site's
 * interpolation, as the trajectory file holds them, within `toleranceM` of
 * every state left out (`selectPublishedPoints`), chosen in the inertial
 * frame they are published in. The states are returned as given, in the
 * ICRF.
 *
 * `keepAtMs` names instants whose states are kept whatever the tolerance
 * would allow, where a phase is to start or end: the stretch between two of
 * them is chosen by itself, so no curve is drawn across one. Each must be
 * the instant of a state, or the call is refused with a `RangeError`.
 */
export function statesToPublish(
  states: readonly HorizonsState[],
  {
    orientationAtTZero,
    toleranceM,
    keepAtMs = [],
  }: {
    readonly orientationAtTZero: EarthOrientation;
    readonly toleranceM: number;
    readonly keepAtMs?: readonly number[];
  },
): HorizonsState[] {
  // The label does not change where the curve lies.
  const points = inertialPoints(
    states,
    orientationAtTZero,
    trackedLabel({ lastMeasurementMs: 0 }),
  );
  const indexByInstant = new Map(
    states.map((state, index) => [state.instantMs, index]),
  );
  const cuts = [...new Set(keepAtMs)]
    .map((instantMs) => {
      const index = indexByInstant.get(instantMs);
      if (index === undefined) {
        throw new RangeError(
          `No state is at ${new Date(instantMs).toISOString()}, where a phase is to start or end.`,
        );
      }
      return index;
    })
    .toSorted((a, b) => a - b);
  const indexOf = new Map(points.map((point, index) => [point, index]));
  const kept: HorizonsState[] = [];
  const bounds = [0, ...cuts, states.length - 1];
  for (let stretch = 1; stretch < bounds.length; stretch += 1) {
    const from = bounds[stretch - 1] ?? 0;
    const to = bounds[stretch] ?? 0;
    if (to <= from) continue;
    const chosen = selectPublishedPoints(points.slice(from, to + 1), {
      toleranceM,
    });
    // The stretch's first state is the one before's last.
    for (const point of kept.length === 0 ? chosen : chosen.slice(1)) {
      const state = states[indexOf.get(point) ?? -1];
      if (state === undefined) {
        throw new RangeError("A kept point has no state.");
      }
      kept.push(state);
    }
  }
  return kept.length === 0 ? [...states] : kept;
}

/**
 * A followed payload's Tracked positions from Horizons' tables of it: every
 * state of every table (`mergedHorizonsStates`), the ones to publish chosen
 * at `toleranceM` (`statesToPublish`), and the last measurement the tables'
 * headers state (`lastMeasurementMsOf`), which must be the same in each.
 * The script that writes the data folder's file calls it on saved tables,
 * and a job that fetches them will call it on fresh ones. Throws a
 * `HorizonsResponseError` for tables that disagree or state no last
 * measurement, and a `RangeError` for an orientation not taken at T-zero.
 */
export function trackedPositionsFromTables(
  tables: readonly HorizonsVectorTable[],
  {
    missionId,
    vehicleId,
    orientationAtTZero,
    tZeroMs,
    toleranceM,
  }: {
    readonly missionId: string;
    readonly vehicleId: string;
    readonly orientationAtTZero: EarthOrientation;
    readonly tZeroMs: number;
    readonly toleranceM: number;
  },
): TrackedPositions {
  if (orientationAtTZero.instantMs !== tZeroMs) {
    throw new RangeError(
      "Earth's orientation must be taken at T-zero, the instant the inertial frame's axes are Earth's.",
    );
  }
  const stated = new Set(tables.map(lastMeasurementMsOf));
  const [lastMeasurementMs] = stated;
  if (stated.size !== 1 || lastMeasurementMs === undefined) {
    throw new HorizonsResponseError(
      'Every table\'s header must state the same last measurement ("Last tracking data was …", with its revision).',
    );
  }
  return {
    missionId,
    vehicleId,
    lastMeasurementMs,
    orientationAtTZero,
    states: statesToPublish(mergedHorizonsStates(tables), {
      orientationAtTZero,
      toleranceM,
    }),
  };
}

/**
 * A stretch of an as-flown ephemeris in which the spacecraft was thrusting:
 * from one of its states to a later one, both to the millisecond.
 */
export interface MeasuredBurn {
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * A followed payload's Tracked positions from an as-flown ephemeris message
 * of it: every state of every segment (`oemStates`), the ones to publish
 * chosen at `toleranceM` (`statesToPublish`), labeled as as-flown data of
 * the source named, with no date, and its phases.
 *
 * The phases are split where a curve must not be drawn across:
 *
 * - at each burn given, a stretch from one state to a later one, which
 *   becomes a phase named `burn`, the rest being `coast`;
 * - at each gap between two segments, from the last state of one to the
 *   first of the next: the gap is a stretch of two states, crossed by the
 *   curve between them as the message's own maker fills it, and part of
 *   the coast around it, or of the burn if one is given across it;
 * - at each instant of `splitAtMs`, where an event of the mission falls, so
 *   that a phase starts there.
 *
 * The states either side of every split are kept, and each stretch between
 * splits is chosen by itself. Throws an `OemError` for a burn or a split
 * that is not at a state, burns out of order or overlapping, or segments
 * that overlap, and a `RangeError` for an orientation not taken at T-zero.
 */
export function trackedPositionsFromOem(
  ephemeris: OemEphemeris,
  {
    missionId,
    vehicleId,
    asFlownSource,
    orientationAtTZero,
    tZeroMs,
    toleranceM,
    burns = [],
    splitAtMs = [],
  }: {
    readonly missionId: string;
    readonly vehicleId: string;
    readonly asFlownSource: string;
    readonly orientationAtTZero: EarthOrientation;
    readonly tZeroMs: number;
    readonly toleranceM: number;
    readonly burns?: readonly MeasuredBurn[];
    readonly splitAtMs?: readonly number[];
  },
): TrackedPositions {
  if (orientationAtTZero.instantMs !== tZeroMs) {
    throw new RangeError(
      "Earth's orientation must be taken at T-zero, the instant the inertial frame's axes are Earth's.",
    );
  }
  const states = oemStates(ephemeris);
  const first = states[0];
  const last = states.at(-1);
  if (first === undefined || last === undefined || first === last) {
    throw new OemError("The message holds fewer than two states.");
  }
  const instants = new Set(states.map(({ instantMs }) => instantMs));
  const at = (instantMs: number, what: string): number => {
    if (!instants.has(instantMs)) {
      throw new OemError(
        `${what} is at ${new Date(instantMs).toISOString()}, which is not the instant of a state.`,
      );
    }
    return instantMs;
  };
  let previousEndMs = first.instantMs;
  burns.forEach(({ startMs, endMs }, index) => {
    at(startMs, `Burn ${String(index + 1)}'s start`);
    at(endMs, `Burn ${String(index + 1)}'s end`);
    if (!(endMs > startMs) || startMs < previousEndMs) {
      throw new OemError(
        `Burn ${String(index + 1)} does not end after it starts, or starts before the burn before it ends.`,
      );
    }
    previousEndMs = endMs;
  });
  const inBurn = (instantMs: number) =>
    burns.some(
      ({ startMs, endMs }) => instantMs >= startMs && instantMs < endMs,
    );
  const gapEnds = ephemeris.segments.flatMap(({ states: own }, index) => {
    const before = ephemeris.segments[index - 1]?.states.at(-1);
    const start = own[0];
    return before === undefined || start === undefined
      ? []
      : [before.instantMs, start.instantMs];
  });
  const splits = splitAtMs.map((instantMs) => at(instantMs, "A split"));
  const keepAtMs = [
    ...burns.flatMap(({ startMs, endMs }) => [startMs, endMs]),
    ...gapEnds,
    ...splits,
  ];
  // A phase starts at the first state, at each burn's start and end, and at
  // each split; a gap's ends start none.
  const starts = [
    ...new Set([
      first.instantMs,
      ...burns.flatMap(({ startMs, endMs }) => [startMs, endMs]),
      ...splits,
    ]),
  ]
    .filter((instantMs) => instantMs < last.instantMs)
    .toSorted((a, b) => a - b);
  return {
    missionId,
    vehicleId,
    asFlownSource,
    orientationAtTZero,
    states: statesToPublish(states, {
      orientationAtTZero,
      toleranceM,
      keepAtMs,
    }),
    phases: starts.map((startsAtMs) => ({
      name: inBurn(startsAtMs) ? TRACKED_BURN_PHASE_NAME : TRACKED_PHASE_NAME,
      startsAtMs,
    })),
  };
}

/**
 * How long before its first measured state a followed payload's trajectory
 * may be flown back to its deployment: the spec's "shortly after"
 * (docs/spec/flight-model.md, "Followed payloads before measured data").
 * Roman's first state is 25 s after its deployment. 120 s is the project's
 * figure: a flight back that long, under gravity with Earth's oblateness
 * and no push at the separation, still lands within a few kilometers of
 * where the carrier leaves the payload, while a payload whose measured data
 * starts later is Predicted on its insertion orbit from its deployment until
 * that data arrives, as the spec says, which is not built: such positions
 * are refused (`trackedTrajectory`, and `publishMission`'s checks).
 */
export const MAX_FLIGHT_BACK_SECONDS = 120;

/**
 * A point flown back to an earlier mission-clock time under gravity with
 * Earth's oblateness, as the builder coasts (`IN_SPACE`), with its label.
 * Those forces do not depend on time, so the flight back is the flight
 * forward of the same state with its velocity reversed, reversed again at
 * its end; the integrator steps forward only.
 */
function flownBack(
  point: TrajectoryPoint,
  toMissionClockSeconds: number,
): TrajectoryPoint {
  const seconds = point.missionClockSeconds - toMissionClockSeconds;
  const reversed = {
    positionM: point.positionM,
    velocityMPerS: scale(point.velocityMPerS, -1),
  };
  const end = fly(reversed, [0, seconds], IN_SPACE).at(-1) ?? reversed;
  return {
    missionClockSeconds: toMissionClockSeconds,
    positionM: end.positionM,
    velocityMPerS: scale(end.velocityMPerS, -1),
    label: point.label,
  };
}

/** An event a Tracked trajectory may carry: its name and its time. */
export interface TrackedEvent {
  readonly name: string;
  readonly missionClockSeconds: number;
}

/**
 * A followed payload's Tracked trajectory: its states, turned into the
 * inertial frame, on the mission clock of the T-zero its orientation was
 * taken at, every point Tracked with the last measurement or, for as-flown
 * data, its source, in the phases its positions give, or as one `coast`
 * (`TRACKED_PHASE_NAME`) where they give none.
 *
 * `events` are the events of the mission that concern the payload and that
 * a trajectory carries. One at the time of a state where a phase starts or
 * ends is carried there, as the phase's start or end event; whether every
 * one of them is carried is the publisher's to check.
 *
 * Where the ephemeris starts after the payload's `deployment`, its first
 * state is projected back to the deployment, under gravity with Earth's
 * oblateness and no push at the separation (docs/spec/flight-model.md,
 * "Followed payloads before measured data"); that point is Tracked too, and the first phase starts with the
 * deployment's event. Where it starts at the deployment, as Orion's does,
 * the first state carries that event. Where it starts more than
 * `MAX_FLIGHT_BACK_SECONDS` after the deployment, it is refused with a
 * `RangeError`: the payload would be Predicted until then, which is not
 * built.
 */
export function trackedTrajectory(
  tracked: TrackedPositions,
  events: readonly TrackedEvent[] = [],
): Trajectory {
  const points = inertialPoints(
    tracked.states,
    tracked.orientationAtTZero,
    trackedLabel(tracked),
  );
  const [first] = points;
  const deployment = events.find(({ name }) => name === "deployment");
  const back =
    deployment !== undefined &&
    first !== undefined &&
    wholeMilliseconds(first.missionClockSeconds) >
      wholeMilliseconds(deployment.missionClockSeconds);
  if (
    back &&
    wholeMilliseconds(
      first.missionClockSeconds - deployment.missionClockSeconds,
    ) >
      MAX_FLIGHT_BACK_SECONDS * 1000
  ) {
    throw new RangeError(
      `The Tracked positions of "${tracked.vehicleId}" start ${String(first.missionClockSeconds - deployment.missionClockSeconds)} s after its deployment, more than the ${String(MAX_FLIGHT_BACK_SECONDS)} s they may be flown back.`,
    );
  }
  const all = back
    ? [flownBack(first, deployment.missionClockSeconds), ...points]
    : points;
  const tZeroMs = tracked.orientationAtTZero.instantMs;
  const indexAt = new Map(
    all.map((point, index) => [
      wholeMilliseconds(point.missionClockSeconds),
      index,
    ]),
  );
  // Where each phase starts among the points; the first, at the first
  // point, which is the one flown back where there is one.
  const starts = (tracked.phases ?? []).map(({ name, startsAtMs }, index) => {
    const at = index === 0 ? 0 : indexAt.get(startsAtMs - tZeroMs);
    if (at === undefined) {
      throw new RangeError(
        `A phase starts at ${new Date(startsAtMs).toISOString()}, which is not the instant of a state.`,
      );
    }
    return { name, index: at };
  });
  const phaseStarts =
    starts.length === 0 ? [{ name: TRACKED_PHASE_NAME, index: 0 }] : starts;
  const eventAt = (point: TrajectoryPoint | undefined): string | undefined =>
    point === undefined
      ? undefined
      : events.find(
          ({ missionClockSeconds: at }) =>
            wholeMilliseconds(at) ===
            wholeMilliseconds(point.missionClockSeconds),
        )?.name;
  return {
    vehicleId: tracked.vehicleId,
    phases: phaseStarts.map(({ name, index }, phase) => {
      const end = phaseStarts[phase + 1]?.index ?? all.length - 1;
      const phasePoints = all.slice(index, end + 1);
      const startEvent = eventAt(phasePoints[0]);
      const endEvent = eventAt(phasePoints.at(-1));
      return {
        name,
        frame: "earth-centered-inertial" as const,
        ...(startEvent === undefined ? {} : { startEvent }),
        ...(endEvent === undefined ? {} : { endEvent }),
        points: phasePoints,
      };
    }),
  };
}

// Reading the data file.

const ROOT = "trackedPositions";

/** A mission's identity, as the published files' paths use it. */
export const MISSION_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * An ISO 8601 UTC date-time to the second, as the data folder writes
 * instants, or to the millisecond where it is not a whole second, as an
 * as-flown file's states are.
 */
const UTC_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/**
 * An instant as the data file writes it: to the second, or to the
 * millisecond where it is not a whole second.
 */
export function utcInstantText(instantMs: number): string {
  return new Date(instantMs).toISOString().replace(".000Z", "Z");
}

/** The columns of each state, in order. */
export const TRACKED_STATE_COLUMNS = [
  "utc",
  "xM",
  "yM",
  "zM",
  "vxMPerS",
  "vyMPerS",
  "vzMPerS",
] as const;

/** Only a real instant, one that reads back as the same text. */
function readInstantMs(value: unknown, path: string): number {
  const text = readString(value, path);
  const ms = UTC_DATE_TIME.test(text) ? Date.parse(text) : Number.NaN;
  if (
    Number.isNaN(ms) ||
    Math.abs(ms) > MAX_DATE_MS ||
    utcInstantText(ms) !== text
  ) {
    fail(
      path,
      `expected a real UTC date-time to the second, such as "2026-08-30T11:58:00Z", or to the millisecond where it is not a whole second, got ${describeValue(text)}`,
    );
  }
  return ms;
}

function readAxis(value: unknown, path: string): Vector3 {
  const items = readArray(value, path);
  if (items.length !== 3) fail(path, "expected three numbers");
  const [x, y, z] = items.map((item, index) =>
    readNumberWithin(item, at(path, index), 1),
  );
  if (x === undefined || y === undefined || z === undefined) {
    fail(path, "expected three numbers");
  }
  if (Math.abs(x * x + y * y + z * z - 1) > 1e-12) {
    fail(path, "must be a unit vector");
  }
  return [x, y, z];
}

/**
 * What is wrong with Earth's axes at T-zero, or `undefined`: they must be
 * unit vectors at right angles, in a right-handed order, x × y = z, each
 * within 10⁻⁹. Roman's are within 2 × 10⁻¹⁵. The data file's reader checks
 * them (`readOrientation`), and so does `publishMission`, for positions a
 * job made without that reader.
 */
export function orientationAxesProblem(
  orientation: Pick<EarthOrientation, "xAxis" | "yAxis" | "zAxis">,
): string | undefined {
  const { xAxis, yAxis, zAxis } = orientation;
  const off = (value: number) => !(Math.abs(value) <= 1e-9);
  if ([xAxis, yAxis, zAxis].some((axis) => off(dot(axis, axis) - 1))) {
    return "its axes must be unit vectors";
  }
  if (
    off(dot(xAxis, yAxis)) ||
    off(dot(xAxis, zAxis)) ||
    off(dot(yAxis, zAxis))
  ) {
    return "its axes must be at right angles";
  }
  if (off(dot(cross(xAxis, yAxis), zAxis) - 1)) {
    return "its axes must be right-handed: x × y = z";
  }
  return undefined;
}

/** Earth's axes at T-zero, read and checked (`orientationAxesProblem`). */
export function readOrientation(
  orientation: Readonly<Record<string, unknown>>,
  path: string,
): EarthOrientation {
  const xAxis = readAxis(orientation.xAxis, `${path}.xAxis`);
  const yAxis = readAxis(orientation.yAxis, `${path}.yAxis`);
  const zAxis = readAxis(orientation.zAxis, `${path}.zAxis`);
  const problem = orientationAxesProblem({ xAxis, yAxis, zAxis });
  if (problem !== undefined) fail(path, problem);
  return {
    instantMs: readInstantMs(orientation.utc, `${path}.utc`),
    xAxis,
    yAxis,
    zAxis,
  };
}

export function readState(value: unknown, path: string): HorizonsState {
  const items = readArray(value, path);
  if (items.length !== TRACKED_STATE_COLUMNS.length) {
    fail(
      path,
      `expected ${String(TRACKED_STATE_COLUMNS.length)} values, in the order of stateColumns`,
    );
  }
  const number = (index: number, max: number) =>
    readNumberWithin(items[index], at(path, index), max);
  const position = LIMITS.maxPositionComponentM;
  const velocity = LIMITS.maxVelocityComponentMPerS;
  return {
    instantMs: readInstantMs(items[0], at(path, 0)),
    positionM: [number(1, position), number(2, position), number(3, position)],
    velocityMPerS: [
      number(4, velocity),
      number(5, velocity),
      number(6, velocity),
    ],
  };
}

/**
 * Reads a data file of Tracked positions (`data/tracked-positions/<mission
 * id>.json`, parsed). Throws a `MalformedTrajectoriesError` naming the first
 * problem and where it is, with paths starting `trackedPositions`: a key
 * missing, neither or both of `lastMeasurement` and `asFlown`, an instant
 * that is not a real UTC date-time, an axis that is not a unit vector, a
 * state of the wrong length or beyond the model's limits, states not in
 * strictly increasing time, or phases (`ephemeris.phases`) of a name it
 * does not know, not starting at the first state, or not each starting at a
 * later state than the one before. Keys this reader does not need, such as
 * `about`, the sources and the prose, are ignored.
 */
export function readTrackedPositions(json: unknown): TrackedPositions {
  const file = readObject(
    json,
    ROOT,
    ["missionId", "vehicleId", "earthOrientationAtTZero", "ephemeris"],
    ["lastMeasurement", "asFlown"],
  );
  if ((file.lastMeasurement === undefined) === (file.asFlown === undefined)) {
    fail(
      ROOT,
      'must give "lastMeasurement", the last measurement behind its states, or "asFlown", the source of as-flown data, and not both',
    );
  }
  const missionId = readString(file.missionId, `${ROOT}.missionId`);
  if (!MISSION_ID.test(missionId)) {
    fail(
      `${ROOT}.missionId`,
      `expected a mission's identity, lowercase letters and digits joined by single hyphens, got ${describeValue(missionId)}`,
    );
  }
  const vehicleId = readString(file.vehicleId, `${ROOT}.vehicleId`);
  if (vehicleId.trim() === "" || vehicleId.length > LIMITS.maxNameLength) {
    fail(`${ROOT}.vehicleId`, "must be a vehicle's id");
  }
  const basis: TrackedBasis =
    file.asFlown === undefined
      ? {
          lastMeasurementMs: readInstantMs(
            readObject(file.lastMeasurement, `${ROOT}.lastMeasurement`, ["utc"])
              .utc,
            `${ROOT}.lastMeasurement.utc`,
          ),
        }
      : { asFlownSource: readSource(file.asFlown, `${ROOT}.asFlown`) };
  const orientation = readObject(
    file.earthOrientationAtTZero,
    `${ROOT}.earthOrientationAtTZero`,
    ["utc", "xAxis", "yAxis", "zAxis"],
  );
  const orientationPath = `${ROOT}.earthOrientationAtTZero`;
  const ephemeris = readObject(
    file.ephemeris,
    `${ROOT}.ephemeris`,
    ["stateColumns", "states"],
    ["phases"],
  );
  const columns = readArray(
    ephemeris.stateColumns,
    `${ROOT}.ephemeris.stateColumns`,
  );
  if (
    columns.length !== TRACKED_STATE_COLUMNS.length ||
    columns.some((column, index) => column !== TRACKED_STATE_COLUMNS[index])
  ) {
    fail(
      `${ROOT}.ephemeris.stateColumns`,
      `must be ${JSON.stringify(TRACKED_STATE_COLUMNS)}`,
    );
  }
  const statesPath = `${ROOT}.ephemeris.states`;
  const states = readArray(ephemeris.states, statesPath).map((value, index) =>
    readState(value, at(statesPath, index)),
  );
  if (states.length < 2) fail(statesPath, "must hold at least two states");
  states.forEach((state, index) => {
    const before = states[index - 1];
    if (before !== undefined && !(state.instantMs > before.instantMs)) {
      fail(at(statesPath, index), "is not later than the state before it");
    }
  });
  const phases =
    ephemeris.phases === undefined
      ? undefined
      : readPhases(ephemeris.phases, `${ROOT}.ephemeris.phases`, states);
  return {
    ...basis,
    missionId,
    vehicleId,
    orientationAtTZero: readOrientation(orientation, orientationPath),
    states,
    ...(phases === undefined ? {} : { phases }),
  };
}

/** The source of as-flown data: a name, as a label carries it. */
function readSource(value: unknown, path: string): string {
  const source = readString(
    readObject(value, path, ["source"]).source,
    `${path}.source`,
  );
  if (source.trim() === "" || source.length > LIMITS.maxNameLength) {
    fail(`${path}.source`, 'must name who gave the data, such as "NASA"');
  }
  return source;
}

/**
 * A file's phases: each of a known name, starting at a state, the first at
 * the first state and each after it at a later state, before the last.
 */
function readPhases(
  value: unknown,
  path: string,
  states: readonly HorizonsState[],
): TrackedPhaseStart[] {
  const instants = new Set(states.map(({ instantMs }) => instantMs));
  const phases = readArray(value, path).map((item, index) => {
    const phase = readObject(item, at(path, index), ["name", "startsAt"]);
    const name = readString(phase.name, `${at(path, index)}.name`);
    const known = TRACKED_PHASE_NAMES.find((one) => one === name);
    if (known === undefined) {
      fail(
        `${at(path, index)}.name`,
        `expected one of ${TRACKED_PHASE_NAMES.join(", ")}, got ${describeValue(name)}`,
      );
    }
    return {
      name: known,
      startsAtMs: readInstantMs(phase.startsAt, `${at(path, index)}.startsAt`),
    };
  });
  if (phases.length === 0) fail(path, "must hold at least one phase");
  phases.forEach(({ startsAtMs }, index) => {
    const startsPath = `${at(path, index)}.startsAt`;
    const before = phases[index - 1];
    if (index === 0 && startsAtMs !== states[0]?.instantMs) {
      fail(startsPath, "the first phase must start at the first state");
    }
    if (before !== undefined && !(startsAtMs > before.startsAtMs)) {
      fail(startsPath, "is not later than the phase before it starts");
    }
    if (!instants.has(startsAtMs) || startsAtMs === states.at(-1)?.instantMs) {
      fail(startsPath, "must be the instant of a state before the last");
    }
  });
  return phases;
}
