import type { MissionListEntry } from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import { createFormatters } from "#lib/format.js";
import {
  endedShown,
  missionLists,
  type EndedShown,
} from "#lib/home/mission-lists.js";

// Invented missions, never the generated ones.
const mission = (
  missionId: string,
  name: string,
  lifecycleState: MissionListEntry["lifecycleState"],
  tZero?: string,
): MissionListEntry => ({
  missionId,
  name,
  lifecycleState,
  missionFile: `missions/${missionId}/mission.json`,
  ...(tZero === undefined ? {} : { tZeroMs: Date.parse(tZero) }),
});

const ids = (missions: readonly MissionListEntry[]) =>
  missions.map(({ missionId }) => missionId);
const months = (shown: EndedShown) =>
  shown.kind === "none"
    ? []
    : shown.months.map(({ name, missions }) => [name, ids(missions)]);

test("puts each mission in its list: Upcoming soonest first and those with no T-zero last, the others latest first", () => {
  const lists = missionLists([
    mission("u-late", "Beta", "Upcoming", "2026-12-02T10:00:00Z"),
    mission("u-none", "Alpha", "Upcoming"),
    mission("u-soon", "Gamma", "Upcoming", "2026-11-20T10:00:00Z"),
    mission("a-old", "Probe", "Active", "2025-03-01T00:00:00Z"),
    mission("a-new", "Lander", "Active", "2026-11-17T00:00:00Z"),
    mission("e-b", "Same", "Ended", "2026-10-01T00:00:00Z"),
    mission("e-a", "Same", "Ended", "2026-10-01T00:00:00Z"),
    mission("e-new", "Zeta", "Ended", "2026-11-01T00:00:00Z"),
  ]);
  expect(ids(lists.upcoming)).toEqual(["u-soon", "u-late", "u-none"]);
  expect(ids(lists.active)).toEqual(["a-new", "a-old"]);
  expect(ids(lists.ended)).toEqual(["e-new", "e-a", "e-b"]);
});

test("puts Ended missions in months of the viewer's own time zone, the newest first", () => {
  const { ended } = missionLists([
    // 03:30 UTC on November 1 is still October 31 in Denver.
    mission("halloween", "Night Flight", "Ended", "2026-11-01T03:30:00Z"),
    mission("november", "Day Flight", "Ended", "2026-11-05T18:00:00Z"),
    mission("september", "Early Flight", "Ended", "2026-09-30T12:00:00Z"),
  ]);
  const inDenver = createFormatters("en-US", "America/Denver").monthName;
  const inUtc = createFormatters("en-US", "UTC").monthName;
  expect(months(endedShown(ended, "", inDenver))).toEqual([
    ["November 2026", ["november"]],
    ["October 2026", ["halloween"]],
    ["September 2026", ["september"]],
  ]);
  expect(months(endedShown(ended, "", inUtc))).toEqual([
    ["November 2026", ["november", "halloween"]],
    ["September 2026", ["september"]],
  ]);
});

test("finds an Ended mission by every word typed, whatever its accents, apostrophes and case", () => {
  const { ended } = missionLists([
    mission("rover-9", "Rover-9 Mission", "Ended", "2026-10-03T00:00:00Z"),
    mission("rover-12", "Rover-12 Mission", "Ended", "2026-10-02T00:00:00Z"),
    mission("lma", "LMA’s Relay 2", "Ended", "2026-10-01T00:00:00Z"),
    mission("sat", "Satélite Uno", "Ended", "2026-09-01T00:00:00Z"),
  ]);
  const monthName = createFormatters("en-US", "UTC").monthName;
  const found = (text: string) => {
    const shown = endedShown(ended, text, monthName);
    return shown.kind === "found"
      ? { found: shown.found, total: shown.total, months: months(shown) }
      : shown.kind;
  };
  expect(found("  rover   12 ")).toEqual({
    found: 1,
    total: 4,
    months: [["October 2026", ["rover-12"]]],
  });
  expect(found("ROVER")).toMatchObject({ found: 2 });
  expect(found("lma's")).toMatchObject({ found: 1 });
  expect(found("satelite")).toEqual({
    found: 1,
    total: 4,
    months: [["September 2026", ["sat"]]],
  });
  expect(found("starship")).toEqual({ found: 0, total: 4, months: [] });
  // Only spaces is nothing typed: every month is back.
  expect(found("   ")).toBe("months");
});

test("shows each list as empty when it has no mission, and Ended with no find field", () => {
  const monthName = createFormatters("en-US", "UTC").monthName;
  const none = missionLists([]);
  expect(none).toEqual({ upcoming: [], active: [], ended: [] });
  expect(endedShown(none.ended, "", monthName)).toEqual({ kind: "none" });
  expect(endedShown(none.ended, "crew", monthName)).toEqual({ kind: "none" });

  const onlyUpcoming = missionLists([mission("next", "Next", "Upcoming")]);
  expect(onlyUpcoming.active).toEqual([]);
  expect(endedShown(onlyUpcoming.ended, "", monthName)).toEqual({
    kind: "none",
  });
});
