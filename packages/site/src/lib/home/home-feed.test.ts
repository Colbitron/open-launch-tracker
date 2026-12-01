// The home page's feed (home-feed.ts), with fake timers: the list's and the
// chart's reads, which it makes, and the lead's, which the mission page's
// own loader makes for it (mission-loader.svelte.ts), from files a fake
// fetch serves. Invented missions and status files, never the published
// ones; the mission files are the mission page's test mission's.
import {
  serializeMissionFile,
  serializeStatusFile,
  serializeTrajectoryFile,
} from "@open-launch-tracker/flight-model";
import type {
  MissionListEntry,
  MissionStatus,
} from "@open-launch-tracker/flight-model";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createHomeFeed } from "#lib/home/home-feed.js";
import type { HomeFeed, HomeReaders } from "#lib/home/home-feed.js";
import { leadDisplay } from "#lib/home/lead-display.js";
import flyingAndReplays from "#lib/home/FlyingAndReplays.svelte?raw";
import en from "#lib/messages/en.json";
import homePage from "../../routes/+page.svelte?raw";
import { readAltitudeLines } from "#lib/home/read-home.js";
import type { AltitudeLine } from "#lib/home/read-home.js";
import { liveStateStatus } from "#lib/mission-page/live-state-files.js";
import { createMissionLoader } from "#lib/mission-page/mission-loader.svelte.js";
import type { MissionLoader } from "#lib/mission-page/mission-loader.svelte.js";
import { missionFromFiles } from "#lib/mission-page/mission-from-files.js";
import type { MissionFiles } from "#lib/mission-page/mission-from-files.js";
import { missionNotes } from "#lib/mission-page/mission-notes.js";
import type { MissionPageState } from "#lib/mission-page/mission-loader.svelte.js";
import { testFiles } from "#lib/mission-page/test-files.js";
import { createReplayClock, viewing } from "#lib/replay/clock.js";

const START = Date.parse("2026-12-01T12:00:00Z");
const MINUTE = 60_000;
const ROOT = new URL("https://example.org/published/v1/");

/** The mission page's test mission, as the mission `missionId`. */
function missionOf(missionId: string) {
  return {
    ...testFiles().mission,
    missionId,
    statusFile: `missions/${missionId}/status.json`,
  };
}
const missionFileOf = (missionId: string) =>
  serializeMissionFile(missionOf(missionId));

const upcoming = (
  missionId: string,
  tZeroMs: number | undefined,
): MissionListEntry => ({
  missionId,
  name: missionId,
  lifecycleState: "Upcoming",
  ...(tZeroMs === undefined
    ? {}
    : { tZeroMs, liveWindowEndMissionClockSeconds: 600 }),
  missionFile: `missions/${missionId}/mission.json`,
});

/** A status file's mission, an Upcoming one. */
const upcomingStatus = (
  rest: Pick<MissionStatus, "outcomes"> &
    Partial<Pick<MissionStatus, "tZeroMs" | "tZeroPrecision" | "timingSource">>,
): MissionStatus => ({
  lifecycleState: "Upcoming",
  missionFileRevision: 1,
  sourcesLastAnsweredMs: {},
  ...rest,
});
const countingTo = (
  tZeroMs: number,
  precision: "second" | "minute" = "second",
) =>
  upcomingStatus({
    tZeroMs,
    tZeroPrecision: precision,
    timingSource:
      precision === "second" ? "spacex-countdown" : "launch-library-2",
    outcomes: [],
  });
const scrubOf = (canceledTZeroMs: number) => ({
  kind: "scrub" as const,
  reportedBy: "launch-library-2" as const,
  canceledTZeroMs,
});
const notUnderstood = {
  kind: "uninterpreted" as const,
  reportedKind: "partial-failure",
  reportedBy: "launch-library-2" as const,
};

const T45 = START + 45 * MINUTE;
const T25 = START + 25 * MINUTE;
const YESTERDAY = START - 24 * 60 * MINUTE;
// Launch Library 2's T-zero, to the minute, keeping its seconds.
const T_MINUTE = START + 30 * MINUTE + 25_000;

// The test mission's trajectory file, at the flight's own address: its
// events end the live window 250 s after T-zero, where the mission file's
// alone end it at T-zero.
const FLIGHT_TRAJECTORIES = "missions/flight/trajectories-1.json";
const flown = testFiles();
const withTrajectories = (status: MissionStatus): MissionStatus => ({
  ...status,
  trajectoryFile: { path: FLIGHT_TRAJECTORIES, revision: 1, upgraded: [] },
});
// Counting to T45, its trajectory file at the flight's own address.
const counted = {
  ...liveStateStatus("counting", withTrajectories(testFiles().status), START),
  tZeroMs: T45,
};

/** What an address answers: a file's text, a status code, or one that waits. */
type Served = string | 404 | 503 | Promise<Response>;

/**
 * Serves the published area: `files` by path, read at each request, any
 * other address 404; the Date header `serverAheadMs` ahead where given.
 * Returns the count of requests by path.
 */
function serve(
  files: () => ReadonlyMap<string, Served>,
  serverAheadMs?: number,
): Map<string, number> {
  const requests = new Map<string, number>();
  vi.stubGlobal("fetch", (address: URL | string) => {
    const path = String(address).slice(ROOT.href.length);
    requests.set(path, (requests.get(path) ?? 0) + 1);
    const file = files().get(path) ?? 404;
    if (file instanceof Promise) return file;
    const headers = new Headers();
    if (serverAheadMs !== undefined) {
      headers.set("date", new Date(Date.now() + serverAheadMs).toUTCString());
    }
    return Promise.resolve(
      typeof file === "string"
        ? new Response(file, { status: 200, headers })
        : new Response("", { status: file, headers }),
    );
  });
  return requests;
}

/** The flight's files: its mission file, a status file and its trajectories. */
const flightFiles = (status: MissionStatus): [string, Served][] => [
  ["missions/flight/mission.json", missionFileOf("flight")],
  ["missions/flight/status.json", serializeStatusFile(status)],
  [FLIGHT_TRAJECTORIES, serializeTrajectoryFile(flown.trajectories)],
];

/** Readers of the list, as the test sets it, counting its reads. */
function listReaders(missions: () => readonly MissionListEntry[]) {
  const calls = { list: 0 };
  const readers: HomeReaders = {
    readHomeList: () => {
      calls.list += 1;
      return Promise.resolve({ missions: [...missions()], reading: undefined });
    },
    readAltitudeLines: () => Promise.resolve(undefined),
  };
  return { readers, calls };
}

const start = (readers: HomeReaders) =>
  createHomeFeed({
    root: ROOT,
    readers,
    now: () => Date.now(),
    onChange: () => undefined,
  });

/** The tab hidden or shown, as the browser and the page tell it. */
function setHidden(feed: HomeFeed, hidden: boolean) {
  Object.assign(document, { visibilityState: hidden ? "hidden" : "visible" });
  document.dispatchEvent(new Event("visibilitychange"));
  feed.setVisible(!hidden);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  // The upper end of every draw, so that the loader's waits are exact.
  vi.spyOn(Math, "random").mockReturnValue(1);
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { visibilityState: "visible" }),
  );
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("navigator", { onLine: true });
  serve(() => new Map());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("reads the list every minute, the lead's files at the mission page's cadence, and nothing while hidden", async () => {
  const tZeroMs = START + 2 * 24 * 60 * MINUTE;
  const requests = serve(() => new Map(flightFiles(countingTo(tZeroMs))));
  const { readers, calls } = listReaders(() => [upcoming("flight", tZeroMs)]);
  const feed = start(readers);
  await vi.advanceTimersByTimeAsync(MINUTE + 1000);
  // Outside its live window: loaded at once, read again a minute later.
  expect(calls.list).toBe(2);
  expect(requests.get("missions/flight/status.json")).toBe(2);
  expect(requests.get("missions/flight/mission.json")).toBe(1);

  // Hidden: nothing is read, by the feed or by the lead's loader.
  setHidden(feed, true);
  const before = [...requests.values()].reduce((a, b) => a + b, 0);
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(calls.list).toBe(2);
  expect([...requests.values()].reduce((a, b) => a + b, 0)).toBe(before);

  // Shown again: the list and the lead's status file at once.
  setHidden(feed, false);
  await vi.advanceTimersByTimeAsync(10);
  expect(calls.list).toBe(3);
  expect(requests.get("missions/flight/status.json")).toBe(3);
  feed.stop();
});

test("the lead's files are read at the mission page's cadence: once a minute outside its window, every 5 seconds in it", async () => {
  const passed = START - 3 * 60 * MINUTE;
  const expired = serve(() => new Map(flightFiles(countingTo(passed))));
  const first = start(listReaders(() => [upcoming("flight", passed)]).readers);
  await vi.advanceTimersByTimeAsync(5 * MINUTE + 100);
  expect(expired.get("missions/flight/status.json")).toBe(6);
  first.stop();

  // A lead the list gives no T-zero, whose files give one within the hour:
  // in its live window by them, as on its mission page.
  const soon = START + 5 * MINUTE + 30 * MINUTE;
  const inWindow = serve(() => new Map(flightFiles(countingTo(soon))));
  const second = start(
    listReaders(() => [upcoming("flight", undefined)]).readers,
  );
  await vi.advanceTimersByTimeAsync(MINUTE + 100);
  expect(inWindow.get("missions/flight/status.json")).toBe(13);
  const view = second.view(Date.now());
  const lead = view.home?.lead;
  expect(lead?.kind).toBe("untimed");
  if (lead === undefined || lead.kind === "none") return;
  expect(leadDisplay(lead, view.lead)).toMatchObject({
    kind: "live",
    tZeroMs: soon,
  });
  second.stop();
});

test("a lead's files read while Upcoming are not shown once the list says Ended", async () => {
  const tZeroMs = START + 10 * MINUTE;
  let ended = false;
  serve(() => new Map(flightFiles(countingTo(tZeroMs))));
  const feed = start(
    listReaders(() => [
      ended
        ? { ...upcoming("flight", tZeroMs), lifecycleState: "Ended" }
        : upcoming("flight", tZeroMs),
    ]).readers,
  );
  await vi.advanceTimersByTimeAsync(100);
  expect(feed.view(Date.now()).lead?.state.phase).toBe("loaded");
  ended = true;
  await vi.advanceTimersByTimeAsync(MINUTE + 100);
  const view = feed.view(Date.now());
  expect(view.home?.lead.kind).toBe("ended");
  expect(view.lead).toBeUndefined();
  feed.stop();
});

/** A response that waits until the test lets it come. */
function waiting() {
  let answer: (response: Response) => void = () => undefined;
  const response = new Promise<Response>((resolve) => {
    answer = resolve;
  });
  return { response, answer };
}

test("a late answer for a lead the list has replaced changes nothing", async () => {
  const late = waiting();
  serve(
    () =>
      new Map<string, Served>([
        ["missions/b/mission.json", missionFileOf("b")],
        ["missions/b/status.json", late.response],
        ["missions/a/mission.json", missionFileOf("a")],
        [
          "missions/a/status.json",
          serializeStatusFile(countingTo(START + 12 * 60 * MINUTE)),
        ],
      ]),
  );
  let missions = [upcoming("b", START + 24 * 60 * MINUTE)];
  const feed = start(listReaders(() => missions).readers);
  await vi.advanceTimersByTimeAsync(100);
  missions = [
    upcoming("a", START + 12 * 60 * MINUTE),
    upcoming("b", START + 24 * 60 * MINUTE),
  ];
  await vi.advanceTimersByTimeAsync(MINUTE + 2000);
  const before = JSON.stringify(feed.view(Date.now()));
  expect(feed.view(Date.now()).lead?.missionId).toBe("a");
  // B's answer arrives late: the loader gave it up when it was opened on A.
  late.answer(
    new Response(serializeStatusFile(countingTo(START + 2 * 60 * MINUTE))),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(JSON.stringify(feed.view(Date.now()))).toBe(before);
  feed.stop();
});

test("a late answer for a lead the clock alone has replaced changes nothing", async () => {
  // Alpha is live at load, its listed window ending at 3 seconds; then
  // Beta, next, leads by time alone. Alpha's status file answers at 3.5 s.
  const late = waiting();
  serve(
    () =>
      new Map<string, Served>([
        ["missions/alpha/mission.json", missionFileOf("alpha")],
        ["missions/alpha/status.json", late.response],
        ["missions/beta/mission.json", missionFileOf("beta")],
        [
          "missions/beta/status.json",
          serializeStatusFile(countingTo(START + 2 * 24 * 60 * MINUTE)),
        ],
      ]),
  );
  const feed = start(
    listReaders(() => [
      upcoming("alpha", START - 597_000),
      upcoming("beta", START + 2 * 24 * 60 * MINUTE),
    ]).readers,
  );
  await vi.advanceTimersByTimeAsync(100);
  expect(feed.view(Date.now()).lead?.missionId).toBe("alpha");
  await vi.advanceTimersByTimeAsync(3400);
  const lead = feed.view(Date.now()).home?.lead;
  expect(
    lead !== undefined && lead.kind !== "none" && lead.mission.missionId,
  ).toBe("beta");
  late.answer(
    new Response(serializeStatusFile(countingTo(START + 30 * MINUTE))),
  );
  await vi.advanceTimersByTimeAsync(2000);
  const view = feed.view(Date.now());
  expect(view.lead?.missionId).toBe("beta");
  expect(view.lead?.state.phase).toBe("loaded");
  feed.stop();
});

test("the list's reads are not put off by the lead's", async () => {
  // The lead's status file never answers; the list is read again a minute
  // after the first all the same.
  serve(
    () =>
      new Map<string, Served>([
        ["missions/flight/mission.json", missionFileOf("flight")],
        ["missions/flight/status.json", waiting().response],
      ]),
  );
  const { readers, calls } = listReaders(() => [
    upcoming("flight", START + 2 * 24 * 60 * MINUTE),
  ]);
  const feed = start(readers);
  await vi.advanceTimersByTimeAsync(MINUTE + 1000);
  expect(calls.list).toBe(2);
  feed.stop();
});

test("setting the device's clock back does not stall the reads", async () => {
  const tZeroMs = START + 2 * 24 * 60 * MINUTE;
  const requests = serve(() => new Map(flightFiles(countingTo(tZeroMs))));
  const { readers, calls } = listReaders(() => [upcoming("flight", tZeroMs)]);
  const feed = start(readers);
  await vi.advanceTimersByTimeAsync(10_000);
  vi.setSystemTime(Date.now() - 30 * MINUTE);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(calls.list).toBe(2);
  expect(requests.get("missions/flight/status.json")).toBe(2);
  feed.stop();
});

test("no two reads of the list start within a second of each other", async () => {
  const { readers, calls } = listReaders(() => [
    upcoming("next", START + 2 * 24 * 60 * MINUTE),
  ]);
  const feed = start(readers);
  await vi.advanceTimersByTimeAsync(100);
  expect(calls.list).toBe(1);
  // Shown again at once: due, but not until a second after the last.
  feed.setVisible(false);
  feed.setVisible(true);
  await vi.advanceTimersByTimeAsync(800);
  expect(calls.list).toBe(1);
  await vi.advanceTimersByTimeAsync(200);
  expect(calls.list).toBe(2);
  feed.stop();
});

const endedReplay = (missionId: string, day: number): MissionListEntry => ({
  missionId,
  name: missionId,
  lifecycleState: "Ended",
  tZeroMs: START - day * 24 * 60 * MINUTE,
  missionFile: `missions/${missionId}/mission.json`,
  reviewed: true,
});

test("drops an answer that a later read has overtaken, and one that arrives after the tab is hidden", async () => {
  const answers: ((missions: MissionListEntry[]) => void)[] = [];
  const readers: HomeReaders = {
    readHomeList: () =>
      new Promise((resolve) => {
        answers.push((missions) => {
          resolve({ missions, reading: undefined });
        });
      }),
    readAltitudeLines: () => Promise.resolve(undefined),
  };
  const feed = start(readers);
  // Hidden and shown again before the first answer: a second read, a
  // second after the first.
  feed.setVisible(false);
  feed.setVisible(true);
  await vi.advanceTimersByTimeAsync(1100);
  expect(answers.length).toBe(2);
  answers[1]?.([upcoming("newer", START + 2 * 24 * 60 * MINUTE)]);
  await vi.advanceTimersByTimeAsync(10);
  answers[0]?.([upcoming("older", START + 2 * 24 * 60 * MINUTE)]);
  await vi.advanceTimersByTimeAsync(10);
  const lead = feed.view(Date.now()).home?.lead;
  expect(lead?.kind !== "none" && lead?.mission.missionId).toBe("newer");

  // An answer on its way when the tab is hidden schedules nothing.
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(answers.length).toBe(3);
  feed.setVisible(false);
  answers[2]?.([]);
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(answers.length).toBe(3);
  feed.stop();
});

test("a chart read belongs to its replay: kept across A to B to A, made once, and not taken while hidden", async () => {
  const ended = (missionId: string, day: number): MissionListEntry => ({
    missionId,
    name: missionId,
    lifecycleState: "Ended",
    tZeroMs: START - day * 24 * 60 * MINUTE,
    missionFile: `missions/${missionId}/mission.json`,
    reviewed: true,
  });
  let missions = [ended("a", 1)];
  const reads: { id: string; resolve: (lines: AltitudeLine[]) => void }[] = [];
  const readers: HomeReaders = {
    readHomeList: () =>
      Promise.resolve({ missions: [...missions], reading: undefined }),
    readAltitudeLines: (_root, missionId) =>
      new Promise((resolve) => {
        reads.push({ id: missionId, resolve });
      }),
  };
  const line = (id: string): AltitudeLine[] => [
    {
      vehicleId: id,
      name: id,
      points: [
        [0, 0],
        [5, 100],
      ],
      lostAt: undefined,
    },
  ];
  const feed = start(readers);
  await vi.advanceTimersByTimeAsync(100);
  feed.wantChart();
  await vi.advanceTimersByTimeAsync(100);
  // A list refresh with the same replay makes no second read.
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(reads.map(({ id }) => id)).toEqual(["a"]);
  reads[0]?.resolve(line("a"));
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.view(Date.now()).chart?.[0]?.name).toBe("a");

  // B becomes the replay charted, then A again before B's answer.
  missions = [ended("a", 1), ended("b", 0.5)];
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(reads.map(({ id }) => id)).toEqual(["a", "b"]);
  missions = [ended("a", 1)];
  await vi.advanceTimersByTimeAsync(MINUTE);
  reads[1]?.resolve(line("b"));
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.view(Date.now()).chart?.[0]?.name).toBe("a");

  // An answer that arrives while the tab is hidden is not taken.
  missions = [ended("a", 1), ended("c", 0.25)];
  await vi.advanceTimersByTimeAsync(MINUTE);
  const c = reads.at(-1);
  expect(c?.id).toBe("c");
  feed.setVisible(false);
  c?.resolve(line("c"));
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.view(Date.now()).chart).toBeUndefined();
  feed.stop();
});

test("a replay charted again while its first read is on its way is read once at a time", async () => {
  let missions = [endedReplay("a", 1)];
  const reads: { id: string; signal: AbortSignal }[] = [];
  const readers: HomeReaders = {
    readHomeList: () =>
      Promise.resolve({ missions: [...missions], reading: undefined }),
    readAltitudeLines: (_root, missionId, signal) => {
      reads.push({ id: missionId, signal });
      return new Promise(() => undefined);
    },
  };
  const feed = start(readers);
  feed.wantChart();
  await vi.advanceTimersByTimeAsync(100);
  missions = [endedReplay("a", 1), endedReplay("b", 0.5)];
  await vi.advanceTimersByTimeAsync(MINUTE);
  missions = [endedReplay("a", 1)];
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(reads.map(({ id }) => id)).toEqual(["a", "b", "a"]);
  // Each read given up was called off: one on its way at a time.
  expect(reads.map(({ signal }) => signal.aborted)).toEqual([
    true,
    true,
    false,
  ]);
  feed.stop();
});

test("a chart that could not be read is tried again, not remembered as none", async () => {
  const answers: (readonly AltitudeLine[] | null | undefined)[] = [
    undefined,
    [{ vehicleId: "a", name: "a", points: [[0, 0]], lostAt: undefined }],
  ];
  let reads = 0;
  const readers: HomeReaders = {
    readHomeList: () =>
      Promise.resolve({ missions: [endedReplay("a", 1)], reading: undefined }),
    readAltitudeLines: () => Promise.resolve(answers[reads++]),
  };
  const feed = start(readers);
  feed.wantChart();
  await vi.advanceTimersByTimeAsync(100);
  expect(reads).toBe(1);
  expect(feed.view(Date.now()).chart).toBeUndefined();
  // A minute later, it is read again and drawn.
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(reads).toBe(2);
  expect(feed.view(Date.now()).chart?.[0]?.name).toBe("a");
  feed.stop();
});

test("a replay's mission file answered 404 for a while is read again, and charted", async () => {
  const replay: MissionListEntry = {
    missionId: "flown",
    name: "flown",
    lifecycleState: "Ended",
    tZeroMs: START - 24 * 60 * MINUTE,
    missionFile: "missions/flown/mission.json",
    reviewed: true,
  };
  const files = testFiles();
  let there = false;
  serve(
    () =>
      new Map([
        ["missions/flown/mission.json", there ? missionFileOf("flown") : 404],
        [
          "missions/flown/status.json",
          serializeStatusFile({
            ...files.status,
            trajectoryFile: {
              path: "missions/flown/trajectories-1.json",
              revision: 1,
              upgraded: [],
            },
          }),
        ],
        [
          "missions/flown/trajectories-1.json",
          serializeTrajectoryFile(files.trajectories),
        ],
      ]),
  );
  const readers: HomeReaders = {
    readHomeList: () =>
      Promise.resolve({ missions: [replay], reading: undefined }),
    readAltitudeLines,
  };
  const feed = start(readers);
  feed.wantChart();
  await vi.advanceTimersByTimeAsync(100);
  expect(feed.view(Date.now()).chart).toBeUndefined();
  there = true;
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(feed.view(Date.now()).chart?.length).toBeGreaterThan(0);
  feed.stop();
});

const FIXTURES: readonly (readonly [string, readonly Step[]])[] = [
  // The earlier fixtures.
  [
    "a scrub that clears T-zero, naming the listed attempt",
    [
      { listed: T45, status: counted },
      {
        listed: T45,
        status: liveStateStatus("scrubbed-no-t-zero", counted, START),
      },
    ],
  ],
  [
    "the same scrub once the list, too, has no T-zero",
    [
      { listed: T45, status: counted },
      {
        listed: undefined,
        status: liveStateStatus("scrubbed-no-t-zero", counted, START),
      },
    ],
  ],
  [
    "a scrub that keeps the canceled T-zero",
    [
      { listed: T45, status: counted },
      { listed: T45, status: liveStateStatus("scrubbed", counted, START) },
    ],
  ],
  [
    "a hold",
    [
      { listed: T45, status: counted },
      {
        listed: T45,
        status: liveStateStatus("holding", counted, START + 10 * MINUTE),
      },
    ],
  ],
  [
    "a scrub 12 s after a T-zero known to the minute",
    [
      { listed: T_MINUTE, status: countingTo(T_MINUTE, "minute") },
      {
        listed: T_MINUTE,
        status: {
          ...countingTo(T_MINUTE, "minute"),
          outcomes: [scrubOf(T_MINUTE + 12_000)],
        },
      },
    ],
  ],
  [
    "yesterday's scrub on record, today's T-zero cleared",
    [
      {
        listed: T45,
        status: { ...countingTo(T45), outcomes: [scrubOf(YESTERDAY)] },
      },
      {
        listed: undefined,
        status: upcomingStatus({
          timingSource: "none",
          outcomes: [scrubOf(YESTERDAY)],
        }),
      },
    ],
  ],
  [
    "a T-zero moved earlier, then its attempt scrubbed",
    [
      { listed: T45, status: countingTo(T45) },
      { listed: T25, status: countingTo(T25) },
      {
        listed: T25,
        status: upcomingStatus({
          timingSource: "none",
          outcomes: [scrubOf(T25)],
        }),
      },
    ],
  ],
  // The reviewers' four of the sixth round.
  [
    "a status file behind the list, still counting to the T-zero the list has left",
    [
      { listed: T45, status: countingTo(T45) },
      { listed: T25, status: countingTo(T45) },
    ],
  ],
  [
    "a status answer late after the list's move, then the new attempt scrubbed",
    [
      { listed: T45, status: countingTo(T45) },
      { listed: T25, status: countingTo(T45) },
      {
        listed: T25,
        status: upcomingStatus({
          timingSource: "none",
          outcomes: [scrubOf(T25)],
        }),
      },
    ],
  ],
  [
    "a list behind the status file, which counts to a new T-zero",
    [
      { listed: T45, status: countingTo(T45) },
      { listed: T45, status: countingTo(T25) },
    ],
  ],
  [
    "a list that times the mission after its status file did, then a scrub",
    [
      { listed: undefined, status: countingTo(T25) },
      { listed: T45, status: countingTo(T25) },
      {
        listed: T45,
        status: upcomingStatus({
          timingSource: "none",
          outcomes: [scrubOf(T25)],
        }),
      },
    ],
  ],
  [
    "a file holding two scrubs, yesterday's and the current attempt's",
    [
      { listed: T45, status: countingTo(T45) },
      {
        listed: T45,
        status: {
          ...countingTo(T45),
          outcomes: [scrubOf(YESTERDAY), scrubOf(T45)],
        },
      },
    ],
  ],
  [
    "a scrub of an earlier attempt in the same minute as the T-zero now given",
    [
      { listed: T_MINUTE, status: countingTo(T_MINUTE, "minute") },
      {
        listed: T_MINUTE + 20_000,
        status: {
          ...countingTo(T_MINUTE + 20_000, "minute"),
          outcomes: [scrubOf(T_MINUTE)],
        },
      },
    ],
  ],
  // The reviewers' two of the seventh round.
  [
    "an outcome the mission page cannot describe, beside a T-zero: no clock",
    [
      { listed: T45, status: countingTo(T45) },
      {
        listed: T45,
        status: {
          ...countingTo(T45),
          outcomes: [
            {
              kind: "uninterpreted",
              reportedKind: "partial-failure",
              reportedBy: "launch-library-2",
            },
          ],
        },
      },
    ],
  ],
  // The one divergence found then: a T-zero the list does not give.
  [
    "a status file's T-zero just passed, inside the window its files give, the list giving none",
    [
      {
        listed: undefined,
        status: withTrajectories(countingTo(START + 2 * MINUTE - 100_000)),
      },
    ],
  ],
  // The reviewers' four of the tenth round: files the mission page's own
  // loader keeps out, and its safe facts in a valid window.
  [
    "a trajectory file named in another mission's folder: the last good set kept",
    [
      { listed: T45, status: counted },
      {
        listed: T45,
        status: {
          ...counted,
          trajectoryFile: {
            path: "missions/other/trajectories-2.json",
            revision: 2,
            upgraded: [],
          },
        },
        files: {
          "missions/other/trajectories-2.json": serializeTrajectoryFile(
            flown.trajectories,
          ),
        },
      },
    ],
  ],
  [
    "a trajectory file with an event the mission file does not have: the last good set kept",
    [
      { listed: T45, status: counted },
      {
        listed: T45,
        status: {
          ...counted,
          trajectoryFile: {
            path: "missions/flight/trajectories-2.json",
            revision: 2,
            upgraded: [],
          },
        },
        files: {
          "missions/flight/trajectories-2.json": serializeTrajectoryFile({
            ...flown.trajectories,
            events: flown.trajectories.events.map((event, index) =>
              index === 0
                ? { ...event, name: `${event.name}, renamed` }
                : event,
            ),
          }),
        },
      },
    ],
  ],
  [
    "safe facts in a valid live window: no clock, and live as the mission page offers the stream",
    [
      {
        listed: START + 14 * MINUTE,
        status: {
          ...withTrajectories(countingTo(START + 14 * MINUTE)),
          outcomes: [
            {
              kind: "uninterpreted",
              reportedKind: "partial-failure",
              reportedBy: "launch-library-2",
            },
          ],
        },
      },
    ],
  ],
  [
    "a T-zero moved to within the hour while the list gives one further off: live",
    [
      { listed: START + 90 * MINUTE, status: countingTo(START + 90 * MINUTE) },
      { listed: START + 90 * MINUTE, status: countingTo(T25) },
    ],
  ],
];

// The lead is the list's; what is shown of it is what its mission page
// shows. Each fixture is a run of list entries and status files, served
// one after the other; home's loader for the lead and a mission page's
// loader, opened together on the same files, must hold the same state
// after the last, and the first screen show what the mission page makes
// of it.

/** One step: the list's T-zero for the mission, and its status file. */
interface Step {
  readonly listed: number | undefined;
  readonly status: MissionStatus;
  /** Other files served at this step, by published path. */
  readonly files?: Readonly<Record<string, string>>;
}

/** Runs the steps; gives back the feed and the mission page's loader. */
async function bothPages(
  steps: readonly Step[],
  serverAheadMs?: number,
): Promise<{ feed: HomeFeed; missionPage: MissionLoader }> {
  let [step] = steps;
  if (step === undefined) throw new Error("no step");
  serve(
    () =>
      new Map([
        ...(step === undefined ? [] : flightFiles(step.status)),
        ...Object.entries(step?.files ?? {}),
      ]),
    serverAheadMs,
  );
  const feed = start(
    listReaders(() => [upcoming("flight", step?.listed)]).readers,
  );
  const missionPage = createMissionLoader(() => ROOT);
  missionPage.open("flight");
  for (const next of steps) {
    step = next;
    // The list and the status file are both read again within two minutes.
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
  }
  return { feed, missionPage };
}

test.each(FIXTURES)(
  "the first screen shows what the mission page shows: %s",
  async (_name, steps) => {
    const { feed, missionPage } = await bothPages(steps);
    const view = feed.view(Date.now());
    const lead = view.home?.lead;
    expect(
      lead !== undefined && lead.kind !== "none" && lead.mission.missionId,
    ).toBe("flight");
    if (lead === undefined || lead.kind === "none") return;
    // The same state, by the same loader, from the same files.
    const { state } = missionPage;
    expect(view.lead?.state).toEqual(state);
    const shown = leadDisplay(lead, view.lead);
    if (state.phase === "failed") {
      expect(shown).toMatchObject({
        kind: "untimed",
        tZeroMs: undefined,
        problem: state.problem,
      });
    } else if (state.phase === "loaded") {
      // Live, with its link and words, where the mission page gives the
      // sources' states, as it does in its live window.
      expect(shown.kind === "live").toBe(state.notes.sources !== undefined);
      expect(shown.tell).toBe(state.tell);
      const made = state.view;
      if (made.show === "safe-facts") {
        expect({
          tZeroMs: shown.tZeroMs,
          note: shown.note,
          notYetShown: shown.notYetShown,
        }).toEqual({
          tZeroMs: undefined,
          note: "not-shown",
          notYetShown: made.notYetShown,
        });
      } else {
        const { countdown, tZeroMs } = made.mission;
        expect({
          tZeroMs: shown.tZeroMs,
          heldAtSeconds: shown.heldAtSeconds,
          note: shown.note,
        }).toEqual({
          tZeroMs,
          heldAtSeconds:
            countdown.state === "holding" ? countdown.heldAtSeconds : undefined,
          note:
            countdown.state === "holding"
              ? "hold"
              : countdown.state === "scrubbed"
                ? "scrub"
                : undefined,
        });
      }
    } else {
      throw new Error(`the mission page is ${state.phase}`);
    }
    feed.stop();
    missionPage.close();
  },
);

// The reviewers' three of the eleventh round: the loader's own handling,
// on the home page as on the mission page.

test("the server's time is kept from a first load that fails, as on the mission page", async () => {
  // The status file answers with the server 18 s ahead, but the trajectory
  // file it names is not there: the load fails.
  const { feed, missionPage } = await bothPages(
    [
      {
        listed: T45,
        status: {
          ...counted,
          trajectoryFile: {
            path: "missions/flight/trajectories-9.json",
            revision: 9,
            upgraded: [],
          },
        },
      },
    ],
    18_000,
  );
  const view = feed.view(Date.now());
  expect(view.lead?.state).toEqual(missionPage.state);
  expect(missionPage.state.phase).toBe("failed");
  expect(view.lead?.presentMs).toBe(missionPage.presentMs());
  expect(view.lead?.presentMs).toBeGreaterThanOrEqual(Date.now() + 17_000);
  feed.stop();
  missionPage.close();
});

test("a file newer than this build stops the reads, with the mission page's word to reload", async () => {
  const newer = JSON.stringify({
    ...(JSON.parse(serializeStatusFile(counted)) as object),
    version: 2,
  });
  const { feed, missionPage } = await bothPages([
    { listed: T45, status: counted },
    { listed: T45, status: counted, files: {} },
  ]);
  // The status file is now of a newer version.
  const requests = serve(
    () =>
      new Map<string, Served>([
        ...flightFiles(counted),
        ["missions/flight/status.json", newer],
      ]),
  );
  await vi.advanceTimersByTimeAsync(10_000);
  const view = feed.view(Date.now());
  expect(view.lead?.state).toEqual(missionPage.state);
  expect(view.lead?.state).toMatchObject({ phase: "loaded", tell: "reload" });
  const lead = view.home?.lead;
  if (lead === undefined || lead.kind === "none") throw new Error("no lead");
  expect(leadDisplay(lead, view.lead).tell).toBe("reload");
  // And nothing more is read for the lead, by either page.
  requests.clear();
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  expect(requests.get("missions/flight/status.json")).toBeUndefined();
  feed.stop();
  missionPage.close();
});

test("a first load the mission page rejects shows its load error, never the list's countdown or live", async () => {
  // A trajectory file named in another mission's folder.
  const { feed, missionPage } = await bothPages([
    {
      listed: START + 20 * MINUTE,
      status: {
        ...countingTo(START + 20 * MINUTE),
        trajectoryFile: {
          path: "missions/other/trajectories-1.json",
          revision: 1,
          upgraded: [],
        },
      },
      files: {
        "missions/other/trajectories-1.json": serializeTrajectoryFile(
          flown.trajectories,
        ),
      },
    },
  ]);
  const view = feed.view(Date.now());
  expect(missionPage.state).toMatchObject({
    phase: "failed",
    problem: { kind: "inconsistent" },
  });
  expect(view.lead?.state).toEqual(missionPage.state);
  const lead = view.home?.lead;
  if (lead === undefined || lead.kind === "none") throw new Error("no lead");
  // Live by the list, but shown with the mission page's error.
  expect(lead.kind).toBe("live");
  expect(leadDisplay(lead, view.lead)).toMatchObject({
    kind: "untimed",
    tZeroMs: undefined,
    note: "problem",
    problem: { kind: "inconsistent" },
  });
  feed.stop();
  missionPage.close();
});

test("after a scrub, the scrubbed mission keeps the lead until the list moves on", async () => {
  let listed: number | undefined = T45;
  let status: MissionStatus = counted;
  serve(() => new Map(flightFiles(status)));
  const roman: MissionListEntry = {
    missionId: "roman",
    name: "roman",
    lifecycleState: "Active",
    tZeroMs: START - 90 * 24 * 60 * MINUTE,
    liveWindowEndMissionClockSeconds: 600,
    missionFile: "missions/roman/mission.json",
  };
  const feed = start(
    listReaders(() => [upcoming("flight", listed), roman]).readers,
  );
  await vi.advanceTimersByTimeAsync(100);
  // The status file says scrubbed; the list, not yet read again, still
  // gives T-zero: the mission leads, showing the scrub.
  status = liveStateStatus("scrubbed-no-t-zero", counted, START);
  await vi.advanceTimersByTimeAsync(10_000);
  let view = feed.view(Date.now());
  let lead = view.home?.lead;
  expect(
    lead !== undefined && lead.kind !== "none" && lead.mission.missionId,
  ).toBe("flight");
  if (lead === undefined || lead.kind === "none") return;
  expect(leadDisplay(lead, view.lead)).toMatchObject({
    kind: "untimed",
    tZeroMs: undefined,
    note: "scrub",
  });
  // The list, written with the status file, read again: Roman, Active.
  listed = undefined;
  await vi.advanceTimersByTimeAsync(MINUTE);
  view = feed.view(Date.now());
  lead = view.home?.lead;
  expect(
    lead !== undefined && lead.kind !== "none" && lead.mission.missionId,
  ).toBe("roman");
  expect(view.lead).toBeUndefined();
  feed.stop();
});

test("one status read per poll, with the mission page's loader, even with an outcome other than a scrub", async () => {
  const tZeroMs = START + 30 * MINUTE;
  const requests = serve(
    () =>
      new Map(
        flightFiles({
          ...withTrajectories(countingTo(tZeroMs)),
          outcomes: [notUnderstood],
        }),
      ),
  );
  const feed = start(listReaders(() => [upcoming("flight", tZeroMs)]).readers);
  await vi.advanceTimersByTimeAsync(MINUTE + 100);
  // In its live window: at once, then every 5 seconds, 13 in all; the
  // mission file and the trajectory file once, held as the mission page
  // holds them.
  expect(requests.get("missions/flight/status.json")).toBe(13);
  expect(requests.get("missions/flight/mission.json")).toBe(1);
  expect(requests.get(FLIGHT_TRAJECTORIES)).toBe(1);
  expect(feed.view(Date.now()).lead?.state).toMatchObject({
    phase: "loaded",
    view: { show: "safe-facts" },
  });
  feed.stop();
});

test("a publication between the mission file's read and the status file's: one set, brought level at the next poll", async () => {
  const tZeroMs = START + 30 * MINUTE;
  // The second publication: the mission file at revision 2, and a status
  // file naming it.
  const second = {
    ...missionOf("flight"),
    revision: 2,
    name: "flight, renamed",
  };
  let published = 1;
  const requests = serve(
    () =>
      new Map([
        [
          "missions/flight/mission.json",
          published === 1
            ? missionFileOf("flight")
            : serializeMissionFile(second),
        ],
        [
          "missions/flight/status.json",
          serializeStatusFile({
            ...countingTo(tZeroMs),
            missionFileRevision: published,
          }),
        ],
      ]),
  );
  // Published while the first load is between its two reads.
  const fetching = globalThis.fetch;
  vi.stubGlobal("fetch", async (address: URL | string) => {
    const answer = await fetching(address);
    if (String(address).endsWith("mission.json")) published = 2;
    return answer;
  });
  const feed = start(listReaders(() => [upcoming("flight", tZeroMs)]).readers);
  await vi.advanceTimersByTimeAsync(100);
  // The status file of the second publication, the mission file of the
  // first: held as the mission page holds them, saying so.
  expect(feed.view(Date.now()).lead?.state).toMatchObject({
    phase: "loaded",
    tell: "mission-file-behind",
  });
  // The next poll reads the mission file again, and only then.
  await vi.advanceTimersByTimeAsync(5000);
  expect(feed.view(Date.now()).lead?.state).toMatchObject({
    phase: "loaded",
    tell: undefined,
    view: { mission: { name: "flight, renamed" } },
  });
  expect(requests.get("missions/flight/mission.json")).toBe(2);
  expect(requests.get("missions/flight/status.json")).toBe(2);
  feed.stop();
});

// The reviewers' four of the twelfth round: the first screen, beside the
// mission page's loader opened on the same files.

/** The home page's lead, and the mission page's loader opened beside it. */
function besideMissionPage(missions: () => readonly MissionListEntry[]) {
  const feed = start(listReaders(missions).readers);
  const missionPage = createMissionLoader(() => ROOT);
  missionPage.open("flight");
  const shown = () => {
    const view = feed.view(Date.now());
    const lead = view.home?.lead;
    if (lead === undefined || lead.kind === "none") throw new Error("no lead");
    return { view, display: leadDisplay(lead, view.lead) };
  };
  return { feed, missionPage, shown };
}

test("while the lead's files load, the mission page's loading line, and no clock or live", async () => {
  // The status file is slow to come; the list has the mission live.
  const slow = waiting();
  serve(
    () =>
      new Map<string, Served>([
        ["missions/flight/mission.json", missionFileOf("flight")],
        ["missions/flight/status.json", slow.response],
      ]),
  );
  const { feed, missionPage, shown } = besideMissionPage(() => [
    upcoming("flight", START + 20 * MINUTE),
  ]);
  await vi.advanceTimersByTimeAsync(100);
  const { view, display } = shown();
  expect(view.home?.lead.kind).toBe("live");
  expect(missionPage.state).toEqual({ phase: "loading" });
  expect(view.lead?.state).toEqual(missionPage.state);
  expect(display).toMatchObject({
    kind: "untimed",
    tZeroMs: undefined,
    note: "loading",
  });
  feed.stop();
  missionPage.close();
});

test("files that say lifted off, or ended, while the list says Upcoming: shown as the mission page shows them", async () => {
  // Active a minute ago, in its live window by its files.
  const active: MissionStatus = {
    ...withTrajectories(testFiles().status),
    lifecycleState: "Active",
    tZeroMs: START - MINUTE,
  };
  let status = active;
  serve(() => new Map(flightFiles(status)));
  const { feed, missionPage, shown } = besideMissionPage(() => [
    upcoming("flight", START - MINUTE),
  ]);
  await vi.advanceTimersByTimeAsync(100);
  let { view, display } = shown();
  expect(view.lead?.state).toEqual(missionPage.state);
  expect(missionPage.state).toMatchObject({
    phase: "loaded",
    view: { show: "mission", mission: { lifecycle: "Active" } },
  });
  // Named by its state, live with the mission clock, as on its page.
  expect(display).toMatchObject({
    lifecycle: "Active",
    kind: "live",
    tZeroMs: START - MINUTE,
  });

  // Ended, by its files: the replay, no clock.
  status = { ...withTrajectories(testFiles().status), tZeroMs: START - MINUTE };
  await vi.advanceTimersByTimeAsync(5000);
  ({ view, display } = shown());
  expect(view.lead?.state).toEqual(missionPage.state);
  expect(missionPage.state).toMatchObject({
    phase: "loaded",
    view: { mission: { lifecycle: "Ended" } },
  });
  expect(display).toMatchObject({ lifecycle: "Ended", kind: "ended" });
  feed.stop();
  missionPage.close();
});

test("hidden while the mission file is on its way: the same reads as the mission page's loader", async () => {
  // Each page alone, in turn, with the mission file held back until the
  // tab is hidden: what each asks for, and whether while hidden.
  const run = async (open: () => () => void) => {
    const asked: string[] = [];
    const held = waiting();
    vi.stubGlobal("fetch", (address: URL | string) => {
      const path = String(address).slice(ROOT.href.length);
      asked.push(`${path} ${document.visibilityState}`);
      if (path === "missions/flight/mission.json") return held.response;
      return Promise.resolve(
        new Response(
          path === "missions/flight/status.json"
            ? serializeStatusFile(countingTo(START + 20 * MINUTE))
            : "",
          { status: path === "missions/flight/status.json" ? 200 : 404 },
        ),
      );
    });
    Object.assign(document, { visibilityState: "visible" });
    const close = open();
    await vi.advanceTimersByTimeAsync(100);
    Object.assign(document, { visibilityState: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    held.answer(new Response(missionFileOf("flight")));
    await vi.advanceTimersByTimeAsync(100);
    close();
    return asked;
  };
  const missionPage = await run(() => {
    const loader = createMissionLoader(() => ROOT);
    loader.open("flight");
    return () => {
      loader.close();
    };
  });
  const home = await run(() => {
    const feed = start(
      listReaders(() => [upcoming("flight", START + 20 * MINUTE)]).readers,
    );
    return () => {
      feed.stop();
    };
  });
  // The loader, on either page, goes on to the status file once the
  // mission file comes, though the tab is hidden by then: its own way.
  expect(missionPage).toEqual([
    "missions/flight/mission.json visible",
    "missions/flight/status.json hidden",
  ]);
  expect(home).toEqual(missionPage);
});

test("the mission page's controls: Try again for a failed load, Reload this page for files newer than this build", async () => {
  // A trajectory file named in another mission's folder: the load fails.
  let status: MissionStatus = {
    ...countingTo(START + 20 * MINUTE),
    trajectoryFile: {
      path: "missions/other/trajectories-1.json",
      revision: 1,
      upgraded: [],
    },
  };
  let statusText = () => serializeStatusFile(status);
  serve(
    () =>
      new Map<string, Served>([
        ["missions/flight/mission.json", missionFileOf("flight")],
        ["missions/flight/status.json", statusText()],
      ]),
  );
  const { feed, missionPage, shown } = besideMissionPage(() => [
    upcoming("flight", START + 20 * MINUTE),
  ]);
  await vi.advanceTimersByTimeAsync(100);
  expect(missionPage.state).toMatchObject({
    phase: "failed",
    problem: { kind: "inconsistent" },
  });
  expect(shown().display.recovery).toEqual({
    kind: "try-again",
    trying: false,
    tried: false,
  });
  // Pressed on both pages: each loader tries again, and says the same.
  feed.retryLead();
  missionPage.retry();
  expect(shown().view.lead?.state).toEqual(missionPage.state);
  expect(shown().display.recovery).toMatchObject({ trying: true });
  await vi.advanceTimersByTimeAsync(100);
  expect(shown().view.lead?.state).toEqual(missionPage.state);
  expect(shown().display.recovery).toEqual({
    kind: "try-again",
    trying: false,
    tried: true,
  });

  // Good files, then a status file of a newer version than this build.
  status = withTrajectories(countingTo(START + 20 * MINUTE));
  serve(
    () =>
      new Map<string, Served>([
        ...flightFiles(status),
        ["missions/flight/status.json", statusText()],
      ]),
  );
  feed.retryLead();
  missionPage.retry();
  await vi.advanceTimersByTimeAsync(100);
  expect(shown().view.lead?.state).toMatchObject({ phase: "loaded" });
  statusText = () =>
    JSON.stringify({
      ...(JSON.parse(serializeStatusFile(status)) as object),
      version: 2,
    });
  await vi.advanceTimersByTimeAsync(5000);
  expect(shown().view.lead?.state).toEqual(missionPage.state);
  expect(missionPage.state).toMatchObject({ phase: "loaded", tell: "reload" });
  expect(shown().display.recovery).toEqual({ kind: "reload" });
  feed.stop();
  missionPage.close();
});

// The reviewers' three of the thirteenth round.

test("lifted off 40 minutes ago, past what its files cover: the replay, as the mission page opens it, not View live", async () => {
  // Active since T-zero 40 minutes ago; the test mission's files cover the
  // first 250 seconds after it.
  serve(
    () =>
      new Map(
        flightFiles({
          ...withTrajectories(testFiles().status),
          lifecycleState: "Active",
          tZeroMs: START - 40 * MINUTE,
        }),
      ),
  );
  const { feed, missionPage, shown } = besideMissionPage(() => [
    upcoming("flight", START - 40 * MINUTE),
  ]);
  await vi.advanceTimersByTimeAsync(100);
  const { view, display } = shown();
  expect(view.lead?.state).toEqual(missionPage.state);
  const { state } = missionPage;
  if (state.phase !== "loaded" || state.view.show !== "mission") {
    throw new Error("not loaded");
  }
  // The mission page's own clock, as it opens with no moment asked for.
  const { mission } = state.view;
  const opened = createReplayClock(
    {
      tZeroMs: mission.tZeroMs ?? 0,
      coverage: mission.replaySpan,
      ended: false,
    },
    missionPage.presentMs(),
  );
  expect(viewing(opened)).toBe("replay");
  // So the replay, named by its state: no running clock, no View live.
  expect(display).toMatchObject({
    lifecycle: "Active",
    kind: "ended",
    tZeroMs: START - 40 * MINUTE,
    showsPad: false,
  });
  feed.stop();
  missionPage.close();
});

test("the facts' mission state and the pad's marker follow the files the first screen shows", async () => {
  // Files that say Ended while the list still says Upcoming.
  serve(
    () =>
      new Map(
        flightFiles({
          ...withTrajectories(testFiles().status),
          tZeroMs: START - MINUTE,
        }),
      ),
  );
  const { feed, missionPage, shown } = besideMissionPage(() => [
    upcoming("flight", START + 10 * MINUTE),
  ]);
  await vi.advanceTimersByTimeAsync(100);
  const { state } = missionPage;
  expect(state).toMatchObject({
    phase: "loaded",
    view: { mission: { lifecycle: "Ended" } },
  });
  // Ended, by the files, in the hero, the facts and the marker alike.
  expect(shown().display).toMatchObject({
    lifecycle: "Ended",
    kind: "ended",
    showsPad: false,
  });
  feed.stop();
  missionPage.close();
});

test("a lead the clock alone has just changed is shown loading, never with the list's countdown", async () => {
  serve(
    () =>
      new Map<string, Served>([
        ["missions/alpha/mission.json", missionFileOf("alpha")],
        [
          "missions/alpha/status.json",
          serializeStatusFile(countingTo(START + 3 * 60 * MINUTE)),
        ],
        ["missions/beta/mission.json", missionFileOf("beta")],
        [
          "missions/beta/status.json",
          serializeStatusFile(countingTo(START + 2 * 60 * MINUTE)),
        ],
      ]),
  );
  // Alpha leads now; Beta, whose T-zero the list gives as just ahead of
  // where the clock is set to, takes over the moment it is.
  const feed = start(
    listReaders(() => [
      upcoming("alpha", START + 3 * 60 * MINUTE),
      upcoming("beta", START + 2 * 60 * MINUTE + 5 * MINUTE),
    ]).readers,
  );
  await vi.advanceTimersByTimeAsync(100);
  expect(feed.view(Date.now()).lead?.missionId).toBe("beta");
  // The device's clock moved: by the list Alpha now leads, live, and the
  // feed has not looked again yet.
  vi.setSystemTime(START + 3 * 60 * MINUTE - 10 * MINUTE);
  const view = feed.view(Date.now());
  const lead = view.home?.lead;
  if (lead === undefined || lead.kind === "none") throw new Error("no lead");
  expect(lead.mission.missionId).toBe("alpha");
  expect(view.lead).toBeUndefined();
  expect(leadDisplay(lead, view.lead)).toMatchObject({
    note: "loading",
    tZeroMs: undefined,
    kind: "untimed",
  });
  feed.stop();
});

test("an Active lead the list chose, its files unread: its state, the time since T-zero, a plain link and why it leads, never live", async () => {
  // Roman, Active for 90 days, in its live window by the list; nothing
  // Upcoming. Its files are not read: whether its mission page opens live
  // turns on them.
  const requests = serve(() => new Map());
  const roman: MissionListEntry = {
    missionId: "roman",
    name: "roman",
    lifecycleState: "Active",
    tZeroMs: START - 90 * 24 * 60 * MINUTE,
    liveWindowEndMissionClockSeconds: 200 * 24 * 60 * 60,
    missionFile: "missions/roman/mission.json",
  };
  // And one Upcoming mission with no T-zero, which would lead without it.
  const chorus = upcoming("chorus", undefined);
  const feed = start(listReaders(() => [roman, chorus]).readers);
  await vi.advanceTimersByTimeAsync(MINUTE + 100);
  const view = feed.view(Date.now());
  // Why Roman leads, named: the one Upcoming mission with no T-zero.
  expect(view.home?.upcomingWithoutTZero).toBe(true);
  expect(view.home?.withoutTZero.map(({ missionId }) => missionId)).toEqual([
    "chorus",
  ]);
  const lead = view.home?.lead;
  if (lead === undefined || lead.kind === "none") throw new Error("no lead");
  expect(lead.kind).toBe("live");
  expect(view.lead).toBeUndefined();
  expect(leadDisplay(lead, view.lead)).toMatchObject({
    lifecycle: "Active",
    kind: "active",
    tZeroMs: roman.tZeroMs,
    linkMessage: "home.openMission",
    showsPad: false,
  });
  expect(requests.size).toBe(0);
  feed.stop();
});

// The reviewers' two of the fifteenth round.

test("the lead's link says Open the mission, whatever the lead and whatever its loader holds", () => {
  // How the mission page opens turns on the viewer's own place left there
  // and on files home may not have read: the link never claims it.
  const files = (status: MissionStatus): MissionFiles => ({
    mission: missionOf("flight"),
    status,
    trajectories: flown.trajectories,
  });
  const loaded = (status: MissionStatus): MissionPageState => {
    const held = files(status);
    return {
      phase: "loaded",
      view: missionFromFiles(held),
      notes: missionNotes(held, START),
      tell: undefined,
    };
  };
  const states: (MissionPageState | undefined)[] = [
    undefined,
    { phase: "loading" },
    {
      phase: "failed",
      problem: { kind: "inconsistent" },
      trying: false,
      tried: false,
    },
    loaded(withTrajectories(countingTo(START + 20 * MINUTE))),
    loaded(withTrajectories(countingTo(START + 5 * 60 * MINUTE))),
    loaded({ ...counted, outcomes: [notUnderstood] }),
    loaded({
      ...withTrajectories(testFiles().status),
      lifecycleState: "Active",
      tZeroMs: START - MINUTE,
    }),
    loaded({
      ...withTrajectories(testFiles().status),
      lifecycleState: "Active",
      tZeroMs: START - 40 * MINUTE,
    }),
    loaded({
      ...withTrajectories(testFiles().status),
      tZeroMs: START - MINUTE,
    }),
  ];
  const listed = (
    lifecycleState: MissionListEntry["lifecycleState"],
    tZeroMs: number | undefined,
  ): MissionListEntry => ({ ...upcoming("flight", tZeroMs), lifecycleState });
  const leads = [
    { kind: "live" as const, mission: listed("Upcoming", START + 20 * MINUTE) },
    {
      kind: "next" as const,
      mission: listed("Upcoming", START + 5 * 60 * MINUTE),
    },
    { kind: "untimed" as const, mission: listed("Upcoming", undefined) },
    {
      kind: "active" as const,
      mission: listed("Active", START - 90 * 24 * 60 * MINUTE),
    },
    { kind: "live" as const, mission: listed("Active", START - MINUTE) },
    { kind: "ended" as const, mission: listed("Ended", START - MINUTE) },
  ];
  for (const lead of leads) {
    for (const state of states) {
      const display = leadDisplay(
        lead,
        state === undefined
          ? undefined
          : { missionId: "flight", state, presentMs: START },
      );
      expect(display.linkMessage).toBe("home.openMission");
    }
  }
});

test("a mission live in its window, its T-zero passed, is never named in the hint for want of one", async () => {
  // Roman lifted off a minute ago and leads; a Starlink whose listed T-zero
  // passed five minutes ago is still in its live window; and nothing else
  // is Upcoming.
  serve(() => new Map());
  const roman: MissionListEntry = {
    missionId: "roman",
    name: "roman",
    lifecycleState: "Active",
    tZeroMs: START - MINUTE,
    liveWindowEndMissionClockSeconds: 600,
    missionFile: "missions/roman/mission.json",
  };
  const starlink = upcoming("starlink", START - 5 * MINUTE);
  const feed = start(listReaders(() => [roman, starlink]).readers);
  await vi.advanceTimersByTimeAsync(100);
  const view = feed.view(Date.now());
  const lead = view.home?.lead;
  expect(
    lead !== undefined && lead.kind !== "none" && lead.mission.missionId,
  ).toBe("roman");
  // In its window, so not one without a T-zero: no hint names it.
  expect(view.home?.withoutTZero).toEqual([]);
  feed.stop();
});

test("no link on the home page says whether a mission's page opens live or in replay", () => {
  // The words for such a link are gone from the home page's messages, and
  // neither the first screen nor "Flying now and latest replays" asks for
  // them: every link to a mission is its name or "Open the mission".
  const home: Record<string, unknown> = en.home;
  expect(Object.keys(home)).not.toContain("viewLive");
  expect(Object.keys(home)).not.toContain("openReplay");
  expect(home.openMission).toBe("Open the mission");
  for (const source of [flyingAndReplays, homePage]) {
    expect(source).not.toMatch(/home\.(viewLive|openReplay)/u);
  }
});
