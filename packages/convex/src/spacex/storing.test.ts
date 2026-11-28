import { describe, expect, test } from "vitest";
import entry from "../../../../data/snapshots/spacex/starship-flight-15/mission-list-entry.json";
import detail from "../../../../data/snapshots/spacex/starship-flight-15/mission-detail.json";
import { edited, readValue } from "../test-support";
import { readMissionDetail } from "./mission-detail";
import { readMissionList } from "./mission-list";
import { linkDifference, spaceXAddress } from "./requests";
import {
  BATCH_MAX_BYTES,
  cadenceInputsOf,
  entryWrites,
  joinMissionDetail,
  keyMissionListEntries,
  needsReading,
  nextTrackerHeader,
  packBatches,
  planTrajectoryWrite,
  rawBudgetDecision,
  rawBudgets,
  splitMissionDetail,
  storeDecision,
  storedSize,
} from "./storing";

const MIB = 1024 * 1024;

describe("what is stored from each answer", () => {
  test("a file that reads replaces the last good data; a partly read one adds what read; anything else keeps it", () => {
    const flight15 = readValue(readMissionList([entry]))[0];
    const partly = readMissionList([
      entry,
      edited(entry, ["title"], { remove: true }),
    ]);
    expect(partly.outcome).toBe("partlyRead");
    expect(storeDecision(partly)).toEqual({
      value: [flight15],
      markMissingUnlisted: false,
    });
    expect(storeDecision(readMissionList([entry]))).toEqual({
      value: [flight15],
      markMissingUnlisted: true,
    });
    const renamed = readMissionDetail(
      edited(detail, ["webcasts"], { rename: "webcastList" }),
    );
    expect(renamed.outcome).toBe("shapeChanged");
    expect(storeDecision(renamed)).toEqual({
      value: null,
      markMissingUnlisted: false,
    });
  });

  test("stored entries are written only when new or changed, unlisted only after a full read, and never deleted", () => {
    const stored = [
      { key: "a", value: { n: 1, m: 2 }, listed: true },
      { key: "b", value: { n: 2 }, listed: true },
      { key: "c", value: { n: 3 }, listed: false },
    ];
    const incoming: { key: string; value: Record<string, number> }[] = [
      { key: "a", value: { m: 2, n: 1 } },
      { key: "c", value: { n: 3 } },
      { key: "d", value: { n: 4 } },
    ];
    expect(entryWrites(stored, incoming, true)).toEqual({
      insert: [{ key: "d", value: { n: 4 } }],
      update: [{ key: "c", value: { n: 3 } }],
      unlist: ["b"],
    });
    expect(entryWrites(stored, incoming, false).unlist).toEqual([]);
  });

  test("a mission list that repeats a link keeps both entries; a link is encoded in the address, and . or .. is refused", () => {
    const missions = readValue(
      readMissionList([
        edited(entry, ["link"], { set: "echostar105-ses11 " }),
        edited(entry, ["link"], { set: "echostar105-ses11 " }),
        entry,
      ]),
    );
    expect(
      keyMissionListEntries(missions).map(({ link, occurrence }) => [
        link,
        occurrence,
      ]),
    ).toEqual([
      ["echostar105-ses11 ", 0],
      ["echostar105-ses11 ", 1],
      ["starship-flight-15", 0],
    ]);
    expect(
      spaceXAddress("http://127.0.0.1:8787", {
        file: "missionDetail",
        link: "echostar105-ses11 ",
      }),
    ).toBe(
      "http://127.0.0.1:8787/api/spacex-website/missions/echostar105-ses11%20",
    );
    for (const link of [".", ".."]) {
      expect(linkDifference(link)?.pattern).toBe("link");
      expect(() =>
        spaceXAddress("http://127.0.0.1:8787", { file: "missionDetail", link }),
      ).toThrow();
    }
    expect(linkDifference("...")).toBeNull();
  });

  test("only content whose store completed is not read again", () => {
    expect(needsReading("x", "x")).toBe(false);
    expect(needsReading("x", "y")).toBe(true);
    expect(needsReading(null, "x")).toBe(true);
  });

  test("a vehicle's trajectory is rewritten only when it changed, and only its new samples are written when it grew", () => {
    const stored = {
      length: 100,
      sha256: "first-100",
      lastInstantMs: 6_000_000,
      generation: 1,
      nextChunkIndex: 1,
    };
    const answer = {
      length: 100,
      sha256: "first-100",
      prefixSha256: null,
      firstNewInstantMs: null,
    };
    expect(planTrajectoryWrite(stored, answer, 9)).toEqual({
      mode: "unchanged",
    });
    expect(
      planTrajectoryWrite(
        stored,
        {
          length: 101,
          sha256: "first-101",
          prefixSha256: "first-100",
          firstNewInstantMs: 6_060_000,
        },
        9,
      ),
    ).toEqual({
      mode: "append",
      fromSample: 100,
      generation: 1,
      firstChunkIndex: 1,
    });
    // A changed sample, or new samples earlier in time, rewrite it.
    for (const changed of [
      {
        length: 101,
        sha256: "other",
        prefixSha256: "other-100",
        firstNewInstantMs: 6_060_000,
      },
      {
        length: 101,
        sha256: "other",
        prefixSha256: "first-100",
        firstNewInstantMs: 5_000_000,
      },
      {
        length: 99,
        sha256: "other",
        prefixSha256: null,
        firstNewInstantMs: null,
      },
    ]) {
      expect(planTrajectoryWrite(stored, changed, 9)).toEqual({
        mode: "rewrite",
        generation: 9,
      });
    }
    expect(planTrajectoryWrite(null, answer, 9)).toEqual({
      mode: "rewrite",
      generation: 9,
    });
  });

  test("the cadence takes the live window's end and the tracker switch from the detail", () => {
    expect(cadenceInputsOf(readValue(readMissionDetail(detail)))).toEqual({
      lastPlannedEventSeconds: 22 * 3600 + 32 * 60 + 34,
      vehicleTrackerEnabled: false,
    });
  });

  test("an 'off' tracker keeps the last generation time it gave when on", () => {
    const on = {
      state: "on" as const,
      generatedAtMs: 1_785_000_000_000,
      coordinateFrame: "ECEF" as const,
      samplePeriodSeconds: 60,
    };
    const stored = nextTrackerHeader(null, on);
    expect(nextTrackerHeader(stored, { state: "off" })).toEqual({
      state: "off",
      lastOn: {
        generatedAtMs: 1_785_000_000_000,
        coordinateFrame: "ECEF",
        samplePeriodSeconds: 60,
      },
    });
  });
});

describe("what is handed to storage is always storable", () => {
  test("text that is not well-formed Unicode is a shape difference, not stored", () => {
    const loneSurrogate = "Starship Flight 15 \udc00";
    const list = readMissionList([
      entry,
      edited(entry, ["title"], { set: loneSurrogate }),
    ]);
    expect(list.outcome).toBe("partlyRead");
    const timeline = readMissionDetail(
      edited(
        detail,
        ["postLaunchTimeline", "timelineEntries", 0, "description"],
        {
          set: "Liftoff \ud800",
        },
      ),
    );
    expect(timeline.outcome).toBe("shapeChanged");
    // The same for an identifier SpaceX chose, such as a link.
    expect(
      readMissionList([
        entry,
        edited(entry, ["link"], { set: "flight-\udc00" }),
      ]).outcome,
    ).toBe("partlyRead");
    // A well-formed pair still reads.
    expect(
      readMissionList([edited(entry, ["title"], { set: "Flight 🚀" })]).outcome,
    ).toBe("read");
  });

  test("a mission detail with a thousand long entries in each timeline is split into documents under 1 MiB and one write under 16 MiB", () => {
    // The longest id, a long time and the longest description.
    const longEntry = {
      id: Number.MAX_SAFE_INTEGER,
      time: `999:59:59${"\t".repeat(64)}`,
      description: "ü".repeat(2000),
    };
    const huge = edited(
      edited(detail, ["postLaunchTimeline", "timelineEntries"], {
        set: Array.from({ length: 1000 }, () => longEntry),
      }),
      ["preLaunchTimeline", "timelineEntries"],
      { set: Array.from({ length: 1000 }, () => longEntry) },
    );
    const value = readValue(readMissionDetail(huge));
    const stored = splitMissionDetail(value);
    expect(stored.timelineChunks).toHaveLength(20);
    for (const chunk of stored.timelineChunks) {
      expect(storedSize(chunk)).toBeLessThan(1 * MIB);
      expect(chunk.entries.length).toBeLessThanOrEqual(8192);
    }
    expect(storedSize(stored)).toBeLessThan(16 * MIB);
    expect(joinMissionDetail(stored)).toEqual(value);
    // A detail without timelines keeps them null.
    const none = {
      ...value,
      preLaunchTimeline: null,
      postLaunchTimeline: null,
    };
    expect(joinMissionDetail(splitMissionDetail(none))).toEqual(none);
  });

  test("a mission list of the reader's 20,000 missions is written in batches within the limits", () => {
    const missions = Array.from({ length: 20_000 }, (_, index) => ({
      link: `mission-${String(index)}`,
      occurrence: 0,
      entry: { title: "é".repeat(2000), index },
    }));
    const batches = packBatches(missions);
    expect(batches.flat()).toHaveLength(20_000);
    for (const batch of batches) {
      expect(batch.length).toBeLessThanOrEqual(1000);
      expect(storedSize(batch)).toBeLessThanOrEqual(
        BATCH_MAX_BYTES + 1000 * 32,
      );
    }
  });
});

describe("raw storage budgets", () => {
  test("raw answers are kept until a file's budget, with a warning before and an alert when it is reached", () => {
    const none = { approaching: false, reached: false };
    const budget = rawBudgets.countdown;
    expect(rawBudgetDecision("countdown", 0, 2081, none)).toEqual({
      keep: true,
      alert: null,
    });
    expect(rawBudgetDecision("countdown", budget * 0.8, 2081, none)).toEqual({
      keep: true,
      alert: "approaching",
    });
    expect(
      rawBudgetDecision("countdown", budget, 2081, {
        approaching: true,
        reached: false,
      }),
    ).toEqual({ keep: false, alert: "reached" });
    expect(
      rawBudgetDecision("countdown", budget, 2081, {
        approaching: true,
        reached: true,
      }),
    ).toEqual({ keep: false, alert: null });
    // The mission list keeps only its latest copy, which replaces the last.
    expect(
      rawBudgetDecision("missionList", rawBudgets.missionList, 2_849_666, none)
        .keep,
    ).toBe(true);
  });
});
