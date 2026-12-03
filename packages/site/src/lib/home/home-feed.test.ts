// The home page's feed (home-feed.ts) and what its first screen makes of
// the lead (lead-display.ts), with fake timers. The feed reads the list and
// the charted replay itself; the lead's files are read by the mission
// page's own loader (mission-loader.svelte.ts), whose cadence, server time,
// stops and late answers mission-loader.test.ts covers, so they are not
// tested again here. The lead order is home-missions.test.ts's. Invented
// missions and status files, never the published ones; the mission files
// are the mission page's test mission's.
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
import type { LeadDisplay } from "#lib/home/lead-display.js";
import flyingAndReplays from "#lib/home/FlyingAndReplays.svelte?raw";
import en from "#lib/messages/en.json";
import homePage from "../../routes/+page.svelte?raw";
import { readAltitudeLines } from "#lib/home/read-home.js";
import type { AltitudeLine } from "#lib/home/read-home.js";
import { liveStateStatus } from "#lib/mission-page/live-state-files.js";
import { createMissionLoader } from "#lib/mission-page/mission-loader.svelte.js";
import { testFiles } from "#lib/mission-page/test-files.js";

const START = Date.parse("2026-12-01T12:00:00Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ROOT = new URL("https://example.org/published/v1/");

const missionFileOf = (missionId: string) =>
  serializeMissionFile({
    ...testFiles().mission,
    missionId,
    statusFile: `missions/${missionId}/status.json`,
  });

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

const endedReplay = (missionId: string, days: number): MissionListEntry => ({
  missionId,
  name: missionId,
  lifecycleState: "Ended",
  tZeroMs: START - days * DAY,
  missionFile: `missions/${missionId}/mission.json`,
  reviewed: true,
});

/** An Upcoming status file counting to `tZeroMs`. */
const countingTo = (tZeroMs: number): MissionStatus => ({
  lifecycleState: "Upcoming",
  missionFileRevision: 1,
  sourcesLastAnsweredMs: {},
  tZeroMs,
  tZeroPrecision: "second",
  timingSource: "spacex-countdown",
  outcomes: [],
});

// The test mission's trajectory file, at the flight's own address.
const FLIGHT_TRAJECTORIES = "missions/flight/trajectories-1.json";
const withTrajectories = (status: MissionStatus): MissionStatus => ({
  ...status,
  trajectoryFile: { path: FLIGHT_TRAJECTORIES, revision: 1, upgraded: [] },
});
const T45 = START + 45 * MINUTE;
const T25 = START + 25 * MINUTE;
// Counting to T45, its trajectory file at the flight's own address.
const counted = {
  ...liveStateStatus("counting", withTrajectories(testFiles().status), START),
  tZeroMs: T45,
};
/** The test mission's own files, lifted off or ended `ago` before START. */
const flown = (
  lifecycleState: "Active" | "Ended",
  ago: number,
): MissionStatus => ({
  ...withTrajectories(testFiles().status),
  lifecycleState,
  tZeroMs: START - ago,
});

/** What an address answers: a file's text, a status code, or one that waits. */
type Served = string | 404 | Promise<Response>;

/**
 * Serves the published area: `files` by path, read at each request, any
 * other address 404, with the server's Date `serverAheadMs` ahead.
 * Returns the count of requests by path.
 */
function serve(
  files: () => ReadonlyMap<string, Served>,
  serverAheadMs = 0,
): Map<string, number> {
  const requests = new Map<string, number>();
  vi.stubGlobal("fetch", (address: URL | string) => {
    const path = String(address).slice(ROOT.href.length);
    requests.set(path, (requests.get(path) ?? 0) + 1);
    const file = files().get(path) ?? 404;
    if (file instanceof Promise) return file;
    const headers = new Headers({
      date: new Date(Date.now() + serverAheadMs).toUTCString(),
    });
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
  [FLIGHT_TRAJECTORIES, serializeTrajectoryFile(testFiles().trajectories)],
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

/** A response that waits until the test lets it come. */
function waiting() {
  let answer: (response: Response) => void = () => undefined;
  const response = new Promise<Response>((resolve) => {
    answer = resolve;
  });
  return { response, answer };
}

/** The view's lead's mission, or "none". */
const leadOf = (feed: HomeFeed) => {
  const lead = feed.view(Date.now()).home?.lead;
  return lead === undefined || lead.kind === "none"
    ? "none"
    : lead.mission.missionId;
};

const total = (requests: Map<string, number>) =>
  [...requests.values()].reduce((a, b) => a + b, 0);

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

// The list's reads.

test("reads the list every minute, nothing while hidden, and at once when shown again", async () => {
  const tZeroMs = START + 2 * DAY;
  const requests = serve(() => new Map(flightFiles(countingTo(tZeroMs))));
  const { readers, calls } = listReaders(() => [upcoming("flight", tZeroMs)]);
  const feed = start(readers);
  await vi.advanceTimersByTimeAsync(MINUTE + 1000);
  expect(calls.list).toBe(2);
  // The lead's loader is on the lead: loaded at once, again a minute later.
  expect(requests.get("missions/flight/status.json")).toBe(2);

  // Hidden: nothing is read, by the feed or by the lead's loader, even
  // when the chart is asked for then.
  setHidden(feed, true);
  const before = total(requests);
  feed.wantChart();
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(calls.list).toBe(2);
  expect(total(requests)).toBe(before);

  // Shown again: the list and the lead's status file at once.
  setHidden(feed, false);
  await vi.advanceTimersByTimeAsync(10);
  expect(calls.list).toBe(3);
  expect(requests.get("missions/flight/status.json")).toBe(3);

  // Stopped: nothing more, by either.
  feed.stop();
  const atStop = total(requests);
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(calls.list).toBe(3);
  expect(total(requests)).toBe(atStop);
});

test("wakes about once a second, no two list reads start within a second, and setting the device's clock back stalls nothing", async () => {
  const { readers, calls } = listReaders(() => [
    upcoming("next", START + 2 * DAY),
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
  // Quiet between reads: no timer set again at once, over and over. The
  // lead's loader sets a few of its own.
  const timers = vi.spyOn(globalThis, "setTimeout");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(timers.mock.calls.length).toBeLessThan(30);
  // Due times run on the steady clock.
  vi.setSystemTime(Date.now() - 30 * MINUTE);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(calls.list).toBe(3);
  feed.stop();
});

test("drops a list answer that a later read has overtaken, and one that arrives while hidden", async () => {
  const answers: ((missions: MissionListEntry[]) => void)[] = [];
  const feed = start({
    readHomeList: () =>
      new Promise((resolve) => {
        answers.push((missions) => {
          resolve({ missions, reading: undefined });
        });
      }),
    readAltitudeLines: () => Promise.resolve(undefined),
  });
  // Hidden and shown again before the first answer: a second read.
  feed.setVisible(false);
  feed.setVisible(true);
  await vi.advanceTimersByTimeAsync(1100);
  expect(answers.length).toBe(2);
  answers[1]?.([upcoming("newer", START + 2 * DAY)]);
  await vi.advanceTimersByTimeAsync(10);
  answers[0]?.([upcoming("older", START + 2 * DAY)]);
  await vi.advanceTimersByTimeAsync(10);
  expect(leadOf(feed)).toBe("newer");

  // An answer on its way when the tab is hidden is not taken.
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(answers.length).toBe(3);
  feed.setVisible(false);
  answers[2]?.([]);
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(leadOf(feed)).toBe("newer");
  expect(answers.length).toBe(3);
  feed.stop();
});

// The lead's loader.

test("the lead's loader follows the lead: moved to a new one, the old one's late answer ignored, and given up when the lead is not Upcoming", async () => {
  const late = waiting();
  const requests = serve(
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
  let missions = [upcoming("b", START + DAY)];
  const feed = start(listReaders(() => missions).readers);
  await vi.advanceTimersByTimeAsync(100);
  expect(feed.view(Date.now()).lead?.missionId).toBe("b");
  // A, sooner, joins the list: the loader moves to it.
  missions = [
    upcoming("a", START + 12 * 60 * MINUTE),
    upcoming("b", START + DAY),
  ];
  await vi.advanceTimersByTimeAsync(MINUTE + 2000);
  expect(feed.view(Date.now()).lead).toMatchObject({
    missionId: "a",
    state: { phase: "loaded" },
  });
  const before = JSON.stringify(feed.view(Date.now()));
  // B's answer arrives late: it changes nothing.
  late.answer(
    new Response(serializeStatusFile(countingTo(START + 30 * MINUTE))),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(JSON.stringify(feed.view(Date.now()))).toBe(before);

  // The list says A has ended: no loader state is shown for it, and the
  // loader reads none of its files again.
  missions = [{ ...upcoming("a", START - DAY), lifecycleState: "Ended" }];
  await vi.advanceTimersByTimeAsync(MINUTE);
  const view = feed.view(Date.now());
  expect(view.home?.lead.kind).toBe("ended");
  expect(view.lead).toBeUndefined();
  const read = total(requests);
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(total(requests)).toBe(read);
  feed.stop();
});

test("a lead the clock alone has just changed shows no loader state until the feed looks again", async () => {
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
  const feed = start(
    listReaders(() => [
      upcoming("alpha", START + 3 * 60 * MINUTE),
      upcoming("beta", START + 2 * 60 * MINUTE + 5 * MINUTE),
    ]).readers,
  );
  await vi.advanceTimersByTimeAsync(100);
  expect(feed.view(Date.now()).lead?.missionId).toBe("beta");
  // The device's clock moves: by the list Alpha now leads, live; the
  // loader, still on Beta, is not Alpha's.
  vi.setSystemTime(START + 3 * 60 * MINUTE - 10 * MINUTE);
  expect(leadOf(feed)).toBe("alpha");
  expect(feed.view(Date.now()).lead).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1100);
  expect(feed.view(Date.now()).lead?.missionId).toBe("alpha");
  feed.stop();
});

// The chart.

test("a chart read belongs to its replay: kept across A to B to A, one on its way at a time, and not taken while hidden", async () => {
  let missions = [endedReplay("a", 1)];
  const reads: {
    id: string;
    signal: AbortSignal;
    resolve: (lines: AltitudeLine[]) => void;
  }[] = [];
  const feed = start({
    readHomeList: () =>
      Promise.resolve({ missions: [...missions], reading: undefined }),
    readAltitudeLines: (_root, missionId, signal) =>
      new Promise((resolve) => {
        reads.push({ id: missionId, signal, resolve });
      }),
  });
  const line = (id: string): AltitudeLine[] => [
    { vehicleId: id, name: id, points: [[0, 0]], lostAt: undefined },
  ];
  const charted = () => feed.view(Date.now()).chart?.[0]?.name;
  await vi.advanceTimersByTimeAsync(100);
  feed.wantChart();
  // A list read again with the same replay makes no second read.
  await vi.advanceTimersByTimeAsync(MINUTE + 100);
  expect(reads.map(({ id }) => id)).toEqual(["a"]);
  reads[0]?.resolve(line("a"));
  await vi.advanceTimersByTimeAsync(0);
  expect(charted()).toBe("a");

  // B becomes the replay charted, then A again before B's answer: B's
  // read is called off, and A's chart, kept, is not read again.
  missions = [endedReplay("a", 1), endedReplay("b", 0.5)];
  await vi.advanceTimersByTimeAsync(MINUTE);
  missions = [endedReplay("a", 1)];
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(reads.map(({ id, signal }) => [id, signal.aborted])).toEqual([
    ["a", false],
    ["b", true],
  ]);
  reads[1]?.resolve(line("b"));
  await vi.advanceTimersByTimeAsync(0);
  expect(charted()).toBe("a");

  // An answer that arrives while the tab is hidden is not taken.
  missions = [endedReplay("a", 1), endedReplay("c", 0.25)];
  await vi.advanceTimersByTimeAsync(MINUTE);
  const c = reads.at(-1);
  expect(c?.id).toBe("c");
  feed.setVisible(false);
  c?.resolve(line("c"));
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.view(Date.now()).chart).toBeUndefined();
  feed.stop();
});

test("a replay whose files could not be read is read again a minute later, not remembered as having none", async () => {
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
  const feed = start({
    readHomeList: () =>
      Promise.resolve({
        missions: [endedReplay("flown", 1)],
        reading: undefined,
      }),
    readAltitudeLines,
  });
  feed.wantChart();
  await vi.advanceTimersByTimeAsync(100);
  expect(feed.view(Date.now()).chart).toBeUndefined();
  there = true;
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(feed.view(Date.now()).chart?.length).toBeGreaterThan(0);
  feed.stop();
});

// What the first screen shows of the lead: what its mission page shows.
// Each row serves the flight's files, a step at a time, two minutes apart,
// to the feed and to a mission page's loader opened beside it, with the
// server 18 s ahead; both must hold the same state at the same present,
// and the first screen show the row's display.

interface Row {
  readonly name: string;
  /** The list's T-zero for the flight at each step, and its status file. */
  readonly steps: readonly {
    readonly listed: number | undefined;
    readonly status: MissionStatus;
    readonly files?: Readonly<Record<string, string>>;
  }[];
  readonly shown: Partial<LeadDisplay>;
}

/** A trajectory file named in another mission's folder: the load fails. */
const elsewhere = {
  ...countingTo(START + 20 * MINUTE),
  trajectoryFile: {
    path: "missions/other/trajectories-1.json",
    revision: 1,
    upgraded: [],
  },
};

/** The status file counted, of a newer version than this build reads. */
const newer = JSON.stringify({
  ...(JSON.parse(serializeStatusFile(counted)) as object),
  version: 2,
});

const ROWS: readonly Row[] = [
  {
    name: "counting, days ahead, outside its live window",
    steps: [{ listed: START + 2 * DAY, status: countingTo(START + 2 * DAY) }],
    shown: { kind: "next", tZeroMs: START + 2 * DAY, note: undefined },
  },
  {
    name: "counting, in its live window",
    steps: [{ listed: T45, status: counted }],
    shown: { kind: "live", tZeroMs: T45, note: undefined, showsPad: true },
  },
  {
    name: "a hold, at the held value",
    steps: [
      { listed: T45, status: counted },
      {
        listed: T45,
        status: liveStateStatus("holding", counted, START + 10 * MINUTE),
      },
    ],
    shown: { tZeroMs: T45, note: "hold", heldAtSeconds: -2100 },
  },
  {
    name: "a scrub that clears T-zero, the list still giving it",
    steps: [
      { listed: T45, status: counted },
      {
        listed: T45,
        status: liveStateStatus("scrubbed-no-t-zero", counted, START),
      },
    ],
    shown: { kind: "untimed", tZeroMs: undefined, note: "scrub" },
  },
  {
    name: "a T-zero the list has not caught up with",
    steps: [
      { listed: T45, status: countingTo(T45) },
      { listed: T45, status: countingTo(T25) },
    ],
    shown: { tZeroMs: T25, note: undefined },
  },
  {
    name: "an outcome the mission page cannot describe: its safe facts, no clock",
    steps: [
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
    shown: { tZeroMs: undefined, note: "not-shown" },
  },
  {
    name: "a load the mission page rejects: its error and Try again, no clock",
    steps: [
      {
        listed: START + 20 * MINUTE,
        status: elsewhere,
        files: {
          "missions/other/trajectories-1.json": serializeTrajectoryFile(
            testFiles().trajectories,
          ),
        },
      },
    ],
    shown: {
      kind: "untimed",
      tZeroMs: undefined,
      note: "problem",
      problem: { kind: "inconsistent" },
      recovery: { kind: "try-again", trying: false, tried: false },
    },
  },
  {
    name: "a status file newer than this build: Reload this page",
    steps: [
      { listed: T45, status: counted },
      {
        listed: T45,
        status: counted,
        files: { "missions/flight/status.json": newer },
      },
    ],
    shown: { tell: "reload", recovery: { kind: "reload" } },
  },
  {
    name: "lifted off a minute ago by its files, the list still Upcoming: live",
    steps: [{ listed: START - MINUTE, status: flown("Active", MINUTE) }],
    shown: {
      kind: "live",
      lifecycle: "Active",
      tZeroMs: START - MINUTE,
      showsPad: false,
    },
  },
  {
    name: "lifted off 40 minutes ago, past what its files cover: the replay",
    steps: [
      { listed: START - 40 * MINUTE, status: flown("Active", 40 * MINUTE) },
    ],
    shown: {
      kind: "ended",
      lifecycle: "Active",
      tZeroMs: START - 40 * MINUTE,
      showsPad: false,
    },
  },
  {
    name: "ended by its files, the list still Upcoming",
    steps: [{ listed: START + 10 * MINUTE, status: flown("Ended", MINUTE) }],
    shown: { kind: "ended", lifecycle: "Ended", showsPad: false },
  },
];

test.each(ROWS.map((row) => [row.name, row] as const))(
  "the first screen shows what the mission page shows: %s",
  async (_name, { steps, shown }) => {
    let [step] = steps;
    serve(
      () =>
        new Map([
          ...(step === undefined ? [] : flightFiles(step.status)),
          ...Object.entries(step?.files ?? {}),
        ]),
      18_000,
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
    const view = feed.view(Date.now());
    const lead = view.home?.lead;
    if (lead === undefined || lead.kind === "none") throw new Error("no lead");
    expect(view.lead?.state).toEqual(missionPage.state);
    expect(view.lead?.presentMs).toBe(missionPage.presentMs());
    expect(leadDisplay(lead, view.lead)).toMatchObject({
      ...shown,
      linkMessage: "home.openMission",
    });
    feed.stop();
    missionPage.close();
  },
);

test("Try again on the first screen asks the lead's loader", async () => {
  serve(
    () =>
      new Map<string, Served>([
        ["missions/flight/mission.json", missionFileOf("flight")],
        ["missions/flight/status.json", serializeStatusFile(elsewhere)],
      ]),
  );
  const feed = start(
    listReaders(() => [upcoming("flight", START + 20 * MINUTE)]).readers,
  );
  await vi.advanceTimersByTimeAsync(100);
  expect(feed.view(Date.now()).lead?.state).toMatchObject({ phase: "failed" });
  feed.retryLead();
  expect(feed.view(Date.now()).lead?.state).toMatchObject({ trying: true });
  feed.stop();
});

test("without its files: an Upcoming lead is shown loading, an Active one with its state, never live", () => {
  // An Upcoming lead whose files are still on their way, or that the feed
  // has not yet opened the loader on, as when the clock alone has just
  // changed the lead: never the list's countdown.
  const alpha = { kind: "live", mission: upcoming("alpha", T25) } as const;
  const loading = { kind: "untimed", tZeroMs: undefined, note: "loading" };
  expect(
    leadDisplay(alpha, {
      missionId: "alpha",
      state: { phase: "loading" },
      presentMs: START,
    }),
  ).toMatchObject(loading);
  expect(leadDisplay(alpha, undefined)).toMatchObject(loading);
  // An Active lead the list chose, whose files are not read: whether its
  // mission page opens live turns on them.
  const roman: MissionListEntry = {
    ...upcoming("roman", START - 90 * DAY),
    lifecycleState: "Active",
    liveWindowEndMissionClockSeconds: 200 * 24 * 60 * 60,
  };
  expect(
    leadDisplay({ kind: "live", mission: roman }, undefined),
  ).toMatchObject({
    kind: "active",
    lifecycle: "Active",
    tZeroMs: roman.tZeroMs,
    showsPad: false,
  });
});

// temporary: steers the 2026-12-01 home page decisions; remove at the
// next milestone.
test("no line says why the lead leads, and no link says whether a mission opens live or in replay", () => {
  // The maintainer's word on staging, 2026-12-01: "Better to not say
  // anything about it I think." Every link to a mission is its name or
  // "Open the mission".
  const home: Record<string, unknown> = en.home;
  for (const gone of [
    "nextAppears",
    "nextAppearsNamed",
    "viewLive",
    "openReplay",
  ]) {
    expect(Object.keys(home)).not.toContain(gone);
  }
  expect(home.openMission).toBe("Open the mission");
  for (const source of [flyingAndReplays, homePage]) {
    expect(source).not.toMatch(/home\.(nextAppears|viewLive|openReplay)/u);
  }
});
