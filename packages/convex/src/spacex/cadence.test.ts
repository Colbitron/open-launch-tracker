import { describe, expect, test } from "vitest";
import {
  isLiveWindowClamped,
  liveWindow,
  MAX_PLANNED_MISSIONS,
  nearestMissions,
  plannerMayWait,
  planFetches,
  stalls,
  type CadenceInput,
  type CadenceMission,
  type FileCadence,
  type PlannedFetch,
} from "./cadence";

// Starship Flight 15: T-zero 2026-11-13 22:47:36 UTC, and a post-launch
// timeline whose last event is "Starship landing burn shutdown and catch"
// at T+22:32:34.
const T_ZERO = Date.parse("2026-11-13T22:47:36Z");
const LAST_EVENT_SECONDS = 22 * 3600 + 32 * 60 + 34;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const flight15: CadenceMission = {
  correlationId:
    "7123D367E354BAEFC7131376B2E3BBAB1055DD45BA920B9F1EE2047CB1B72EFC",
  tZeroMs: T_ZERO,
  tZeroPaused: false,
  link: "starship-flight-15",
  lastPlannedEventSeconds: LAST_EVENT_SECONDS,
  vehicleTrackerEnabled: false,
  detail: { lastScheduledAt: null, badTries: 0, notBefore: null },
};

/**
 * A plan at `nowMs` with every file last scheduled `sinceLast` ago, and
 * the countdown file's cadence state overridden by `countdown`.
 */
function plan(
  nowMs: number,
  sinceLast: number,
  mission: Partial<CadenceMission> = {},
  finalReadsScheduledFor: number[] = [],
  countdown: Partial<FileCadence> = {},
) {
  const file: FileCadence = {
    lastScheduledAt: nowMs - sinceLast,
    badTries: 0,
    notBefore: null,
  };
  const input: CadenceInput = {
    nowMs,
    missions: [{ ...flight15, detail: file, ...mission }],
    files: {
      countdown: { ...file, ...countdown },
      missionList: file,
      vehicleTracker: file,
    },
    finalReadsScheduledFor,
  };
  return planFetches(input);
}

const files = (fetches: readonly PlannedFetch[]) =>
  fetches.map((fetch) => fetch.file);
const finalReads = (fetches: readonly PlannedFetch[]) =>
  fetches.flatMap((fetch) =>
    fetch.file === "countdown" && fetch.finalRead !== null
      ? [fetch.atMs - T_ZERO]
      : [],
  );

describe("the cadence of SpaceX's files", () => {
  test("far from T-zero, the countdown file is read every 10 minutes and the rest hourly", () => {
    const now = T_ZERO - 2 * 24 * HOUR;
    expect(files(plan(now, 9 * MINUTE).fetches)).toEqual([]);
    expect(files(plan(now, 10 * MINUTE).fetches)).toEqual(["countdown"]);
    expect(files(plan(now, HOUR).fetches)).toEqual([
      "countdown",
      "missionList",
      "missionDetail",
    ]);
    expect(plan(now, 10 * MINUTE).nextPlanAtMs).toBe(
      now + 10 * MINUTE - 5 * SECOND,
    );
  });

  test("crossing into the last hour, the countdown file is read every minute", () => {
    const outside = plan(T_ZERO - HOUR - 4 * MINUTE, 4 * MINUTE);
    expect(files(outside.fetches)).toEqual([]);
    expect(outside.nextPlanAtMs).toBe(T_ZERO - HOUR);
    expect(files(plan(T_ZERO - HOUR + 30 * SECOND, MINUTE).fetches)).toEqual([
      "countdown",
    ]);
    expect(files(plan(T_ZERO - 30 * MINUTE, 5 * MINUTE).fetches)).toContain(
      "missionDetail",
    );
  });

  test("the last three seconds are read once a second, scheduled ahead once per T-zero", () => {
    const early = plan(T_ZERO - 5 * MINUTE, MINUTE);
    expect(finalReads(early.fetches)).toEqual([]);
    expect(early.nextPlanAtMs).toBeLessThanOrEqual(
      T_ZERO - 3 * SECOND - MINUTE,
    );
    const due = plan(T_ZERO - 90 * SECOND, MINUTE);
    expect(finalReads(due.fetches)).toEqual([-3000, -2000, -1000]);
    expect(due.finalReadsScheduledFor).toEqual([T_ZERO]);
    const next = plan(
      T_ZERO - 30 * SECOND,
      MINUTE,
      {},
      due.finalReadsScheduledFor,
    );
    expect(finalReads(next.fetches)).toEqual([]);
    expect(finalReads(plan(T_ZERO - 2500, MINUTE).fetches)).toEqual([
      -2000, -1000,
    ]);
  });

  test("just after T-zero, the countdown file is read every minute, and the tracker only when switched on", () => {
    const now = T_ZERO + 30 * SECOND;
    expect(files(plan(now, MINUTE).fetches)).toEqual(["countdown"]);
    expect(
      files(plan(now, MINUTE, { vehicleTrackerEnabled: true }).fetches),
    ).toEqual(["countdown", "vehicleTracker"]);
    expect(
      files(
        plan(T_ZERO - 10 * MINUTE, MINUTE, { vehicleTrackerEnabled: true })
          .fetches,
      ),
    ).toEqual(["countdown"]);
  });

  test("when the live window closes, the cadence returns to every 10 minutes", () => {
    const closes = T_ZERO + LAST_EVENT_SECONDS * SECOND;
    const tracking = { vehicleTrackerEnabled: true };
    expect(files(plan(closes - SECOND, MINUTE, tracking).fetches)).toEqual([
      "countdown",
      "vehicleTracker",
    ]);
    expect(files(plan(closes, MINUTE, tracking).fetches)).toEqual([]);
    const noTimeline = { lastPlannedEventSeconds: null };
    expect(
      files(plan(T_ZERO + 3 * HOUR - SECOND, MINUTE, noTimeline).fetches),
    ).toEqual(["countdown"]);
    expect(files(plan(T_ZERO + 3 * HOUR, MINUTE, noTimeline).fetches)).toEqual(
      [],
    );
  });

  test("a timeline reaching past 48 hours is clamped there", () => {
    const longest = 999 * 3600 + 59 * 60 + 59;
    expect(isLiveWindowClamped(longest)).toBe(true);
    expect(isLiveWindowClamped(LAST_EVENT_SECONDS)).toBe(false);
    expect(liveWindow(T_ZERO, longest).closesMs).toBe(T_ZERO + 48 * HOUR);
    const clamped = { lastPlannedEventSeconds: longest };
    expect(
      files(plan(T_ZERO + 48 * HOUR - SECOND, MINUTE, clamped).fetches),
    ).toEqual(["countdown"]);
    expect(files(plan(T_ZERO + 48 * HOUR, MINUTE, clamped).fetches)).toEqual(
      [],
    );
  });

  test("with no T-zero known, the countdown file is read every 10 minutes and no final reads are scheduled", () => {
    const now = T_ZERO - 90 * SECOND;
    const result = plan(now, 10 * MINUTE, { tZeroMs: null });
    expect(files(result.fetches)).toEqual(["countdown"]);
    expect(finalReads(result.fetches)).toEqual([]);
    expect(
      files(plan(now, 10 * MINUTE, { tZeroMs: null, link: null }).fetches),
    ).toEqual(["countdown", "missionList"]);
  });

  test("during a hold, the countdown file is read every minute and no final reads are scheduled", () => {
    const hold = { tZeroPaused: true };
    const before = plan(T_ZERO - 90 * SECOND, MINUTE, hold);
    expect(files(before.fetches)).toEqual(["countdown"]);
    expect(finalReads(before.fetches)).toEqual([]);
    expect(
      files(
        plan(T_ZERO + 5 * MINUTE, MINUTE, {
          ...hold,
          vehicleTrackerEnabled: true,
        }).fetches,
      ),
    ).toEqual(["countdown"]);
  });

  test("a failing file backs off, honors Retry-After, and schedules no final reads", () => {
    const far = T_ZERO - 2 * 24 * HOUR;
    // Far from T-zero the 10-minute cadence already covers the back-off.
    expect(
      files(plan(far, 10 * MINUTE, {}, [], { badTries: 9 }).fetches),
    ).toEqual(["countdown"]);
    // Inside the live window a failing countdown file is read every 2
    // minutes instead of every minute.
    const inside = T_ZERO + HOUR;
    expect(
      files(plan(inside, MINUTE, {}, [], { badTries: 3 }).fetches),
    ).toEqual([]);
    expect(
      files(plan(inside, 2 * MINUTE, {}, [], { badTries: 3 }).fetches),
    ).toEqual(["countdown"]);
    const justRead = {
      detail: { lastScheduledAt: inside, badTries: 0, notBefore: null },
    };
    const retryAfter = plan(inside, 5 * MINUTE, justRead, [], {
      notBefore: inside + MINUTE,
    });
    expect(files(retryAfter.fetches)).toEqual([]);
    expect(retryAfter.nextPlanAtMs).toBe(inside + MINUTE);
    expect(
      finalReads(
        plan(T_ZERO - 90 * SECOND, 2 * MINUTE, {}, [], { badTries: 3 }).fetches,
      ),
    ).toEqual([]);
    // One bad try with a Retry-After past T-zero withholds all three final
    // reads; one ending in time for the last read leaves only that one.
    expect(
      finalReads(
        plan(T_ZERO - 90 * SECOND, 2 * MINUTE, {}, [], {
          badTries: 1,
          notBefore: T_ZERO + 4 * MINUTE,
        }).fetches,
      ),
    ).toEqual([]);
    expect(
      finalReads(
        plan(T_ZERO - 90 * SECOND, 2 * MINUTE, {}, [], {
          badTries: 1,
          notBefore: T_ZERO - 1500,
        }).fetches,
      ),
    ).toEqual([-1000]);
    // A not-before time further ahead than any Retry-After honored comes
    // from a clock that jumped back, and is ignored.
    expect(
      files(
        plan(inside, 2 * MINUTE, {}, [], { notBefore: inside + 3 * HOUR })
          .fetches,
      ),
    ).toEqual(["countdown"]);
  });

  test("a last time in the future, from a clock that jumped back, is due", () => {
    const now = T_ZERO - 2 * 24 * HOUR;
    expect(files(plan(now, -3 * HOUR).fetches)).toEqual([
      "countdown",
      "missionList",
      "missionDetail",
    ]);
    expect(plannerMayWait(now + 10 * MINUTE, now)).toBe(true);
    expect(plannerMayWait(now + 3 * HOUR, now)).toBe(false);
    expect(plannerMayWait(now - 1, now)).toBe(false);
  });

  test("every countdown entry is considered, and the nearest to T-zero are kept", () => {
    const now = T_ZERO - 30 * MINUTE;
    const entries = Array.from({ length: 200 }, (_, index) => ({
      tZeroMs: index === 150 ? T_ZERO : now + (index + 1) * 24 * HOUR,
    }));
    const kept = nearestMissions(entries, now);
    expect(kept).toHaveLength(MAX_PLANNED_MISSIONS);
    expect(kept[0]?.tZeroMs).toBe(T_ZERO);
  });

  test("a planner that stops completing runs, or files never tried, is a stall", () => {
    const now = T_ZERO;
    expect(
      stalls({
        nowMs: now,
        plannerRunsUpTo: now,
        lastPlannerRunAt: now - MINUTE,
        lastTriedAt: now - MINUTE,
        fetchingOnSince: now - HOUR,
      }),
    ).toEqual([]);
    expect(
      stalls({
        nowMs: now,
        plannerRunsUpTo: now,
        lastPlannerRunAt: now - 6 * MINUTE,
        lastTriedAt: now - HOUR,
        fetchingOnSince: now - 2 * HOUR,
      }),
    ).toEqual(["planner", "tries"]);
    expect(
      stalls({
        nowMs: now,
        plannerRunsUpTo: now,
        lastPlannerRunAt: now,
        lastTriedAt: null,
        fetchingOnSince: now - 10 * MINUTE,
      }),
    ).toEqual([]);
  });
});
