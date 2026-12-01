// The home page's feed (home-feed.ts) driven at random, thousands of steps
// from fixed seeds, against an oracle: simple code, written here apart
// from the feed, that works out from the answers the feed should have
// taken which mission leads, what the lead's loader holds, which replay is
// charted and when the list's and the chart's reads fall due. After every
// step:
//
// - the view's lead and the chart match the oracle's, and the lead's
//   state is what the mission page's loader, opened on the lead, read
//   (within a second of a change of lead, the feed having yet to look);
// - no chart read is made for a replay that is not the oracle's, nor for
//   a chart already read; at most one list or chart read for one key is on
//   its way at once;
// - every list and chart read happens by its due time, with a tolerance
//   of the feed's one-second watch, and none before it, and never within
//   a second of the last of its kind, on the steady clock;
// - nothing is read while the tab is hidden, by the feed or by the lead's
//   loader.
//
// The lead's files are read by the mission page's own loader, when it
// will, from files a fake `fetch` serves as last published: status files
// written with the flight-model library's writer, counting, in a hold,
// scrubbed (the scrub naming the T-zero it canceled, or not, and with the
// file's T-zero cleared or kept), or with no timing, a mission file
// answered 404 and a status file 503 now and then. Charts are read by
// read-home.ts, from the mission page's test mission's files. The steps
// take in new status files published, the clock alone changing the lead,
// live windows opening with the server's time ahead of or behind this
// computer's (by its Date header), the device's clock set back or
// forward, chart reads failing, or answered 404 for a while, and then
// answering, and the tab hidden and shown.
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
import { createHomeFeed, MIN_GAP_MS } from "#lib/home/home-feed.js";
import type { HomeReaders } from "#lib/home/home-feed.js";
import { readAltitudeLines } from "#lib/home/read-home.js";
import type { ListRead } from "#lib/home/read-home.js";
import { COUNTDOWN_REPORTER } from "#lib/mission-page/live-state-files.js";
import {
  presentShownMs,
  serverClockAfter,
} from "#lib/mission-page/server-time.js";
import type {
  ServerClock,
  ServerTimeReading,
} from "#lib/mission-page/server-time.js";
import { testFiles } from "#lib/mission-page/test-files.js";

const START = Date.parse("2026-12-01T12:00:00Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const LIST_EVERY = MINUTE;
const STATUS_LIVE_EVERY = 5 * SECOND;
const STATUS_EVERY = MINUTE;
const CHART_RETRY = MINUTE;
/** The feed looks again at least every second; a step is a quarter of one. */
const TOLERANCE = 1300;
const SUBSTEP = 250;
/**
 * The missions of one run, named for its seed: read-home.ts finds a
 * mission's status file through its mission file once for the page, so
 * each run has missions of its own, and runs alone as in a set.
 */
const idsOf = (seed: number) =>
  ["m0", "m1", "m2", "m3", "m4"].map((name) => `${name}-${String(seed)}`);
const ROOT = new URL("https://example.org/published/v1/");
/**
 * Where a chart's files are served from in these tests: apart from the
 * lead's, which the lead's loader reads when it will, so that the two
 * never meet.
 */
const CHART_ROOT = new URL("https://charts.example.org/published/v1/");

/** A small seeded generator (mulberry32), so a failure can be run again. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// What a status file says, as the oracle wrote it: so the oracle knows,
// without reading it back, what the countdown is and which attempt it
// belongs to.

type Scenario =
  | {
      readonly state: "counting";
      readonly lifecycle: "Upcoming" | "Active";
      readonly tZeroMs: number;
      /** A scrub of an earlier attempt, still on record. */
      readonly earlierScrubMs: number | undefined;
    }
  | {
      readonly state: "holding";
      readonly tZeroMs: number;
      readonly heldAtSeconds: number;
    }
  | {
      readonly state: "scrubbed";
      /** The file's own T-zero: kept, or cleared. */
      readonly tZeroMs: number | undefined;
      /** The T-zero the scrub canceled, where it names one. */
      readonly canceledTZeroMs: number | undefined;
    }
  | { readonly state: "timing-unavailable" };

const lifecycleOf = (scenario: Scenario) =>
  scenario.state === "counting" ? scenario.lifecycle : "Upcoming";

function statusFileOf(scenario: Scenario): string {
  const base = {
    missionFileRevision: 1,
    sourcesLastAnsweredMs: {},
  };
  const scrub = (canceledTZeroMs: number | undefined) => ({
    kind: "scrub" as const,
    reportedBy: COUNTDOWN_REPORTER,
    ...(canceledTZeroMs === undefined ? {} : { canceledTZeroMs }),
  });
  let status: MissionStatus;
  switch (scenario.state) {
    case "counting":
      status = {
        ...base,
        lifecycleState: scenario.lifecycle,
        tZeroMs: scenario.tZeroMs,
        tZeroPrecision: "second",
        timingSource: "spacex-countdown",
        outcomes:
          scenario.earlierScrubMs === undefined
            ? []
            : [scrub(scenario.earlierScrubMs)],
      };
      break;
    case "holding":
      status = {
        ...base,
        lifecycleState: "Upcoming",
        tZeroMs: scenario.tZeroMs,
        tZeroPrecision: "second",
        hold: { missionClockSeconds: scenario.heldAtSeconds },
        timingSource: "spacex-countdown",
        outcomes: [],
      };
      break;
    case "scrubbed":
      status = {
        ...base,
        lifecycleState: "Upcoming",
        ...(scenario.tZeroMs === undefined
          ? { timingSource: "none" }
          : {
              tZeroMs: scenario.tZeroMs,
              tZeroPrecision: "second",
              timingSource: "spacex-countdown",
            }),
        outcomes: [scrub(scenario.canceledTZeroMs)],
      };
      break;
    case "timing-unavailable":
      status = {
        ...base,
        lifecycleState: "Upcoming",
        timingSource: "none",
        outcomes: [],
      };
      break;
  }
  return serializeStatusFile(status);
}

// The published files a read is answered from: each mission's mission
// file, and a replay's status and trajectory files, from the mission
// page's test mission.
const test_ = testFiles();
const missionPath = (id: string) => `missions/${id}/mission.json`;
const statusPath = (id: string) => `missions/${id}/status.json`;
const trajectoryPath = (id: string) => `missions/${id}/trajectories-1.json`;
const missionFileOf = (id: string) =>
  serializeMissionFile({
    ...test_.mission,
    missionId: id,
    statusFile: statusPath(id),
  });
const replayFilesOf = (id: string): [string, string][] => [
  [missionPath(id), missionFileOf(id)],
  [
    statusPath(id),
    serializeStatusFile({
      ...test_.status,
      trajectoryFile: { path: trajectoryPath(id), revision: 1, upgraded: [] },
    }),
  ],
  [trajectoryPath(id), serializeTrajectoryFile(test_.trajectories)],
];

// The oracle's own reading of the rules (docs/spec/site.md, "Pages", Home).

interface OracleLead {
  readonly kind: "live" | "next" | "active" | "untimed" | "ended";
  readonly mission: MissionListEntry;
}

/** The lead from the list alone, by the maintainer's order, and the replay charted. */
function oracleView(
  list: readonly MissionListEntry[],
  now: number,
): {
  lead: OracleLead | undefined;
  showcase: string | undefined;
} {
  const t = (entry: MissionListEntry) => entry.tZeroMs;
  const byName = (a: MissionListEntry, b: MissionListEntry) =>
    a.name < b.name
      ? -1
      : a.name > b.name
        ? 1
        : a.missionId < b.missionId
          ? -1
          : a.missionId > b.missionId
            ? 1
            : 0;
  const latestFirst = (a: MissionListEntry, b: MissionListEntry) =>
    (t(b) ?? -Infinity) - (t(a) ?? -Infinity) || byName(a, b);
  const live = list
    .filter((entry) => {
      if (entry.lifecycleState === "Ended") return false;
      const tz = t(entry);
      const end = entry.liveWindowEndMissionClockSeconds;
      return (
        tz !== undefined &&
        end !== undefined &&
        now >= tz - HOUR &&
        now <= tz + end * 1000
      );
    })
    .sort(
      (a, b) =>
        Math.abs((t(a) ?? 0) - now) - Math.abs((t(b) ?? 0) - now) ||
        byName(a, b),
    );
  const ahead = list
    .filter(
      (entry) =>
        entry.lifecycleState === "Upcoming" &&
        t(entry) !== undefined &&
        (t(entry) ?? 0) >= now,
    )
    .sort((a, b) => (t(a) ?? 0) - (t(b) ?? 0) || byName(a, b));
  const active = list
    .filter((entry) => entry.lifecycleState === "Active")
    .sort(latestFirst);
  const untimed = list
    .filter(
      (entry) => entry.lifecycleState === "Upcoming" && !ahead.includes(entry),
    )
    .sort(latestFirst);
  const ended = list
    .filter((entry) => entry.lifecycleState === "Ended")
    .sort(latestFirst);
  const lead: OracleLead | undefined =
    live[0] !== undefined
      ? { kind: "live", mission: live[0] }
      : ahead[0] !== undefined
        ? { kind: "next", mission: ahead[0] }
        : active[0] !== undefined
          ? { kind: "active", mission: active[0] }
          : untimed[0] !== undefined
            ? { kind: "untimed", mission: untimed[0] }
            : ended[0] !== undefined
              ? { kind: "ended", mission: ended[0] }
              : undefined;
  const showcase = ended.find(({ reviewed }) => reviewed === true)?.missionId;
  return { lead, showcase };
}

type Kind = "list" | "status" | "chart";

interface Request {
  readonly kind: Kind;
  readonly key: string;
  readonly order: number;
  readonly askedAtMs: number;
  readonly signal: AbortSignal;
  readonly entry: MissionListEntry | undefined;
  aborted: boolean;
  settle(value: unknown): void;
  fail(): void;
}

/** What a request's address answers: a file's text, or a status code. */
type Served = string | 404 | 503;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  // A file that is not one is refused with a word to the console; these
  // tests serve many.
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  // The lead's loader, the mission page's own, as the browser keeps it.
  vi.spyOn(Math, "random").mockReturnValue(1);
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { visibilityState: "visible" }),
  );
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("navigator", { onLine: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Fixed seeds, and two found to chart a replay again while its first
// read is still on its way (seeds 116 and 127), which few runs reach. Set
// ORACLE_SEEDS to a count to run that many other seeds instead.
const SEED_COUNT = (import.meta.env as Record<string, string | undefined>)
  .ORACLE_SEEDS;
const SEEDS =
  SEED_COUNT === undefined
    ? [20261201, 1, 7, 42, 1957, 116, 127]
    : Array.from({ length: Number(SEED_COUNT) }, (_, index) => index + 100);

test.each(SEEDS)(
  "matches the oracle over thousands of random steps, seed %i",
  async (seed) => {
    const pick = random(seed);
    const chance = (p: number) => pick() < p;
    const one = <T>(items: readonly T[]): T =>
      items[Math.floor(pick() * items.length)] as T;
    const mono = () => performance.now();
    const ids = idsOf(seed);
    const failures: string[] = [];
    const fail = (what: string) => {
      if (failures.length < 20) failures.push(`seed ${String(seed)}: ${what}`);
    };
    // How far the server's time, by its Date header, lies from this
    // computer's: the same for the whole run.
    const serverAheadMs = one([0, 18 * SECOND, -40 * SECOND, 2500]);

    // The files a fake fetch serves: for a chart's answer, the files set
    // as it is made; for the lead, read by the mission page's loader when
    // it will, each mission's files as last published (`published`), the
    // mission file answered 404 and the status file 503 now and then.
    let serving = new Map<string, Served>();
    const published = new Map<string, Scenario>();
    const firstScenario = (missionId: string): Scenario => {
      const scenario = randomScenario(missionId);
      published.set(missionId, scenario);
      return scenario;
    };
    const leadFile = (path: string): Served | undefined => {
      const match = /^missions\/([^/]+)\/(mission|status)\.json$/.exec(path);
      if (match === null) return undefined;
      const [, missionId = "", file] = match;
      if (!visible) fail(`${path} read while the tab is hidden`);
      if (file === "mission") {
        const answer = chance(0.05) ? 404 : missionFileOf(missionId);
        // A load begins: the loader is now on this mission.
        loaderOn = missionId;
        loaderState =
          answer === 404 ? { phase: "failed" } : { phase: "loading" };
        return answer;
      }
      loaderOn = missionId;
      if (chance(0.1)) {
        // No answer: a load fails; a reread keeps what is held.
        if (loaderState.phase !== "loaded") loaderState = { phase: "failed" };
        return 503;
      }
      const scenario = published.get(missionId) ?? firstScenario(missionId);
      loaderState = {
        phase: "loaded",
        state: scenario.state,
        lifecycle: lifecycleOf(scenario),
      };
      return statusFileOf(scenario);
    };
    vi.stubGlobal("fetch", (address: URL | string) => {
      const href = String(address);
      const served = href.startsWith(CHART_ROOT.href)
        ? (serving.get(href.slice(CHART_ROOT.href.length)) ?? 404)
        : (leadFile(href.slice(ROOT.href.length)) ?? 404);
      const date = new Date(Date.now() + serverAheadMs).toUTCString();
      return Promise.resolve(
        typeof served === "string"
          ? new Response(served, { status: 200, headers: { date } })
          : new Response("", { status: served, headers: { date } }),
      );
    });

    // What the oracle has taken.
    let list: readonly MissionListEntry[] | undefined;
    // The mission the lead's loader is on, by the files it asks for, and
    // what it holds of them: loading, failed, or the status file last
    // read, as the mission page's loader takes it.
    let loaderOn: string | undefined;
    /** Since when the lead has been another than the loader's, on show. */
    let loaderAwaySince: number | undefined;
    let loaderState:
      | { readonly phase: "loading" | "failed" }
      | {
          readonly phase: "loaded";
          readonly state: Scenario["state"];
          readonly lifecycle: MissionListEntry["lifecycleState"];
        } = { phase: "loading" };
    const charts = new Map<string, "lines" | "nothing">();
    let clock: ServerClock | undefined;
    let visible = true;
    let chartWanted = false;
    const heard = (reading: ServerTimeReading | undefined) => {
      if (reading !== undefined) clock = serverClockAfter(clock, reading);
    };
    const present = () => presentShownMs(clock, Date.now());

    // What the oracle knows of the reads.
    const requests: Request[] = [];
    let order = 0;
    const latest: Record<Kind, number> = { list: 0, status: 0, chart: 0 };
    const lastStart: Record<Kind, number> = {
      list: -Infinity,
      status: -Infinity,
      chart: -Infinity,
    };
    let listForcedAt: number | undefined = mono();

    // What is followed for the status file, and for the chart: the key,
    // whether the lead is live, and its schedule: since when a read is due
    // at once, and when it was last read for. A change is seen by the feed
    // at its next look; where changes come within a second of each other,
    // the feed may have looked at any of the states between, or at none,
    // and gone straight from one of them to what is now. So the oracle
    // keeps every schedule the feed may be on, each carried on through
    // later changes, and allows any of their due times until the next
    // read.
    interface Schedule {
      readonly since: number;
      readonly lastRead: number | undefined;
    }
    interface Followed {
      key: string | undefined;
      live: boolean;
      schedules: Schedule[];
      /** The states left within the last second, and when each was left. */
      recent: {
        readonly key: string | undefined;
        readonly live: boolean;
        readonly schedules: Schedule[];
        readonly at: number;
      }[];
    }
    const followedFrom = (): Followed => ({
      key: undefined,
      live: false,
      schedules: [{ since: mono(), lastRead: undefined }],
      recent: [],
    });
    const lead = followedFrom();
    const replay = followedFrom();

    const oracle = () => oracleView(list ?? [], present());
    /**
     * The rule for one change: a new key, or a live window opening, makes
     * a read due at once; a window closing keeps the last read, and the
     * slower cadence counts from it.
     */
    const across = (
      from: { key: string | undefined; live: boolean },
      schedule: Schedule,
      key: string | undefined,
      live: boolean,
    ): Schedule =>
      key !== from.key || (live && !from.live)
        ? { since: mono(), lastRead: undefined }
        : schedule;
    const change = (
      followed: Followed,
      key: string | undefined,
      live: boolean,
    ) => {
      if (key === followed.key && live === followed.live) return;
      const now = mono();
      followed.recent = followed.recent.filter(
        ({ at }) => now - at < MIN_GAP_MS,
      );
      const next = followed.schedules.map((schedule) =>
        across(followed, schedule, key, live),
      );
      for (const was of followed.recent) {
        next.push(
          ...was.schedules.map((schedule) => across(was, schedule, key, live)),
        );
      }
      followed.recent.push({
        key: followed.key,
        live: followed.live,
        schedules: followed.schedules,
        at: now,
      });
      followed.schedules = next.filter(
        (schedule, index) =>
          next.findIndex(
            (other) =>
              other.since === schedule.since &&
              other.lastRead === schedule.lastRead,
          ) === index,
      );
      followed.key = key;
      followed.live = live;
    };
    /**
     * Notes what the present and the answers taken make of the lead and the
     * replay; `looked` where the feed has just looked again, as it does
     * after each answer and each change asked of it, so that its loader
     * is on the lead, or on none, by now.
     */
    const follow = (looked = false) => {
      const view = oracle();
      const key =
        view.lead?.mission.lifecycleState === "Upcoming"
          ? view.lead.mission.missionId
          : undefined;
      if (looked && visible && key !== loaderOn) {
        loaderOn = undefined;
        loaderAwaySince = undefined;
      }
      // The feed opens the loader on the lead at its next look, within a
      // second while the tab is on show: a loader away from the lead that
      // long has been opened elsewhere, or on none.
      const now = mono();
      if (key === loaderOn) {
        loaderAwaySince = undefined;
      } else if (visible) {
        loaderAwaySince ??= now;
        if (now - loaderAwaySince >= MIN_GAP_MS) {
          loaderOn = undefined;
          loaderAwaySince = undefined;
        }
      }
      change(lead, key, view.lead?.kind === "live");
      change(replay, chartWanted ? view.showcase : undefined, false);
    };
    /** Due at once: the tab shown again; or a read made. */
    const restart = (followed: Followed, lastRead?: number) => {
      followed.schedules = [{ since: mono(), lastRead }];
      followed.recent = [];
    };

    /** When a read of a kind falls due, and the earliest it may come. */
    const dueOf = (kind: Kind): { earliest: number; due: number } => {
      const floor = lastStart[kind] + MIN_GAP_MS;
      if (kind === "list") {
        const due =
          listForcedAt !== undefined
            ? Math.max(listForcedAt, floor)
            : lastStart.list + LIST_EVERY;
        return { earliest: due, due };
      }
      const followed = kind === "status" ? lead : replay;
      const every =
        kind === "chart"
          ? CHART_RETRY
          : followed.live
            ? STATUS_LIVE_EVERY
            : STATUS_EVERY;
      const dues = followed.schedules.map(({ since, lastRead }) =>
        lastRead === undefined
          ? Math.max(since, floor)
          : Math.max(lastRead + every, floor),
      );
      return { earliest: Math.min(...dues), due: Math.max(...dues) };
    };

    const inFlight = (kind: Kind, key?: string) =>
      requests.filter(
        (r) =>
          r.kind === kind && !r.aborted && (key === undefined || r.key === key),
      );

    const request = <T>(kind: Kind, key: string, signal: AbortSignal) =>
      new Promise<T>((resolve, reject) => {
        follow(true);
        const now = mono();
        const { earliest } = dueOf(kind);
        if (now < earliest - 1) {
          fail(
            `${kind} read for ${key} ${String(Math.round(earliest - now))} ms early`,
          );
        }
        if (!visible) fail(`${kind} read for ${key} while the tab is hidden`);
        if (kind === "chart" && key !== replay.key) {
          fail(`chart read for ${key}, replay ${String(replay.key)}`);
        }
        if (kind === "chart" && charts.has(key)) {
          fail(`chart read for ${key}, already charted`);
        }
        if (inFlight(kind, key).length > 0) {
          fail(`a second ${kind} read for ${key} on its way`);
        }
        lastStart[kind] = now;
        if (kind === "list") listForcedAt = undefined;
        if (kind === "chart") restart(replay, now);
        const mine: Request = {
          kind,
          key,
          order: ++order,
          askedAtMs: Date.now(),
          signal,
          entry: list?.find(({ missionId }) => missionId === key),
          aborted: false,
          settle: (value: unknown) => {
            resolve(value as T);
          },
          fail: () => {
            reject(new Error("failed"));
          },
        };
        latest[kind] = mine.order;
        signal.addEventListener("abort", () => {
          mine.aborted = true;
        });
        requests.push(mine);
      });
    // Status files and charts are read by read-home.ts at the moment of
    // the answer, from the files then served; the request waits for it.
    const readers: HomeReaders = {
      readHomeList: (_root, signal) =>
        request<ListRead>("list", "list", signal),
      readAltitudeLines: (_root, missionId, signal) =>
        request("chart", missionId, signal),
    };
    /** Runs a read of read-home.ts to its end under the fake timers. */
    const realize = async <T>(reading: Promise<T>): Promise<T> => {
      const progress = { done: false };
      const settled = reading.finally(() => {
        progress.done = true;
      });
      for (let turn = 0; turn < 50 && !progress.done; turn += 1) {
        await vi.advanceTimersByTimeAsync(0);
      }
      return settled;
    };

    // Each mission is often listed as it was last time, so that the lead
    // and the replay charted can change and change back.
    const listed = new Map<string, MissionListEntry>();
    const randomEntry = (missionId: string): MissionListEntry => {
      const lifecycleState = one([
        "Upcoming",
        "Upcoming",
        "Upcoming",
        "Active",
        "Ended",
        "Ended",
      ] as const);
      const timed = lifecycleState !== "Upcoming" || chance(0.8);
      // Near the present, so that time alone moves leads across windows,
      // and in whole seconds, as a status file gives it.
      const tZeroMs =
        Math.round((present() + (pick() * 4 - 1.5) * HOUR) / SECOND) * SECOND;
      return {
        missionId,
        name: missionId,
        lifecycleState,
        ...(timed ? { tZeroMs } : {}),
        ...(timed && lifecycleState !== "Ended"
          ? { liveWindowEndMissionClockSeconds: 600 }
          : {}),
        missionFile: missionPath(missionId),
        reviewed: chance(0.5),
      };
    };
    const randomList = (): MissionListEntry[] =>
      ids
        .filter(() => chance(0.75))
        .map((missionId) => {
          const previous = listed.get(missionId);
          if (previous !== undefined && chance(0.6)) return previous;
          const entry = randomEntry(missionId);
          listed.set(missionId, entry);
          return entry;
        });
    const randomScenario = (missionId: string): Scenario => {
      // The list's T-zero half the time, which the list may later move on
      // from; another near the present otherwise.
      const listed = list?.find(
        (entry) => entry.missionId === missionId,
      )?.tZeroMs;
      const near = () =>
        Math.round((present() + (pick() * 3 - 0.5) * HOUR) / SECOND) * SECOND;
      const attempt = () =>
        listed !== undefined && chance(0.5) ? listed : near();
      switch (one(["counting", "holding", "scrubbed", "none"] as const)) {
        case "counting": {
          // A scrub stays on record only while the mission is Upcoming.
          const upcoming = chance(0.9);
          return {
            state: "counting",
            lifecycle: upcoming ? "Upcoming" : "Active",
            tZeroMs: attempt(),
            earlierScrubMs:
              upcoming && chance(0.3) ? near() - 2 * HOUR : undefined,
          };
        }
        case "holding":
          return {
            state: "holding",
            tZeroMs: attempt(),
            heldAtSeconds: -Math.round(pick() * 1800),
          };
        case "scrubbed": {
          const canceled = attempt();
          // As the countdown file clears its T-zero, or keeps the one it
          // canceled, and names it or not.
          return chance(0.5)
            ? {
                state: "scrubbed",
                tZeroMs: undefined,
                canceledTZeroMs: canceled,
              }
            : {
                state: "scrubbed",
                tZeroMs: canceled,
                canceledTZeroMs: chance(0.7) ? canceled : undefined,
              };
        }
        case "none":
          return { state: "timing-unavailable" };
      }
    };

    const feed = createHomeFeed({
      root: ROOT,
      readers,
      now: () => Date.now(),
      monotonic: mono,
      onChange: () => undefined,
    });

    const checkView = (when: string) => {
      if (list === undefined) return;
      const view = feed.view(Date.now());
      if (Math.abs(view.presentMs - present()) > 1) {
        fail(`${when}: present ${String(view.presentMs - present())} ms off`);
      }
      const expected = oracle();
      const got = view.home?.lead;
      const gotLead =
        got === undefined || got.kind === "none"
          ? "none"
          : `${got.kind} ${got.mission.missionId}`;
      const wantLead =
        expected.lead === undefined
          ? "none"
          : `${expected.lead.kind} ${expected.lead.mission.missionId}`;
      if (gotLead !== wantLead)
        fail(`${when}: lead ${gotLead}, oracle ${wantLead}`);
      // The lead's loader, once the feed has opened it on the lead, holds
      // what the oracle says it read; before, the view gives none.
      const gotState =
        view.lead === undefined
          ? "none"
          : `${view.lead.missionId} ${
              view.lead.state.phase === "loaded"
                ? view.lead.state.view.show === "mission"
                  ? `loaded ${view.lead.state.view.mission.countdown.state} ${view.lead.state.view.mission.lifecycle}`
                  : "safe-facts"
                : view.lead.state.phase
            }`;
      const leadMission = expected.lead?.mission;
      const wantState =
        leadMission?.lifecycleState === "Upcoming" &&
        loaderOn === leadMission.missionId
          ? `${loaderOn} ${
              loaderState.phase === "loaded"
                ? `loaded ${loaderState.state} ${loaderState.lifecycle}`
                : loaderState.phase
            }`
          : "none";
      // Within a second of a change of lead, the feed may not have looked
      // yet: the loader still on the last lead, or on none.
      const loaderMoving =
        loaderAwaySince !== undefined ||
        lead.recent.some(({ at }) => mono() - at < MIN_GAP_MS);
      const heldByLoader =
        loaderOn === undefined
          ? "none"
          : `${loaderOn} ${
              loaderState.phase === "loaded"
                ? `loaded ${loaderState.state} ${loaderState.lifecycle}`
                : loaderState.phase
            }`;
      if (
        gotState !== wantState &&
        !(loaderMoving && (gotState === "none" || gotState === heldByLoader))
      ) {
        fail(`${when}: lead ${gotState}, oracle ${wantState}`);
      }
      const wantChart =
        expected.showcase === undefined
          ? "unread"
          : (charts.get(expected.showcase) ?? "unread");
      const gotChart =
        view.chart === undefined
          ? "unread"
          : view.chart === null
            ? "nothing"
            : "lines";
      if (gotChart !== wantChart) {
        fail(`${when}: chart ${gotChart}, oracle ${wantChart}`);
      }
    };

    const checkDue = (when: string) => {
      if (!visible) {
        // Nothing is read while hidden: the list's and the chart's reads
        // are checked as they are asked for, the lead's by the fetch.
        return;
      }
      const now = mono();
      const missed = (kind: Kind, what: string) => {
        const { due } = dueOf(kind);
        if (now > due + TOLERANCE) {
          fail(
            `${when}: ${what} missed, due ${String(Math.round(now - due))} ms ago`,
          );
        }
      };
      if (inFlight("list").length === 0) missed("list", "list read");
      if (
        replay.key !== undefined &&
        !charts.has(replay.key) &&
        inFlight("chart", replay.key).length === 0
      ) {
        missed("chart", `chart read for ${replay.key}`);
      }
    };

    const advance = async (ms: number) => {
      for (let done = 0; done < ms; done += SUBSTEP) {
        await vi.advanceTimersByTimeAsync(Math.min(SUBSTEP, ms - done));
        follow();
        checkDue("after time");
      }
    };

    /** Answers one read, as the oracle says the feed must take it or not. */
    const answer = async (read: Request) => {
      requests.splice(requests.indexOf(read), 1);
      if (read.aborted || chance(0.15)) {
        read.fail();
        await vi.advanceTimersByTimeAsync(0);
        follow(true);
        return;
      }
      if (read.kind === "list") {
        follow();
        const current = visible && read.order === latest.list;
        const value: ListRead = chance(0.1)
          ? "unreadable"
          : {
              missions: randomList(),
              reading: {
                dateMs:
                  Math.floor((Date.now() + serverAheadMs) / SECOND) * SECOND,
                ageSeconds: 0,
                askedAtMs: read.askedAtMs,
                answeredAtMs: Date.now(),
              },
            };
        if (current) {
          if (typeof value === "object") {
            heard(value.reading);
            list = value.missions;
          } else {
            list ??= [];
          }
        }
        read.settle(value);
      } else {
        // Lines, nothing to draw, or a failure to read the files: no
        // answer, or a mission file answered 404 for a while.
        const outcome = one([
          "lines",
          "lines",
          "lines",
          "nothing",
          "404",
          "503",
        ] as const);
        serving = new Map<string, Served>(replayFilesOf(read.key));
        if (outcome === "nothing") serving.set(missionPath(read.key), "{}");
        if (outcome === "404") serving.set(missionPath(read.key), 404);
        if (outcome === "503") serving.set(statusPath(read.key), 503);
        const value = await realize(
          readAltitudeLines(CHART_ROOT, read.key, read.signal),
        ).catch(() => undefined);
        follow();
        const current =
          !read.signal.aborted && visible && read.order === latest.chart;
        if (
          current &&
          read.key === replay.key &&
          (outcome === "lines" || outcome === "nothing")
        ) {
          charts.set(read.key, outcome);
        }
        read.settle(value);
      }
      await vi.advanceTimersByTimeAsync(0);
      follow(true);
    };

    for (let step = 0; step < 2500 && failures.length === 0; step += 1) {
      const roll = pick();
      if (roll < 0.35) {
        await advance(Math.round(pick() * 15_000));
      } else if (roll < 0.43) {
        // A new status file published for a mission, which the lead's
        // loader reads at its next poll.
        const missionId = one(ids);
        published.set(missionId, randomScenario(missionId));
      } else if (roll < 0.75 && requests.length > 0) {
        // Chart files are slow to come, so that the replay charted can
        // change while they are on their way.
        const quick = requests.filter(({ kind }) => kind !== "chart");
        await answer(one(quick.length > 0 && chance(0.9) ? quick : requests));
      } else if (roll < 0.83) {
        visible = !visible;
        // Shown again, everything is due at once; noted before the feed
        // is told, since it reads at once.
        if (visible) {
          listForcedAt = mono();
          restart(lead);
          restart(replay);
        }
        // As the browser tells it, to the lead's loader, and as the page
        // tells it, to the feed.
        Object.assign(document, {
          visibilityState: visible ? "visible" : "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
        feed.setVisible(visible);
        await vi.advanceTimersByTimeAsync(0);
        // Shown again, the feed looks at once.
        follow(true);
      } else if (roll < 0.9) {
        if (!chartWanted) {
          chartWanted = true;
          feed.wantChart();
          follow(true);
          await vi.advanceTimersByTimeAsync(0);
        }
      } else {
        // The device's clock set back, up to half an hour, or forward.
        vi.setSystemTime(
          Date.now() +
            (chance(0.7) ? -1 : 1) * Math.round(pick() * 30) * MINUTE,
        );
        follow();
      }
      checkView(`step ${String(step)}`);
      checkDue(`step ${String(step)}`);
    }
    feed.stop();
    expect(failures).toEqual([]);
  },
);
