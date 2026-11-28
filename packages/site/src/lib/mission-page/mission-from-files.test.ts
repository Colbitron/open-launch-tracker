import type {
  MissionDescription,
  MissionStatus,
  ReportedOutcome,
} from "@open-launch-tracker/flight-model";
import { expect, test, vi } from "vitest";
import { takeInMission } from "#lib/mission/mission-to-show.js";
import { inLiveWindow, pollIntervalMs } from "#lib/mission-page/live-window.js";
import {
  missionFromFiles,
  replaySpan,
} from "#lib/mission-page/mission-from-files.js";
import { missionNotes } from "#lib/mission-page/mission-notes.js";
import { liveStateStatus } from "#lib/mission-page/live-state-files.js";
import { judgeSources } from "#lib/source-state.js";
import { testFiles } from "#lib/mission-page/test-files.js";

test("joins the files into a mission to show, each field from the file that states it, a vehicle reported lost where its trajectory ends among them", () => {
  const files = testFiles();
  const made = missionFromFiles(files);
  expect(made).toEqual({
    show: "mission",
    mission: {
      id: files.mission.missionId,
      name: files.mission.name,
      lifecycle: "Ended",
      tZeroMs: files.status.tZeroMs,
      tZeroPrecision: "second",
      trajectories: files.trajectories,
      vehicles: files.mission.vehicles,
      events: files.mission.events,
      eventTimes: "published",
      reviewed: true,
      // From the poll of the launch team, which only the mission file
      // times, to the last point of the ship's trajectory.
      replaySpan: { startSeconds: -30, endSeconds: 300 },
      losses: [],
      reportedEnds: [],
      countdown: { state: "counting" },
      earlierScrubs: [],
    },
  });
  // What it makes is a mission the interface takes in whole.
  if (made.show !== "mission") throw new Error("not a mission");
  expect(takeInMission(made.mission).refusal).toBeUndefined();

  // The booster's trajectory ends at rest at 200 s; a scrub of an earlier
  // attempt is no matter.
  const status: MissionStatus = {
    ...files.status,
    outcomes: [
      {
        kind: "vehicle-lost",
        reportedBy: "hand-correction",
        vehicleId: "booster",
        missionClockSeconds: 200,
      },
    ],
  };
  const withLoss = missionFromFiles({ ...files, status });
  if (withLoss.show !== "mission") throw new Error("not shown");
  expect(withLoss.mission.losses).toEqual([
    {
      vehicleId: "booster",
      missionClockSeconds: 200,
      reportedBy: "hand-correction",
    },
  ]);
  expect(takeInMission(withLoss.mission).refusal).toBeUndefined();
  const upcoming: MissionStatus = {
    ...files.status,
    lifecycleState: "Upcoming",
    timingSource: "launch-library-2",
    outcomes: [
      {
        kind: "scrub",
        reportedBy: "launch-library-2",
        canceledTZeroMs: (files.status.tZeroMs ?? 0) - 86_400_000,
      },
    ],
  };
  expect(missionFromFiles({ ...files, status: upcoming }).show).toBe("mission");
});

test("the replay span runs from the earliest moment the files place anything at to the latest", () => {
  const { mission, trajectories } = testFiles();
  // A trajectory that starts before the first event, and an event after
  // the last point of any trajectory.
  const [booster, ...others] = trajectories.trajectories;
  const [ascent, ...phases] = booster?.phases ?? [];
  const [onPad] = ascent?.points ?? [];
  if (!booster || !ascent || !onPad) throw new Error("no trajectory");
  const earlier = {
    ...trajectories,
    trajectories: [
      {
        ...booster,
        phases: [
          {
            ...ascent,
            points: [{ ...onPad, missionClockSeconds: -90 }, ...ascent.points],
          },
          ...phases,
        ],
      },
      ...others,
    ],
  };
  const later = {
    ...mission,
    events: [
      ...mission.events,
      {
        name: "return-check-1",
        vehicleIds: ["ship"],
        missionClockSeconds: 900,
      },
    ],
  };
  expect(replaySpan(later, earlier)).toEqual({
    startSeconds: -90,
    endSeconds: 900,
  });
  // Nothing placed on the mission clock at all: the moment of T-zero.
  expect(replaySpan({ ...mission, events: [] }, undefined)).toEqual({
    startSeconds: 0,
    endSeconds: 0,
  });
});

test("shows each kind of vehicle outcome beside the plan, and sends a kind it has no words for to the fallback", () => {
  // What is refused says why on the console.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const files = testFiles();
  // The test mission records the booster's catch as not flown. Here it is
  // an ordinary event, the last the booster's trajectory carries, at 200 s.
  const flown: MissionDescription = {
    ...files.mission,
    events: files.mission.events.map(({ name, vehicleIds, ...rest }) =>
      name === "catch" ? { name, vehicleIds } : { name, vehicleIds, ...rest },
    ),
  };
  const made = (outcomes: ReportedOutcome[], mission = flown) =>
    missionFromFiles({
      ...files,
      mission,
      status: { ...files.status, outcomes },
    });
  const shown = (outcomes: ReportedOutcome[], mission = flown) => {
    const one = made(outcomes, mission);
    if (one.show !== "mission") throw new Error("not shown");
    return { mission: one.mission, taken: takeInMission(one.mission) };
  };
  const asPlanned = (reportedTime?: {
    startMs: number;
    precision: "minute" | "second";
  }): ReportedOutcome => ({
    kind: "vehicle-as-planned",
    reportedBy: "hand-entered-report",
    vehicleId: "booster",
    event: "catch",
    ...(reportedTime === undefined ? {} : { reportedTime }),
  });

  // As planned, with a time known to the minute, to the second, and none:
  // said from the planned catch at 200 s, or from the reported time where
  // that is later, as the one to the second is.
  for (const [reportedTime, fromSeconds] of [
    [{ startMs: Date.UTC(2026, 10, 13, 22, 3), precision: "minute" }, 200],
    [{ startMs: Date.UTC(2026, 10, 13, 22, 3, 21), precision: "second" }, 201],
    [undefined, 200],
  ] as const) {
    const { mission, taken } = shown([asPlanned(reportedTime)]);
    expect(mission.reportedEnds).toEqual([
      {
        kind: "as-planned",
        vehicleId: "booster",
        event: "catch",
        reportedBy: "hand-entered-report",
        reportedTime,
      },
    ]);
    // Nothing of the plan moves to the report: the trajectory is the one
    // published, and the event keeps its planned time.
    expect(taken.refusal).toBeUndefined();
    expect(taken.outcomes).toMatchObject([
      {
        kind: "as-planned",
        event: { name: "catch", missionClockSeconds: 200 },
        fromSeconds,
        reportedTime,
      },
    ]);
    expect(mission.trajectories).toBe(files.trajectories);
    expect(mission.losses).toEqual([]);
  }

  // Not as planned: said from the end of the vehicle's trajectory.
  expect(
    shown([
      {
        kind: "vehicle-not-as-planned",
        reportedBy: "hand-correction",
        vehicleId: "booster",
      },
    ]).taken.outcomes,
  ).toEqual([
    {
      kind: "not-as-planned",
      vehicleId: "booster",
      reportedBy: "hand-correction",
      reportedTime: undefined,
      fromSeconds: 200,
    },
  ]);

  // Lost, as before, and placed with the others.
  expect(
    shown([
      {
        kind: "vehicle-lost",
        reportedBy: "hand-correction",
        vehicleId: "booster",
        missionClockSeconds: 200,
      },
    ]).taken.outcomes,
  ).toMatchObject([{ kind: "lost", vehicleId: "booster", fromSeconds: 200 }]);

  // A kind the library came to read after this page was written is never
  // left out: the page says an outcome is reported that it cannot describe.
  const later = {
    kind: "vehicle-handed-over",
    reportedBy: "launch-library-2",
    vehicleId: "ship",
  } as unknown as ReportedOutcome;
  expect(made([asPlanned(), later])).toMatchObject({
    show: "safe-facts",
    notYetShown: ["outcome-not-understood"],
  });
  // So is one that cannot be placed, for want of its vehicle's trajectory.
  expect(
    missionFromFiles({
      ...files,
      mission: flown,
      status: { ...files.status, outcomes: [asPlanned()] },
      trajectories: undefined,
    }),
  ).toMatchObject({
    show: "safe-facts",
    notYetShown: ["outcome-not-understood"],
  });

  // An end reported as planned at an event recorded as not flown is a
  // contradiction, and the interface refuses the trajectories whole.
  expect(shown([asPlanned()], files.mission).taken.refusal).toBe("mismatch");
  warn.mockRestore();
});

test("refuses to make a mission when the status file carries what the interface cannot express", () => {
  const files = testFiles();
  const tZeroMs = files.status.tZeroMs ?? 0;
  const lost = (missionClockSeconds: number): MissionStatus => ({
    ...files.status,
    outcomes: [
      {
        kind: "vehicle-lost",
        reportedBy: "hand-correction",
        vehicleId: "booster",
        missionClockSeconds,
      },
    ],
  });
  // A hold, a scrub and live timing that is unavailable are not among
  // them any longer: each is shown (live-states.test.ts).
  const cases: [string, MissionStatus, boolean, string[]][] = [
    [
      "a loss before the end of the vehicle's trajectory",
      lost(150),
      true,
      ["vehicle-lost"],
    ],
    [
      "a loss of a vehicle with no trajectory",
      lost(200),
      false,
      ["vehicle-lost"],
    ],
    [
      "an outcome this build cannot interpret",
      {
        ...files.status,
        outcomes: [
          {
            kind: "uninterpreted",
            reportedKind: "landed-elsewhere",
            reportedBy: "launch-library-2",
          },
        ],
      },
      true,
      ["outcome-not-understood"],
    ],
  ];
  for (const [what, status, withTrajectories, notYetShown] of cases) {
    expect(
      missionFromFiles({
        ...files,
        status,
        trajectories: withTrajectories ? files.trajectories : undefined,
      }),
      what,
    ).toEqual({
      show: "safe-facts",
      notYetShown,
      facts: {
        id: "test-flight-1",
        name: "Test Flight 1",
        lifecycle: status.lifecycleState,
        launchSiteName: "Test Pad 1",
        vehicles: [
          { name: "Booster", kind: "booster" },
          { name: "Ship", kind: "ship" },
          { name: "Satellites", kind: "payload-batch" },
        ],
        liftoff: { ms: tZeroMs, precision: "second" },
        reviewed: true,
      },
    });
  }
});

test("says a generated mission has not been reviewed, from history or before it flies, so the page notes it", () => {
  const files = testFiles();
  for (const generatedFromHistory of [true, false]) {
    const made = missionFromFiles({
      ...files,
      mission: { ...files.mission, generatedFromHistory, reviewed: false },
    });
    if (made.show !== "mission") throw new Error("not a mission");
    expect(made.mission.reviewed).toBe(false);
  }
});

test("carries T-zero's precision, so that a T-zero known only to the minute is shown to the minute", () => {
  const files = testFiles();
  const made = missionFromFiles({
    ...files,
    status: { ...files.status, tZeroPrecision: "minute" },
  });
  if (made.show !== "mission") throw new Error("not a mission");
  expect(made.mission.tZeroPrecision).toBe("minute");
});

test("an Upcoming mission may have no T-zero and no trajectory file yet", () => {
  const files = testFiles();
  const made = missionFromFiles({
    mission: files.mission,
    status: {
      lifecycleState: "Upcoming",
      missionFileRevision: 1,
      timingSource: "none",
      outcomes: [],
      sourcesLastAnsweredMs: {},
    },
    trajectories: undefined,
  });
  if (made.show !== "mission") throw new Error("not a mission");
  expect(made.mission.lifecycle).toBe("Upcoming");
  expect(made.mission.tZeroMs).toBeUndefined();
  // Only the event with a time of its own can be placed, and is listed.
  expect(made.mission.events.map(({ name }) => name)).toEqual([
    "go-for-launch",
  ]);
  const taken = takeInMission(made.mission);
  expect(taken.refusal).toBeUndefined();
  expect(taken.vehicles.map(({ shown }) => shown)).toEqual([
    "no-trajectory",
    "no-trajectory",
    "payload-batch",
  ]);
});

test("the live window runs from an hour before T-zero to the last planned event of the boosters, stages and ships", () => {
  const files = testFiles();
  const tZeroMs = files.status.tZeroMs ?? 0;
  const active = {
    ...files,
    status: { ...files.status, lifecycleState: "Active" as const },
  };
  // The ship's deployment at 250 s is its last planned event; the batch's
  // own events do not count.
  const at = (seconds: number) =>
    inLiveWindow(active, tZeroMs + seconds * 1000);
  expect([at(-3601), at(-3600), at(250), at(251)]).toEqual([
    false,
    true,
    true,
    false,
  ]);
  expect(pollIntervalMs(active, tZeroMs)).toBe(5000);
  expect(pollIntervalMs(active, tZeroMs + 251_000)).toBe(60_000);
  // An Ended mission is no longer refreshed fast, whatever the time.
  expect(pollIntervalMs(files, tZeroMs)).toBe(60_000);
});

test("the notes follow the files: the stream and the sources only in the live window, the operator only once Ended", () => {
  const files = testFiles();
  const mission = {
    ...files.mission,
    officialStream: { url: "https://www.spacex.com/launches/test-flight-1" },
    stillRunByOperator: {
      operatorSiteUrl: "https://science.nasa.gov/mission/test",
    },
  };
  const tZeroMs = files.status.tZeroMs ?? 0;
  expect(missionNotes({ ...files, mission }, tZeroMs)).toEqual({
    officialStream: undefined,
    operatorSite: {
      url: "https://science.nasa.gov/mission/test",
      host: "science.nasa.gov",
    },
    scheduledTiming: false,
    trajectoriesNotPublished: false,
    flyingOnNotShown: [],
    sources: undefined,
  });
  const upcoming = {
    ...files,
    mission,
    status: {
      ...files.status,
      lifecycleState: "Upcoming" as const,
      timingSource: "launch-library-2" as const,
    },
  };
  expect(missionNotes(upcoming, tZeroMs - 60_000)).toEqual({
    officialStream: {
      url: "https://www.spacex.com/launches/test-flight-1",
      host: "www.spacex.com",
    },
    operatorSite: undefined,
    scheduledTiming: true,
    trajectoriesNotPublished: false,
    flyingOnNotShown: [],
    sources: {
      lastAnsweredMs: files.status.sourcesLastAnsweredMs,
      context: {
        lifecycleState: "Upcoming",
        fastWindow: { opensMs: tZeroMs - 3_600_000, tZeroMs, scrubbed: false },
      },
    },
  });
});

test("a mission whose current attempt is scrubbed has SpaceX's files judged on their slow cadence, and Launch Library 2 still on its fast one", () => {
  const files = testFiles();
  const presentMs = (files.status.tZeroMs ?? 0) + 86_400_000;
  // Scrubbed with its T-zero still in the file, which keeps the page's
  // live window open, opened 49.5 minutes before the present; and the same
  // attempt counting, for comparison.
  const notesFor = (state: "scrubbed" | "counting") => {
    const counting = liveStateStatus("counting", files.status, presentMs);
    const status = {
      ...(state === "counting"
        ? counting
        : liveStateStatus("scrubbed", counting, presentMs)),
      sourcesLastAnsweredMs: {
        "spacex-countdown": presentMs - 3 * 60_000,
        "launch-library-2": presentMs - 80 * 60_000,
      },
    };
    return missionNotes({ ...files, status }, presentMs);
  };
  const states = (state: "scrubbed" | "counting") => {
    const { sources } = notesFor(state);
    if (sources === undefined) throw new Error("not in the live window");
    return judgeSources(
      sources.lastAnsweredMs,
      { presentMs, latestMs: presentMs + 1000 },
      sources.context,
    ).map(({ state: judged }) => judged);
  };
  // SpaceX's countdown file is read every minute while counting, every 10
  // after a scrub. Launch Library 2, read every 30 minutes in either, is
  // 49.5 minutes past the window's opening: late.
  expect(states("counting")).toEqual(["not-answering", "late"]);
  expect(states("scrubbed")).toEqual(["ok", "late"]);
});

test("an Active mission whose launch is over says which payloads fly on with no position shown", () => {
  const files = testFiles();
  const tZeroMs = files.status.tZeroMs ?? 0;
  // As Roman is: kept Active by the settings file, its payload, which is
  // not followed yet, published with no trajectory.
  const kept = {
    ...files,
    mission: {
      ...files.mission,
      vehicles: [
        ...files.mission.vehicles,
        {
          id: "telescope",
          kind: "payload" as const,
          name: "Test Telescope",
          followed: false,
        },
      ],
    },
    status: { ...files.status, lifecycleState: "Active" as const },
  };
  // The ship's deployment at 250 s ends the live window.
  const at = (seconds: number) =>
    missionNotes(kept, tZeroMs + seconds * 1000).flyingOnNotShown;
  expect(at(250)).toEqual([]);
  expect(at(251)).toEqual(["Test Telescope"]);
  // With no trajectory file the launch is not judged over, however long
  // after T-zero.
  expect(
    missionNotes({ ...kept, trajectories: undefined }, tZeroMs + 251_000)
      .flyingOnNotShown,
  ).toEqual([]);
  // Ended, the mission says nothing of what flies on.
  expect(
    missionNotes(
      { ...kept, status: { ...kept.status, lifecycleState: "Ended" } },
      tZeroMs + 251_000,
    ).flyingOnNotShown,
  ).toEqual([]);
});
