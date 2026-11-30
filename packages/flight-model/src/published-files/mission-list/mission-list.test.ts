import { describe, expect, test } from "vitest";
import { edited, expectRefused } from "../testing/file-text";
import { LIST_ENTRY, T_ZERO_MS } from "../testing/flight-15";
import type { MissionList, MissionListEntry } from "./mission-list";
import { parseMissionList } from "./parse";
import { serializeMissionList } from "./serialize";

const DAY_MS = 86_400_000;

/**
 * About the MVP's history: 210 Ended missions, every two days back from
 * Flight 15, with ids and names as long as SpaceX's usual ones, and the
 * longest launch site name the MVP's missions have.
 */
const ended: readonly MissionListEntry[] = Array.from(
  { length: 210 },
  (_, index) => ({
    missionId: `starlink-group-10-${String(index + 1)}`,
    name: `Starlink Group 10-${String(index + 1)}`,
    lifecycleState: "Ended",
    tZeroMs: T_ZERO_MS - (index + 1) * 2 * DAY_MS,
    missionFile: `missions/starlink-group-10-${String(index + 1)}/mission.json`,
    rocket: { name: "Falcon 9" },
    launchSite: { name: "Space Launch Complex 4 East" },
    reviewed: false,
  }),
);

const list: MissionList = {
  missions: [
    LIST_ENTRY,
    {
      missionId: "crew-13",
      name: "Crew-13",
      lifecycleState: "Upcoming",
      missionFile: "missions/crew-13/mission.json",
    },
    {
      missionId: "starlink-group-10-211",
      name: "Starlink Group 10-211",
      lifecycleState: "Upcoming",
      tZeroMs: T_ZERO_MS + 3 * DAY_MS,
      liveWindowEndMissionClockSeconds: 3_900,
      missionFile: "missions/starlink-group-10-211/mission.json",
      rocket: { name: "Falcon 9" },
      launchSite: { name: "Space Launch Complex 40" },
      reviewed: true,
    },
    ...ended,
  ],
};
const text = serializeMissionList(list);

describe("the mission list", () => {
  test("reads back what was written, entries with a rocket, launch site and reviewed and entries from before them, and one file holds the MVP's missions", () => {
    expect(parseMissionList(text)).toEqual(list);
    expect(serializeMissionList(parseMissionList(text))).toBe(text);
    expect(parseMissionList(text).missions[1]).not.toHaveProperty("reviewed");
    // 213 missions in about 60 KB before compression, under 290 bytes
    // each. It is ASCII, so its length is its size in bytes.
    expect(text).toMatch(/^[\x20-\x7e]*$/);
    expect(text.length).toBeLessThan(213 * 290);
  });

  test("ignores keys it does not know, without copying them", () => {
    const withUnknownKeys = edited(text, "missions[0]", (entry) => ({
      ...(entry as object),
      operator: "SpaceX",
    })).replace(
      '{"format"',
      '{"__proto__":{"polluted":true},"pages":2,"format"',
    );
    const parsed = parseMissionList(withUnknownKeys);
    expect(parsed).toEqual(list);
    expect(parsed.missions[0]).not.toHaveProperty("operator");
    expect(parsed).not.toHaveProperty("pages");
    expect({}).not.toHaveProperty("polluted");
  });

  test("is never written larger than every page reads, which allows fewer missions with long names", () => {
    // As many missions as the list allows, each named at the longest.
    const crowded: MissionList = {
      missions: Array.from({ length: 10_000 }, (_, index) => ({
        ...ended[0],
        missionId: `mission-${String(index)}`,
        name: "n".repeat(200),
        missionFile: `missions/mission-${String(index)}/mission.json`,
        lifecycleState: "Ended",
      })),
    };
    expect(() => serializeMissionList(crowded)).toThrow(
      /^file: would be \d+ bytes; a mission list is at most 4194304$/,
    );
  });

  test("refuses malformed and hostile input", () => {
    expectRefused(parseMissionList, [
      [
        edited(text, "version", () => "1"),
        'file.version: this reader understands version 1 only, got "1"',
      ],
      [
        edited(text, "missions", () => ({})),
        "file.missions: expected an array, got an object",
      ],
      [
        edited(text, "missions[1].missionId", () => "starship-flight-15"),
        'file.missions[1].missionId: a second entry for mission "starship-flight-15"',
      ],
      [
        edited(text, "missions[0].tZero", () => undefined),
        'file.missions[0]: an Active mission needs "tZero"',
      ],
      [
        edited(
          text,
          "missions[0].liveWindowEndMissionClockSeconds",
          () => undefined,
        ),
        'file.missions[0]: needs "liveWindowEndMissionClockSeconds" while it has a T-zero and is Active',
      ],
      [
        edited(
          text,
          "missions[1].liveWindowEndMissionClockSeconds",
          () => 3_900,
        ),
        'file.missions[1].liveWindowEndMissionClockSeconds: must be absent while the mission has no "tZero"',
      ],
      [
        edited(
          text,
          "missions[3].liveWindowEndMissionClockSeconds",
          () => 3_900,
        ),
        "file.missions[3].liveWindowEndMissionClockSeconds: must be absent for an Ended mission",
      ],
      [
        edited(
          text,
          "missions[0].liveWindowEndMissionClockSeconds",
          () => -3_600,
        ),
        "file.missions[0].liveWindowEndMissionClockSeconds: is -3600; a live window ends at liftoff or later, so at least 0",
      ],
      [
        edited(text, "missions[3].reviewed", () => undefined),
        'file.missions[3]: gives "rocket", "launchSite" without "reviewed"',
      ],
      [
        edited(text, "missions[3].reviewed", () => "no"),
        "file.missions[3].reviewed: expected true or false",
      ],
      [
        edited(text, "missions[0].missionFile", () => "../mission.json"),
        'file.missions[0].missionFile: expected a path within the published area, such as "missions/starship-flight-15/status.json", got "../mission.json"',
      ],
      [
        edited(text, "missions", (missions) =>
          Array.from({ length: 10_001 }, () => (missions as unknown[])[0]),
        ),
        "file.missions: holds 10001 entries; at most 10000 allowed",
      ],
      [
        edited(text, "missions[0].name", () => "n".repeat(500_000)),
        "file.missions[0].name: is 500000 characters long; at most 200 allowed",
      ],
      [
        " ".repeat(4_194_304) + text,
        `file: is ${String(4_194_304 + text.length)} characters long; a mission list is at most 4194304 bytes`,
      ],
    ]);
  });
});
