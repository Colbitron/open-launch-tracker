import type { MissionStatus } from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import {
  countsDown,
  mustShowAtOnce,
  NO_UPDATE,
  updateNoticeAfter,
} from "#lib/mission-page/mission-update.js";
import type {
  ShownAtOnceBecause,
  UpdateAct,
  UpdateEvent,
  UpdateNotice,
  Viewing,
} from "#lib/mission-page/mission-update.js";
import { testFiles } from "#lib/mission-page/test-files.js";

const LOST = { kind: "lost", vehicleIds: ["ship"] } as const;
const REPORT = { kind: "report", vehicleIds: ["ship"] } as const;

/** A status file read: an update named (`newer`), one held, or neither. */
const read = (
  newer: boolean,
  held = false,
  forced?: ShownAtOnceBecause,
): UpdateEvent => ({ kind: "read", newer, held, forced });

const DOWNLOADING: UpdateNotice = {
  state: "downloading",
  asked: false,
  forced: undefined,
};
const READY: UpdateNotice = { state: "ready" };
const WAITING: UpdateNotice = { state: "waiting" };
const FAILED: UpdateNotice = {
  state: "failed",
  asked: false,
  forced: undefined,
};
const SHOWN: UpdateNotice = { state: "shown", forced: undefined };

/** Runs events from a notice, giving the notice and each act. */
function run(from: UpdateNotice, events: readonly UpdateEvent[]) {
  const acts: UpdateAct[] = [];
  let notice = from;
  for (const event of events) {
    const next = updateNoticeAfter(notice, event);
    notice = next.notice;
    acts.push(next.act);
  }
  return { notice, acts };
}

const SEEN = { seen: true, hovered: false, focused: false };

test.each<{
  name: string;
  from: UpdateNotice;
  events: UpdateEvent[];
  notice: UpdateNotice;
  acts: UpdateAct[];
  viewing?: Viewing;
  counts?: boolean;
}>([
  {
    name: "status-only reads raise nothing",
    from: NO_UPDATE,
    events: [read(false), read(false)],
    notice: NO_UPDATE,
    acts: [undefined, undefined],
  },
  {
    name: "an update is downloaded at once, then waits ready",
    from: NO_UPDATE,
    events: [read(true), { kind: "downloaded" }],
    notice: READY,
    acts: ["download", undefined],
  },
  {
    name: "live counts",
    from: READY,
    events: [],
    notice: READY,
    acts: [],
    viewing: "live",
    counts: true,
  },
  {
    name: "replay waits",
    from: READY,
    events: [],
    notice: READY,
    acts: [],
    viewing: "replay",
    counts: false,
  },
  {
    name: "the countdown's end shows the update",
    from: READY,
    events: [{ kind: "countdown-over" }, { kind: "gone" }],
    notice: NO_UPDATE,
    acts: ["apply", undefined],
  },
  {
    name: "Not now while downloading gives the download up",
    from: DOWNLOADING,
    events: [{ kind: "not-now" }],
    notice: WAITING,
    acts: ["abort"],
  },
  {
    name: "Not now survives a later update",
    from: READY,
    events: [{ kind: "not-now" }, read(true, true), read(false, true)],
    notice: WAITING,
    acts: [undefined, undefined, undefined],
  },
  {
    name: "Show it now while waiting downloads the newest and shows it",
    from: WAITING,
    events: [
      { kind: "show-now", newer: true, held: false },
      { kind: "downloaded" },
    ],
    notice: SHOWN,
    acts: ["download", "apply"],
  },
  {
    name: "a failed download is tried again and then waits ready",
    from: DOWNLOADING,
    events: [{ kind: "download-failed" }, read(true), { kind: "downloaded" }],
    notice: READY,
    acts: [undefined, "download", undefined],
  },
  {
    name: "an update downloaded while an earlier one is shown is offered",
    from: READY,
    events: [
      read(true, true),
      { kind: "countdown-over" },
      { kind: "downloaded" },
    ],
    notice: READY,
    acts: ["download", "apply", undefined],
  },
  ...[LOST, REPORT].flatMap((forced) =>
    [NO_UPDATE, DOWNLOADING, READY, WAITING, FAILED, SHOWN].map((from) => ({
      name: `a ${forced.kind} forces from ${from.state}`,
      from,
      events: [read(true, false, forced), { kind: "downloaded" } as const],
      notice: { state: "shown", forced } as const,
      acts: ["download", "apply"] satisfies UpdateAct[],
    })),
  ),
  {
    name: "a report shows held files at once",
    from: READY,
    events: [read(false, true, REPORT)],
    notice: { state: "shown", forced: REPORT },
    acts: ["apply"],
  },
])("$name", ({ from, events, notice, acts, viewing, counts }) => {
  const after = run(from, events);
  expect(after.notice).toEqual(notice);
  expect(after.acts).toEqual(acts);
  if (counts !== undefined) {
    expect(countsDown(after.notice, { viewing, ...SEEN })).toBe(counts);
  }
});

test("a newly reported loss or end not as planned forces, from the status file or the mission file; an unchanged status does not", () => {
  const files = testFiles();
  const withOutcome = (
    kind: "vehicle-lost" | "vehicle-not-as-planned",
  ): MissionStatus => ({
    ...files.status,
    outcomes: [
      kind === "vehicle-lost"
        ? {
            kind,
            vehicleId: "ship",
            reportedBy: "launch-library-2",
            missionClockSeconds: 100,
          }
        : { kind, vehicleId: "ship", reportedBy: "launch-library-2" },
    ],
  });
  const reportingMission = {
    ...files.mission,
    revision: 2,
    reportedNotSuccessful: [
      {
        vehicleId: "ship",
        reported: "landing-not-successful",
        reportedBy: "launch-library-2",
      },
    ],
  };
  const { mission, status } = files;
  expect(mustShowAtOnce(files, status, mission)).toBeUndefined();
  expect(mustShowAtOnce(files, withOutcome("vehicle-lost"), mission)).toEqual(
    LOST,
  );
  expect(
    mustShowAtOnce(files, withOutcome("vehicle-not-as-planned"), mission),
  ).toEqual(REPORT);
  expect(mustShowAtOnce(files, status, reportingMission)).toEqual(REPORT);
});
