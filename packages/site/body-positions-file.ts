// Writes a mission's file of the Moon's positions for the data folder,
// data/body-positions/<mission id>.json, from NASA/JPL Horizons' table of the
// Moon (301) from Earth's center. make-body-positions.ts is its command, and
// asks Horizons; this module says what to ask and writes the file from the
// answers. It is apart from the command because it imports the flight-model
// library, which Node cannot load as it is, so the command loads it through
// Vite's module runner.
//
// The numbers are Horizons' and the flight-model library's: every state of
// the table, and Earth's orientation at T-zero, from the mission record, from
// the followed payload's Tracked positions, or, where neither gives it, from
// the Moon's positions at T-zero, as Roman's was worked out. The words are
// this module's: where each number came from.

import {
  bodyPositionsFromTable,
  earthOrientationFromMoonVectors,
  extendBodyStates,
  horizonsApiVersionProblem,
  HORIZONS_BODY_IDS,
  parseHorizonsVectors,
  readBodyPositions,
  readEventCatalog,
  readMissionPlan,
  readSites,
  readTrackedPositions,
  TRACKED_STATE_COLUMNS,
  utcInstantText,
} from "@open-launch-tracker/flight-model";
import type { EarthOrientation } from "@open-launch-tracker/flight-model";
import type { FetchedTable } from "./tracked-positions-file.js";

export type { FetchedTable };

/** Horizons' text read as a table, or refused with the reason (the library's reader). */
export { parseHorizonsVectors };

/** The data folder's files the command reads for one mission, parsed. */
export interface MissionData {
  /** data/missions/<mission id>.json. */
  readonly record: unknown;
  /** data/event-names.json. */
  readonly eventNames: unknown;
  /** data/sites.json. */
  readonly sites: unknown;
  /** data/tracked-positions/<mission id>.json, where the mission has one. */
  readonly tracked?: unknown;
}

const HORIZONS_API = "https://ssd.jpl.nasa.gov/api/horizons.api";
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/**
 * The missions whose Moon table the Convex Horizons job keeps current
 * (packages/convex/src/horizons/requests.ts, `REFRESHED_MISSIONS`): the
 * command asks for theirs only when told the job's fetching is off, so the
 * two never send Horizons requests at the same time.
 */
export const KEPT_BY_HORIZONS_JOB: readonly string[] = ["roman"];

/** The table's step, as Horizons is asked for it and in milliseconds. */
const STEP = { asked: "6 h", ms: 6 * HOUR_MS } as const;
/**
 * How far the table reaches before T-zero and past the mission's end: more
 * than half the Moon's sidereal month, 27.32 days, so that the Moon's path
 * over one sidereal month centered on any moment of the mission is in it.
 */
const MARGIN_DAYS = 14;
/**
 * How many steps a table that carries a file on reaches back into its
 * states: two, so three are fetched again and checked against them.
 */
const OVERLAP_STEPS = 2;

/** The three points on the WGS 84 ellipsoid the Moon is read from, as Horizons' SITE_COORD gives them: east longitude, latitude, altitude. */
const SITES = ["0,0,0", "90,0,0", "0,90,0"] as const;

/** A Horizons address, as sent: every value quoted, spaces as %20. */
function horizonsAddress(parameters: readonly (readonly [string, string])[]) {
  const query = [
    "format=text",
    ...parameters.map(([key, value]) => `${key}='${value}'`),
  ].join("&");
  return new URL(`${HORIZONS_API}?${query}`).href;
}

/** An address as the data folder writes Horizons' addresses: decoded, for people. */
function readable(url: string): string {
  return decodeURIComponent(url.replaceAll("+", " "));
}

/** An instant as Horizons is asked for it, in UTC to the second. */
function horizonsTime(instantMs: number): string {
  return utcInstantText(instantMs).replace("T", " ").replace("Z", "");
}

/** Where Earth's orientation at T-zero comes from. */
type OrientationSource =
  | { readonly kind: "record"; readonly orientation: EarthOrientation }
  | { readonly kind: "tracked"; readonly orientation: EarthOrientation }
  | { readonly kind: "derived"; readonly siteAddresses: readonly string[] };

/** What the command asks Horizons for one mission, and why. */
export interface BodyPositionsRequest {
  readonly missionId: string;
  readonly title: string;
  readonly tZeroMs: number;
  /** The file's first and last states, six hours apart from T-zero. */
  readonly startMs: number;
  readonly stopMs: number;
  /**
   * Where the table asked for starts: `startMs`, or, where it carries on
   * the file the data folder holds (`carriesOn`), two steps before that
   * file's last state, so that only what is missing is asked for.
   */
  readonly tableStartMs: number;
  /** Whether the table carries on the file held, rather than replacing it. */
  readonly carriesOn: boolean;
  /** The mission's end, and what sets it. */
  readonly endMs: number;
  readonly endIs: string;
  readonly hasTracked: boolean;
  /** The table of the Moon from Earth's center, as sent. */
  readonly tableAddress: string;
  readonly orientation: OrientationSource;
  /** Every address to ask, in order: the table, then any reads at T-zero. */
  readonly addresses: readonly string[];
}

/**
 * What to ask Horizons for a mission's Moon, from its record and, where it
 * has them, its followed payload's Tracked positions. The table runs from
 * 14 days before T-zero, to the second, in steps of six hours, to the first
 * step at or after 14 days past the mission's end: the latest of T-zero, the
 * record's last event and the last Tracked state. Where neither the record
 * nor the Tracked positions give Earth's orientation at T-zero, three reads
 * of the Moon at T-zero from points on the WGS 84 ellipsoid are asked too.
 *
 * Where `held`, the file the data folder holds, is of the same T-zero and
 * Earth orientation, starts where the span does and ends short of it on its
 * steps, as Roman's does while its path grows, only the rest is asked for,
 * from two steps before its end: JPL asks the clients of its API to keep
 * what they fetched and not ask for it again. Not for an orientation worked
 * out from reads at T-zero, which no mission whose span grows needs.
 */
export function bodyPositionsRequest(
  missionId: string,
  data: MissionData,
  held?: string,
): BodyPositionsRequest {
  const plan = readMissionPlan(data.record, {
    eventCatalog: readEventCatalog(data.eventNames),
    sites: readSites(data.sites),
  });
  const tracked =
    data.tracked === undefined ? undefined : readTrackedPositions(data.tracked);
  const { tZeroMs } = plan;
  const ends: { readonly ms: number; readonly is: string }[] = [
    { ms: tZeroMs, is: "T-zero" },
  ];
  for (const event of plan.events) {
    ends.push({
      ms: tZeroMs + Math.round(event.missionClockSeconds * 1000),
      is: `the record's last event, ${event.name}`,
    });
  }
  const lastTracked = tracked?.states.at(-1);
  if (lastTracked !== undefined) {
    ends.push({
      ms: lastTracked.instantMs,
      is: `the last state of data/tracked-positions/${missionId}.json`,
    });
  }
  // The latest; of equals, the last listed.
  const end = ends.reduce((latest, one) =>
    one.ms >= latest.ms ? one : latest,
  );
  const startMs = tZeroMs - MARGIN_DAYS * DAY_MS;
  const steps = Math.ceil((end.ms + MARGIN_DAYS * DAY_MS - startMs) / STEP.ms);
  const stopMs = startMs + steps * STEP.ms;
  const orientation = orientationSource(plan, tracked, tZeroMs);
  const heldEnd =
    held === undefined || orientation.kind === "derived"
      ? undefined
      : endOfHeld(held, tZeroMs, orientation.orientation, startMs);
  const carriesOn =
    heldEnd !== undefined &&
    heldEnd < stopMs &&
    (heldEnd - startMs) % STEP.ms === 0;
  const tableStartMs = carriesOn
    ? Math.max(startMs, heldEnd - OVERLAP_STEPS * STEP.ms)
    : startMs;

  const tableAddress = horizonsAddress([
    ["COMMAND", HORIZONS_BODY_IDS.moon],
    ["EPHEM_TYPE", "VECTORS"],
    ["CENTER", "500@399"],
    ["START_TIME", horizonsTime(tableStartMs)],
    ["STOP_TIME", horizonsTime(stopMs)],
    ["STEP_SIZE", STEP.asked],
    ["REF_SYSTEM", "ICRF"],
    ["REF_PLANE", "FRAME"],
    ["OUT_UNITS", "KM-S"],
    ["VEC_TABLE", "2"],
    ["VEC_CORR", "NONE"],
    ["CSV_FORMAT", "YES"],
    ["OBJ_DATA", "NO"],
    ["TIME_TYPE", "UT"],
  ]);
  return {
    missionId,
    title: plan.title,
    tZeroMs,
    startMs,
    stopMs,
    tableStartMs,
    carriesOn,
    endMs: end.ms,
    endIs: end.is,
    hasTracked: tracked !== undefined,
    tableAddress,
    orientation,
    addresses: [
      tableAddress,
      ...(orientation.kind === "derived" ? orientation.siteAddresses : []),
    ],
  };
}

/** Whether instants are every step from `startMs`, with none missing. */
function onGrid(instantsMs: readonly number[], startMs: number): boolean {
  return (
    instantsMs.length > 0 &&
    instantsMs.every(
      (instantMs, index) => instantMs === startMs + index * STEP.ms,
    )
  );
}

/** Where Earth's orientation at T-zero comes from, for a mission. */
function orientationSource(
  plan: ReturnType<typeof readMissionPlan>,
  tracked: ReturnType<typeof readTrackedPositions> | undefined,
  tZeroMs: number,
): OrientationSource {
  if (plan.earthOrientationAtTZero !== undefined) {
    return { kind: "record", orientation: plan.earthOrientationAtTZero };
  }
  if (tracked !== undefined) {
    return { kind: "tracked", orientation: tracked.orientationAtTZero };
  }
  return {
    kind: "derived",
    siteAddresses: SITES.map((site) =>
      horizonsAddress([
        ["COMMAND", HORIZONS_BODY_IDS.moon],
        ["EPHEM_TYPE", "VECTORS"],
        ["CENTER", "coord@399"],
        ["COORD_TYPE", "GEODETIC"],
        ["SITE_COORD", site],
        ["REF_PLANE", "FRAME"],
        ["REF_SYSTEM", "ICRF"],
        ["TLIST", horizonsTime(tZeroMs)],
        ["TIME_TYPE", "UT"],
        ["OUT_UNITS", "KM-S"],
        ["VEC_TABLE", "2"],
        ["VEC_CORR", "NONE"],
        ["CSV_FORMAT", "YES"],
        ["OBJ_DATA", "NO"],
      ]),
    ),
  };
}

/**
 * The last state of the file held, where it is of a T-zero and an Earth
 * orientation, digit for digit, and has a state every six hours from
 * `startMs`, with none missing; otherwise undefined, and the whole table is
 * asked for.
 */
function endOfHeld(
  held: string,
  tZeroMs: number,
  orientation: EarthOrientation,
  startMs: number,
): number | undefined {
  const positions = readBodyPositions(JSON.parse(held));
  const { orientationAtTZero } = positions;
  const same = (axis: "xAxis" | "yAxis" | "zAxis") =>
    orientationAtTZero[axis].every(
      (component, index) => component === orientation[axis][index],
    );
  if (
    orientationAtTZero.instantMs !== tZeroMs ||
    !same("xAxis") ||
    !same("yAxis") ||
    !same("zAxis") ||
    !onGrid(
      positions.states.map(({ instantMs }) => instantMs),
      startMs,
    )
  ) {
    return undefined;
  }
  return positions.states.at(-1)?.instantMs;
}

/**
 * Whether a mission's file, as the data folder holds it, is of the record's
 * current T-zero, has a state every six hours over the whole span
 * `bodyPositionsRequest` wants, with none missing, and is of the
 * Earth orientation it would be written with: the record's or the Tracked
 * positions' axes, digit for digit, or, where they are worked out, from
 * the same reads. Only then need nothing be asked again; otherwise, as
 * after a correction to Roman's Tracked axes, the publisher would refuse
 * the file.
 */
export function isCurrent(
  request: BodyPositionsRequest,
  fileText: string,
): boolean {
  const file = JSON.parse(fileText) as {
    readonly earthOrientationAtTZero?: {
      readonly utc?: unknown;
      readonly xAxis?: unknown;
      readonly yAxis?: unknown;
      readonly zAxis?: unknown;
      readonly source?: unknown;
      readonly alsoSources?: unknown;
    };
    readonly ephemeris?: { readonly states?: unknown };
  };
  const held = file.earthOrientationAtTZero;
  const states = Array.isArray(file.ephemeris?.states)
    ? (file.ephemeris.states as unknown[])
    : [];
  const utcOf = (state: unknown) =>
    Array.isArray(state) && typeof state[0] === "string"
      ? Date.parse(state[0])
      : Number.NaN;
  if (
    held?.utc !== utcInstantText(request.tZeroMs) ||
    !onGrid(states.map(utcOf), request.startMs) ||
    utcOf(states.at(-1)) !== request.stopMs
  ) {
    return false;
  }
  const { orientation } = request;
  if (orientation.kind === "derived") {
    const [source, ...alsoSources] = orientation.siteAddresses.map(readable);
    return (
      held.source === source &&
      JSON.stringify(held.alsoSources) === JSON.stringify(alsoSources)
    );
  }
  const same = (axis: unknown, wanted: readonly number[]) =>
    Array.isArray(axis) &&
    axis.length === wanted.length &&
    axis.every((component, index) => component === wanted[index]);
  return (
    held.source === undefined &&
    same(held.xAxis, orientation.orientation.xAxis) &&
    same(held.yAxis, orientation.orientation.yAxis) &&
    same(held.zAxis, orientation.orientation.zAxis)
  );
}

/** The ephemeris a Horizons table names as its target's source, such as DE441. */
function ephemerisName(text: string): string {
  const name = /^Target body name:.*\{source:\s*([^}\s]+)\s*\}/m.exec(
    text,
  )?.[1];
  if (name === undefined) {
    throw new Error("the table's header names no source for the Moon");
  }
  return name;
}

const vector = (v: readonly number[]) => [...v];

/**
 * What is wrong with an answer to one of a request's addresses, or
 * `undefined` where it is what was asked: of an API version the project
 * reads (`horizonsApiVersionProblem`), and a table of the Moon (301), from
 * Earth's center with a state at every six-hour step of the span and no
 * other, or, for a read at T-zero, from the point asked with one state, at
 * T-zero. A state missing from the grid would be filled by interpolating
 * over the gap, which puts the Moon far from where it was. Checked as each
 * answer arrives, so that a wrong one stops the run before anything more
 * is asked.
 */
export function answerProblem(
  request: BodyPositionsRequest,
  address: string,
  text: string,
): string | undefined {
  const versionProblem = horizonsApiVersionProblem(text);
  if (versionProblem !== undefined) {
    return `${versionProblem}, for ${address}`;
  }
  let read: ReturnType<typeof parseHorizonsVectors>;
  try {
    read = parseHorizonsVectors(text);
  } catch (error) {
    return `Horizons' answer for ${address} is not a table this command can read: ${String(error)}`;
  }
  if (read.targetId !== "301") {
    return `Horizons' answer for ${address} is of target ${read.targetId}, not the Moon (301)`;
  }
  if (address === request.tableAddress) {
    const steps = (request.stopMs - request.tableStartMs) / STEP.ms;
    const onGrid =
      read.center.kind === "body center" &&
      read.states.length === steps + 1 &&
      read.states.every(
        ({ instantMs }, index) =>
          instantMs === request.tableStartMs + index * STEP.ms,
      );
    return onGrid
      ? undefined
      : `the table of the Moon over ${request.title} is not the span asked for, a state every six hours from ${utcInstantText(request.tableStartMs)} to ${utcInstantText(request.stopMs)} and no other: it has ${String(read.states.length)} states`;
  }
  const [only, ...more] = read.states;
  return read.center.kind === "site" &&
    only?.instantMs === request.tZeroMs &&
    more.length === 0
    ? undefined
    : `Horizons' answer for ${address} is not one state of the Moon at T-zero, ${utcInstantText(request.tZeroMs)}, from a point on the ellipsoid`;
}

/**
 * The text of a mission's file of the Moon's positions,
 * data/body-positions/<mission id>.json, from Horizons' answers to
 * `request.addresses`, in order: every state of the table, as Horizons gave
 * it, with Earth's orientation at T-zero. Read back by the library's reader
 * before it is returned. Where the request carries on `held`, the file the
 * data folder holds, its states come first, and the table's must match
 * them where the two overlap (`extendBodyStates`); its source stays, and
 * the table is listed after it in `ephemeris.extendedBy`.
 */
export function bodyPositionsFile(
  request: BodyPositionsRequest,
  answers: readonly FetchedTable[],
  held?: string,
): string {
  const [table, ...siteReads] = answers;
  if (table?.url !== request.tableAddress) {
    throw new Error("the first answer is not the table asked for");
  }
  const read = parseHorizonsVectors(table.text);
  const { missionId, title, tZeroMs } = request;
  for (const answer of answers) {
    const problem = answerProblem(request, answer.url, answer.text);
    if (problem !== undefined) throw new Error(problem);
  }

  let orientationAtTZero: EarthOrientation;
  let orientationText: Record<string, unknown>;
  const follows = request.hasTracked
    ? ` the very axes of data/tracked-positions/${missionId}.json, which the followed payload's states are turned by, so that the Moon and the payload agree.`
    : "";
  switch (request.orientation.kind) {
    case "record":
      orientationAtTZero = request.orientation.orientation;
      orientationText = {
        derivation: `Earth's x, y and z axes (WGS 84: 0° N 0° E, 0° N 90° E, the north pole) at ${title}'s T-zero, as unit vectors in the ICRF, worked out from the four positions of the Moon the mission record holds (data/missions/${missionId}.json, earthOrientationAtTZero) by the arithmetic the record's reader uses (earthOrientationFromMoonPositions in packages/flight-model/src/horizons/icrf.ts):${follows === "" ? " the axes the record's own vehicles are turned by." : follows} The publisher refuses this file if they differ from the record's${request.hasTracked ? ", or the Tracked positions'," : ""} by a digit.`,
      };
      break;
    case "tracked":
      orientationAtTZero = request.orientation.orientation;
      orientationText = {
        derivation: `Earth's x, y and z axes (WGS 84: 0° N 0° E, 0° N 90° E, the north pole) at ${title}'s T-zero, as unit vectors in the ICRF, copied from data/tracked-positions/${missionId}.json (earthOrientationAtTZero, which gives their sources and how they were worked out): the very axes the followed payload's states are turned by, so that the Moon and the payload agree. The publisher refuses this file if they differ by a digit.`,
      };
      break;
    case "derived": {
      const { siteAddresses } = request.orientation;
      const [fromLongitude0, fromLongitude90, fromNorthPole] = siteReads;
      if (
        fromLongitude0 === undefined ||
        fromLongitude90 === undefined ||
        fromNorthPole === undefined ||
        siteReads.some((one, index) => one.url !== siteAddresses[index])
      ) {
        throw new Error("the reads at T-zero are not the ones asked for");
      }
      const atTZero = read.states.find(
        ({ instantMs }) => instantMs === tZeroMs,
      );
      if (atTZero === undefined) {
        throw new Error("the table holds no state at T-zero");
      }
      orientationAtTZero = earthOrientationFromMoonVectors({
        geocentric: { ...read, states: [atTZero] },
        fromLongitude0Latitude0: parseHorizonsVectors(fromLongitude0.text),
        fromLongitude90Latitude0: parseHorizonsVectors(fromLongitude90.text),
        fromNorthPole: parseHorizonsVectors(fromNorthPole.text),
      });
      orientationText = {
        source: readable(fromLongitude0.url),
        alsoSources: [fromLongitude90, fromNorthPole].map(({ url }) =>
          readable(url),
        ),
        fetched: siteReads.map(({ fetched }) => fetched),
        derivation: `Earth's x, y and z axes (WGS 84: 0° N 0° E, 0° N 90° E, the north pole) at ${title}'s T-zero, ${utcInstantText(tZeroMs)}, as unit vectors in the ICRF: each the Moon's geocentric position less its position from that point on the ellipsoid, divided by the equatorial or the polar radius (earthOrientationFromMoonVectors in packages/flight-model/src/horizons/icrf.ts), as Roman's were worked out. The geocentric position is the state at T-zero of the table in ephemeris.source; the positions from the three points are Horizons' reads of the Moon at T-zero from them, in source and alsoSources, fetched at the times in fetched, in that order. Neither the mission record nor a file of Tracked positions gives Earth's orientation for this mission, so they are worked out here: the axes of the flight model's inertial frame for this mission, Earth's at T-zero.`,
      };
      break;
    }
  }
  let tableStates = read.states;
  let first: { source: unknown; fetched: unknown } = {
    source: readable(table.url),
    fetched: table.fetched,
  };
  let extendedBy: unknown[] = [];
  if (request.carriesOn) {
    if (held === undefined) {
      throw new Error("the request carries on a file that is not given");
    }
    const heldJson = JSON.parse(held) as {
      readonly ephemeris: {
        readonly source: unknown;
        readonly fetched: unknown;
        readonly extendedBy?: unknown[];
      };
    };
    const joined = extendBodyStates(
      readBodyPositions(heldJson).states,
      read.states,
    );
    if ("problem" in joined) {
      throw new Error(
        `${joined.problem}; run the command again with --force, which fetches the whole table`,
      );
    }
    tableStates = joined.states;
    first = {
      source: heldJson.ephemeris.source,
      fetched: heldJson.ephemeris.fetched,
    };
    extendedBy = [
      ...(heldJson.ephemeris.extendedBy ?? []),
      { source: readable(table.url), fetched: table.fetched },
    ];
  }
  const positions = bodyPositionsFromTable(
    { ...read, states: tableStates },
    { missionId, bodyId: "moon", orientationAtTZero, tZeroMs },
  );

  const file = {
    about: `The Moon's positions over ${title}, from NASA/JPL Horizons' ephemeris of the Moon (301) from Earth's center, for the Moon the 3D view draws: every state of the table, as Horizons gave it, with Earth's orientation at T-zero, which turns them into the flight model's inertial frame. The site's build and Convex's publisher both read this file and publish the Moon in the mission's trajectory file, as a body. Written by a command, not by hand: pnpm --filter @open-launch-tracker/site body-positions -- ${missionId}, which asks Horizons for what the file names. See data/README.md, "Tracked positions and the Moon".`,
    missionId,
    bodyId: "moon",
    credit: `NASA/JPL Horizons (https://ssd.jpl.nasa.gov/horizons/): Solar System Dynamics Group, Horizons On-Line Ephemeris System, Jet Propulsion Laboratory; the Moon's ephemeris ${ephemerisName(table.text)}, as the table's header names it.`,
    terms:
      "NASA/JPL data, which keeps its own terms; the project's license does not cover it.",
    earthOrientationAtTZero: {
      utc: utcInstantText(orientationAtTZero.instantMs),
      xAxis: vector(orientationAtTZero.xAxis),
      yAxis: vector(orientationAtTZero.yAxis),
      zAxis: vector(orientationAtTZero.zAxis),
      ...orientationText,
    },
    ephemeris: {
      ...first,
      ...(extendedBy.length === 0
        ? {}
        : {
            extendedBy,
            extension: `The table in source, fetched when fetched says, was carried on by each table of extendedBy in turn, asked from ${String(OVERLAP_STEPS)} steps before the last state before it, so that only what was missing was fetched: the states fetched again matched those held within a meter and a millimeter per second, and the rest were added after them.`,
          }),
      target: { id: read.targetId, name: read.targetName },
      frame:
        "Geocentric (500@399) geometric states in the ICRF, as Horizons gives them with REF_PLANE='FRAME', in UTC (TIME_TYPE='UT'), in meters and meters per second: Horizons' kilometers and kilometers per second times 1000. The flight model turns them into its inertial frame with earthOrientationAtTZero.",
      selection: {
        statesFetched: read.states.length,
        statesKept: positions.states.length,
        firstState: utcInstantText(request.startMs),
        lastState: utcInstantText(request.stopMs),
        missionEnd: utcInstantText(request.endMs),
        derivation: `Every state of the table, six hours apart, as Horizons gave it; none is left out. The table starts ${String(MARGIN_DAYS)} days before T-zero, to the second, so that T-zero is one of its states, and ends at the first state at or after ${String(MARGIN_DAYS)} days past the mission's end, missionEnd: the latest of T-zero, the record's last event and the last state of the mission's Tracked positions, here ${request.endIs}. ${String(MARGIN_DAYS)} days is more than half the Moon's sidereal month, 27.32 days, so the Moon's path over one sidereal month centered on any moment of the mission, which the site draws as the Moon's orbit, is in the table.`,
      },
      stateColumns: [...TRACKED_STATE_COLUMNS],
      states: positions.states.map((state) => [
        utcInstantText(state.instantMs),
        ...state.positionM,
        ...state.velocityMPerS,
      ]),
    },
    note: "Known limits: the Moon's orientation is not in the table: the 3D view takes it from the IAU's model of the Moon's rotation.",
  };

  // One state to a line, as the files of Tracked positions are written;
  // Prettier leaves it so (.prettierignore).
  const { states, ...ephemerisRest } = file.ephemeris;
  const rest = { ...file, ephemeris: { ...ephemerisRest, states: [] } };
  const text = JSON.stringify(rest, null, 2).replace(
    '"states": []',
    `"states": [\n${states.map((state) => `      ${JSON.stringify(state)}`).join(",\n")}\n    ]`,
  );
  const back = readBodyPositions(JSON.parse(text));
  if (
    back.states.length !== positions.states.length ||
    back.orientationAtTZero.instantMs !== tZeroMs ||
    (["xAxis", "yAxis", "zAxis"] as const).some((axis) =>
      back.orientationAtTZero[axis].some(
        (component, index) => component !== orientationAtTZero[axis][index],
      ),
    )
  ) {
    throw new Error("the file does not read back as written");
  }
  return `${text}\n`;
}
