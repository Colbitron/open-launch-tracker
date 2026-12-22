// Launch Library 2's report that a vehicle did not get to its planned end,
// as the published files show it: Starship Flight 15's record, with and
// without its hand facts, under each kind of report.

import { describe, expect, test, vi } from "vitest";
import { crossFileInconsistencies } from "../published-files/cross-file";
import { parseMissionFile } from "../published-files/mission-file/parse";
import { parseStatusFile } from "../published-files/status-file/parse";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { trajectorySpan } from "../trajectory/sample-trajectory";
import { MISSION_RECORD, PROFILE, readPlan } from "../testing/flight-15";
import { readMissionDisplay } from "./mission-display";
import { FIRST_REVISIONS, publishMission } from "./publish-mission";
import type { LaunchLibrary2LaunchReport } from "./reported-not-successful";

// Each build of Flight 15 takes seconds under load.
vi.setConfig({ testTimeout: 60_000 });

/** Flight 15's record without its hand facts, as a mission flying today has. */
const UNFLOWN: Record<string, unknown> = {
  ...(MISSION_RECORD as Record<string, unknown>),
};
delete UNFLOWN.flown;

const DURING_FLIGHT_MS = Date.parse("2026-11-14T05:30:00Z");
/** Two days after the ship's planned catch: the mission is Ended. */
const AFTER_ENDED_MS = Date.parse("2026-11-16T22:00:00Z");

type Landing = boolean | null | "none";

/** A launch as the Convex job stores it: its status and its two stages. */
function launch(
  statusId: number,
  booster: Landing,
  ship: Landing,
): LaunchLibrary2LaunchReport {
  const landing = (success: Landing) =>
    success === "none" ? null : { attempted: true, succeeded: success };
  return {
    status: { id: statusId },
    stages: [
      { stageKind: "launcherStage", landing: landing(booster) },
      { stageKind: "spacecraftStage", landing: landing(ship) },
    ],
  };
}

function build(
  record: unknown,
  publishedAtMs: number,
  report?: LaunchLibrary2LaunchReport,
) {
  const plan = readPlan(record);
  const published = publishMission(
    {
      missionId: "starship-flight-15",
      plan,
      display: readMissionDisplay(record, plan),
      profile: PROFILE,
      ...(report === undefined ? {} : { launchLibrary2Launch: report }),
    },
    { publishedAtMs, revisions: FIRST_REVISIONS },
  );
  const [trajectoryFile, missionFile, statusFile] = published.files;
  const trajectories = parseTrajectoryFile(trajectoryFile.text);
  const mission = parseMissionFile(missionFile.text);
  // The files still agree with each other, as a page checks them.
  expect(
    crossFileInconsistencies({
      mission,
      status: parseStatusFile(statusFile.text),
      trajectories,
    }),
  ).toEqual([]);
  const endOf = (vehicleId: string) => {
    const trajectory = trajectories.trajectories.find(
      (one) => one.vehicleId === vehicleId,
    );
    return trajectory === undefined
      ? undefined
      : {
          endsAt: trajectorySpan(trajectory).endMissionClockSeconds,
          atRest: trajectory.end?.kind,
        };
  };
  return {
    published,
    booster: endOf("booster"),
    ship: endOf("ship"),
    reported: mission.reportedNotSuccessful,
  };
}

const plain = build(UNFLOWN, DURING_FLIGHT_MS);
const staging = (vehicleId: "booster" | "ship") =>
  readPlan(UNFLOWN).events.find(
    ({ name, vehicleIds }) =>
      name === "hot-staging" && vehicleIds.includes(vehicleId),
  )?.missionClockSeconds;

describe("a vehicle Launch Library 2 reports did not get to its planned end", () => {
  test.each([
    // [case, record, instant, report, booster stopped, ship stopped, reports]
    ["no report", UNFLOWN, DURING_FLIGHT_MS, launch(9, true, null), [], []],
    [
      "both landings successful",
      UNFLOWN,
      DURING_FLIGHT_MS,
      launch(3, true, true),
      [],
      [],
    ],
    [
      "no landing records",
      UNFLOWN,
      DURING_FLIGHT_MS,
      launch(9, "none", "none"),
      [],
      [],
    ],
    [
      "ship's landing not successful",
      UNFLOWN,
      DURING_FLIGHT_MS,
      launch(9, true, false),
      ["ship"],
      [
        {
          vehicleId: "ship",
          reported: "landing-not-successful",
          reportedBy: "launch-library-2",
        },
      ],
    ],
    [
      "booster's landing not successful",
      UNFLOWN,
      DURING_FLIGHT_MS,
      launch(9, false, null),
      ["booster"],
      [
        {
          vehicleId: "booster",
          reported: "landing-not-successful",
          reportedBy: "launch-library-2",
        },
      ],
    ],
    [
      "launch failure, booster caught",
      UNFLOWN,
      DURING_FLIGHT_MS,
      launch(4, true, null),
      ["ship"],
      [
        {
          vehicleId: "ship",
          reported: "launch-failure",
          reportedBy: "launch-library-2",
        },
      ],
    ],
    [
      "report after the mission is Ended",
      UNFLOWN,
      AFTER_ENDED_MS,
      launch(7, true, false),
      ["ship"],
      [
        {
          vehicleId: "ship",
          reported: "landing-not-successful",
          reportedBy: "launch-library-2",
        },
      ],
    ],
    [
      "hand facts in the record win",
      MISSION_RECORD,
      AFTER_ENDED_MS,
      launch(4, false, false),
      [],
      [],
    ],
  ] as const)("%s", (_case, record, atMs, report, stopped, reported) => {
    const built = build(record, atMs, report);
    const reference = record === UNFLOWN ? plain : build(record, atMs);
    for (const vehicleId of ["booster", "ship"] as const) {
      if ((stopped as readonly string[]).includes(vehicleId)) {
        // Drawn to staging, not at rest: an older page shows no position after it.
        expect(built[vehicleId]).toEqual({
          endsAt: staging(vehicleId),
          atRest: undefined,
        });
      } else {
        expect(built[vehicleId]).toEqual(reference[vehicleId]);
      }
    }
    expect(built.reported ?? []).toEqual(reported);
    if (stopped.length === 0) {
      expect(built.published.files[0].text).toBe(
        reference.published.files[0].text,
      );
    }
  });

  test("a later correction to success restores the course", () => {
    const corrected = build(UNFLOWN, DURING_FLIGHT_MS, launch(9, true, true));
    expect(
      build(UNFLOWN, DURING_FLIGHT_MS, launch(9, true, false)).ship,
    ).not.toEqual(plain.ship);
    expect(corrected.published.files.map(({ text }) => text)).toEqual(
      plain.published.files.map(({ text }) => text),
    );
  });
});
