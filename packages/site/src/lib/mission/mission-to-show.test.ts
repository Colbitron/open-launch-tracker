import { afterEach, expect, test, vi } from "vitest";
import {
  missionKey,
  missionToKeep,
  takeInMission,
} from "#lib/mission/mission-to-show.js";
import type { MissionToShow } from "#lib/mission/mission-to-show.js";
import { BOOSTER, missionToShow } from "#lib/mission/test-mission.js";

afterEach(() => {
  vi.restoreAllMocks();
});

test("gives each event its time from one place, and lists vehicles without a trajectory", () => {
  const taken = takeInMission(missionToShow());
  expect(taken.refusal).toBeUndefined();
  expect(
    taken.events.map(({ name, missionClockSeconds, flownState }) => [
      name,
      missionClockSeconds,
      flownState,
    ]),
  ).toEqual([
    ["go-for-launch", -30, undefined],
    ["liftoff", 0, undefined],
    ["stage-separation", 100, undefined],
    ["catch", 200, "not-flown"],
    ["deployment-end", 250, undefined],
  ]);
  expect(taken.vehicles.map(({ shown }) => shown)).toEqual([
    "trajectory",
    "trajectory",
    "payload-batch",
  ]);
  expect(taken.vehicles[2]).toHaveProperty("shownAt.missionClockSeconds", 250);
});

test("refuses trajectories that are not well formed, or that disagree with the events, for the globe and the text view alike", () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const mission = missionToShow();
  const [first, ...others] = BOOSTER.phases;
  const [point, ...rest] = first?.points ?? [];
  if (first === undefined || point === undefined) throw new Error("no point");
  // One position that is not a number.
  const malformed: MissionToShow = {
    ...mission,
    trajectories: {
      ...mission.trajectories,
      trajectories: [
        {
          ...BOOSTER,
          phases: [
            {
              ...first,
              points: [{ ...point, positionM: [Number.NaN, 0, 0] }, ...rest],
            },
            ...others,
          ],
        },
        ...mission.trajectories.trajectories.slice(1),
      ],
    },
  };
  // Liftoff given a time of its own besides the trajectories'.
  const twoTimes: MissionToShow = {
    ...mission,
    events: mission.events.map((event) =>
      event.name === "liftoff" ? { ...event, missionClockSeconds: 5 } : event,
    ),
  };
  for (const [refused, refusal] of [
    [malformed, "malformed"],
    [twoTimes, "mismatch"],
  ] as const) {
    const taken = takeInMission(refused);
    expect(taken.refusal).toBe(refusal);
    // Nothing for the globe to draw, and no position in the text view.
    expect(taken.trajectories).toBeUndefined();
    for (const vehicle of taken.vehicles.slice(0, 2)) {
      expect(vehicle).toMatchObject({ shown: "trajectory" });
      expect(vehicle).toHaveProperty("positions", undefined);
    }
    // Only the event the mission times itself, and no trajectory carries,
    // is listed.
    expect(taken.events.map(({ name }) => name)).toEqual(["go-for-launch"]);
  }
});

test("a rebuilt mission equal by value changes nothing; a new replay span starts it again, and a new T-zero does not", () => {
  const onShow = missionToShow();
  const rebuilt = missionToShow();
  expect(rebuilt).not.toBe(onShow);
  expect(missionToKeep(onShow, rebuilt)).toBe(onShow);
  expect(missionKey(rebuilt)).toBe(missionKey(onShow));

  const longer: MissionToShow = {
    ...rebuilt,
    replaySpan: { ...rebuilt.replaySpan, endSeconds: 400 },
  };
  expect(missionToKeep(onShow, longer)).toBe(longer);
  expect(missionKey(longer)).not.toBe(missionKey(onShow));
  // A T-zero that moves is a new value, and does not start the mission
  // again: the player is given it, and the moment on show stays.
  const moved: MissionToShow = {
    ...rebuilt,
    tZeroMs: Date.UTC(2026, 10, 13, 22, 0, 1),
    tZeroPrecision: "second",
    countdown: { state: "counting" },
  };
  expect(missionToKeep(onShow, moved)).toBe(moved);
  expect(missionKey(moved)).toBe(missionKey(onShow));
});

test("takes in a reported loss only of a listed vehicle whose trajectory ends at or before it", () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const mission = missionToShow();
  // The booster's trajectory ends at 200 s.
  const lost = (
    vehicleId: string,
    missionClockSeconds: number,
  ): MissionToShow["losses"][number] => ({
    vehicleId,
    missionClockSeconds,
    reportedBy: "launch-library-2",
  });
  const taken = takeInMission({ ...mission, losses: [lost("booster", 200)] });
  expect(taken.refusal).toBeUndefined();
  expect(taken.vehicles[0]).toMatchObject({
    shown: "trajectory",
    loss: lost("booster", 200),
    positions: { loss: lost("booster", 200) },
  });
  // Within the files' millisecond.
  expect(
    takeInMission({ ...mission, losses: [lost("booster", 199.9996)] }).refusal,
  ).toBeUndefined();
  for (const losses of [
    // Before its trajectory ends, which would run on past it.
    [lost("booster", 150)],
    // A vehicle with no trajectory, and one not listed.
    [lost("batch", 300)],
    [lost("capsule", 300)],
    // The same vehicle twice.
    [lost("booster", 200), lost("booster", 250)],
  ]) {
    expect(takeInMission({ ...mission, losses }).refusal).toBe("mismatch");
  }
});
