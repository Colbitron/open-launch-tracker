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
/** The table's step, as Horizons is asked for it and in milliseconds. */
const STEP = { asked: "6 h", ms: 6 * HOUR_MS } as const;
/**
 * How far the table reaches before T-zero and past the mission's end: more
 * than half the Moon's sidereal month, 27.32 days, so that the Moon's path
 * over one sidereal month centered on any moment of the mission is in it.
 */
const MARGIN_DAYS = 14;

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
  /** The table's first and last states, six hours apart from T-zero. */
  readonly startMs: number;
  readonly stopMs: number;
  /** The mission's end, and what sets it. */
  readonly endMs: number;
  readonly endIs: string;
  readonly hasTracked: boolean;
  /** The table of the Moon from Earth's center over the span, as sent. */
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
 */
export function bodyPositionsRequest(
  missionId: string,
  data: MissionData,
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

  const tableAddress = horizonsAddress([
    ["COMMAND", HORIZONS_BODY_IDS.moon],
    ["EPHEM_TYPE", "VECTORS"],
    ["CENTER", "500@399"],
    ["START_TIME", horizonsTime(startMs)],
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
  let orientation: OrientationSource;
  if (plan.earthOrientationAtTZero !== undefined) {
    orientation = { kind: "record", orientation: plan.earthOrientationAtTZero };
  } else if (tracked !== undefined) {
    orientation = { kind: "tracked", orientation: tracked.orientationAtTZero };
  } else {
    orientation = {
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
  return {
    missionId,
    title: plan.title,
    tZeroMs,
    startMs,
    stopMs,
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

/**
 * Whether a mission's file, as the data folder holds it, is of the record's
 * current T-zero, of the span `bodyPositionsRequest` asks for, and of the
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
    readonly ephemeris?: { readonly source?: unknown };
  };
  const held = file.earthOrientationAtTZero;
  if (
    held?.utc !== utcInstantText(request.tZeroMs) ||
    file.ephemeris?.source !== readable(request.tableAddress)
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
    const steps = (request.stopMs - request.startMs) / STEP.ms;
    const onGrid =
      read.center.kind === "body center" &&
      read.states.length === steps + 1 &&
      read.states.every(
        ({ instantMs }, index) =>
          instantMs === request.startMs + index * STEP.ms,
      );
    return onGrid
      ? undefined
      : `the table of the Moon over ${request.title} is not the span asked for, a state every six hours from ${utcInstantText(request.startMs)} to ${utcInstantText(request.stopMs)} and no other: it has ${String(read.states.length)} states`;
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
 * before it is returned.
 */
export function bodyPositionsFile(
  request: BodyPositionsRequest,
  answers: readonly FetchedTable[],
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
  const positions = bodyPositionsFromTable(read, {
    missionId,
    bodyId: "moon",
    orientationAtTZero,
    tZeroMs,
  });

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
      source: readable(table.url),
      fetched: table.fetched,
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
