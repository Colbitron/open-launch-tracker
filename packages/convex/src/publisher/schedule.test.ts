// The scheduled publisher's rules on invented states: its switch, which
// missions are in their live windows and due a check, which status files
// are worth writing outside a window, and the stall watch's damping. The
// schedule itself runs in test/real-backend/schedule.real.ts.
import {
  serializeStatusFile,
  type MissionStatus,
} from "@open-launch-tracker/flight-model";
import {
  FIRST_REVISIONS,
  liveWindowEndMissionClockSeconds,
  publishMission,
  readSettings,
} from "@open-launch-tracker/flight-model";
import { describe, expect, test } from "vitest";
import { fromDataFolder, SETTINGS_FILE } from "./data-folder";
import {
  chainNeeded,
  checkDue,
  differsBeyondSources,
  GENERATED_KEPT_MS,
  isLive,
  liveWindow,
  HAND_OVER_FLOOR_MS,
  handOver,
  MAX_STALL_EMAILS_PER_DAY,
  MAX_STALL_EMAILS_PER_WINDOW,
  nextOpening,
  handWrittenNextCheck,
  pruned,
  reportedTimeStarts,
  scheduleSwitch,
  STALL_EMAIL_SPACING_MS,
  STALL_LIMIT_MS,
  stallStep,
  upcomingTooLong,
} from "./schedule";
import type {
  MissionSchedule,
  ScheduleState,
  StallEmails,
} from "./schedule-values";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.parse("2030-03-01T12:00:00Z");

const mission = (fields: Partial<MissionSchedule> = {}): MissionSchedule => ({
  missionId: "nrol136",
  kind: "generated",
  window: liveWindow(T0, 3600),
  nextCheckAt: T0 - 2 * HOUR,
  lastCheckedAt: null,
  lastSuccessAt: null,
  stamp: "a",
  ended: false,
  lastCompose: null,
  stall: null,
  lastTiming: null,
  retired: null,
  ...fields,
});
const state = (
  missions: MissionSchedule[],
  guardedUntil: number | null = null,
): ScheduleState => ({
  missions,
  link: null,
  guardedUntil,
  stallEmails: {
    day: 0,
    count: 0,
    lastAt: null,
    heldSinceLast: 0,
    windowOpensAt: null,
    windowCount: 0,
  },
  shortEnds: 0,
});

describe("the schedule", () => {
  test("is off unless PUBLISHER_SCHEDULED is exactly on", () => {
    expect(scheduleSwitch({}).on).toBe(false);
    expect(scheduleSwitch({ PUBLISHER_SCHEDULED: "true" }).on).toBe(false);
    expect(scheduleSwitch({ PUBLISHER_SCHEDULED: "on" }).on).toBe(true);
  });

  test("runs the chain from an hour before T-zero to the last planned event, and while a late commit is guarded", () => {
    const one = mission();
    // A minute's grace past the last planned event, for the flip to Ended.
    expect(one.window).toEqual({
      opensAt: T0 - HOUR,
      closesAt: T0 + HOUR + MINUTE,
    });
    expect(isLive(one, T0 - HOUR - 1)).toBe(false);
    expect(isLive(one, T0 - HOUR)).toBe(true);
    expect(isLive(one, T0 + HOUR)).toBe(true);
    expect(isLive(one, T0 + HOUR + MINUTE)).toBe(false);
    expect(isLive({ ...one, ended: true }, T0)).toBe(false);
    expect(chainNeeded(state([one]), T0)).toBe(true);
    expect(chainNeeded(state([one]), T0 - 2 * HOUR)).toBe(false);
    expect(chainNeeded(state([one], T0 - 2 * HOUR + 1), T0 - 2 * HOUR)).toBe(
      true,
    );
    expect(nextOpening(state([one]), T0 - HOUR - 5 * MINUTE, 15 * MINUTE)).toBe(
      T0 - HOUR,
    );
    expect(nextOpening(state([one]), T0 - 2 * HOUR, 15 * MINUTE)).toBeNull();
  });

  test("checks a mission outside its window when due, a generated one whose inputs changed at most every 2 hours within a day of its window, every 6 further off, at each run near it, and never an Ended generated one", () => {
    const at = T0 - 5 * HOUR;
    const later = mission({
      nextCheckAt: T0,
      lastCheckedAt: at - 10 * MINUTE,
    });
    expect(checkDue(later, at, "a")).toBe(false);
    // Changed, but checked ten minutes ago, and its window five hours away.
    expect(checkDue({ ...later, lastCheckedAt: at - HOUR }, at, "b")).toBe(
      false,
    );
    expect(checkDue(later, at, "b")).toBe(false);
    expect(checkDue({ ...later, lastCheckedAt: at - 2 * HOUR }, at, "b")).toBe(
      true,
    );
    // Within three hours of its window, at every cron run.
    expect(
      checkDue(
        { ...later, lastCheckedAt: T0 - 2 * HOUR - 5 * MINUTE },
        T0 - 2 * HOUR,
        "b",
      ),
    ).toBe(true);
    expect(checkDue({ ...later, kind: "handWritten" }, at, "b")).toBe(false);
    // A window already past is not near: a changed input waits 6 hours.
    const past = { ...later, window: liveWindow(at - 3 * HOUR, 3600) };
    expect(checkDue({ ...past, lastCheckedAt: at - 2 * HOUR }, at, "b")).toBe(
      false,
    );
    expect(checkDue({ ...past, lastCheckedAt: at - 6 * HOUR }, at, "b")).toBe(
      true,
    );
    // A window more than a day away: 6 hours too.
    const far = { ...later, window: liveWindow(at + 3 * 24 * HOUR, 3600) };
    expect(checkDue({ ...far, lastCheckedAt: at - 2 * HOUR }, at, "b")).toBe(
      false,
    );
    expect(checkDue({ ...far, lastCheckedAt: at - 6 * HOUR }, at, "b")).toBe(
      true,
    );
    expect(checkDue({ ...later, nextCheckAt: null }, at, "a")).toBe(true);
    expect(
      checkDue({ ...later, ended: true, nextCheckAt: null }, at, "b"),
    ).toBe(false);
  });

  test("outside a window, writes a status file only for a change beyond its sources' times", () => {
    const status = (fields: Partial<MissionStatus>): string =>
      serializeStatusFile({
        lifecycleState: "Upcoming",
        missionFileRevision: 1,
        timingSource: "spacex-countdown",
        tZeroMs: T0,
        tZeroPrecision: "second",
        outcomes: [],
        sourcesLastAnsweredMs: { "spacex-countdown": T0 - 3 * HOUR },
        ...fields,
      });
    const before = status({});
    expect(
      differsBeyondSources(
        before,
        status({
          sourcesLastAnsweredMs: { "spacex-countdown": T0 - 2 * HOUR },
        }),
      ),
    ).toBe(false);
    expect(differsBeyondSources(before, status({ tZeroMs: T0 + MINUTE }))).toBe(
      true,
    );
    expect(differsBeyondSources(before, "not a status file")).toBe(true);
  });

  test("emails a stall at once, damped by its window and the day, and tells the end of an emailed one only", () => {
    const fresh: StallEmails = {
      day: 0,
      count: 0,
      lastAt: null,
      heldSinceLast: 0,
      windowOpensAt: null,
      windowCount: 0,
    };
    const live = mission({
      lastSuccessAt: T0 - 10 * MINUTE,
      window: liveWindow(T0, 3 * 3600),
    });
    expect(
      stallStep(live, fresh, T0 - 10 * MINUTE + STALL_LIMIT_MS).alert,
    ).toBeNull();
    const first = stallStep(live, fresh, T0);
    expect(first.alert?.op).toBe("stalled");
    // Still stalled: nothing more.
    expect(
      stallStep(first.mission, first.stallEmails, T0 + MINUTE).alert,
    ).toBeNull();
    // It ends: told.
    const ended = stallStep(
      { ...first.mission, lastSuccessAt: T0 + 2 * MINUTE },
      first.stallEmails,
      T0 + 2 * MINUTE,
    );
    expect(ended.alert?.op).toBe("recovered");
    // A second stall within the spacing is held, and its end is not told.
    const second = stallStep(
      { ...ended.mission, lastSuccessAt: T0 + 3 * MINUTE },
      ended.stallEmails,
      T0 + 5 * MINUTE,
    );
    expect(second.alert).toBeNull();
    expect(second.stallEmails.heldSinceLast).toBe(1);
    const secondEnds = stallStep(
      { ...second.mission, lastSuccessAt: T0 + 6 * MINUTE },
      second.stallEmails,
      T0 + 6 * MINUTE,
    );
    expect(secondEnds.alert).toBeNull();
    // Past the spacing, the next is emailed, and says how many were held.
    const third = stallStep(
      { ...secondEnds.mission, lastSuccessAt: T0 + 7 * MINUTE },
      secondEnds.stallEmails,
      T0 + STALL_EMAIL_SPACING_MS + 7 * MINUTE,
    );
    expect(third.alert?.op).toBe("stalled");
    expect(third.alert?.message).toContain(
      "1 stall since the last stall email was not emailed",
    );
    // At most MAX_STALL_EMAILS_PER_WINDOW in one window, however spaced; a
    // stall in the next window is emailed, as at a launch later the same
    // day after a morning of stalls.
    const windowFull = {
      ...fresh,
      day: Math.floor(T0 / (24 * HOUR)),
      count: MAX_STALL_EMAILS_PER_WINDOW,
      lastAt: T0 - 2 * HOUR,
      windowOpensAt: live.window?.opensAt ?? null,
      windowCount: MAX_STALL_EMAILS_PER_WINDOW,
    };
    expect(stallStep(live, windowFull, T0).alert).toBeNull();
    const later = mission({
      lastSuccessAt: T0 + 6 * HOUR,
      window: liveWindow(T0 + 7 * HOUR, 3 * 3600),
    });
    expect(stallStep(later, windowFull, T0 + 7 * HOUR).alert?.op).toBe(
      "stalled",
    );
    // At most MAX_STALL_EMAILS_PER_DAY in a UTC day, whatever the window.
    expect(
      stallStep(
        later,
        { ...windowFull, count: MAX_STALL_EMAILS_PER_DAY },
        T0 + 7 * HOUR,
      ).alert,
    ).toBeNull();
    expect(MAX_STALL_EMAILS_PER_DAY).toBeLessThan(30 / 3);
    // Outside the window, no stall.
    expect(
      stallStep({ ...live, lastSuccessAt: null }, fresh, T0 - 2 * HOUR).alert,
    ).toBeNull();
  });

  test("hands on to the next link at once, or after the floor when a link threw or lasted under 30 seconds", () => {
    expect(
      handOver({ threw: false, lastedMs: 7 * MINUTE, chain: true }),
    ).toEqual({ delayMs: 0, short: false });
    expect(handOver({ threw: false, lastedMs: 1_000, chain: true })).toEqual({
      delayMs: HAND_OVER_FLOOR_MS,
      short: true,
    });
    expect(
      handOver({ threw: true, lastedMs: 7 * MINUTE, chain: true }),
    ).toEqual({ delayMs: HAND_OVER_FLOOR_MS, short: true });
    // A pass of the cron's lasts seconds, and is no short link.
    expect(handOver({ threw: false, lastedMs: 1_000, chain: false })).toEqual({
      delayMs: 0,
      short: false,
    });
  });

  test("stops refreshing a generated mission still Upcoming two days past its T-zero", () => {
    const past = mission({ window: liveWindow(T0, 3600) });
    expect(upcomingTooLong(past, "Upcoming", T0 + 47 * HOUR)).toBe(false);
    expect(upcomingTooLong(past, "Upcoming", T0 + 49 * HOUR)).toBe(true);
    expect(upcomingTooLong(past, "Active", T0 + 49 * HOUR)).toBe(false);
    expect(
      upcomingTooLong(
        { ...past, kind: "handWritten" },
        "Upcoming",
        T0 + 49 * HOUR,
      ),
    ).toBe(false);
  });

  test("keeps the hand-written missions, and a generated one until a month without a success", () => {
    const at = T0 + 40 * 24 * HOUR;
    const old = mission({ lastSuccessAt: at - GENERATED_KEPT_MS - 1 });
    const recent = mission({ missionId: "ussf266", lastSuccessAt: at - HOUR });
    const fresh = mission({ missionId: "ussf317", lastCheckedAt: null });
    const handWritten = mission({
      missionId: "roman",
      kind: "handWritten",
      lastSuccessAt: 0,
    });
    expect(
      pruned([old, recent, fresh, handWritten], at).map(
        ({ missionId }) => missionId,
      ),
    ).toEqual(["ussf266", "ussf317", "roman"]);
  });

  test("a hand-written mission's next check falls no later than an outcome dated by a reported time, as Roman's at 11:58:00 inside its window", () => {
    const read = fromDataFolder("roman");
    if (read === null) throw new Error("no record of roman");
    const override = readSettings(SETTINGS_FILE).get("roman")?.lifecycle;
    const due = Date.parse("2026-08-30T11:58:00Z");
    // Published as on the day of the launch, before Roman's last
    // measurement, 2026-11-08, existed: without its Tracked positions,
    // which the publisher refuses at an instant before that.
    const { trackedPositions, ...onLaunchDay } = read.input;
    expect(trackedPositions?.lastMeasurementMs ?? Number.NaN).toBeGreaterThan(
      due,
    );
    const status = (atMs: number) =>
      publishMission(
        {
          ...onLaunchDay,
          ...(override === undefined ? {} : { lifecycleOverride: override }),
        },
        { publishedAtMs: atMs, revisions: FIRST_REVISIONS },
      ).files[2].text;
    // The status file changes at that instant, inside Roman's window.
    expect(status(due - 1000)).not.toBe(status(due));
    const window = liveWindow(
      read.input.plan.tZeroMs,
      liveWindowEndMissionClockSeconds(read.input.plan),
    );
    expect(window.opensAt <= due && due < window.closesAt).toBe(true);
    // Its next check, so the end of a link's kept build, is no later.
    const starts = reportedTimeStarts(read.input.display);
    expect(starts.length).toBeGreaterThan(0);
    const from = due - 20_000;
    expect(
      handWrittenNextCheck(read.input.plan, override, from, starts),
    ).toBeLessThanOrEqual(due);
    // Without the reported times, as before this fix, it was later.
    expect(
      handWrittenNextCheck(read.input.plan, override, from),
    ).toBeGreaterThan(due);
  });

  test("a mission retired two days past its T-zero is not live, and is checked again only when the generation job lists it, every 6 hours at most", () => {
    const at = T0 + 3 * 24 * HOUR;
    const retired = mission({
      window: liveWindow(at - 10 * MINUTE, 3600),
      retired: { recordSha256: "the record then" },
      lastCheckedAt: at - 7 * HOUR,
      nextCheckAt: null,
    });
    expect(isLive(retired, at)).toBe(false);
    expect(checkDue(retired, at, "changed", false)).toBe(false);
    expect(checkDue(retired, at, "changed", true)).toBe(true);
    expect(
      checkDue({ ...retired, lastCheckedAt: at - HOUR }, at, "changed", true),
    ).toBe(false);
    expect(
      nextOpening(
        state([{ ...retired, window: liveWindow(at + 70 * MINUTE, 3600) }]),
        at,
        30 * MINUTE,
      ),
    ).toBeNull();
  });
});
