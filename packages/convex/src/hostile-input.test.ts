import { describe, expect, test } from "vitest";
import countdown from "../../../data/snapshots/spacex/starship-flight-15/countdown.json";
import detail from "../../../data/snapshots/spacex/starship-flight-15/mission-detail.json";
import entry from "../../../data/snapshots/spacex/starship-flight-15/mission-list-entry.json";
import tracker from "../../../data/snapshots/spacex/starship-flight-15/vehicle-tracker-with-data-wayback.json";
import {
  inventedOfficialOrbitData,
  inventedSupplementalOrbitData,
} from "./celestrak/invented-orbit-data";
import { readCelesTrakOrbitData } from "./celestrak/orbit-data";
import { readLaunchLibrary2Launches } from "./launch-library-2/launches";
import { flight15Page as launches } from "./launch-library-2/test-launches";
import { readCountdown } from "./spacex/countdown";
import { readMissionDetail } from "./spacex/mission-detail";
import { readMissionList } from "./spacex/mission-list";
import type { ReadResult } from "./read-result";
import { differencesOf, edited } from "./test-support";
import { readVehicleTracker } from "./spacex/vehicle-tracker";

const readers: Record<string, (input: unknown) => ReadResult<unknown>> = {
  readMissionList,
  readMissionDetail,
  readCountdown,
  readVehicleTracker,
  readLaunchLibrary2Launches,
  readCelesTrakOrbitData: (input) =>
    readCelesTrakOrbitData(input, "supplementalOrbitData"),
};

const huge = "x".repeat(10_000_000);

describe.each(Object.entries(readers))("%s, given hostile input", (_, read) => {
  test("reports JSON of the wrong type at the top level", () => {
    for (const input of [null, 7, "{}", true, [[]], { a: 1 }]) {
      const result = read(input);
      // A tracker or countdown file keyed by nothing is normal; everything
      // else here is a shape change.
      if (result.outcome !== "read") {
        expect(result.outcome).toBe("shapeChanged");
      }
    }
    expect(read("{}").outcome).toBe("shapeChanged");
  });

  test("calls input that is not parsed JSON unusable", () => {
    for (const input of [undefined, () => 1, 1n, Symbol("x"), Number.NaN]) {
      expect(read(input).outcome).toBe("unusable");
    }
  });

  test("survives proxies whose every inspection throws", () => {
    const throwing = {
      get: () => {
        throw new Error("hostile");
      },
      ownKeys: () => {
        throw new Error("hostile");
      },
      getOwnPropertyDescriptor: () => {
        throw new Error("hostile");
      },
    };
    for (const input of [new Proxy({}, throwing), new Proxy([], throwing)]) {
      // Each reader stops at whichever comes first: the wrong type at the
      // top level, or the throw.
      expect(["unusable", "shapeChanged"]).toContain(read(input).outcome);
    }
  });

  test("never quotes an enormous string in full", () => {
    const result = read({ link: huge, [huge]: huge, metadata: huge });
    expect(result.outcome).not.toBe("read");
    expect(JSON.stringify(result).length).toBeLessThan(2000);
  });
});

describe("each reader, given hostile values in a field it relies on", () => {
  test("reports NaN, Infinity and enormous strings where it expects other values", () => {
    // A result, the path of its difference, and "partlyRead" where other
    // entries, or the rest of the entry, still read.
    type Case = [ReadResult<unknown>, string, "partlyRead"?];
    const cases: Case[] = [
      [readMissionList([edited(entry, ["title"], { set: huge })]), "[0].title"],
      [
        readMissionDetail(
          edited(detail, ["postLaunchTimeline", "timelineEntries", 0, "time"], {
            set: huge,
          }),
        ),
        "postLaunchTimeline.timelineEntries[0].time",
      ],
      [
        readCountdown(
          edited(
            countdown,
            [
              "7123D367E354BAEFC7131376B2E3BBAB1055DD45BA920B9F1EE2047CB1B72EFC",
              "TZeroLaunchDate",
            ],
            { set: { Seconds: Number.NaN, Nanos: 0 } },
          ),
        ),
        '["7123D367E354BAEFC7131376"…].TZeroLaunchDate.Seconds',
        "partlyRead",
      ],
      [
        readVehicleTracker(
          edited(tracker, ["ship40", "current"], {
            addField: "latitude",
            value: Number.POSITIVE_INFINITY,
          }),
        ),
        '["ship40"].current.latitude',
      ],
      [
        readLaunchLibrary2Launches(
          edited(launches, ["results", 0, "net"], { set: huge }),
        ),
        "results[0].net",
      ],
      [
        readLaunchLibrary2Launches(
          edited(launches, ["results", 0, "pad", "longitude"], {
            set: Number.NaN,
          }),
        ),
        "results[0].pad.longitude",
        // The pad is read on its own, so the launch is kept without it.
        "partlyRead",
      ],
      [
        readCelesTrakOrbitData(
          edited(inventedOfficialOrbitData, [0, "MEAN_MOTION"], {
            set: Number.POSITIVE_INFINITY,
          }),
          "orbitData",
        ),
        "[0].MEAN_MOTION",
        "partlyRead",
      ],
      [
        readCelesTrakOrbitData(
          edited(inventedOfficialOrbitData, [0, "EPOCH"], { set: huge }),
          "orbitData",
        ),
        "[0].EPOCH",
        "partlyRead",
      ],
    ];
    for (const [result, firstPath, outcome] of cases) {
      const differences = differencesOf(result, outcome);
      expect(differences).toMatchObject([{ firstPath }]);
      for (const { message } of differences) {
        expect(message.length).toBeLessThan(400);
      }
    }
  });
});

describe("each reader, given fields it does not use", () => {
  test("ignores them", () => {
    const FLIGHT_15 =
      "7123D367E354BAEFC7131376B2E3BBAB1055DD45BA920B9F1EE2047CB1B72EFC";
    let orbitData = edited(inventedSupplementalOrbitData, [0, "RMS"], {
      set: 0.5,
    });
    orbitData = edited(orbitData, [0, "MEAN_MOTION_DDOT"], { remove: true });
    orbitData = edited(orbitData, [0, "CLASSIFICATION_TYPE"], {
      rename: "CLASS",
    });
    let launchPage = edited(launches, ["results", 0, "response_mode"], {
      remove: true,
    });
    launchPage = edited(launchPage, ["results", 0, "probability"], {
      set: "high",
    });
    launchPage = edited(launchPage, ["results", 0, "status", "abbrev"], {
      set: 9,
    });
    launchPage = edited(launchPage, ["count"], { rename: "total" });
    const changed: Record<keyof typeof readers, unknown> = {
      readMissionList: edited(
        edited([entry], [0, "imageDesktop"], { remove: true }),
        [0, "isLive"],
        { set: "yes" },
      ),
      readMissionDetail: edited(
        edited(detail, ["paragraphs"], { remove: true }),
        ["postLaunchTimeline", "disclaimer"],
        { set: 7 },
      ),
      readCountdown: edited(countdown, [FLIGHT_15, "MissionNumber"], {
        remove: true,
      }),
      readVehicleTracker: edited(
        edited(tracker, ["ship40", "current", "mission_time"], {
          remove: true,
        }),
        ["metadata", "trajectory_version"],
        { set: "5616" },
      ),
      readLaunchLibrary2Launches: launchPage,
      readCelesTrakOrbitData: orbitData,
    };
    // By reader, so that a failure names the one that went wrong.
    expect(
      Object.fromEntries(
        Object.entries(changed).map(([reader, input]) => [
          reader,
          readers[reader]?.(input).outcome,
        ]),
      ),
    ).toEqual(
      Object.fromEntries(
        Object.keys(readers).map((reader) => [reader, "read"]),
      ),
    );
  });
});

describe("prototype-pollution keys", () => {
  const polluting = (json: string): unknown => JSON.parse(json);

  test("are read as data and pollute nothing, in every reader", () => {
    const results = {
      readMissionList: readMissionList(
        polluting(
          `[{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"link":"a","title":"t","vehicle":null,"launchSite":null,"launchDate":null,"launchTime":null,"missionStatus":"upcoming","correlationId":null,"returnSite":null}]`,
        ),
      ),
      readCountdown: readCountdown(
        polluting(
          `{"__proto__":{"polluted":1,"TZeroLaunchDate":null,"TZeroPaused":null,"TZeroStale":null,"PrimaryLaunchWindow":null}}`,
        ),
      ),
      readVehicleTracker: readVehicleTracker(
        polluting(
          `{"__proto__":{"current":{},"trajectory":[]},"metadata":{"__proto__":{"coordinate_frame":"ECEF"}}}`,
        ),
      ),
      readMissionDetail: readMissionDetail(
        polluting(
          `{"__proto__":{"webcasts":[]},"webcasts":[],"preLaunchTimeline":null,"postLaunchTimeline":{"__proto__":{"timelineEntries":[]}}}`,
        ),
      ),
      readLaunchLibrary2Launches: readLaunchLibrary2Launches(
        polluting(
          `{"__proto__":{"results":[]},"results":[{"__proto__":{"polluted":1,"id":"0f867f0c-5422-4d44-93b8-d7faaae7019b","name":"n"}}]}`,
        ),
      ),
      readCelesTrakOrbitData: readCelesTrakOrbitData(
        polluting(`[{"__proto__":{"polluted":1,"OBJECT_NAME":"X"}}]`),
        "orbitData",
      ),
    };

    // By reader, so that a failure names the one that went wrong.
    expect(
      Object.fromEntries(
        Object.entries(results).map(([reader, result]) => [
          reader,
          result.outcome,
        ]),
      ),
    ).toEqual({
      readMissionList: "read",
      readCountdown: "shapeChanged",
      readVehicleTracker: "shapeChanged",
      readMissionDetail: "shapeChanged",
      readLaunchLibrary2Launches: "shapeChanged",
      readCelesTrakOrbitData: "shapeChanged",
    });
    expect(results.readCountdown).toMatchObject({
      differences: [{ firstPath: '["__proto__"]' }],
    });
    // The fields under "__proto__" are not taken for the launch's own.
    expect(results.readLaunchLibrary2Launches).toMatchObject({
      differences: expect.arrayContaining([
        expect.objectContaining({ firstPath: "results[0].id" }),
      ]) as unknown,
    });
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect("polluted" in {}).toBe(false);
    expect("polluted" in Object.prototype).toBe(false);
  });
});
