// Writes a mission's file of Tracked positions for the data folder,
// data/tracked-positions/<mission id>.json, from NASA/JPL Horizons' tables
// of its followed payload (packages/flight-model/README.md, "Roman's
// Tracked positions"), or from NASA's as-flown ephemeris message of it
// ("Orion's Tracked positions"). make-tracked-positions.ts is its command;
// this module is apart from it because it imports the flight-model library,
// which Node cannot load as it is, so the command loads it through Vite's
// module runner.
//
// The numbers are the flight-model library's: every state of every table,
// the ones to publish chosen at the published tolerance, the last
// measurement the headers state, and Earth's orientation at T-zero from the
// four reads of the Moon that Roman's record took it from. The words are
// this module's: where each number came from, and what is not known.

import {
  bodyPositionsFromTable,
  earthOrientationFromMoonVectors,
  lastMeasurementMsOf,
  mergedHorizonsStates,
  oemStates,
  parseHorizonsVectors,
  parseOem,
  PUBLISHED_EPHEMERIS_TOLERANCE_M,
  readEventCatalog,
  readBodyPositions,
  readMissionPlan,
  readSites,
  readTrackedPositions,
  TRACKED_STATE_COLUMNS,
  trackedPositionsFromOem,
  trackedPositionsFromTables,
  utcInstantText,
} from "@open-launch-tracker/flight-model";
import type {
  HorizonsVectorTable,
  TrackedPositions,
} from "@open-launch-tracker/flight-model";
import {
  MOON_FROM_LONGITUDE_0_LATITUDE_0,
  MOON_FROM_LONGITUDE_90_LATITUDE_0,
  MOON_FROM_NORTH_POLE,
  MOON_GEOCENTRIC,
} from "../flight-model/src/horizons/fixtures/moon-at-roman-t-zero.js";

/** One Horizons table, as fetched. */
export interface FetchedTable {
  /** The address it was asked for at, as sent. */
  readonly url: string;
  /** When it was fetched, as an ISO 8601 UTC date-time to the second. */
  readonly fetched: string;
  /** Horizons' text. */
  readonly text: string;
}

/** Roman's T-zero, as its record gives it (data/missions/roman.json, `tZero`). */
const ROMAN_T_ZERO = "2026-08-30T11:26:04Z";

/** The first of the four reads of the Moon, as Roman's record gives it. */
const MOON_SOURCE =
  "https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='301'&EPHEM_TYPE='VECTORS'&CENTER='coord@399'&COORD_TYPE='GEODETIC'&SITE_COORD='0,0,0'&REF_PLANE='FRAME'&REF_SYSTEM='ICRF'&TLIST='2026-08-30 11:26:04'&TIME_TYPE='UT'&OUT_UNITS='KM-S'&VEC_TABLE='2'";

/** The other three reads, as `MOON_SOURCE` with the center changed. */
const MOON_ALSO_SOURCES = [
  "https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='301'&EPHEM_TYPE='VECTORS'&CENTER='500@399'&REF_PLANE='FRAME'&REF_SYSTEM='ICRF'&TLIST='2026-08-30 11:26:04'&TIME_TYPE='UT'&OUT_UNITS='KM-S'&VEC_TABLE='2'",
  MOON_SOURCE.replace("SITE_COORD='0,0,0'", "SITE_COORD='90,0,0'"),
  MOON_SOURCE.replace("SITE_COORD='0,0,0'", "SITE_COORD='0,90,0'"),
];

/** An address as the data folder writes Horizons' addresses: decoded, for people. */
function readable(url: string): string {
  return decodeURIComponent(url.replaceAll("+", " "));
}

const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

/** What the file says of one table. */
function request(table: FetchedTable, read: HorizonsVectorTable) {
  const first = read.states[0];
  const last = read.states.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error(`${table.url}: the table holds no state`);
  }
  return {
    source: readable(table.url),
    fetched: table.fetched,
    firstState: iso(first.instantMs),
    lastState: iso(last.instantMs),
    states: read.states.length,
  };
}

/**
 * The text of Roman's file of Tracked positions, from Horizons' tables of
 * target -211, as `trackedPositionsFromTables` merges them. Their order
 * changes only which address the file names first: `source`, and the order
 * of `alsoSources` and `requests`. Read back by the library's reader before it is returned.
 */
export function romanTrackedPositionsFile(
  tables: readonly FetchedTable[],
): string {
  const read = tables.map(({ text }) => parseHorizonsVectors(text));
  const orientationAtTZero = earthOrientationFromMoonVectors({
    geocentric: parseHorizonsVectors(MOON_GEOCENTRIC),
    fromLongitude0Latitude0: parseHorizonsVectors(
      MOON_FROM_LONGITUDE_0_LATITUDE_0,
    ),
    fromLongitude90Latitude0: parseHorizonsVectors(
      MOON_FROM_LONGITUDE_90_LATITUDE_0,
    ),
    fromNorthPole: parseHorizonsVectors(MOON_FROM_NORTH_POLE),
  });
  const tZeroMs = Date.parse(ROMAN_T_ZERO);
  const tracked: TrackedPositions = trackedPositionsFromTables(read, {
    missionId: "roman",
    vehicleId: "roman-space-telescope",
    orientationAtTZero,
    tZeroMs,
    toleranceM: PUBLISHED_EPHEMERIS_TOLERANCE_M,
  });
  const [header] = read;
  const [firstTable, ...otherTables] = tables;
  if (header === undefined || firstTable === undefined) {
    throw new Error("no table was given");
  }
  if (header.targetId !== "-211") {
    throw new Error(`the tables are of target ${header.targetId}, not -211`);
  }
  const headerOf = (table: HorizonsVectorTable) =>
    JSON.stringify([
      table.revised,
      table.trajectoryStatement,
      table.trajectoryFiles,
    ]);
  if (read.some((table) => headerOf(table) !== headerOf(header))) {
    throw new Error(
      "the tables' headers differ: they are not one revision of the ephemeris",
    );
  }
  const statesFetched = mergedHorizonsStates(read).length;
  const lastMeasurementMs = lastMeasurementMsOf(header);
  const kept = tracked.states;
  const firstKept = kept[0];
  const lastKept = kept.at(-1);
  if (
    lastMeasurementMs === undefined ||
    firstKept === undefined ||
    lastKept === undefined
  ) {
    throw new Error("the tables give no last measurement or no state");
  }
  const vector = (v: readonly number[]) => [...v];

  const file = {
    about: `The Tracked positions of the Roman Space Telescope after its deployment, from NASA/JPL Horizons' ephemeris of target -211: the states the published trajectory holds, as Horizons gave them, with the date of the last measurement behind them and Earth's orientation at T-zero, which turns them into the flight model's inertial frame. The site's build and Convex's publisher both read this file and publish Roman, Followed, with a Tracked trajectory from it (packages/flight-model/README.md, "Roman's Tracked positions"). Written by a command, not by hand: pnpm --filter @open-launch-tracker/site tracked-positions -- <tables>, from Horizons' tables saved outside this repository, which are not kept here. See data/README.md, "Tracked positions".`,
    missionId: tracked.missionId,
    vehicleId: tracked.vehicleId,
    credit:
      "NASA/JPL Horizons (https://ssd.jpl.nasa.gov/horizons/): Solar System Dynamics Group, Horizons On-Line Ephemeris System, Jet Propulsion Laboratory.",
    terms:
      "NASA/JPL data, which keeps its own terms; the project's license does not cover it.",
    target: {
      id: header.targetId,
      name: header.targetName,
      revised: header.revised,
      trajectoryStatement: header.trajectoryStatement,
      trajectoryFiles: header.trajectoryFiles,
      source: readable(firstTable.url),
      note: "The header of every table below, the same in each: the target's revision, its statement of where measurement ends, and the files Horizons joins into the ephemeris, with their spans in TDB as written.",
    },
    lastMeasurement: {
      utc: iso(lastMeasurementMs),
      precision: "day",
      source: readable(firstTable.url),
      quotes: [
        `Revised: ${String(header.revised)}`,
        String(header.trajectoryStatement),
      ],
      derivation:
        "The header gives the month and day of the last tracking data, with no year and no time of day. The year is the revision's, the latest such day not after the revision (Nov 10, 2026); the instant is 00:00 UTC of that day, since no time of day is given. The project's reading, not Horizons' (packages/flight-model/README.md, 'Roman's Tracked positions'). Every state is labeled Tracked with it, the measured part and the projection after it alike, as the glossary's Tracked allows ('including one projected forward from the last measurement'); the site shows the day alone.",
      notConfirmed:
        "The time of day of the last measurement, and which time zone the header's date is in: neither is stated.",
    },
    earthOrientationAtTZero: {
      utc: iso(orientationAtTZero.instantMs),
      xAxis: vector(orientationAtTZero.xAxis),
      yAxis: vector(orientationAtTZero.yAxis),
      zAxis: vector(orientationAtTZero.zAxis),
      source: MOON_SOURCE,
      alsoSources: MOON_ALSO_SOURCES,
      fetched: { utc: "2026-11-16T19:37Z", precision: "minute" },
      notConfirmed:
        "Roman's record gives the address of the first read only; the other three are written here as that address with the center changed, which the reads' own headers bear out (BODY CENTER; a site at 90.0 E, 0.0 N; a site at 0.0 E, 90.0 N), and the reads came back in Horizons' CSV layout, which none of the four addresses shows being asked for.",
      derivation:
        "Earth's x, y and z axes (WGS 84: 0° N 0° E, 0° N 90° E, the north pole) at Roman's T-zero, 2026-08-30 11:26:04 UTC, as unit vectors in the ICRF: each the Moon's geocentric position less its position from that point on the ellipsoid, divided by the equatorial or the polar radius, from four reads of the Moon at T-zero, from the first point, in source, and from Earth's center and the other two, in alsoSources, fetched on 2026-11-16 at about 19:37 UTC, to the minute (earthOrientationFromMoonVectors in packages/flight-model/src/horizons/icrf.ts). They are the reads Roman's record took its departure orbit from (data/missions/roman.json, departureOrbit.derivation), and the flight model's tests keep their text (packages/flight-model/src/horizons/fixtures/moon-at-roman-t-zero.ts); a test holds these axes to that text, digit for digit. They are kept here as nine numbers, not as the four reads, because the build needs only the axes, and a later job that fetches fresh states needs the same axes for the same T-zero.",
    },
    ephemeris: {
      source: readable(firstTable.url),
      alsoSources: otherTables.map(({ url }) => readable(url)),
      requests: tables.map((table, index) => {
        const table_ = read[index];
        if (table_ === undefined) throw new Error("a table was not read");
        return request(table, table_);
      }),
      frame:
        "Geocentric (500@399) geometric states in the ICRF, as Horizons gives them with REF_PLANE='FRAME', in meters and meters per second: Horizons' kilometers and kilometers per second times 1000. The flight model turns them into its inertial frame with earthOrientationAtTZero.",
      selection: {
        toleranceM: PUBLISHED_EPHEMERIS_TOLERANCE_M,
        statesFetched,
        statesKept: kept.length,
        firstState: iso(firstKept.instantMs),
        lastState: iso(lastKept.instantMs),
        derivation: `Every state of the ${String(tables.length)} tables, merged by instant (where two tables give a state at one instant, they give the same one), turned into the inertial frame and thinned to as few as keep the site's interpolation, as the trajectory file holds them, within ${String(PUBLISHED_EPHEMERIS_TOLERANCE_M)} m of every state left out (selectPublishedPoints in packages/flight-model/src/horizons/select-points.ts). The first state is the ephemeris' first, 25 s after the deployment at T+00:31:31, which the publisher projects back to the deployment, where Roman's trajectory starts (docs/spec/flight-model.md, 'Followed payloads before measured data'); the last is the end of the tables.`,
      },
      stateColumns: [...TRACKED_STATE_COLUMNS],
      states: kept.map((state) => [
        iso(state.instantMs),
        ...state.positionM,
        ...state.velocityMPerS,
      ]),
    },
    note: "Known limits: the ephemeris jumps where Horizons joins one orbit solution to the next, by 28.2 km on 2026-08-31 between 04:33 and 04:34 UTC, 16.3 km on 2026-09-04 and 0.2 to 3.4 km about weekly, and the published path crosses each jump between the states either side of it, in one phase. Nothing here is fetched again by itself: a later job will write fresher states through the same reader (packages/flight-model/README.md, 'Roman's Tracked positions').",
  };

  // One state to a line, so that the file is short to read and to diff;
  // Prettier leaves it so (.prettierignore).
  const { states, ...ephemerisRest } = file.ephemeris;
  const rest = { ...file, ephemeris: { ...ephemerisRest, states: [] } };
  const text = JSON.stringify(rest, null, 2).replace(
    '"states": []',
    `"states": [\n${states.map((state) => `      ${JSON.stringify(state)}`).join(",\n")}\n    ]`,
  );
  const back = readTrackedPositions(JSON.parse(text));
  if (back.states.length !== kept.length) {
    throw new Error("the file does not read back as written");
  }
  return `${text}\n`;
}

// Orion's Tracked positions, from NASA's as-flown files.

/** NASA's as-flown ephemeris message of one mission's Orion, as fetched. */
export interface FetchedEphemeris {
  /** The address it was fetched from, as sent. */
  readonly url: string;
  /** When it was fetched, as written beside it: a date, or a date and time. */
  readonly fetched: string;
  /** The SHA-256 of its bytes, in hexadecimal. */
  readonly sha256: string;
  /** How many bytes it holds. */
  readonly bytes: number;
  /** Its text. */
  readonly text: string;
}

/** The data folder's files the command reads for Orion, parsed. */
export interface OrionData {
  /** data/missions/<mission id>.json. */
  readonly record: unknown;
  /** data/event-names.json. */
  readonly eventNames: unknown;
  /** data/sites.json. */
  readonly sites: unknown;
}

/** A stretch in which the file shows Orion thrusting, as the file is cut at it. */
interface Burn {
  /** The first and the last state of the stretch, as the file writes them. */
  readonly from: string;
  readonly to: string;
  /**
   * What it was, in the source's words where one names it. Where none
   * does, the measured data itself names it a burn: a change of velocity
   * beyond gravity of 0.4 m/s or more, the solutions' joins left out.
   */
  readonly what: string;
  /** How much Orion's velocity changes over it beyond what gravity gives, in m/s. */
  readonly changeOfVelocityMPerS: number;
  /** Where a single curve from its first state to its last would miss the states between, in meters; absent where there is none between. */
  readonly oneCurveWouldMissM?: number;
}

/**
 * What the command needs to know of each mission that NASA's file does not
 * say: who to credit, and where the file's stretches of thrust are. Where
 * the crew module leaves the service module is the record's own
 * `service-module-jettison`, which is entered at a state of the file. The
 * stretches were found by a search kept outside this repository:
 * every step of the file whose change of velocity differs from what
 * gravity gives, Earth's with its oblateness and the Moon's, the Moon from
 * NASA/JPL Horizons' tables of 2026-11-16, by more than 0.003 m/s² of the
 * step, joined where they touch, kept where they come to 0.4 m/s or more,
 * and left out where the position jumps with them by more than a burn
 * could move it, which is where the file joins one solution to the next.
 */
const ORION = {
  "artemis-i": {
    vehicleId: "orion",
    title: "Artemis I",
    object: { name: "EM1", id: "23" },
    credit:
      "NASA, Johnson Space Center, Flight Operations Directorate (the file's originator, NASA/JSC/FOD/FDO): 'Artemis I PostFlight As Flow (Orion/AsFlown)', published at https://www.nasa.gov/wp-content/uploads/2022/08/post-tli-orion-asflown-20221213-eph-oem.zip.",
    member:
      "The ZIP's one member, Post_TLI_Orion_AsFlown_20221213_EPH_OEM.asc, whose bytes these are.",
    burns: [
      {
        from: "2022-11-16T14:32:39.088Z",
        to: "2022-11-16T14:37:09.568Z",
        what: "Outbound trajectory correction burn 1: NASA's post has it 'completed ... at 9:32 a.m.' EST, 14:32 UTC.",
        changeOfVelocityMPerS: 34.95,
      },
      {
        from: "2022-11-20T12:12:05.000Z",
        to: "2022-11-20T12:16:49.134Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 0.87,
      },
      {
        from: "2022-11-21T12:44:13.643Z",
        to: "2022-11-21T12:48:16.089Z",
        what: "The outbound powered flyby burn, in the minute of the press kit's clock time for it, 7:44 a.m. EST on November 21.",
        changeOfVelocityMPerS: 179.52,
        oneCurveWouldMissM: 835,
      },
      {
        from: "2022-11-22T06:02:43.643Z",
        to: "2022-11-22T06:04:00.281Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 0.98,
      },
      {
        from: "2022-11-24T21:52:27.643Z",
        to: "2022-11-24T21:56:43.488Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 2.68,
      },
      {
        from: "2022-11-25T21:51:38.000Z",
        to: "2022-11-25T21:57:55.422Z",
        what: "The distant retrograde orbit insertion burn, in the minute of the press kit's clock time for it, 4:52 p.m. EST on November 25.",
        changeOfVelocityMPerS: 110.64,
        oneCurveWouldMissM: 1459,
      },
      {
        from: "2022-11-30T21:53:56.604Z",
        to: "2022-11-30T21:59:36.629Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 13.22,
        oneCurveWouldMissM: 37,
      },
      {
        from: "2022-12-01T21:53:56.810Z",
        to: "2022-12-01T21:59:06.326Z",
        what: "The distant retrograde orbit departure burn, in the minute of the press kit's clock time for it, 4:53 p.m. EST on December 1.",
        changeOfVelocityMPerS: 138.47,
        oneCurveWouldMissM: 153,
      },
      {
        from: "2022-12-04T16:43:19.643Z",
        to: "2022-12-04T16:47:36.483Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 0.52,
      },
      {
        from: "2022-12-05T10:43:13.000Z",
        to: "2022-12-05T10:47:04.117Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 0.63,
      },
      {
        from: "2022-12-05T16:43:19.643Z",
        to: "2022-12-05T16:49:32.876Z",
        what: "The return powered flyby burn, in the minute of the press kit's clock time for it, 11:43 a.m. EST on December 5.",
        changeOfVelocityMPerS: 292.78,
        oneCurveWouldMissM: 1686,
      },
      {
        from: "2022-12-10T20:20:13.643Z",
        to: "2022-12-10T20:24:21.140Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 1.54,
      },
      {
        from: "2022-12-11T17:03:40.760Z",
        to: "2022-12-11T17:07:52.617Z",
        what: "Identified from the measured data itself; no source read names it. It follows the crew module's leaving the service module as Artemis II's crew module raise burn does.",
        changeOfVelocityMPerS: 1.83,
      },
    ],
    limits:
      "Known limits: NASA's file joins one solution to the next about sixty times, at states whose instants are whole seconds, and Orion's position jumps there, by 0.2 to 35 km at most of them and by 260 km between 01:02:43.643 and 01:07:43.000 UTC on 2022-11-24; the published path crosses each jump between the states either side of it, within a phase, as Roman's crosses its ephemeris' jumps. The file states no accuracy. Its states are 240 s apart but where something happens, so a burn's own shape within a step is not in it.",
  },
  "artemis-ii": {
    vehicleId: "orion",
    title: "Artemis II",
    object: { name: "EM2", id: "24" },
    credit:
      "NASA, Johnson Space Center, Flight Operations Directorate, Navigation Team (the file's originator, JSC/FOD/GNC/NAV): the Artemis II best estimated trajectory, revision F, cleared for public release on 2026-07-01, as NASA's Navigation and Ancillary Information Facility (NAIF) at the Jet Propulsion Laboratory distributes it at https://naif.jpl.nasa.gov/pub/naif/ARTEMIS/kernels/spk/.",
    member: undefined,
    burns: [
      {
        from: "2026-04-02T01:58:21.397Z",
        to: "2026-04-02T01:59:21.397Z",
        what: "The first minute after the deployment, as the proximity operations demonstration begins.",
        changeOfVelocityMPerS: 1.15,
      },
      {
        from: "2026-04-02T03:01:21.397Z",
        to: "2026-04-02T03:03:21.397Z",
        what: "Within the proximity operations demonstration, NASA's 'approximately 70‑minute activity'.",
        changeOfVelocityMPerS: 1.72,
        oneCurveWouldMissM: 5,
      },
      {
        from: "2026-04-02T03:25:21.397Z",
        to: "2026-04-02T03:26:21.397Z",
        what: "Orion's upper stage separation burn: NASA/JPL Horizons' text has '0/04:50 2 03:25 - Orion upper stage separation burn'.",
        changeOfVelocityMPerS: 15.24,
      },
      {
        from: "2026-04-02T12:07:21.397Z",
        to: "2026-04-02T12:08:21.397Z",
        what: "Orion's perigee raise burn, which NASA's post has 'ignited ... for 43 seconds'.",
        changeOfVelocityMPerS: 6.44,
      },
      {
        from: "2026-04-02T23:49:46.861Z",
        to: "2026-04-02T23:55:52.833Z",
        what: "The translunar injection burn: NASA/JPL Horizons' text has 'Start Translunar Injection burn (5m 55s)' at 23:49, 388 m/s.",
        changeOfVelocityMPerS: 388.98,
        oneCurveWouldMissM: 1724,
      },
      {
        from: "2026-04-05T01:36:48.802Z",
        to: "2026-04-05T01:38:48.802Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 0.56,
        oneCurveWouldMissM: 3,
      },
      {
        from: "2026-04-06T03:02:48.802Z",
        to: "2026-04-06T03:03:48.802Z",
        what: "Outbound trajectory correction burn 3: NASA/JPL Horizons' text has it begin at 03:03:17, 3 m/s.",
        changeOfVelocityMPerS: 3.15,
      },
      {
        from: "2026-04-08T00:03:00.000Z",
        to: "2026-04-08T00:04:00.000Z",
        what: "Return trajectory correction burn 1: NASA/JPL Horizons' text has it at 00:03, 0.49 m/s.",
        changeOfVelocityMPerS: 0.48,
      },
      {
        from: "2026-04-10T02:53:00.000Z",
        to: "2026-04-10T02:54:00.000Z",
        what: "Return trajectory correction burn 2: NASA/JPL Horizons' text has it at 02:53, 1.62 m/s.",
        changeOfVelocityMPerS: 1.61,
      },
      {
        from: "2026-04-10T18:53:00.000Z",
        to: "2026-04-10T18:54:00.000Z",
        what: "Return trajectory correction burn 3: NASA/JPL Horizons' text has it at 18:53, 1.28 m/s.",
        changeOfVelocityMPerS: 1.27,
      },
      {
        from: "2026-04-10T23:36:57.722Z",
        to: "2026-04-10T23:37:18.717Z",
        what: "The crew module raise burn: NASA's post has it under 7:37 p.m. EDT, and NASA/JPL Horizons' text at 23:36.",
        changeOfVelocityMPerS: 1.82,
        oneCurveWouldMissM: 1,
      },
      {
        from: "2026-04-10T23:44:35.685Z",
        to: "2026-04-10T23:45:36.680Z",
        what: "Identified from the measured data itself; no source read names it.",
        changeOfVelocityMPerS: 0.51,
        oneCurveWouldMissM: 1,
      },
    ],
    limits:
      "Known limits: the file's six blocks leave five gaps, of 38.3 s, 9.0 s, 11.2 s, 59.8 s and 10.0 s, which the published path crosses on the curve between the states either side, as NAIF's own kernel for them does; where one block's solution gives way to the next, gravity alone carries the last state of one to within 16 m, 37 m, 190 m, 25 m and 0.4 m of the first of the next. The file's own covariance, which is not read, comes to about 50 km one-sigma at its first state and to under a kilometer from a few hours on, by the sources report's reading of its units, which the file does not state.",
  },
} as const satisfies Record<
  string,
  {
    readonly vehicleId: string;
    readonly title: string;
    readonly object: { readonly name: string; readonly id: string };
    readonly credit: string;
    readonly member: string | undefined;
    readonly burns: readonly Burn[];
    readonly limits: string;
  }
>;

/** The missions whose Orion the command writes. */
export type OrionMissionId = keyof typeof ORION;

export function isOrionMissionId(value: string): value is OrionMissionId {
  return Object.hasOwn(ORION, value);
}

/**
 * The text of the file of Orion's Tracked positions for Artemis I or
 * Artemis II, from NASA's as-flown ephemeris message of it, as
 * `trackedPositionsFromOem` reads it: every state, the ones to publish
 * chosen at the published tolerance within each phase, the phases, and
 * Earth's orientation at T-zero as the mission record gives it. Read back
 * by the library's reader before it is returned.
 */
export function orionTrackedPositionsFile(
  missionId: OrionMissionId,
  ephemeris: FetchedEphemeris,
  data: OrionData,
): string {
  const mission = ORION[missionId];
  const plan = readMissionPlan(data.record, {
    eventCatalog: readEventCatalog(data.eventNames),
    sites: readSites(data.sites),
  });
  const orientationAtTZero = plan.earthOrientationAtTZero;
  if (orientationAtTZero === undefined) {
    throw new Error(
      `the record of ${mission.title} gives no Earth orientation at T-zero`,
    );
  }
  const message = parseOem(ephemeris.text);
  const [first] = message.segments;
  if (
    first?.objectName !== mission.object.name ||
    first.objectId !== mission.object.id
  ) {
    throw new Error(
      `the file is of ${String(first?.objectName)} (${String(first?.objectId)}), not ${mission.object.name} (${mission.object.id}), ${mission.title}'s Orion`,
    );
  }
  // The record's own time for it, so that the phase and the event the
  // trajectory carries there are at one instant.
  const jettison = plan.events.find(
    ({ name, vehicleIds }) =>
      name === "service-module-jettison" &&
      vehicleIds.includes(mission.vehicleId),
  );
  if (jettison === undefined) {
    throw new Error(
      `the record of ${mission.title} gives no service-module-jettison of ${mission.vehicleId}`,
    );
  }
  const jettisonMs =
    plan.tZeroMs + Math.round(jettison.missionClockSeconds * 1000);
  const all = oemStates(message);
  const tracked = trackedPositionsFromOem(message, {
    missionId,
    vehicleId: mission.vehicleId,
    asFlownSource: "NASA",
    orientationAtTZero,
    tZeroMs: plan.tZeroMs,
    toleranceM: PUBLISHED_EPHEMERIS_TOLERANCE_M,
    burns: mission.burns.map(({ from, to }) => ({
      startMs: Date.parse(from),
      endMs: Date.parse(to),
    })),
    splitAtMs: [jettisonMs],
  });
  const kept = tracked.states;
  const firstKept = kept[0];
  const lastKept = kept.at(-1);
  if (firstKept === undefined || lastKept === undefined) {
    throw new Error("the file gives no state");
  }
  const vector = (v: readonly number[]) => [...v];
  const burnAt = new Map<number, Burn>(
    mission.burns.map((burn) => [Date.parse(burn.from), burn]),
  );

  const file = {
    about: `The Tracked positions of Orion on ${mission.title}, from its deployment to its last measured state, from NASA's as-flown trajectory of it: the states the published trajectory holds, as NASA's file gave them, with the phases they fall in and Earth's orientation at T-zero, which turns them into the flight model's inertial frame. The site's build and Convex's publisher both read this file and publish Orion, Followed, with a Tracked trajectory from it and a Predicted entry after it (packages/flight-model/README.md, "Orion's Tracked positions"). Written by a command, not by hand: pnpm --filter @open-launch-tracker/site tracked-positions -- ${missionId} <NASA's file>, from the file saved outside this repository, which is not kept here. See data/README.md, "Tracked positions".`,
    missionId: tracked.missionId,
    vehicleId: tracked.vehicleId,
    credit: mission.credit,
    terms:
      "NASA data, which keeps its own terms; the project's license does not cover it.",
    asFlown: {
      source: "NASA",
      note: "Every position is labeled Tracked, from NASA's as-flown data, with no date of a last measurement: the flight is over, and each position is measured as of its own moment (docs/spec/product.md, 'Position labels').",
    },
    earthOrientationAtTZero: {
      utc: utcInstantText(orientationAtTZero.instantMs),
      xAxis: vector(orientationAtTZero.xAxis),
      yAxis: vector(orientationAtTZero.yAxis),
      zAxis: vector(orientationAtTZero.zAxis),
      derivation: `Earth's x, y and z axes (WGS 84: 0° N 0° E, 0° N 90° E, the north pole) at ${mission.title}'s T-zero, as unit vectors in the ICRF: worked out from the four positions of the Moon the mission record holds (data/missions/${missionId}.json, earthOrientationAtTZero), which NASA/JPL Horizons gave, by the arithmetic the record's reader uses (earthOrientationFromMoonPositions in packages/flight-model/src/horizons/icrf.ts). They are the very axes the record's own measured state is turned by, the one its upper stage is aimed at, and the publisher refuses this file if they differ from the record's by a digit.`,
    },
    ephemeris: {
      source: ephemeris.url,
      fetched: ephemeris.fetched,
      sha256: ephemeris.sha256,
      bytes: ephemeris.bytes,
      ...(mission.member === undefined ? {} : { member: mission.member }),
      message: {
        version: message.version,
        originator: message.originator,
        creationDate: message.creationDate,
        comments: message.comments,
        segments: message.segments.map((segment) => ({
          comments: segment.comments,
          firstState: utcInstantText(segment.states[0]?.instantMs ?? NaN),
          lastState: utcInstantText(segment.states.at(-1)?.instantMs ?? NaN),
          states: segment.states.length,
          covarianceRecords: segment.covarianceRecords,
        })),
        note: "The file's header and each of its segments, as the reader found them (parseOem in packages/flight-model/src/horizons/parse-oem.ts); its covariance records are counted and not read.",
      },
      frame:
        "Geocentric states in EME2000, Earth's mean equator and equinox of J2000, in UTC, as the file's metadata names them, in meters and meters per second: the file's kilometers and kilometers per second times 1000. They are taken as the ICRF's, from which EME2000 differs by a fixed turn of about 0.02 arcseconds, at most 3 m here, which is not applied (packages/flight-model/README.md, 'SLS and Artemis I and II', 'The frame'); the flight model turns them into its inertial frame with earthOrientationAtTZero.",
      selection: {
        toleranceM: PUBLISHED_EPHEMERIS_TOLERANCE_M,
        statesRead: all.length,
        statesKept: kept.length,
        firstState: utcInstantText(firstKept.instantMs),
        lastState: utcInstantText(lastKept.instantMs),
        derivation: `Every state of the file, turned into the inertial frame and thinned, within each stretch between two states where a phase starts or ends or a gap between the file's segments begins or ends, to as few as keep the site's interpolation, as the trajectory file holds them, within ${String(PUBLISHED_EPHEMERIS_TOLERANCE_M)} m of every state left out (statesToPublish in packages/flight-model/src/horizons/tracked-positions.ts). The states either side of every such place are kept, so no curve is drawn across one. The first state is at the deployment; the last is the file's last, before entry interface, from which the publisher flies Orion's entry.`,
      },
      phases: (tracked.phases ?? []).map(({ name, startsAtMs }) => {
        const burn = burnAt.get(startsAtMs);
        return {
          name,
          startsAt: utcInstantText(startsAtMs),
          ...(burn === undefined
            ? {}
            : {
                endsAt: utcInstantText(Date.parse(burn.to)),
                what: burn.what,
                changeOfVelocityMPerS: burn.changeOfVelocityMPerS,
                ...(burn.oneCurveWouldMissM === undefined
                  ? {}
                  : { oneCurveWouldMissM: burn.oneCurveWouldMissM }),
              }),
          ...(startsAtMs === jettisonMs
            ? {
                what: "From here the states are taken to be the crew module's alone: the mission record's service-module-jettison is at this state.",
              }
            : {}),
        };
      }),
      phasesNote:
        "A phase starts at a state and ends where the next starts. A burn is a stretch in which Orion's velocity changes by more than gravity gives, Earth's with its oblateness and the Moon's: changeOfVelocityMPerS is that change, summed over the stretch's steps, and oneCurveWouldMissM is how far a single curve from its first state to its last would pass from the states between, where there are any. The measured data itself shows each burn, a change of 0.4 m/s or more beyond gravity, with the places where the file joins one solution to the next left out; where no source read names one, its what is: identified from the measured data itself; no source read names it. Which stretches, and how they were found, is in packages/site/tracked-positions-file.ts; the search is kept outside this repository.",
      stateColumns: [...TRACKED_STATE_COLUMNS],
      states: kept.map((state) => [
        utcInstantText(state.instantMs),
        ...state.positionM,
        ...state.velocityMPerS,
      ]),
    },
    note: mission.limits,
  };

  // One state to a line, as Roman's file is written.
  const { states, ...ephemerisRest } = file.ephemeris;
  const rest = { ...file, ephemeris: { ...ephemerisRest, states: [] } };
  const text = JSON.stringify(rest, null, 2).replace(
    '"states": []',
    `"states": [\n${states.map((state) => `      ${JSON.stringify(state)}`).join(",\n")}\n    ]`,
  );
  const back = readTrackedPositions(JSON.parse(text));
  if (
    back.states.length !== kept.length ||
    back.phases?.length !== tracked.phases?.length
  ) {
    throw new Error("the file does not read back as written");
  }
  return `${text}\n`;
}

// The Moon's positions, from Horizons' table of it, for the view centered
// on the Moon.

/** The Moon's file's place in the data folder, by mission. */
export function moonPositionsPath(missionId: OrionMissionId): string {
  return `body-positions/${missionId}.json`;
}

/**
 * How near the published Moon passes to Horizons' finer tables of it, as
 * the flight model's README states it ("The Moon's positions").
 */
const MOON_MISS: Readonly<Record<OrionMissionId, string>> = {
  "artemis-i":
    "18.7 m of every state of Horizons' hourly table of the Moon over Artemis I",
  "artemis-ii":
    "10.3 m of every state of Horizons' 10-minute table of the Moon over Artemis II",
};

/**
 * A table of the Moon as fetched, and whether its address was reconstructed
 * rather than recorded when it was asked for.
 */
export interface MoonTable extends FetchedTable {
  readonly reconstructed: boolean;
  /** Who fetched it and how, and how its address and time are known. */
  readonly note: string;
}

/**
 * The text of a mission's file of the Moon's positions,
 * data/body-positions/<mission id>.json, from NASA/JPL Horizons' tables of
 * the Moon (301) from Earth's center: every state, as Horizons gave it,
 * with Earth's orientation at T-zero as the mission record gives it, the
 * very axes Orion's Tracked positions are turned by, so that the Moon and
 * Orion agree. Read back by the library's reader before it is returned.
 */
export function moonPositionsFile(
  missionId: OrionMissionId,
  tables: readonly [MoonTable, ...MoonTable[]],
  data: OrionData,
): string {
  const mission = ORION[missionId];
  const plan = readMissionPlan(data.record, {
    eventCatalog: readEventCatalog(data.eventNames),
    sites: readSites(data.sites),
  });
  const orientationAtTZero = plan.earthOrientationAtTZero;
  if (orientationAtTZero === undefined) {
    throw new Error(
      `the record of ${mission.title} gives no Earth orientation at T-zero`,
    );
  }
  const reads = tables.map((fetched) => {
    const vectors = parseHorizonsVectors(fetched.text);
    const positions = bodyPositionsFromTable(vectors, {
      missionId,
      bodyId: "moon",
      orientationAtTZero,
      tZeroMs: plan.tZeroMs,
    });
    return { table: fetched, vectors, states: positions.states };
  });
  const [table] = tables;
  const read = parseHorizonsVectors(table.text);
  // Every state of every table, merged by instant: where two tables give a
  // state at one instant, they must give the same state, digit for digit,
  // and it is kept once.
  const moon = {
    states: mergedHorizonsStates(reads.map(({ vectors }) => vectors)),
  };
  const first = moon.states[0];
  const last = moon.states.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error("the table holds no state");
  }
  const statesFetched = reads.reduce(
    (total, { states }) => total + states.length,
    0,
  );
  const vector = (v: readonly number[]) => [...v];
  const file = {
    about: `The Moon's positions over ${mission.title}, from NASA/JPL Horizons' ephemeris of the Moon (301) from Earth's center, for the view centered on the Moon: every state of the ${reads.length > 1 ? "tables" : "table"}, as Horizons gave it, with Earth's orientation at T-zero, which turns them into the flight model's inertial frame by the same axes as the mission's Orion. The site's build and Convex's publisher both read this file and publish the Moon in the mission's trajectory file, as a body (packages/flight-model/README.md, "The Moon's positions"). Written by a command, not by hand: pnpm --filter @open-launch-tracker/site tracked-positions -- moon ${missionId} <table.txt>${reads.length > 1 ? " <later table.txt>" : ""}, from ${reads.length > 1 ? "the tables" : "the table"} saved outside this repository, which ${reads.length > 1 ? "are" : "is"} not kept here. See data/README.md, "The Moon's positions".`,
    missionId,
    bodyId: "moon",
    credit:
      "NASA/JPL Horizons (https://ssd.jpl.nasa.gov/horizons/): Solar System Dynamics Group, Horizons On-Line Ephemeris System, Jet Propulsion Laboratory; the Moon's ephemeris DE441, as the table's header names it.",
    terms:
      "NASA/JPL data, which keeps its own terms; the project's license does not cover it.",
    earthOrientationAtTZero: {
      utc: utcInstantText(orientationAtTZero.instantMs),
      xAxis: vector(orientationAtTZero.xAxis),
      yAxis: vector(orientationAtTZero.yAxis),
      zAxis: vector(orientationAtTZero.zAxis),
      derivation: `Earth's x, y and z axes at ${mission.title}'s T-zero, as unit vectors in the ICRF, worked out from the four positions of the Moon the mission record holds (data/missions/${missionId}.json, earthOrientationAtTZero) by the arithmetic the record's reader uses: the very axes of data/tracked-positions/${missionId}.json, which Orion's states are turned by. The publisher refuses this file if they differ from the record's, or Orion's, by a digit.`,
    },
    ephemeris: {
      source: readable(table.url),
      reconstructed: table.reconstructed,
      fetched: table.fetched,
      sourceNote: table.note,
      ...(reads.length > 1
        ? {
            alsoTables: reads.slice(1).map(({ table: more, states }) => ({
              source: readable(more.url),
              reconstructed: more.reconstructed,
              fetched: more.fetched,
              firstState: utcInstantText(states[0]?.instantMs ?? Number.NaN),
              lastState: utcInstantText(states.at(-1)?.instantMs ?? Number.NaN),
              states: states.length,
              note: more.note,
            })),
          }
        : {}),
      target: { id: read.targetId, name: read.targetName },
      frame:
        "Geocentric (500@399) geometric states in the ICRF, as Horizons gives them with REF_PLANE='FRAME', in UTC (TIME_TYPE='UT'), in meters and meters per second: Horizons' kilometers and kilometers per second times 1000. The flight model turns them into its inertial frame with earthOrientationAtTZero.",
      selection: {
        statesFetched,
        statesKept: moon.states.length,
        firstState: utcInstantText(first.instantMs),
        lastState: utcInstantText(last.instantMs),
        derivation: `${
          reads.length > 1
            ? `Every state of the ${reads.length === 2 ? "two" : String(reads.length)} tables, six hours apart, merged by instant: where two tables give a state at one instant they give the same state, digit for digit, and it is kept once. From before T-zero to past the mission's end.`
            : "Every state of the table, six hours apart, from before T-zero to past the mission's end."
        } None is left out: through the file's rounding the site's interpolation passes within ${MOON_MISS[missionId]} (packages/flight-model/README.md, 'The Moon's positions').`,
      },
      stateColumns: [...TRACKED_STATE_COLUMNS],
      states: moon.states.map((state) => [
        utcInstantText(state.instantMs),
        ...state.positionM,
        ...state.velocityMPerS,
      ]),
    },
    note: "Known limits: the Moon's orientation is not in the table: the 3D view takes it from the IAU's model of the Moon's rotation.",
  };
  const { states, ...ephemerisRest } = file.ephemeris;
  const rest = { ...file, ephemeris: { ...ephemerisRest, states: [] } };
  const text = JSON.stringify(rest, null, 2).replace(
    '"states": []',
    `"states": [\n${states.map((state) => `      ${JSON.stringify(state)}`).join(",\n")}\n    ]`,
  );
  const back = readBodyPositions(JSON.parse(text));
  if (back.states.length !== moon.states.length) {
    throw new Error("the file does not read back as written");
  }
  return `${text}\n`;
}
