// The mission page's loader, joined to a stubbed `fetch` and fake timers:
// when it reads, what it keeps, and what it shows. No network.
import type { MissionStatus } from "@open-launch-tracker/flight-model";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  BACK_OFF_CEILING_MS,
  POLL_INTERVAL_MS,
} from "#lib/mission-page/live-window.js";
import { createMissionLoader } from "#lib/mission-page/mission-loader.svelte.js";
import {
  MISSION_ID,
  MISSION_PATH,
  NOT_FOUND,
  published,
  STATUS_PATH,
  testFiles,
  trajectoryPath,
  UNREACHABLE,
} from "#lib/mission-page/test-files.js";
import type { Answer, TestFiles } from "#lib/mission-page/test-files.js";
import { READ_WITHIN_MS } from "#lib/published/read-file.js";

const ROOT = "https://data.example.org/v1/";

/** An answer that never comes. */
const STALLED = { outcome: "stalled" } as const;

/** What an address answers with in these tests: or a response when it comes. */
type Served = Answer | typeof STALLED | Promise<Response>;

/** What the published area answers, by path, as a test changes it. */
let answers = new Map<string, Served>();
/** The paths asked for, in order. */
let requests: string[] = [];
/**
 * How far the server's clock is ahead of this computer's, in milliseconds;
 * each answer then carries the server's time, as `Date` does. Undefined
 * sends none.
 */
let serverAheadMs: number | undefined;
/** The `Age` each answer carries, in seconds; undefined sends none. */
let ageSeconds: number | undefined;

/** The test mission, Active, in its live window: lifted off a minute ago. */
function activeFiles(): TestFiles {
  const files = testFiles();
  return {
    ...files,
    status: {
      ...files.status,
      lifecycleState: "Active",
      tZeroMs: Date.now() - 60_000,
    },
  };
}

/**
 * The test mission counting down to T-zero 40 minutes away: in its live
 * window for over an hour.
 */
function countdownFiles(): TestFiles {
  const files = testFiles();
  return {
    ...files,
    status: {
      ...files.status,
      lifecycleState: "Upcoming",
      timingSource: "spacex-countdown",
      tZeroMs: Date.now() + 40 * 60_000,
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 10, 13, 22, 1, 0) });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  // The upper end of every draw, so that the waits are exact.
  vi.spyOn(Math, "random").mockReturnValue(1);
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { visibilityState: "visible" }),
  );
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("navigator", { onLine: true });
  answers = new Map();
  requests = [];
  serverAheadMs = undefined;
  ageSeconds = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn((address: URL) => {
      const path = address.href.slice(ROOT.length);
      requests.push(path);
      const answer = answers.get(path) ?? NOT_FOUND;
      if (typeof answer === "string") {
        const headers = new Headers();
        if (serverAheadMs !== undefined) {
          headers.set(
            "date",
            new Date(Date.now() + serverAheadMs).toUTCString(),
          );
        }
        if (ageSeconds !== undefined) headers.set("age", String(ageSeconds));
        return Promise.resolve(new Response(answer, { headers }));
      }
      if (answer instanceof Promise) return answer;
      switch (answer.outcome) {
        case "stalled":
          return new Promise<Response>(() => undefined);
        case "not-found":
          return Promise.resolve(new Response("", { status: 404 }));
        case "unreachable":
          return Promise.resolve(new Response("", { status: 503 }));
      }
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A loader with a mission open, once its first load has ended. */
async function opened(
  files: TestFiles,
  missionId = MISSION_ID,
  holdUpdates = false,
) {
  answers = new Map([...answers, ...published(files)]);
  const loader = createMissionLoader(() => new URL(ROOT), { holdUpdates });
  loader.open(missionId);
  await vi.advanceTimersByTimeAsync(0);
  requests = [];
  return loader;
}

/** The paths asked for over the next `ms`, and then forgotten. */
async function requestsOver(ms: number): Promise<string[]> {
  await vi.advanceTimersByTimeAsync(ms);
  const made = requests;
  requests = [];
  return made;
}

test("reads the status file again every 5 seconds inside the live window and every 60 outside it, and a poll that finds nothing changed changes nothing", async () => {
  const live = await opened(activeFiles());
  expect(live.state).toMatchObject({
    phase: "loaded",
    view: { show: "mission" },
  });
  const shown = live.state;
  expect(await requestsOver(POLL_INTERVAL_MS.inLiveWindow - 1)).toEqual([]);
  expect(await requestsOver(1)).toEqual([STATUS_PATH]);
  expect(await requestsOver(POLL_INTERVAL_MS.inLiveWindow)).toEqual([
    STATUS_PATH,
  ]);
  // Nothing changed, so nothing was replaced.
  expect(live.state).toBe(shown);
  live.close();

  const ended = await opened(testFiles());
  expect(await requestsOver(POLL_INTERVAL_MS.otherwise - 1)).toEqual([]);
  expect(await requestsOver(1)).toEqual([STATUS_PATH]);
  ended.close();
});

test("backs off while reads fail, each wait drawn from the upper half of its own, up to its ceiling, and goes back to the usual cadence at the first good answer", async () => {
  const files = countdownFiles();
  const loader = await opened(files);
  answers.set(STATUS_PATH, UNREACHABLE);
  // The usual wait, then twice as long after each failure in a row.
  const waits = [5_000, 10_000, 20_000, 40_000, 80_000, 160_000];
  for (const wait of waits) {
    expect(await requestsOver(wait - 1)).toEqual([]);
    expect(await requestsOver(1)).toEqual([STATUS_PATH]);
  }
  expect(loader.state).toMatchObject({ tell: "may-be-out-of-date" });
  // No longer than the ceiling.
  expect(await requestsOver(BACK_OFF_CEILING_MS - 1)).toEqual([]);
  expect(await requestsOver(1)).toEqual([STATUS_PATH]);
  // The area answers again: the next read is the usual wait away.
  answers = new Map(published(files));
  expect(await requestsOver(BACK_OFF_CEILING_MS)).toEqual([STATUS_PATH]);
  expect(loader.state).toMatchObject({ tell: undefined });
  expect(await requestsOver(POLL_INTERVAL_MS.inLiveWindow)).toEqual([
    STATUS_PATH,
  ]);
  loader.close();

  // At the bottom of the draw: twice the usual wait, at the bottom of its
  // upper half, is the usual wait.
  vi.mocked(Math.random).mockReturnValue(0);
  const drawn = await opened(activeFiles());
  answers.set(STATUS_PATH, UNREACHABLE);
  expect(await requestsOver(5_000)).toEqual([STATUS_PATH]);
  expect(await requestsOver(4_999)).toEqual([]);
  expect(await requestsOver(1)).toEqual([STATUS_PATH]);
  drawn.close();
});

test("a page that has met files newer than it understands reads nothing more", async () => {
  const files = activeFiles();
  const loader = await opened(files);
  const newer = JSON.stringify({
    ...(JSON.parse(published(files).get(STATUS_PATH) as string) as object),
    version: 2,
  });
  answers.set(STATUS_PATH, newer);
  expect(await requestsOver(5_000)).toEqual([STATUS_PATH]);
  expect(loader.state).toMatchObject({ phase: "loaded", tell: "reload" });
  expect(await requestsOver(3_600_000)).toEqual([]);
  loader.close();
});

test("a load whose answer stalls fails at the deadline, and a read given up never holds up the next", async () => {
  answers = new Map<string, Served>([
    ...published(testFiles()),
    [STATUS_PATH, STALLED],
  ]);
  const loader = createMissionLoader(() => new URL(ROOT));
  loader.open(MISSION_ID);
  await vi.advanceTimersByTimeAsync(READ_WITHIN_MS - 1);
  expect(loader.state).toEqual({ phase: "loading" });
  await vi.advanceTimersByTimeAsync(1);
  expect(loader.state).toMatchObject({
    phase: "failed",
    problem: { kind: "unreachable" },
  });

  // The next try stalls too, and the viewer tries again meanwhile: the
  // stalled read is given up, and the new one is made at once.
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS.otherwise * 2);
  requests = [];
  answers = new Map(published(testFiles()));
  loader.retry();
  await vi.advanceTimersByTimeAsync(0);
  expect(loader.state).toMatchObject({ phase: "loaded" });

  // While loading, the connection comes back: the read in hand is given up
  // for a new one.
  answers.set(STATUS_PATH, STALLED);
  loader.open("another-mission");
  loader.open(MISSION_ID);
  await vi.advanceTimersByTimeAsync(1000);
  expect(loader.state).toEqual({ phase: "loading" });
  answers = new Map(published(testFiles()));
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(0);
  expect(loader.state).toMatchObject({ phase: "loaded" });
  loader.close();
});

test("opening another mission ignores the late answer for the last", async () => {
  const other = testFiles();
  const otherId = "test-flight-2";
  const otherFiles: TestFiles = {
    ...other,
    mission: {
      ...other.mission,
      missionId: otherId,
      name: "Test Flight 2",
      statusFile: `missions/${otherId}/status.json`,
    },
    status: {
      ...other.status,
      trajectoryFile: {
        path: `missions/${otherId}/trajectories-1.json`,
        revision: 1,
        upgraded: [],
      },
    } satisfies MissionStatus,
  };
  // The first mission's status file answers only when the test says.
  let answerFirst: (response: Response) => void = () => undefined;
  const firstStatus = new Promise<Response>((resolve) => {
    answerFirst = resolve;
  });
  answers = new Map<string, Served>([
    ...published(testFiles()),
    [STATUS_PATH, firstStatus],
    ...[...published(otherFiles)].map(
      ([path, answer]) =>
        [path.replace(MISSION_ID, otherId), answer] as [string, Answer],
    ),
  ]);
  const loader = createMissionLoader(() => new URL(ROOT));
  loader.open(MISSION_ID);
  await vi.advanceTimersByTimeAsync(0);
  loader.open(otherId);
  await vi.advanceTimersByTimeAsync(0);
  expect(loader.state).toMatchObject({
    phase: "loaded",
    view: { mission: { name: "Test Flight 2" } },
  });
  const shown = loader.state;
  answerFirst(new Response(published(testFiles()).get(STATUS_PATH) as string));
  await vi.advanceTimersByTimeAsync(0);
  expect(loader.state).toBe(shown);
  loader.close();
});

test("says what is shown may be out of date while the mission file is behind its status file, until a read brings it level", async () => {
  const files = activeFiles();
  const status = { ...files.status, missionFileRevision: 2 };
  // A cache still serves the first revision of the mission file.
  const loader = await opened({ ...files, status });
  expect(loader.state).toMatchObject({ tell: "mission-file-behind" });
  expect(await requestsOver(5_000)).toEqual([STATUS_PATH, MISSION_PATH]);
  expect(loader.state).toMatchObject({ tell: "mission-file-behind" });
  // The second revision arrives, with the catch marked not flown.
  const mission = {
    ...files.mission,
    revision: 2,
    events: files.mission.events.map((event) =>
      event.name === "stage-separation"
        ? { ...event, flownState: "flown-differently" as const }
        : event,
    ),
  };
  answers = new Map(published({ ...files, mission, status }));
  expect(await requestsOver(5_000)).toEqual([STATUS_PATH, MISSION_PATH]);
  expect(loader.state).toMatchObject({ tell: undefined });
  loader.close();
});

test("judges the live window, and hands the player the present, by the server's time, not a wrong clock's", async () => {
  // This computer's clock is 15 minutes slow. By the server the mission
  // lifted off 1000 s ago, past its live window, which ends at 250 s; by
  // this computer only 100 s ago, inside it.
  serverAheadMs = 15 * 60_000;
  const serverNowMs = Date.now() + serverAheadMs;
  const files = activeFiles();
  const loader = await opened({
    ...files,
    status: { ...files.status, tZeroMs: serverNowMs - 1_000_000 },
  });
  expect(loader.presentMs()).toBe(serverNowMs);
  // Read at the slow cadence of a mission outside its live window.
  expect(await requestsOver(POLL_INTERVAL_MS.otherwise - 1)).toEqual([]);
  expect(await requestsOver(1)).toEqual([STATUS_PATH]);
  // A cache that gives the time of its answer as Date, as Cloudflare does,
  // with Age 4: the present stays at Date, not 4 seconds past it.
  ageSeconds = 4;
  expect(await requestsOver(POLL_INTERVAL_MS.otherwise)).toEqual([STATUS_PATH]);
  expect(await requestsOver(POLL_INTERVAL_MS.otherwise)).toEqual([STATUS_PATH]);
  expect(loader.presentMs()).toBe(Date.now() + 15 * 60_000);
  ageSeconds = undefined;
  // A clock set right is taken at once, at the next read.
  serverAheadMs = 0;
  expect(await requestsOver(POLL_INTERVAL_MS.otherwise)).toEqual([STATUS_PATH]);
  expect(loader.presentMs()).toBe(Date.now());
  loader.close();
});

test("the stream's link appears and goes at the edges of the live window, not at the next read", async () => {
  const files = testFiles();
  const mission = {
    ...files.mission,
    officialStream: { url: "https://www.spacex.com/launches/test-flight-1" },
  };
  // Counting down to a T-zero an hour and 30 seconds away: the live window
  // opens in 30 seconds, and the next read is a minute away.
  const loader = await opened({
    ...files,
    mission,
    status: {
      ...files.status,
      lifecycleState: "Upcoming",
      timingSource: "spacex-countdown",
      tZeroMs: Date.now() + 3_630_000,
    },
  });
  const stream = () =>
    loader.state.phase === "loaded"
      ? loader.state.notes.officialStream
      : undefined;
  expect(stream()).toBeUndefined();
  expect(await requestsOver(29_999)).toEqual([]);
  expect(stream()).toBeUndefined();
  expect(await requestsOver(1)).toEqual([]);
  expect(stream()).toMatchObject({ host: "www.spacex.com" });
  loader.close();

  // Lifted off 200 seconds ago; the window ends at 250 s, in 50 seconds,
  // while reads fail and back off.
  const active = activeFiles();
  const lifting = await opened({
    ...active,
    mission,
    status: { ...active.status, tZeroMs: Date.now() - 200_000 },
  });
  const linked = () =>
    lifting.state.phase === "loaded"
      ? lifting.state.notes.officialStream
      : undefined;
  answers.set(STATUS_PATH, UNREACHABLE);
  expect(linked()).toMatchObject({ host: "www.spacex.com" });
  // Reads at 5, 15 and 35 seconds, and none at the edge.
  expect(await requestsOver(50_000)).toHaveLength(3);
  expect(linked()).toMatchObject({ host: "www.spacex.com" });
  expect(await requestsOver(1)).toEqual([]);
  expect(linked()).toBeUndefined();
  lifting.close();
});

/** The files with the trajectory file at a later revision. */
function withTrajectories(files: TestFiles, revision: number): TestFiles {
  return {
    ...files,
    status: {
      ...files.status,
      trajectoryFile: {
        path: trajectoryPath(revision),
        revision,
        upgraded: [],
      },
    },
  };
}

test("holding updates: a mission file reporting a vehicle not at its planned end is shown at once, though the viewer chose Not now", async () => {
  const files = activeFiles();
  const loader = await opened(files, MISSION_ID, true);
  answers = new Map(published(withTrajectories(files, 2)));
  await requestsOver(5_000);
  expect(loader.update.notice).toEqual({ state: "ready" });
  loader.notNow();
  expect(loader.update.notice).toEqual({ state: "waiting" });
  // The ship's landing is reported not successful: the ship is drawn only
  // to staging, in a new trajectory file and mission file.
  const reported = withTrajectories(files, 3);
  const mission = {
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
  answers = new Map(
    published({
      ...reported,
      mission,
      status: { ...reported.status, missionFileRevision: 2 },
    }),
  );
  expect(await requestsOver(5_000)).toEqual([
    STATUS_PATH,
    MISSION_PATH,
    trajectoryPath(3),
  ]);
  expect(loader.update.notice).toEqual({
    state: "shown",
    forced: { kind: "report", vehicleIds: ["ship"] },
  });
  expect(loader.state).toMatchObject({
    view: { mission: { reportedNotSuccessful: mission.reportedNotSuccessful } },
  });
  loader.close();
});

test("holding updates: a cache's older mission file makes no update and no failure, and is read again at the next poll", async () => {
  const files = activeFiles();
  const loader = await opened(files, MISSION_ID, true);
  const status = { ...files.status, missionFileRevision: 2 };
  answers = new Map(published({ ...files, status }));
  for (let poll = 0; poll < 2; poll += 1) {
    expect(await requestsOver(5_000)).toEqual([STATUS_PATH, MISSION_PATH]);
    expect(loader.update.notice).toEqual({ state: "none" });
  }
  answers = new Map(
    published({ ...files, mission: { ...files.mission, revision: 2 }, status }),
  );
  expect(await requestsOver(5_000)).toEqual([STATUS_PATH, MISSION_PATH]);
  expect(loader.update.notice).toEqual({ state: "ready" });
  loader.close();
});

test("holding updates: an update downloaded while an earlier one is being shown is offered", async () => {
  const files = activeFiles();
  const loader = await opened(files, MISSION_ID, true);
  answers = new Map(published(withTrajectories(files, 2)));
  await requestsOver(5_000);
  expect(loader.update.notice).toEqual({ state: "ready" });
  // A third revision is named; its trajectory file takes its time.
  const third = withTrajectories(files, 3);
  let arrive: (response: Response) => void = () => undefined;
  const arrival = new Promise<Response>((resolve) => {
    arrive = resolve;
  });
  answers = new Map<string, Served>([
    ...published(third),
    [trajectoryPath(3), arrival],
  ]);
  await requestsOver(5_000);
  loader.countdownOver();
  expect(loader.update.notice).toMatchObject({ state: "shown" });
  arrive(new Response(published(third).get(trajectoryPath(3)) as string));
  await vi.advanceTimersByTimeAsync(0);
  expect(loader.update.notice).toEqual({ state: "ready" });
  expect(loader.update.change?.to.status.trajectoryFile?.revision).toBe(3);
  loader.close();
});
