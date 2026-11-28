import { describe, expect, test } from "vitest";
import type { MissionTrajectories } from "../trajectory/trajectory";
import type { MissionStatus } from "./status-file/mission-status";
import { crossFileInconsistencies } from "./cross-file";
import { MISSION, STATUSES, trajectoryFilePath } from "./testing/flight-15";

/**
 * Flight 15's trajectory file as far as the check reads it: a trajectory
 * for the booster and the ship, and every event the mission file gives no
 * time for. The times and the empty phases are placeholders.
 */
const trajectories: MissionTrajectories = {
  events: MISSION.events
    .filter((event) => event.missionClockSeconds === undefined)
    .map(({ name, vehicleIds }) => ({
      name,
      vehicleIds,
      missionClockSeconds: 0,
    })),
  trajectories: [
    { vehicleId: "booster", phases: [] },
    // Ending, like its events here, at 0 s: at its catch, its last event.
    {
      vehicleId: "ship",
      phases: [
        {
          name: "landing",
          frame: "earth-fixed",
          points: [
            {
              missionClockSeconds: 0,
              positionM: [0, 0, 0],
              velocityMPerS: [0, 0, 0],
              label: { kind: "Predicted", approximate: false },
            },
          ],
        },
      ],
    },
  ],
};

describe("the rules across a mission's files", () => {
  test("finds nothing in Flight 15's files", () => {
    expect(
      crossFileInconsistencies({
        mission: MISSION,
        status: STATUSES.ended,
        trajectories,
        previousStatus: STATUSES.active,
      }),
    ).toEqual([]);
  });

  test("lists every disagreement", () => {
    // The trajectory file's events begin with liftoff, and end with the
    // ship's catch, which is left out below.
    const [liftoff, ...otherEvents] = trajectories.events;
    expect(liftoff?.name).toBe("liftoff");
    const found = crossFileInconsistencies({
      mission: MISSION,
      status: {
        ...STATUSES.active,
        missionFileRevision: 1,
        outcomes: [
          { ...STATUSES.active.outcomes[0], vehicleId: "tower" },
          {
            kind: "vehicle-lost",
            reportedBy: "launch-library-2",
            vehicleId: "ship",
            missionClockSeconds: 600,
          },
        ],
        trajectoryFile: {
          path: MISSION.statusFile,
          revision: 3,
          upgraded: [{ vehicleId: "__proto__", revision: 3 }],
        },
      },
      trajectories: {
        events: [
          ...otherEvents.slice(0, -1),
          { name: "liftoff", vehicleIds: ["booster"], missionClockSeconds: 0 },
          {
            name: "go-for-launch",
            vehicleIds: ["booster", "ship"],
            missionClockSeconds: -30,
          },
          {
            name: "splashdown",
            vehicleIds: ["ship"],
            missionClockSeconds: 4000,
          },
        ],
        trajectories: [
          { vehicleId: "booster", phases: [] },
          { vehicleId: "payload-batch", phases: [] },
          { vehicleId: "constructor", phases: [] },
        ],
      },
      previousStatus: {
        ...STATUSES.active,
        trajectoryFile: {
          path: MISSION.statusFile,
          revision: 2,
          upgraded: [{ vehicleId: "booster", revision: 2 }],
        },
      },
    });
    expect(found.map(({ path, message }) => `${path}: ${message}`)).toEqual([
      "statusFile.missionFileRevision: is 1, but the mission file is revision 2",
      'statusFile.outcomes[0].vehicleId: names "tower", not a vehicle of the mission file',
      'statusFile.outcomes[1].vehicleId: names "ship", which the trajectory file has no trajectory for',
      'statusFile.trajectoryFile.upgraded[0].vehicleId: names "__proto__", not a vehicle of the mission file',
      "statusFile.trajectoryFile.path: is the status file's own address, the mission file's statusFile",
      'trajectoryFile.trajectories[1].vehicleId: names "payload-batch", a payload batch, which has no trajectory',
      'trajectoryFile.trajectories[2].vehicleId: names "constructor", not a vehicle of the mission file',
      'trajectoryFile.events[21]: "liftoff" concerns "booster", but missionFile.events[11] concerns "booster", "ship"',
      'missionFile.events[8].missionClockSeconds: gives a time for "go-for-launch", which the trajectory file lists with its own',
      'trajectoryFile.events[23]: "splashdown" for "ship" is not in the mission file',
      'missionFile.events[36]: gives no time for "catch", which the trajectory file does not list',
      "statusFile.trajectoryFile.path: was revision 2 and is now revision 3; an address is never used for other content",
    ]);
  });

  test("holds how each vehicle's part ended to the mission file and its trajectory", () => {
    const asPlanned = STATUSES.ended.outcomes[1];
    const found = crossFileInconsistencies({
      mission: MISSION,
      status: {
        ...STATUSES.ended,
        outcomes: [
          // Beside the end the booster's hand correction replaced.
          { ...asPlanned, vehicleId: "booster" },
          // An event that is not the ship's, and one that is not its last.
          { ...asPlanned, event: "splashdown" },
          { ...asPlanned, event: "entry" },
          // A hand correction that the mission file does not show.
          {
            kind: "vehicle-not-as-planned",
            reportedBy: "hand-correction",
            vehicleId: "ship",
          },
        ],
      },
      trajectories,
    });
    expect(found.map(({ path, message }) => `${path}: ${message}`)).toEqual([
      'statusFile.outcomes[0].event: names "catch", which missionFile.events[18] marks "not-flown"; a vehicle did not reach a planned end that was not flown as planned',
      'statusFile.outcomes[1].event: names "splashdown", which is not an event of "ship" in the mission file',
      'statusFile.outcomes[2].event: names "entry", but the last event of "ship" in the trajectory file is "catch"',
      'statusFile.outcomes[3].reportedBy: is a hand correction, but the mission file marks no event of "ship" not flown as planned, as a correction marks the end it replaced',
    ]);

    // A trajectory that stops short of its planned end, such as one
    // published only to its separation.
    const [booster, ship] = trajectories.trajectories;
    const shortened = crossFileInconsistencies({
      mission: MISSION,
      status: STATUSES.ended,
      trajectories: {
        ...trajectories,
        events: trajectories.events.map((event) =>
          event.name === "catch"
            ? { ...event, missionClockSeconds: 81154 }
            : event,
        ),
        trajectories: [booster, ship].filter((one) => one !== undefined),
      },
    });
    expect(shortened.map(({ path, message }) => `${path}: ${message}`)).toEqual(
      [
        'statusFile.outcomes[1].event: names "catch", at 81154 s, but the trajectory of "ship" ends at 0 s',
      ],
    );
  });

  test("holds a reported time to the trajectory, and to the present", () => {
    // Flight 15 with its true ends: the booster's corrected trajectory at
    // T+397 s, the ship's at its catch, T+81 154 s, 21:20:10 UTC.
    const pointAt = (missionClockSeconds: number) => ({
      name: "end",
      frame: "earth-fixed" as const,
      points: [
        {
          missionClockSeconds,
          positionM: [0, 0, 0] as const,
          velocityMPerS: [0, 0, 0] as const,
          label: { kind: "Predicted" as const, approximate: false },
        },
      ],
    });
    const trueEnds: MissionTrajectories = {
      events: trajectories.events.map((event) =>
        event.name === "catch" && event.vehicleIds.includes("ship")
          ? { ...event, missionClockSeconds: 81154 }
          : event,
      ),
      trajectories: [
        { vehicleId: "booster", phases: [pointAt(397)] },
        { vehicleId: "ship", phases: [pointAt(81154)] },
      ],
    };
    const presentMs = Date.parse("2026-11-14T22:40:00Z");
    const shipAt = (utc: string) => ({
      ...STATUSES.ended.outcomes[1],
      reportedTime: {
        startMs: Date.parse(utc),
        precision: "minute" as const,
      },
    });
    const boosterAt = (utc: string) => ({
      kind: "vehicle-not-as-planned" as const,
      reportedBy: "hand-correction" as const,
      vehicleId: "booster",
      reportedTime: {
        startMs: Date.parse(utc),
        precision: "minute" as const,
      },
    });
    const check = (outcomes: MissionStatus["outcomes"]) =>
      crossFileInconsistencies({
        mission: MISSION,
        status: { ...STATUSES.ended, outcomes },
        trajectories: trueEnds,
        presentMs,
      }).map(({ path, message }) => `${path}: ${message}`);

    expect(check(STATUSES.ended.outcomes)).toEqual([]);
    expect(check([boosterAt("2026-11-13T22:54Z")])).toEqual([]);
    expect(
      check([shipAt("2026-11-13T22:48Z"), boosterAt("2026-11-13T22:50Z")]),
    ).toEqual([
      'statusFile.outcomes[0].reportedTime: ends at 2026-11-13T22:49:00.000Z, but the trajectory of "ship" runs on to 2026-11-14T21:20:10.000Z (81154 s): the vehicle is drawn flying after it is reported to have ended',
      'statusFile.outcomes[1].reportedTime: ends at 2026-11-13T22:51:00.000Z, but the trajectory of "booster" runs on to 2026-11-13T22:54:13.000Z (397 s): the vehicle is drawn flying after it is reported to have ended',
    ]);
    // A minute that ends before the planned 21:20:10.
    expect(check([shipAt("2026-11-14T21:19Z")])).toEqual([
      'statusFile.outcomes[0].reportedTime: ends at 2026-11-14T21:20:00.000Z, but the trajectory of "ship" runs on to 2026-11-14T21:20:10.000Z (81154 s): the vehicle is drawn flying after it is reported to have ended',
    ]);
    // A report from the future, found only given the present.
    expect(check([shipAt("2090-01-01T00:00Z")])).toEqual([
      "statusFile.outcomes[0].reportedTime: starts at 2090-01-01T00:00:00.000Z, after the present, 2026-11-14T22:40:00.000Z; a report cannot come from the future",
    ]);
  });

  test("holds an upgraded vehicle to a trajectory in the file", () => {
    const upgrading = (vehicleId: string) => ({
      ...STATUSES.active,
      trajectoryFile: {
        ...STATUSES.active.trajectoryFile,
        upgraded: [{ vehicleId, revision: 2 }],
      },
    });
    // A vehicle whose trajectory was removed leaves `upgraded`.
    expect(
      crossFileInconsistencies({
        mission: MISSION,
        status: upgrading("ship"),
        trajectories: {
          ...trajectories,
          trajectories: trajectories.trajectories.filter(
            ({ vehicleId }) => vehicleId !== "ship",
          ),
        },
      }),
    ).toEqual([
      {
        path: "statusFile.trajectoryFile.upgraded[0].vehicleId",
        message:
          'names "ship", which the trajectory file has no trajectory for',
      },
    ]);
    // A payload batch has no trajectory to upgrade.
    expect(
      crossFileInconsistencies({
        mission: MISSION,
        status: upgrading("payload-batch"),
        trajectories,
      }),
    ).toEqual([
      {
        path: "statusFile.trajectoryFile.upgraded[0].vehicleId",
        message:
          'names "payload-batch", which the trajectory file has no trajectory for',
      },
    ]);
  });

  test("notices an address given to another revision", () => {
    // A revision that upgrades nothing, as one that changes only events
    // does, is a new file at a new address like any other.
    const eventsOnly = {
      ...STATUSES.active,
      trajectoryFile: {
        ...STATUSES.active.trajectoryFile,
        path: trajectoryFilePath(3),
        revision: 3,
      },
    };
    expect(
      crossFileInconsistencies({
        mission: MISSION,
        status: eventsOnly,
        previousStatus: STATUSES.active,
      }),
    ).toEqual([]);
    expect(
      crossFileInconsistencies({
        mission: MISSION,
        status: {
          ...eventsOnly,
          trajectoryFile: {
            ...eventsOnly.trajectoryFile,
            path: trajectoryFilePath(2),
          },
        },
        previousStatus: STATUSES.active,
      }),
    ).toEqual([
      {
        path: "statusFile.trajectoryFile.path",
        message:
          "was revision 2 and is now revision 3; an address is never used for other content",
      },
    ]);

    const moved = {
      ...STATUSES.active,
      trajectoryFile: {
        ...STATUSES.active.trajectoryFile,
        path: trajectoryFilePath(9),
      },
    };
    expect(
      crossFileInconsistencies({
        mission: MISSION,
        status: moved,
        previousStatus: STATUSES.active,
      }),
    ).toEqual([
      {
        path: "statusFile.trajectoryFile.path",
        message: `was "${trajectoryFilePath(2)}" for revision 2 and is now "${trajectoryFilePath(9)}"`,
      },
    ]);
  });
});
