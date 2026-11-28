import {
  serializeMissionFile,
  serializeStatusFile,
  serializeTrajectoryFile,
} from "@open-launch-tracker/flight-model";
import type { MissionStatus } from "@open-launch-tracker/flight-model";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  heldFilesNotice,
  loadMission,
  refreshMission,
} from "#lib/mission-page/load-mission.js";
import type { KeptBecause, Problem } from "#lib/mission-page/load-mission.js";
import {
  latestServerPresentMs,
  serverClockAfter,
} from "#lib/mission-page/server-time.js";
import {
  areaOf,
  MISSION_ID,
  MISSION_PATH,
  NOT_FOUND,
  published,
  STATUS_PATH,
  testFiles,
  trajectoryPath,
  UNREACHABLE,
} from "#lib/mission-page/test-files.js";
import type { Answer } from "#lib/mission-page/test-files.js";

// A refused file's reason goes to the console; these tests refuse many.
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A file's text with one top-level key changed. */
function withKey(text: string, key: string, value: unknown): string {
  return JSON.stringify({ ...(JSON.parse(text) as object), [key]: value });
}

test("loads a mission in three requests, each file found through the one before", async () => {
  const files = testFiles();
  const area = areaOf(published(files));
  const outcome = await loadMission(area, MISSION_ID);
  expect(area.requests).toEqual([MISSION_PATH, STATUS_PATH, trajectoryPath(1)]);
  expect(outcome).toEqual({ outcome: "loaded", files });

  // Before the mission's first trajectory file, two.
  const status = Object.fromEntries(
    Object.entries(files.status).filter(([key]) => key !== "trajectoryFile"),
  ) as MissionStatus;
  const early = areaOf(published({ ...files, status }));
  expect(await loadMission(early, MISSION_ID)).toMatchObject({
    outcome: "loaded",
    files: { trajectories: undefined },
  });
  expect(early.requests).toEqual([MISSION_PATH, STATUS_PATH]);
});

test("says what stopped a load, and stops asking there", async () => {
  const files = testFiles();
  const good = published(files);
  const text = (path: string) => {
    const answer = good.get(path);
    if (typeof answer !== "string") throw new Error(`no file at ${path}`);
    return answer;
  };
  const cases: [string, [string, Answer][], Problem, number][] = [
    ["no such mission", [[MISSION_PATH, NOT_FOUND]], { kind: "not-found" }, 1],
    [
      "the published area gives no answer",
      [[MISSION_PATH, UNREACHABLE]],
      { kind: "unreachable" },
      1,
    ],
    [
      "a mission file that is not one",
      [[MISSION_PATH, "<!doctype html><title>Not found</title>"]],
      { kind: "malformed", file: "mission" },
      1,
    ],
    [
      "a status file that breaks its rules",
      [[STATUS_PATH, withKey(text(STATUS_PATH), "lifecycleState", "Flying")]],
      { kind: "malformed", file: "status" },
      2,
    ],
    [
      "a trajectory file cut short",
      [[trajectoryPath(1), text(trajectoryPath(1)).slice(0, 200)]],
      { kind: "malformed", file: "trajectory" },
      3,
    ],
    [
      "a file of a later version",
      [[STATUS_PATH, withKey(text(STATUS_PATH), "version", 2)]],
      { kind: "newer-version" },
      2,
    ],
    [
      "a version that is no later one is only malformed",
      [[STATUS_PATH, withKey(text(STATUS_PATH), "version", 0)]],
      { kind: "malformed", file: "status" },
      2,
    ],
    [
      "the file at this mission's address describes another",
      [[MISSION_PATH, withKey(text(MISSION_PATH), "missionId", "another")]],
      { kind: "inconsistent" },
      1,
    ],
    [
      "the mission file names a status file that is not there",
      [[STATUS_PATH, NOT_FOUND]],
      { kind: "inconsistent" },
      2,
    ],
    [
      "the status file reports the loss of a vehicle the mission file does not list",
      [
        [
          STATUS_PATH,
          serializeStatusFile({
            ...files.status,
            outcomes: [
              {
                kind: "vehicle-lost",
                reportedBy: "launch-library-2",
                vehicleId: "capsule",
                missionClockSeconds: 50,
              },
            ],
          }),
        ],
      ],
      { kind: "inconsistent" },
      3,
    ],
    [
      "the trajectory file the status file names is not there",
      [[trajectoryPath(1), NOT_FOUND]],
      { kind: "trajectories-not-found" },
      3,
    ],
    [
      "the mission file names another mission's status file",
      [
        [
          MISSION_PATH,
          withKey(
            text(MISSION_PATH),
            "statusFile",
            "missions/another-mission/status.json",
          ),
        ],
        ["missions/another-mission/status.json", text(STATUS_PATH)],
      ],
      { kind: "inconsistent" },
      1,
    ],
    [
      "the status file names a trajectory file outside the mission's folder",
      [
        [
          STATUS_PATH,
          serializeStatusFile({
            ...files.status,
            trajectoryFile: {
              path: "missions/another-mission/trajectories-1.json",
              revision: 1,
              upgraded: [],
            },
          }),
        ],
        [
          "missions/another-mission/trajectories-1.json",
          text(trajectoryPath(1)),
        ],
      ],
      { kind: "inconsistent" },
      2,
    ],
  ];
  for (const [what, changes, problem, requests] of cases) {
    const area = areaOf(new Map([...good, ...changes]));
    const outcome = await loadMission(area, MISSION_ID);
    expect(outcome, what).toEqual({ outcome: "failed", problem });
    expect(area.requests.length, what).toBe(requests);
  }
});

test("a mission file a revision behind its status file is kept, and read again at the next poll", async () => {
  const files = testFiles();
  // A cache still serves revision 1 after the status file names 2.
  const status = { ...files.status, missionFileRevision: 2 };
  const stale = areaOf(published({ ...files, status }));
  const loaded = await loadMission(stale, MISSION_ID);
  expect(loaded).toEqual({ outcome: "loaded", files: { ...files, status } });
  if (loaded.outcome !== "loaded") throw new Error("not loaded");

  // Still behind: asked for again, and nothing changes.
  const still = areaOf(published({ ...files, status }));
  expect(await refreshMission(still, loaded.files)).toEqual({
    outcome: "unchanged",
  });
  expect(still.requests).toEqual([STATUS_PATH, MISSION_PATH]);

  // Revision 2 arrives.
  const mission = {
    ...files.mission,
    revision: 2,
    name: "Test Flight 1, renamed",
  };
  const fresh = areaOf(published({ ...files, mission, status }));
  expect(await refreshMission(fresh, loaded.files)).toEqual({
    outcome: "changed",
    files: { mission, status, trajectories: files.trajectories },
  });
});

test("a poll asks for the status file alone, and changes nothing when it finds nothing changed", async () => {
  const files = testFiles();
  const area = areaOf(published(files));
  expect(await refreshMission(area, files)).toEqual({ outcome: "unchanged" });
  expect(area.requests).toEqual([STATUS_PATH]);
});

test("a poll reads only what the status file says has changed, and holds the new files together", async () => {
  const files = testFiles();
  // The booster's trajectory is upgraded: a new file at a new address.
  const upgraded = {
    ...files.status,
    trajectoryFile: {
      path: trajectoryPath(2),
      revision: 2,
      upgraded: [{ vehicleId: "booster", revision: 2 }],
    },
  };
  const answers = published({ ...files, status: upgraded });
  const area = areaOf(answers);
  const outcome = await refreshMission(area, files);
  expect(area.requests).toEqual([STATUS_PATH, trajectoryPath(2)]);
  expect(outcome).toEqual({
    outcome: "changed",
    files: { ...files, status: upgraded },
  });
  if (outcome.outcome !== "changed") throw new Error("not changed");
  // The mission file was not read again, so it is the same object.
  expect(outcome.files.mission).toBe(files.mission);

  // The new trajectory file is not there yet: the status file is taken as
  // out of date, and everything held is kept.
  const early = areaOf(new Map([...answers, [trajectoryPath(2), NOT_FOUND]]));
  expect(await refreshMission(early, files)).toEqual({
    outcome: "kept",
    why: "no-good-answer",
  });

  // A changed T-zero alone asks for nothing else.
  const moved = {
    ...files.status,
    tZeroMs: (files.status.tZeroMs ?? 0) + 1000,
  };
  const later = areaOf(published({ ...files, status: moved }));
  expect(await refreshMission(later, files)).toMatchObject({
    outcome: "changed",
    files: { status: moved },
  });
  expect(later.requests).toEqual([STATUS_PATH]);
});

test("a poll reads a new trajectory file at a new revision that upgrades nothing", async () => {
  // Only an event's time changed: a new revision, at a new address, with
  // no trajectory upgraded. The page follows the revision, not `upgraded`.
  const files = testFiles();
  const trajectories = {
    ...files.trajectories,
    events: files.trajectories.events.map((event) =>
      event.name === "deployment-end"
        ? { ...event, missionClockSeconds: event.missionClockSeconds + 10 }
        : event,
    ),
  };
  const status = {
    ...files.status,
    trajectoryFile: { path: trajectoryPath(2), revision: 2, upgraded: [] },
  };
  const area = areaOf(published({ ...files, status, trajectories }));
  const outcome = await refreshMission(area, files);
  expect(area.requests).toEqual([STATUS_PATH, trajectoryPath(2)]);
  expect(outcome).toEqual({
    outcome: "changed",
    files: { ...files, status, trajectories },
  });
});

test("a poll that cannot read a whole new set keeps the last good files, and says what to tell the viewer", async () => {
  const files = testFiles();
  const good = published(files);
  const statusText = serializeStatusFile(files.status);
  const reused = serializeStatusFile({
    ...files.status,
    // The same address given to another revision.
    trajectoryFile: {
      path: trajectoryPath(1),
      revision: 2,
      upgraded: [{ vehicleId: "ship", revision: 2 }],
    },
  });
  const cases: [string, [string, Answer][], KeptBecause][] = [
    ["no answer", [[STATUS_PATH, UNREACHABLE]], "no-good-answer"],
    ["a broken status file", [[STATUS_PATH, "{"]], "no-good-answer"],
    ["the status file is gone", [[STATUS_PATH, NOT_FOUND]], "status-gone"],
    [
      "a later version",
      [[STATUS_PATH, withKey(statusText, "version", 2)]],
      "newer-version",
    ],
    [
      "a later version of the mission file",
      [
        [STATUS_PATH, withKey(statusText, "missionFileRevision", 2)],
        [
          MISSION_PATH,
          withKey(serializeMissionFile(files.mission), "version", 3),
        ],
      ],
      "newer-version",
    ],
    [
      "files that do not agree",
      [
        [STATUS_PATH, reused],
        [trajectoryPath(1), serializeTrajectoryFile(files.trajectories)],
      ],
      "no-good-answer",
    ],
  ];
  for (const [what, changes, why] of cases) {
    const area = areaOf(new Map([...good, ...changes]));
    expect(await refreshMission(area, files), what).toEqual({
      outcome: "kept",
      why,
    });
  }
});

test("never goes backwards: a status file naming an earlier revision than the one held changes nothing", async () => {
  const files = testFiles();
  // Held: the mission file's second revision and the second trajectory file.
  const held = {
    mission: { ...files.mission, revision: 2 },
    status: {
      ...files.status,
      missionFileRevision: 2,
      trajectoryFile: {
        path: trajectoryPath(2),
        revision: 2,
        upgraded: [{ vehicleId: "booster", revision: 2 }],
      },
    },
    trajectories: files.trajectories,
  };
  // A cache's older status files: naming the first trajectory file, the
  // first mission file, or no trajectory file at all.
  const { trajectoryFile: named, ...namingNone } = held.status;
  const older: MissionStatus[] = [
    {
      ...held.status,
      trajectoryFile: {
        ...named,
        path: trajectoryPath(1),
        revision: 1,
        upgraded: [],
      },
    },
    { ...held.status, missionFileRevision: 1 },
    namingNone,
  ];
  for (const status of older) {
    const area = areaOf(published({ ...files, status }));
    expect(await refreshMission(area, held)).toEqual({
      outcome: "kept",
      why: "no-good-answer",
    });
    expect(area.requests).toEqual([STATUS_PATH]);
  }
});

test("an outcome reported at a time later than the server's present is files that do not agree", async () => {
  const files = testFiles();
  const tZeroMs = files.status.tZeroMs ?? 0;
  // The booster, whose catch the mission file records as not flown, is
  // reported not as planned in the minute that starts four minutes after
  // T-zero, after its trajectory ends.
  const reportedAtMs = tZeroMs + 240_000;
  const reported: MissionStatus = {
    ...files.status,
    outcomes: [
      {
        kind: "vehicle-not-as-planned",
        reportedBy: "hand-correction",
        vehicleId: "booster",
        reportedTime: { startMs: reportedAtMs, precision: "minute" },
      },
    ],
  };
  const area = () => areaOf(published({ ...files, status: reported }));
  const load = (presentMs: number | undefined) =>
    loadMission(area(), MISSION_ID, () => presentMs);

  // A report from the future is never shown: the load fails as any
  // disagreement between the files does.
  expect(await load(reportedAtMs - 1)).toEqual({
    outcome: "failed",
    problem: { kind: "inconsistent" },
  });
  expect(await load(reportedAtMs)).toMatchObject({ outcome: "loaded" });
  // Where no answer has told the server's time, no clock judges a report.
  expect(await load(undefined)).toMatchObject({ outcome: "loaded" });
  expect(await loadMission(area(), MISSION_ID)).toMatchObject({
    outcome: "loaded",
  });

  // A page that holds good files keeps them, and takes the report once the
  // present has reached it.
  expect(await refreshMission(area(), files, () => reportedAtMs - 1)).toEqual({
    outcome: "kept",
    why: "no-good-answer",
  });
  expect(await refreshMission(area(), files, () => reportedAtMs)).toMatchObject(
    { outcome: "changed", files: { status: reported } },
  );
});

test("only the server's time judges a report, by the latest the responses allow", async () => {
  const files = testFiles();
  const tZeroMs = files.status.tZeroMs ?? 0;
  // This computer's clock is ten minutes behind the server's.
  const serverAheadMs = 600_000;
  const nowMs = tZeroMs + 240_000 - serverAheadMs;
  const serverNowMs = nowMs + serverAheadMs;
  const reportedAt = (startMs: number): MissionStatus => ({
    ...files.status,
    outcomes: [
      {
        kind: "vehicle-not-as-planned",
        reportedBy: "hand-correction",
        vehicleId: "booster",
        reportedTime: { startMs, precision: "second" },
      },
    ],
  });
  // One response, read at once, saying the server's time with this Age.
  const answered = (ageSeconds: number) =>
    serverClockAfter(undefined, {
      dateMs: serverNowMs,
      ageSeconds,
      askedAtMs: nowMs,
      answeredAtMs: nowMs,
    });
  const load = (status: MissionStatus, ageSeconds: number | undefined) =>
    loadMission(areaOf(published({ ...files, status })), MISSION_ID, () =>
      latestServerPresentMs(
        ageSeconds === undefined ? undefined : answered(ageSeconds),
        nowMs,
      ),
    );

  // With no Age, the server's time is Date and up to a second it drops; a
  // report up to a second past that is still taken, for the clocks of the
  // machine that wrote it and the one that answered. One later is not.
  expect(await load(reportedAt(serverNowMs + 2000), 0)).toMatchObject({
    outcome: "loaded",
  });
  expect(await load(reportedAt(serverNowMs + 3000), 0)).toEqual({
    outcome: "failed",
    problem: { kind: "inconsistent" },
  });
  // With Age 4 the answer may be of a copy kept with the origin's Date, so
  // the server's time may be 4 seconds past Date: a report from then is
  // true, and taken, though the page shows Date until it knows which.
  expect(await load(reportedAt(serverNowMs + 4000), 4)).toMatchObject({
    outcome: "loaded",
  });
  // Before any response has said the server's time, nothing is judged,
  // though by this computer's wrong clock the report is ten minutes ahead.
  expect(latestServerPresentMs(undefined, nowMs)).toBeUndefined();
  expect(await load(reportedAt(serverNowMs), undefined)).toMatchObject({
    outcome: "loaded",
  });
});

test("what the page tells the viewer about the files it holds", () => {
  const files = testFiles();
  const behind = {
    ...files,
    status: { ...files.status, missionFileRevision: 2 },
  };
  const kept = (why: KeptBecause, inARow: number) => ({ why, inARow });
  // After a good read: nothing, unless the mission file is behind.
  expect(heldFilesNotice(files, undefined, "may-be-out-of-date")).toBe(
    undefined,
  );
  expect(heldFilesNotice(behind, undefined, undefined)).toBe(
    "mission-file-behind",
  );
  // One missed read is not told; a second is.
  expect(heldFilesNotice(files, kept("no-good-answer", 1), undefined)).toBe(
    undefined,
  );
  expect(heldFilesNotice(behind, kept("no-good-answer", 1), undefined)).toBe(
    "mission-file-behind",
  );
  expect(heldFilesNotice(files, kept("no-good-answer", 2), undefined)).toBe(
    "may-be-out-of-date",
  );
  // A newer version, or a status file gone, at once.
  expect(heldFilesNotice(files, kept("newer-version", 1), undefined)).toBe(
    "reload",
  );
  expect(heldFilesNotice(files, kept("status-gone", 1), undefined)).toBe(
    "status-gone",
  );
});
