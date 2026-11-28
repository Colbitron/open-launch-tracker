// Permanent tests of the reader for CCSDS Orbit Ephemeris Messages
// (packages/flight-model/README.md, "Orion's Tracked positions"): what it
// reads of the two layouts NASA's files have, and what it refuses; and how
// `trackedPositionsFromOem` splits a message's states into phases.

import { describe, expect, test } from "vitest";
import { OemError, oemStates, parseOem } from "./parse-oem";
import { trackedPositionsFromOem } from "./tracked-positions";

// The layout of NASA's best estimated trajectory of Artemis II's Orion:
// version 3.0, segments with a covariance block after their states. The
// first state is the file's own first line; the rest are made up.
const VERSION_3 = `CCSDS_OEM_VERS = 3.0
COMMENT Artemis II best estimated trajectory (BET)
CREATION_DATE = 2026-06-09T17:00:00.000
ORIGINATOR = JSC/FOD/GNC/NAV

META_START
COMMENT Derived from orbit determination state
OBJECT_NAME = EM2
OBJECT_ID = 24
CENTER_NAME = EARTH
REF_FRAME = EME2000
TIME_SYSTEM = UTC
START_TIME = 2026-04-02T01:58:21.397
STOP_TIME = 2026-04-02T01:59:21.397
META_STOP

2026-04-02T01:58:21.397 -24548.846108 -12829.901990 -6980.982431 -1.819216509 -3.407392563 -1.842836197
2026-04-02T01:59:21.397 -24657.255470 -13033.950991 -7091.339358 -1.795387963 -3.394202140 -1.835877934

COVARIANCE_START
EPOCH = 2026-04-02T01:58:21.397
 2.50573549e+03
-2.70553300e+01  1.62246271e+01
EPOCH = 2026-04-02T01:59:21.397
 2.58009937e+03
-2.07258401e+01  1.54212059e+01
COVARIANCE_STOP

META_START
COMMENT Derived from onboard state
OBJECT_NAME = EM2
OBJECT_ID = 24
CENTER_NAME = EARTH
REF_FRAME = EME2000
TIME_SYSTEM = UTC
START_TIME = 2026-04-02T01:59:59.741
STOP_TIME = 2026-04-02T02:00:09.741
META_STOP

2026-04-02T01:59:59.741 -24700.0 -13100.0 -7100.0 -1.79 -3.39 -1.83
2026-04-02T02:00:09.741 -24718.0 -13134.0 -7118.0 -1.78 -3.38 -1.82
`;

// The layout of NASA's as-flown trajectory of Artemis I's Orion: version
// 2.0, lines ending in a carriage return, a comment after the metadata,
// and a useable span shorter than the segment's.
const VERSION_2 = [
  "CCSDS_OEM_VERS = 2.0",
  "COMMENT Artemis I PostFlight As Flow (Orion/AsFlown)",
  "CREATION_DATE = 2022-12-13T07:03:33",
  "ORIGINATOR = NASA/JSC/FOD/FDO",
  " ",
  "META_START",
  "OBJECT_NAME = EM1",
  "OBJECT_ID = 23",
  "CENTER_NAME = EARTH",
  "REF_FRAME = EME2000",
  "TIME_SYSTEM = UTC",
  "START_TIME = 2022-11-16T08:44:51.150",
  "USEABLE_START_TIME = 2022-11-16T08:44:51.150",
  "USEABLE_STOP_TIME = 2022-11-16T08:48:51.150",
  "STOP_TIME = 2022-11-16T08:52:51.150",
  "META_STOP",
  " ",
  "COMMENT Orion/ICPS Separation to EI Filtered 60s",
  " ",
  "2022-11-16T08:44:51.150 -2706.474978000000 8923.779246000000 5462.225803000000 -7.81672756400000 2.38440084000000 2.22235915900000",
  "2022-11-16T08:48:51.150 -4555.574444445740 9421.751851669160 5949.603124372780 -7.58508861790113 1.79195234442796 1.85376086284926",
  "2022-11-16T08:52:51.150 -6345.427618580490 9794.898262997431 6358.202559106040 -7.32893992520814 1.33714424122871 1.56242508831068",
  "",
].join("\r\n");

test("reads both of NASA's layouts: segments, states in meters, covariance counted and skipped", () => {
  const artemisIi = parseOem(VERSION_3);
  expect(artemisIi).toMatchObject({
    version: "3.0",
    originator: "JSC/FOD/GNC/NAV",
    comments: ["Artemis II best estimated trajectory (BET)"],
  });
  expect(
    artemisIi.segments.map(({ comments, states, covarianceRecords }) => [
      comments,
      states.length,
      covarianceRecords,
    ]),
  ).toEqual([
    [["Derived from orbit determination state"], 2, 2],
    [["Derived from onboard state"], 2, 0],
  ]);
  const states = oemStates(artemisIi);
  expect(states).toHaveLength(4);
  // The first state is the mission record's own, a kilometer times 1000.
  expect(states[0]).toEqual({
    instantMs: Date.UTC(2026, 3, 2, 1, 58, 21, 397),
    positionM: [-24548.846108 * 1000, -12829.90199 * 1000, -6980.982431 * 1000],
    velocityMPerS: [
      -1.819216509 * 1000,
      -3.407392563 * 1000,
      -1.842836197 * 1000,
    ],
  });

  const artemisI = parseOem(VERSION_2);
  expect(artemisI.version).toBe("2.0");
  const [segment] = artemisI.segments;
  expect(segment?.comments).toEqual([
    "Orion/ICPS Separation to EI Filtered 60s",
  ]);
  // The state after the useable span is left out.
  expect(segment?.states.map(({ instantMs }) => instantMs)).toEqual([
    Date.UTC(2022, 10, 16, 8, 44, 51, 150),
    Date.UTC(2022, 10, 16, 8, 48, 51, 150),
  ]);
});

test("refuses another frame, center or time system, a version it does not know, and states it cannot place", () => {
  const refused = (text: string, message: RegExp) => {
    expect(() => oemStates(parseOem(text))).toThrow(OemError);
    expect(() => oemStates(parseOem(text))).toThrow(message);
  };
  refused(
    VERSION_3.replace("REF_FRAME = EME2000", "REF_FRAME = ICRF"),
    /REF_FRAME is ICRF; this reader takes EME2000 only/,
  );
  refused(
    VERSION_3.replace("CENTER_NAME = EARTH", "CENTER_NAME = MOON"),
    /CENTER_NAME is MOON/,
  );
  refused(
    VERSION_3.replace("TIME_SYSTEM = UTC", "TIME_SYSTEM = TDB"),
    /TIME_SYSTEM is TDB/,
  );
  refused(
    VERSION_3.replace("CCSDS_OEM_VERS = 3.0", "CCSDS_OEM_VERS = 1.0"),
    /versions 2.0 and 3.0/,
  );
  refused("Horizons could not find the object", /not an ephemeris message/);
  // An epoch as a day of the year, finer than a millisecond, or out of order.
  refused(
    VERSION_3.replace(
      "2026-04-02T01:59:21.397 -24657",
      "2026-092T01:59:21.397 -24657",
    ),
    /is not a state/,
  );
  refused(
    VERSION_3.replace(
      "2026-04-02T01:59:21.397 -24657",
      "2026-04-02T01:59:21.3975 -24657",
    ),
    /finer than a millisecond/,
  );
  refused(
    VERSION_3.replace(
      "2026-04-02T01:59:21.397 -24657",
      "2026-04-02T01:58:21.397 -24657",
    ),
    /not later than the one before/,
  );
  // A second segment that starts when the first ends.
  refused(
    VERSION_3.replaceAll("2026-04-02T01:59:59.741", "2026-04-02T01:59:21.397"),
    /not after the segment before it ends/,
  );
});

test("refuses a missing key, too many digits, a state outside its segment, after its covariance or past a gap, a useable span outside its segment, an empty segment and a message cut short", () => {
  const refused = (text: string, message: RegExp) => {
    expect(() => oemStates(parseOem(text))).toThrow(OemError);
    expect(() => oemStates(parseOem(text))).toThrow(message);
  };
  refused(
    VERSION_3.replace("START_TIME = 2026-04-02T01:58:21.397\n", ""),
    /gives no START_TIME/,
  );
  refused(
    VERSION_3.replace("-24548.846108 ", "-24548.8461080000000000001 "),
    /more than 20 significant digits/,
  );
  refused(
    VERSION_3.replace(
      "STOP_TIME = 2026-04-02T01:59:21.397",
      "STOP_TIME = 2026-04-02T01:59:00.000",
    ),
    /outside its segment's START_TIME and STOP_TIME/,
  );
  refused(
    VERSION_3.replace(
      "COVARIANCE_STOP",
      "COVARIANCE_STOP\n2026-04-02T01:59:31.397 -24657.0 -13033.0 -7091.0 -1.79 -3.39 -1.83",
    ),
    /not after COVARIANCE_STOP/,
  );
  // The second segment starts 398.3 s after the first ends.
  refused(
    VERSION_3.replaceAll(
      "2026-04-02T01:59:59.741",
      "2026-04-02T02:06:00.000",
    ).replaceAll("2026-04-02T02:00:09.741", "2026-04-02T02:06:10.000"),
    /398.603 s apart, more than the 360 s/,
  );
  refused(
    VERSION_2.replace(
      "USEABLE_STOP_TIME = 2022-11-16T08:48:51.150",
      "USEABLE_STOP_TIME = 2022-11-16T08:58:51.150",
    ),
    /USEABLE_STOP_TIME is outside the segment's START_TIME and STOP_TIME/,
  );
  refused(
    VERSION_3.replace(
      "2026-04-02T01:59:59.741 -24700.0 -13100.0 -7100.0 -1.79 -3.39 -1.83\n2026-04-02T02:00:09.741 -24718.0 -13134.0 -7118.0 -1.78 -3.38 -1.82\n",
      "",
    ),
    /holds no state in its useable span/,
  );
  refused(
    VERSION_3.slice(0, VERSION_3.indexOf("COVARIANCE_STOP")),
    /ends within a covariance block/,
  );
  refused(
    VERSION_3.slice(0, VERSION_3.lastIndexOf("META_STOP")),
    /ends within a segment's metadata/,
  );
});

describe("Tracked positions from an ephemeris message", () => {
  const [first, second, third, fourth] = oemStates(parseOem(VERSION_3)).map(
    ({ instantMs }) => instantMs,
  );
  const split = (options: {
    burns?: { startMs: number; endMs: number }[];
    splitAtMs?: number[];
  }) =>
    trackedPositionsFromOem(parseOem(VERSION_3), {
      missionId: "artemis-ii",
      vehicleId: "orion",
      asFlownSource: "NASA",
      orientationAtTZero: {
        instantMs: 0,
        xAxis: [1, 0, 0],
        yAxis: [0, 1, 0],
        zAxis: [0, 0, 1],
      },
      tZeroMs: 0,
      toleranceM: 10,
      ...options,
    });
  if (
    first === undefined ||
    second === undefined ||
    third === undefined ||
    fourth === undefined
  ) {
    throw new Error("the fixture has four states");
  }

  test("split at a burn, a gap and a split, each at a state", () => {
    const tracked = split({
      burns: [{ startMs: first, endMs: second }],
      splitAtMs: [fourth],
    });
    expect(tracked.phases).toEqual([
      { name: "burn", startsAtMs: first },
      { name: "coast", startsAtMs: second },
    ]);
    // The split at the last state starts no phase; the gap's ends are kept.
    expect(tracked.states.map(({ instantMs }) => instantMs)).toEqual([
      first,
      second,
      third,
      fourth,
    ]);
  });

  test("are refused for a burn or a split at no state, and for burns that overlap", () => {
    const refused = (run: () => unknown, message: RegExp) => {
      expect(run).toThrow(OemError);
      expect(run).toThrow(message);
    };
    refused(
      () => split({ burns: [{ startMs: first + 1, endMs: second }] }),
      /Burn 1's start is at .*, which is not the instant of a state/,
    );
    refused(
      () => split({ burns: [{ startMs: first, endMs: second + 1 }] }),
      /Burn 1's end is at/,
    );
    refused(
      () => split({ splitAtMs: [third + 1] }),
      /A split is at .*, which is not the instant of a state/,
    );
    refused(
      () =>
        split({
          burns: [
            { startMs: first, endMs: third },
            { startMs: second, endMs: fourth },
          ],
        }),
      /Burn 2 does not end after it starts, or starts before the burn before it ends/,
    );
  });
});
