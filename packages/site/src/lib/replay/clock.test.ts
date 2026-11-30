import { describe, expect, test } from "vitest";
import {
  advance,
  canGoLive,
  createReplayClock,
  goLive,
  hold,
  isHeld,
  liveSeconds,
  LONGEST_COUNTED_GAP_MS,
  moveTZero,
  pause,
  play,
  seek,
  setSpeed,
  viewing,
  type MissionClockSpan,
  type ReplayClock,
} from "#lib/replay/clock.js";
import {
  jumpToNextEvent,
  jumpToPreviousEvent,
  nextEventSeconds,
  previousEventSeconds,
} from "#lib/replay/events.js";

const T_ZERO_MS = Date.UTC(2026, 10, 13, 23, 0, 0);
const COVERAGE: MissionClockSpan = { startSeconds: -60, endSeconds: 3600 };
const HOUR_MS = 3_600_000;

/** The instant at which the present is `seconds` on the mission clock. */
function at(seconds: number): number {
  return T_ZERO_MS + seconds * 1000;
}

/** Reads the clock once per animation frame, for `durationMs`. */
function runFor(clock: ReplayClock, durationMs: number): ReplayClock {
  let current = clock;
  const endMs = clock.readAtMs + durationMs;
  for (let instantMs = clock.readAtMs; instantMs < endMs;) {
    instantMs = Math.min(instantMs + 16, endMs);
    current = advance(current, instantMs);
  }
  return current;
}

/** A clock for an Ended mission: the present is a day after T-zero. */
function endedMission(openAtSeconds?: number): ReplayClock {
  return createReplayClock(
    { tZeroMs: T_ZERO_MS, coverage: COVERAGE, openAtSeconds },
    at(86_400),
  );
}

/** A clock for an Active mission, live at 600 s on the mission clock. */
function activeMission(): ReplayClock {
  return createReplayClock({ tZeroMs: T_ZERO_MS, coverage: COVERAGE }, at(600));
}

describe("bounds", () => {
  test("a mission that cannot be live, its present past the end of its coverage, opens paused 15 s before T-zero, within the coverage, or at the moment asked for", () => {
    expect(endedMission()).toMatchObject({
      mode: "paused",
      missionSeconds: -15,
    });
    expect(endedMission(139)).toMatchObject({
      mode: "paused",
      missionSeconds: 139,
    });
    // A coverage that starts after T-00:00:15, before T-zero or after it,
    // opens at its start, and one that ends before it at its end. The
    // countdown before stays there.
    const opensAt = (coverage: MissionClockSpan) =>
      createReplayClock({ tZeroMs: T_ZERO_MS, coverage }, at(86_400))
        .missionSeconds;
    expect(opensAt({ startSeconds: -5, endSeconds: 3600 })).toBe(-5);
    expect(opensAt({ startSeconds: 0, endSeconds: 3600 })).toBe(0);
    expect(opensAt({ startSeconds: 120, endSeconds: 3600 })).toBe(120);
    expect(opensAt({ startSeconds: -3000, endSeconds: -600 })).toBe(-600);
    expect(seek(endedMission(), -9999, at(86_400)).missionSeconds).toBe(-60);
  });

  test("a moment asked for running opens running there, at the speed given, and at the end of the coverage paused", () => {
    const options = {
      tZeroMs: T_ZERO_MS,
      coverage: COVERAGE,
      openRunning: true,
      speed: 10,
    } as const;
    const running = createReplayClock(
      { ...options, openAtSeconds: 139 },
      at(86_400),
    );
    expect(running).toMatchObject({ mode: "running", missionSeconds: 139 });
    expect(runFor(running, 1000).missionSeconds).toBeCloseTo(149);
    // Ahead of the present it is a running preview, not live.
    const ahead = createReplayClock(
      { ...options, openAtSeconds: 900 },
      at(600),
    );
    expect(ahead.mode).toBe("running");
    expect(viewing(ahead)).toBe("preview");
    expect(
      createReplayClock({ ...options, openAtSeconds: 9999 }, at(86_400)),
    ).toMatchObject({ mode: "paused", missionSeconds: 3600 });
    // Without a moment it means nothing: the clock opens as it would.
    expect(createReplayClock(options, at(600)).mode).toBe("live");
  });

  test("a moment outside the coverage lands on its nearer end", () => {
    const clock = endedMission();
    expect(seek(clock, -9999, clock.readAtMs).missionSeconds).toBe(-60);
    expect(seek(clock, 99_999, clock.readAtMs).missionSeconds).toBe(3600);
  });

  test("a running replay pauses at the end of the coverage, and plays again from the start", () => {
    const running = play(
      setSpeed(endedMission(3590), 60, at(86_400)),
      at(86_400),
    );
    const ended = runFor(running, 1000);
    expect(ended).toMatchObject({ mode: "paused", missionSeconds: 3600 });
    expect(play(ended, ended.readAtMs)).toMatchObject({
      mode: "running",
      missionSeconds: -60,
    });
  });

  test("live ends at the end of the coverage, paused there as a replay", () => {
    const live = createReplayClock(
      { tZeroMs: T_ZERO_MS, coverage: COVERAGE },
      at(3599.5),
    );
    expect(live.mode).toBe("live");
    const after = runFor(live, 1000);
    expect(after).toMatchObject({ mode: "paused", missionSeconds: 3600 });
    expect(canGoLive(after)).toBe(false);
    expect(goLive(after, after.readAtMs).mode).toBe("paused");
  });

  test("an Ended mission is never live, whatever the time source says", () => {
    // A device clock that puts the present inside the coverage, or before it.
    for (const seconds of [600, -3600]) {
      const ended = createReplayClock(
        { tZeroMs: T_ZERO_MS, coverage: COVERAGE, ended: true },
        at(seconds),
      );
      expect(ended).toMatchObject({ mode: "paused", missionSeconds: -15 });
      expect(canGoLive(ended)).toBe(false);
      expect(goLive(ended, at(seconds)).mode).toBe("paused");
      // The whole coverage can be replayed.
      expect(seek(ended, 3600, at(seconds)).missionSeconds).toBe(3600);
    }
  });

  test("an Ended mission with a moment in its address at the start of its span opens there, not 15 s before T-zero", () => {
    const opened = createReplayClock(
      {
        tZeroMs: T_ZERO_MS,
        coverage: COVERAGE,
        ended: true,
        openAtSeconds: COVERAGE.startSeconds,
      },
      at(86_400),
    );
    expect(opened).toMatchObject({ mode: "paused", missionSeconds: -60 });
    expect(viewing(opened)).toBe("replay");
  });

  test("before the coverage starts, live is the countdown and cannot be paused, and a chosen moment is a preview", () => {
    const early = createReplayClock(
      { tZeroMs: T_ZERO_MS, coverage: COVERAGE },
      at(-3600),
    );
    expect(early).toMatchObject({ mode: "live", missionSeconds: -3600 });
    // The present is not a moment the data covers: there is nothing to hold.
    expect(pause(early, at(-3599))).toMatchObject({
      mode: "live",
      missionSeconds: -3599,
    });
    const ahead = seek(early, 0, at(-3599));
    expect(ahead).toMatchObject({ mode: "running", missionSeconds: 0 });
    expect(viewing(ahead)).toBe("preview");
  });
});

describe("running", () => {
  test("a speed change between frames runs the time before it at the old speed, with no jump, and a seek while running runs on from the new moment", () => {
    const running = play(endedMission(0), at(86_400));
    const lastFrame = runFor(running, 500);
    // The viewer picks 1 h/s 100 ms after the last frame.
    const changed = setSpeed(lastFrame, 3600, lastFrame.readAtMs + 100);
    expect(changed.missionSeconds).toBeCloseTo(0.6, 6);
    expect(runFor(changed, 500).missionSeconds).toBeCloseTo(1800.6, 6);
    // A seek while running runs on from the new moment.
    const tenTimes = setSpeed(
      play(endedMission(0), at(86_400)),
      10,
      at(86_400),
    );
    const sought = seek(runFor(tenTimes, 300), 1000, tenTimes.readAtMs + 300);
    expect(sought).toMatchObject({ mode: "running", missionSeconds: 1000 });
    expect(runFor(sought, 500).missionSeconds).toBeCloseTo(1005);
  });

  test("a gap between readings counts up to the cap, and one backwards counts as none", () => {
    const running = setSpeed(
      play(endedMission(0), at(86_400)),
      600,
      at(86_400),
    );
    const cap = LONGEST_COUNTED_GAP_MS / 1000;
    // A device drawing one frame every 1.5 s runs in slow motion.
    const slow = advance(running, running.readAtMs + 1500);
    expect(slow.missionSeconds).toBeCloseTo(600 * cap);
    // No cliff just past one second.
    expect(advance(running, running.readAtMs + 1000).missionSeconds).toBe(
      advance(running, running.readAtMs + 1001).missionSeconds,
    );
    // A laptop waking after eight hours asleep, or a clock set back.
    const woken = advance(running, running.readAtMs + 8 * HOUR_MS);
    expect(woken.missionSeconds).toBeCloseTo(600 * cap);
    const backwards = advance(woken, woken.readAtMs - 5000);
    expect(backwards.missionSeconds).toBe(woken.missionSeconds);
    // Normal frames after either carry on from there.
    expect(runFor(backwards, 1000).missionSeconds).toBeCloseTo(600 * cap + 600);
  });

  test("an instant that is not a finite number is no reading, and changes nothing", () => {
    const running = runFor(play(endedMission(0), at(86_400)), 100);
    for (const notAReading of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(advance(running, notAReading)).toBe(running);
      expect(pause(running, notAReading)).toBe(running);
      expect(seek(running, 1000, notAReading)).toBe(running);
      expect(jumpToNextEvent(running, [70], notAReading)).toBe(running);
    }
  });
});

describe("leaving and returning to live", () => {
  test("seeking before the present leaves live and runs on, and pausing leaves it holding the present; seeking to it stays live", () => {
    const live = activeMission();
    expect(seek(live, 100, at(600))).toMatchObject({
      mode: "running",
      missionSeconds: 100,
    });
    expect(seek(live, 600, at(600)).mode).toBe("live");
    // Pausing holds the present.
    const paused = pause(activeMission(), at(601));
    expect(paused).toMatchObject({ mode: "paused", missionSeconds: 601 });
    expect(advance(paused, at(700)).missionSeconds).toBe(601);
  });

  test("going live, or a running replay catching up, returns to live", () => {
    const paused = pause(activeMission(), at(600));
    expect(goLive(paused, at(700))).toMatchObject({
      mode: "live",
      missionSeconds: 700,
    });
    // Ten seconds behind at 10 s/s gains nine seconds a second.
    const behind = setSpeed(seek(activeMission(), 590, at(600)), 10, at(600));
    expect(runFor(behind, 1200)).toMatchObject({
      mode: "live",
      missionSeconds: 601.2,
    });
    // It stays live: it does not run on into a preview at its speed.
    expect(runFor(behind, 5000)).toMatchObject({
      mode: "live",
      missionSeconds: 605,
    });
  });

  test("live follows the present through a jump in the time source, and a faster speed does not take it past the present", () => {
    // Through a jump in the time source.
    const jumped = activeMission();
    expect(advance(jumped, at(900))).toMatchObject({
      mode: "live",
      missionSeconds: 900,
    });
    // At a faster speed.
    const live = setSpeed(activeMission(), 86_400, at(600));
    expect(runFor(live, 1000)).toMatchObject({
      mode: "live",
      missionSeconds: 601,
    });
  });
});

describe("preview", () => {
  test("seeking past live enters preview, which runs on along the plan until the viewer goes to live", () => {
    const live = activeMission();
    expect(viewing(live)).toBe("live");
    const ahead = seek(live, 3000, at(600));
    expect(ahead).toMatchObject({ mode: "running", missionSeconds: 3000 });
    expect(viewing(ahead)).toBe("preview");
    expect(liveSeconds(ahead)).toBe(600);
    // At real time it stays as far ahead of live as it was.
    const later = runFor(ahead, 2000);
    expect(later.mode).toBe("running");
    expect(later.missionSeconds).toBeCloseTo(3002, 6);
    expect(viewing(later)).toBe("preview");
    expect(liveSeconds(later)).toBe(602);
    // Paused, it holds its moment, and seeking back past live is a replay.
    const held = pause(later, later.readAtMs);
    expect(viewing(seek(held, 100, held.readAtMs))).toBe("replay");
    expect(goLive(held, held.readAtMs)).toMatchObject({
      mode: "live",
      missionSeconds: 602,
    });
  });

  test("a running preview pauses at the end of the plan, and plays again from the start as a replay", () => {
    const nearEnd = setSpeed(seek(activeMission(), 3590, at(600)), 60, at(600));
    const ended = runFor(nearEnd, 1000);
    expect(ended).toMatchObject({ mode: "paused", missionSeconds: 3600 });
    expect(viewing(ended)).toBe("preview");
    expect(canGoLive(ended)).toBe(true);
    const again = play(ended, ended.readAtMs);
    expect(again).toMatchObject({ mode: "running", missionSeconds: -60 });
    expect(viewing(again)).toBe("replay");
  });

  test("when live reaches a paused preview's moment it is a replay, still paused there", () => {
    const paused = pause(seek(activeMission(), 700, at(600)), at(600));
    expect(viewing(paused)).toBe("preview");
    expect(viewing(advance(paused, at(699.5)))).toBe("preview");
    const passed = advance(paused, at(700.5));
    expect(passed).toMatchObject({ mode: "paused", missionSeconds: 700 });
    expect(viewing(passed)).toBe("replay");
  });

  test("a new T-zero keeps each moment's place on the mission clock and judges it against the new present", () => {
    const preview = pause(seek(activeMission(), 700, at(600)), at(600));
    // A hold ended 200 s late: the present is 400 s on the mission clock.
    const later = moveTZero(preview, T_ZERO_MS + 200_000, at(600));
    expect(later).toMatchObject({ mode: "paused", missionSeconds: 700 });
    expect(viewing(later)).toBe("preview");
    expect(liveSeconds(later)).toBe(400);
    // T-zero put 200 s earlier: the present has passed the moment.
    const earlier = moveTZero(preview, T_ZERO_MS - 200_000, at(600));
    expect(earlier).toMatchObject({ mode: "paused", missionSeconds: 700 });
    expect(viewing(earlier)).toBe("replay");
    // A replay's moment that the new T-zero puts ahead of the present again
    // has not happened: it is a preview.
    const replay = pause(seek(activeMission(), 500, at(600)), at(600));
    expect(viewing(moveTZero(replay, T_ZERO_MS + 200_000, at(600)))).toBe(
      "preview",
    );
    // A running preview runs on from the same moment, and live follows the
    // new present.
    const running = seek(activeMission(), 700, at(600));
    expect(moveTZero(running, T_ZERO_MS + 200_000, at(600))).toMatchObject({
      mode: "running",
      missionSeconds: 700,
    });
    expect(
      moveTZero(activeMission(), T_ZERO_MS + 200_000, at(600)),
    ).toMatchObject({ mode: "live", missionSeconds: 400 });
  });

  test("a moment in the address later than live opens paused in preview, and as a replay once it has passed", () => {
    const open = (presentSeconds: number) =>
      createReplayClock(
        { tZeroMs: T_ZERO_MS, coverage: COVERAGE, openAtSeconds: 3000 },
        at(presentSeconds),
      );
    expect(open(600)).toMatchObject({ mode: "paused", missionSeconds: 3000 });
    expect(viewing(open(600))).toBe("preview");
    // The same link opened later, and before the coverage has started.
    expect(viewing(open(3100))).toBe("replay");
    expect(open(-3600)).toMatchObject({ mode: "paused", missionSeconds: 3000 });
    expect(viewing(open(-3600))).toBe("preview");
    // An Ended mission has no live moment: all of it is a replay.
    expect(viewing(endedMission(3000))).toBe("replay");
    expect(liveSeconds(endedMission(3000))).toBeUndefined();
  });
});

describe("a hold", () => {
  // The countdown at T-10:00, in the coverage, as a Falcon 9's is.
  const COUNTDOWN: MissionClockSpan = { startSeconds: -2280, endSeconds: 3600 };
  const counting = () =>
    createReplayClock({ tZeroMs: T_ZERO_MS, coverage: COUNTDOWN }, at(-600));

  test("live stands at the held value while the present goes on, and runs again from the new T-zero when the hold ends", () => {
    // The hold reaches the page 7 s late: live goes back to the held value.
    const held = hold(runFor(counting(), 7000), -600, at(-593));
    expect(held).toMatchObject({ mode: "live", missionSeconds: -600 });
    expect(isHeld(held)).toBe(true);
    // Ten minutes on, nothing has moved, and live is still possible.
    const later = runFor(advance(held, at(0)), 5000);
    expect(later).toMatchObject({ mode: "live", missionSeconds: -600 });
    expect(liveSeconds(later)).toBe(-600);
    expect(canGoLive(later)).toBe(true);
    // The countdown resumed at the held value 605 s after it stopped, and
    // the page learns of it 4 s after that: live is 4 s on, with no step
    // but that.
    const resumed = hold(
      moveTZero(later, T_ZERO_MS + 605_000, at(9)),
      undefined,
      at(9),
    );
    expect(resumed).toMatchObject({ mode: "live", missionSeconds: -596 });
    expect(isHeld(resumed)).toBe(false);
    expect(runFor(resumed, 2000).missionSeconds).toBe(-594);
  });

  test("a chosen moment keeps its place and is judged against the held value: a replay behind it, a preview ahead of it", () => {
    const held = hold(counting(), -600, at(-600));
    const replay = pause(seek(held, -900, at(-600)), at(-600));
    expect(viewing(replay)).toBe("replay");
    const preview = pause(seek(held, 120, at(-600)), at(-600));
    expect(viewing(preview)).toBe("preview");
    // However long the hold lasts, the plan's moment is still to come.
    expect(viewing(advance(preview, at(3000)))).toBe("preview");
    expect(advance(preview, at(3000)).missionSeconds).toBe(120);
    // A running replay catches up with live at the held value and stays.
    const caughtUp = runFor(seek(held, -602, at(-600)), 5000);
    expect(caughtUp).toMatchObject({ mode: "live", missionSeconds: -600 });
    // A running preview runs on along the plan, ahead of the held value.
    const ahead = runFor(seek(held, 120, at(-600)), 2000);
    expect(ahead.mode).toBe("running");
    expect(ahead.missionSeconds).toBeCloseTo(122, 6);
    expect(viewing(ahead)).toBe("preview");
    // And going to live comes back to the held value.
    expect(goLive(ahead, ahead.readAtMs)).toMatchObject({
      mode: "live",
      missionSeconds: -600,
    });
  });

  test("a clock made for a mission already in a hold opens live at the held value", () => {
    const opened = createReplayClock(
      { tZeroMs: T_ZERO_MS, coverage: COUNTDOWN, heldAtSeconds: -600 },
      at(1200),
    );
    expect(opened).toMatchObject({ mode: "live", missionSeconds: -600 });
  });
});

describe("jumping between events", () => {
  const events = [70, -10, 3000, 0, 7200];

  test("from where a replay opens, previous goes back through the countdown's events", () => {
    const countdown = [-50, -30, -10, 0, 70];
    const opened = endedMission();
    expect(opened.missionSeconds).toBe(-15);
    const once = jumpToPreviousEvent(opened, countdown, opened.readAtMs);
    expect(once.missionSeconds).toBe(-30);
    const twice = jumpToPreviousEvent(once, countdown, once.readAtMs);
    expect(twice.missionSeconds).toBe(-50);
    expect(viewing(twice)).toBe("replay");
  });

  test("next and previous move through the events in mission-clock order, with no previous at the first and no next at the last that exists", () => {
    const start = endedMission(-60);
    const first = jumpToNextEvent(start, events, start.readAtMs);
    expect(first.missionSeconds).toBe(-10);
    const second = jumpToNextEvent(first, events, first.readAtMs);
    expect(second.missionSeconds).toBe(0);
    expect(
      jumpToPreviousEvent(second, events, second.readAtMs).missionSeconds,
    ).toBe(-10);
    // No previous event at the first, and no next at the last that exists.
    const atFirst = endedMission(-10);
    expect(jumpToPreviousEvent(atFirst, events, atFirst.readAtMs)).toEqual(
      atFirst,
    );
    // 7200 is past the end of the coverage.
    const last = endedMission(3000);
    expect(jumpToNextEvent(last, events, last.readAtMs)).toEqual(last);
  });

  test("from live, next leads to the first event still to come, as a preview", () => {
    const live = activeMission();
    expect(nextEventSeconds(live, events)).toBe(3000);
    const jumped = jumpToNextEvent(live, events, at(600));
    expect(jumped).toMatchObject({ mode: "running", missionSeconds: 3000 });
    expect(viewing(jumped)).toBe("preview");
    // And previous, from there, leads back into the replay.
    const paused = pause(jumped, at(600));
    const back = jumpToPreviousEvent(paused, events, at(600));
    expect(back.missionSeconds).toBe(70);
    expect(viewing(back)).toBe("replay");
  });

  test("previous skips only the event reached within the last second of viewing, at real time and above, and goes to one sought past without being shown", () => {
    // At real time, just after jumping to 0 while running: the one before.
    const realTime = runFor(play(endedMission(0), at(86_400)), 200);
    expect(
      jumpToPreviousEvent(realTime, events, realTime.readAtMs).missionSeconds,
    ).toBe(-10);
    // At 10 min/s, half a second after jumping to 70 the replay is at 370.
    const fast = setSpeed(play(endedMission(0), at(86_400)), 600, at(86_400));
    const atSeventy = jumpToNextEvent(fast, events, fast.readAtMs);
    const justAfter = runFor(atSeventy, 500);
    expect(justAfter.missionSeconds).toBeCloseTo(370);
    expect(previousEventSeconds(justAfter, events)).toBe(0);
    // Two seconds after the jump, 70 was reached too long ago to skip.
    const later = runFor(justAfter, 1500);
    expect(previousEventSeconds(later, events)).toBe(70);

    // At 4 days/s, 0.4 s after jumping to day 1 the replay has passed day 2
    // as well: only day 2 is skipped.
    const days = [0, 1, 2, 3, 4].map((day) => day * 86_400);
    const month = createReplayClock(
      {
        tZeroMs: T_ZERO_MS,
        coverage: { startSeconds: 0, endSeconds: 30 * 86_400 },
        openAtSeconds: 0,
      },
      at(60 * 86_400),
    );
    const veryFast = setSpeed(
      play(month, month.readAtMs),
      345_600,
      month.readAtMs,
    );
    const atDayOne = jumpToNextEvent(veryFast, days, veryFast.readAtMs);
    const pastDayTwo = runFor(atDayOne, 400);
    expect(pastDayTwo.missionSeconds).toBeCloseTo(2.6 * 86_400);
    expect(
      jumpToPreviousEvent(pastDayTwo, days, pastDayTwo.readAtMs).missionSeconds,
    ).toBe(86_400);

    // Sought past an event, without showing it: that event.
    const sought = seek(endedMission(-60), 70.5, at(86_400));
    expect(
      jumpToPreviousEvent(sought, events, sought.readAtMs).missionSeconds,
    ).toBe(70);
  });
});
