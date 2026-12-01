import type { MissionListEntry } from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import { homeMissions } from "#lib/home/home-missions.js";

// Invented missions, never the published ones.
const mission = (
  missionId: string,
  lifecycleState: MissionListEntry["lifecycleState"],
  tZero: string | undefined,
  more: Partial<MissionListEntry> = {},
): MissionListEntry => ({
  missionId,
  name: missionId,
  lifecycleState,
  ...(tZero === undefined ? {} : { tZeroMs: Date.parse(tZero) }),
  missionFile: `missions/${missionId}/mission.json`,
  ...more,
});

const NOW = Date.parse("2026-12-01T12:00:00Z");

test("leads in the maintainer's order: live window, next with a T-zero ahead, Active, next with none, Ended", () => {
  const ended = mission("ended", "Ended", "2026-11-20T00:00:00Z");
  const active = mission("active", "Active", "2026-08-30T00:00:00Z", {
    liveWindowEndMissionClockSeconds: 1891,
  });
  const next = mission("next", "Upcoming", "2026-12-04T12:55:00Z", {
    liveWindowEndMissionClockSeconds: 600,
  });
  const later = mission("later", "Upcoming", "2026-12-09T00:00:00Z");
  const noTZero = mission("no-t-zero", "Upcoming", undefined);
  // An Upcoming mission whose T-zero passed, outside its live window: the
  // list is behind a scrub or a slip. It must not outrank one still ahead.
  const passed = mission("passed", "Upcoming", "2026-11-30T00:00:00Z", {
    liveWindowEndMissionClockSeconds: 600,
  });
  const list = [ended, active, later, noTZero, passed, next];
  expect(homeMissions(list, NOW).lead).toEqual({ kind: "next", mission: next });

  // Live from an hour before T-zero to the end of the live window.
  const opening = Date.parse("2026-12-04T11:56:00Z");
  expect(homeMissions(list, opening).lead.kind).toBe("live");
  expect(homeMissions(list, opening - 120_000).lead.kind).toBe("next");
  const closing = Date.parse("2026-12-04T13:05:00Z");
  expect(homeMissions(list, closing).lead.kind).toBe("live");
  // Once it has lifted off it is Active, and the next one leads.
  const flown = mission("next", "Active", "2026-12-04T12:55:00Z", {
    liveWindowEndMissionClockSeconds: 600,
  });
  expect(
    homeMissions([ended, active, later, flown], closing + 120_000).lead,
  ).toEqual({ kind: "next", mission: later });

  // No T-zero ahead: Active first, then the Upcoming mission without one,
  // the one whose T-zero passed before one with none, then Ended.
  const noNext = homeMissions([ended, active, noTZero, passed], NOW);
  expect(noNext.lead).toEqual({ kind: "active", mission: active });
  expect(noNext.upcomingWithoutTZero).toBe(true);
  expect(noNext.active).toEqual([]);
  expect(homeMissions([ended, noTZero, passed], NOW).lead).toEqual({
    kind: "untimed",
    mission: passed,
  });
  expect(homeMissions([noTZero], NOW).lead).toEqual({
    kind: "untimed",
    mission: noTZero,
  });
  expect(homeMissions([ended], NOW).lead).toEqual({
    kind: "ended",
    mission: ended,
  });
  expect(homeMissions([], NOW).lead).toEqual({ kind: "none" });
});

test("draws the latest reviewed replay and lists the five latest others", () => {
  const ended = Array.from({ length: 8 }, (_, day) =>
    mission(
      `day-${String(day)}`,
      "Ended",
      `2026-11-0${String(day + 1)}T00:00:00Z`,
      {
        reviewed: day === 6 || day === 2,
      },
    ),
  );
  const shown = homeMissions(ended, NOW);
  expect(shown.showcase?.missionId).toBe("day-6");
  expect(shown.latestReplays.map(({ missionId }) => missionId)).toEqual([
    "day-5",
    "day-4",
    "day-3",
    "day-2",
    "day-1",
  ]);
  // The lead, the latest Ended, is not listed again.
  expect(shown.lead).toMatchObject({
    kind: "ended",
    mission: { missionId: "day-7" },
  });
});
