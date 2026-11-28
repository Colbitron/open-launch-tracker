// The handler sequences, run through the real functions on Convex's local
// backend instead of the in-memory stand-in (test/fake-convex.ts): the real
// argument validators, document and transaction limits, file storage,
// scheduler and concurrency. Stand-ins on the loopback address answer for
// SpaceX, Launch Library 2 and Resend. Time is the machine's own, so where
// the stand-in's tests move a fake clock these wait, or pass the times in.
// Run with `pnpm test:real-backend`; see "Run the tests against a local
// backend" in the README.
import { readFileSync } from "node:fs";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  test,
} from "vitest";
import type { FunctionReturnType } from "convex/server";
import { internal } from "../../convex/_generated/api";
import { launchNaming } from "../../src/generation/test-rows";
import { NO_ALERT_STATE } from "../../src/source-state";
import { PLANNER_RUN_SLOTS } from "../../src/spacex/cadence";
import { Deployment, type LogEntry } from "./deployment";
import { json, StandIn, status, type Script } from "./stand-ins";

const SNAPSHOTS = new URL(
  "../../../../data/snapshots/spacex/starship-flight-15/",
  import.meta.url,
);
const snapshot = (name: string) =>
  readFileSync(new URL(name, SNAPSHOTS), "utf8");
const countdownA = snapshot("countdown.json");
const detail = JSON.parse(snapshot("mission-detail.json")) as {
  postLaunchTimeline: { timelineEntries: { time: string }[] };
} & Record<string, unknown>;
const listEntry = JSON.parse(snapshot("mission-list-entry.json")) as Record<
  string,
  unknown
>;
const trackerOn = snapshot("vehicle-tracker-with-data-wayback.json");
const FLIGHT_15 =
  "7123D367E354BAEFC7131376B2E3BBAB1055DD45BA920B9F1EE2047CB1B72EFC";
const FLIGHT_15_T_ZERO = Date.parse("2026-11-13T22:47:36Z");
/** The countdown file with Flight 15's T-zero moved by `seconds`. */
const countdownMoved = (seconds: number) => {
  const file = JSON.parse(countdownA) as Record<
    string,
    { TZeroLaunchDate: { Seconds: number } }
  >;
  const entry = file[FLIGHT_15];
  if (entry) entry.TZeroLaunchDate.Seconds += seconds;
  return JSON.stringify(file);
};

const PATH = {
  countdown: "/cms-assets/future_missions.json",
  missionList: "/api/spacex-website/launches-page-tiles",
  detail: "/api/spacex-website/missions/starship-flight-15",
  tracker: "/cms-assets/starship_tracker_public.json",
};
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const { url, adminKey } = inject("backend");
const deployment = new Deployment(url, adminKey);
const spacex = new StandIn();
const launchLibrary2 = new StandIn();
const resend = new StandIn();

const fetchCountdown = () =>
  deployment.action(internal.spacex.fetchCountdown, {});
const fetchMissionList = () =>
  deployment.action(internal.spacex.fetchMissionList, {});
const fetchDetail = () =>
  deployment.action(internal.spacex.fetchMissionDetail, {
    link: "starship-flight-15",
  });
const fetchTracker = () =>
  deployment.action(internal.spacex.fetchVehicleTracker, {});
const plan = () => deployment.mutation(internal.spacexSchedule.plan, {});
const watch = () => deployment.mutation(internal.spacexSchedule.watch, {});

const stateOf = async (file: string, link: string | null = null) =>
  (await deployment.all("spacexFileStates")).find(
    (state) => state.file === file && state.link === link,
  );
const alertKinds = async () =>
  (await deployment.all("alerts")).map((alert) => alert.kind);
const openStops = async () =>
  (await deployment.all("sourceStops")).filter(
    (stop) => stop.clearedAt === null,
  );

beforeAll(async () => {
  await Promise.all([
    spacex.listen(),
    launchLibrary2.listen(),
    resend.listen(),
  ]);
});

afterAll(async () => {
  await deployment.setEnv({ SPACEX_FETCHING: null, RESEND_API_KEY: null });
  await Promise.all([spacex.close(), launchLibrary2.close(), resend.close()]);
});

beforeEach(async () => {
  // The base addresses first, so no setting below can reach a real host.
  await deployment.setEnv({
    SPACEX_BASE_URL: spacex.origin,
    LAUNCH_LIBRARY_2_BASE_URL: launchLibrary2.origin,
    RESEND_BASE_URL: resend.origin,
  });
  await deployment.setEnv({
    SPACEX_FETCHING: "on",
    SPACEX_SCHEDULED_FILES: null,
    LAUNCH_LIBRARY_2_FETCHING: null,
    RESEND_API_KEY: null,
    ALERT_EMAIL_TO: null,
    ALERT_EMAIL_FROM: null,
    ALERT_EMAIL_ENVIRONMENT: null,
  });
  // Jobs due soon finish; any due later are cancelled.
  await deployment.settle();
  await deployment.cancelScheduled();
  await deployment.clearTables();
  spacex.reset();
  launchLibrary2.reset();
  resend.reset();
});

afterEach(async () => {
  await deployment.settle();
  // Every request was one the test expected, and Launch Library 2, which
  // stays off, was never asked.
  expect(spacex.unexpected.map((request) => request.path)).toEqual([]);
  expect(resend.unexpected.map((request) => request.path)).toEqual([]);
  expect(launchLibrary2.received).toEqual([]);
});

describe("the sequences the maintainer named", () => {
  test("a fetch that fails, then is blocked, then recovers once the maintainer clears the stop", async () => {
    spacex.queue(PATH.countdown, status(503), status(503), status(503));
    for (let i = 0; i < 3; i += 1) {
      expect(await fetchCountdown()).toMatchObject({
        fetched: true,
        outcome: "serverError",
      });
    }
    expect(await alertKinds()).toEqual(["failing"]);
    expect(await stateOf("countdown")).toMatchObject({
      consecutiveBadTries: 3,
    });

    spacex.queue(PATH.countdown, status(403));
    expect(await fetchCountdown()).toMatchObject({
      fetched: true,
      outcome: "blocked",
    });
    expect(await openStops()).toHaveLength(1);
    expect(await alertKinds()).toEqual(["failing", "blocked"]);

    // Stopped: no request, by hand or by the planner.
    expect(await fetchCountdown()).toMatchObject({ fetched: false });
    expect(await plan()).toMatchObject({ planned: false });
    expect(spacex.requestsFor(PATH.countdown)).toHaveLength(4);

    expect(
      await deployment.mutation(internal.sourceStops.clear, {
        source: "spacex",
      }),
    ).toMatchObject({
      cleared: true,
    });
    spacex.queue(PATH.countdown, json(countdownA));
    expect(await fetchCountdown()).toMatchObject({
      fetched: true,
      outcome: "read",
    });
    // The read closes both open conditions, each with its own recovery.
    expect(await alertKinds()).toEqual([
      "failing",
      "blocked",
      "stopCleared",
      "recovered",
      "recovered",
    ]);
    expect(await stateOf("countdown")).toMatchObject({
      consecutiveBadTries: 0,
    });
    const stored = await deployment.query(internal.spacexData.countdown, {});
    expect(stored).toMatchObject({ complete: true });
    expect(stored.complete && stored.entries).toHaveLength(4);
  });

  test("a shape change alerts and keeps the last good data, and the shape back recovers", async () => {
    spacex.queue(PATH.detail, json(JSON.stringify(detail)));
    expect(await fetchDetail()).toMatchObject({ outcome: "read" });
    const good = await deployment.query(internal.spacexData.missionDetail, {
      link: "starship-flight-15",
    });
    expect(good).toMatchObject({ complete: true });

    const changed = structuredClone(detail);
    const first = changed.postLaunchTimeline.timelineEntries[0];
    if (first) first.time = "00:54:444";
    spacex.queue(PATH.detail, json(JSON.stringify(changed)));
    expect(await fetchDetail()).toMatchObject({ outcome: "shapeChanged" });
    expect(await alertKinds()).toEqual(["shapeChanged"]);
    expect(
      await deployment.query(internal.spacexData.missionDetail, {
        link: "starship-flight-15",
      }),
    ).toEqual(good);

    spacex.queue(PATH.detail, json(JSON.stringify(detail)));
    expect(await fetchDetail()).toMatchObject({ outcome: "read" });
    expect(await alertKinds()).toEqual(["shapeChanged", "recovered"]);
  });

  test("the maintainer stops and clears the source, and the planner's jobs then run on the real scheduler", async () => {
    expect(
      await deployment.mutation(internal.sourceStops.stop, {
        source: "spacex",
        reason: "a test",
      }),
    ).toEqual({ stopped: true });
    expect(
      await deployment.query(internal.sourceStops.current, {
        source: "spacex",
      }),
    ).toMatchObject({
      reason: "a test",
    });
    expect(await fetchCountdown()).toMatchObject({ fetched: false });
    expect(await plan()).toMatchObject({ planned: false });
    expect(spacex.received).toEqual([]);

    expect(
      await deployment.mutation(internal.sourceStops.clear, {
        source: "spacex",
      }),
    ).toMatchObject({
      cleared: true,
    });
    expect(await alertKinds()).toEqual(["stopped", "stopCleared"]);
    expect(
      await deployment.query(internal.sourceStops.current, {
        source: "spacex",
      }),
    ).toBeNull();

    spacex.queue(PATH.countdown, json(countdownA));
    spacex.queue(PATH.missionList, json(JSON.stringify([listEntry])));
    // The scheduler's table is a system table, which clearing the tables
    // leaves: an earlier file's jobs, such as the scheduled publisher's
    // links, stay in it, finished or cancelled. Only the jobs this
    // planner run schedules are counted.
    const before = new Set(
      (await deployment.all("_scheduled_functions")).map((job) => job._id),
    );
    const planned = await plan();
    expect(planned).toMatchObject({ planned: true });
    // The jobs the planner scheduled run on Convex's scheduler, not the test's.
    await deployment.settle();
    expect(spacex.requestsFor(PATH.countdown)).toHaveLength(1);
    expect(spacex.requestsFor(PATH.missionList)).toHaveLength(1);
    expect(await stateOf("countdown")).toMatchObject({
      lastOutcome: { kind: "read" },
    });
    expect(await stateOf("missionList")).toMatchObject({
      lastOutcome: { kind: "read" },
    });
    const jobs = (await deployment.all("_scheduled_functions")).filter(
      (job) => !before.has(job._id),
    );
    expect(
      jobs
        .map((job) => [job.name, (job.state as { kind: string }).kind])
        .sort(),
    ).toEqual([
      ["spacex.js:fetchCountdown", "success"],
      ["spacex.js:fetchMissionList", "success"],
    ]);
  });

  test("an alert email is created, sent to the stand-in for Resend on the scheduler, and recorded", async () => {
    await deployment.setEnv({
      RESEND_API_KEY: "re_TEST_not_a_real_key_0123456789",
      ALERT_EMAIL_TO: "maintainer@example.com",
      ALERT_EMAIL_FROM: "Open Launch Tracker <alerts@example.com>",
      ALERT_EMAIL_ENVIRONMENT: "local-test",
    });
    spacex.queue(PATH.countdown, status(403));
    expect(await fetchCountdown()).toMatchObject({ outcome: "blocked" });
    resend.queue("/emails", json(JSON.stringify({ id: "email-1" })));
    expect(await deployment.mutation(internal.alertEmail.tick, {})).toEqual({
      delivering: true,
      composed: 1,
      started: 1,
    });
    await deployment.settle();
    const [email] = await deployment.all("alertEmails");
    expect(email).toMatchObject({
      kind: "alert",
      state: "sent",
      resendId: "email-1",
      attempts: 1,
    });
    const [request] = resend.received;
    expect(request).toMatchObject({ method: "POST", path: "/emails" });
    expect(request?.headers.authorization).toBe(
      "Bearer re_TEST_not_a_real_key_0123456789",
    );
    expect(request?.headers["idempotency-key"]).toBe(
      `alert-email/${String(email?._id)}`,
    );
    const body = JSON.parse(request?.body ?? "{}") as {
      to: string[];
      subject: string;
    };
    expect(body.to).toEqual(["maintainer@example.com"]);
    expect(body.subject).toContain("[Open Launch Tracker local-test]");
    const [alert] = await deployment.all("alerts");
    expect(alert).toMatchObject({ kind: "blocked", awaitingEmail: false });
    expect(alert?.deliveredAt).toEqual(expect.any(Number));
  });

  test("a stall: fetching on and no planner run alerts, and a run of the planner recovers it", async () => {
    expect(await watch()).toMatchObject({
      stalls: ["planner"],
      alerted: ["stall:planner"],
    });
    expect(await alertKinds()).toEqual(["stalled"]);
    // Still stalled: no second alert.
    expect(await watch()).toMatchObject({ stalls: ["planner"], alerted: [] });

    spacex.queue(PATH.countdown, json(countdownA));
    spacex.queue(PATH.missionList, json(JSON.stringify([listEntry])));
    await plan();
    const ranAt = Date.now();
    // The watchdog reads only runs from two minutes back and more, which a
    // planner run overlapping it cannot be writing, so this waits for real.
    const settledMinute = Math.floor(ranAt / MINUTE) + 2;
    await sleep(settledMinute * MINUTE - Date.now() + SECOND);
    expect(await watch()).toMatchObject({
      stalls: [],
      alerted: ["stall:planner:recovered"],
    });
    expect(await alertKinds()).toEqual(["stalled", "recovered"]);
  });

  test("Launch Library 2's stall watch: a live window learned late, opened 90 minutes ago, is no stall of the query last tried 6 hours ago", async () => {
    await deployment.setEnv({ LAUNCH_LIBRARY_2_FETCHING: "on" });
    const nowMs = Date.now();
    // Both just scheduled, so a planner run in the meantime asks nothing;
    // upcoming has just read a launch whose T-zero was 30 minutes ago.
    const state = (query: string, lastTriedAt: number) => ({
      query,
      lastScheduledAt: nowMs,
      lastTriedAt,
      contentTriedAt: lastTriedAt,
      lastOutcome: null,
      lastGoodAt: null,
      storedFetchedAt: null,
      storedChangedAt: null,
      storedVersion: null,
      storedSha256: null,
      pendingStore: null,
      batchInProgress: null,
      lastStaleAt: null,
      lastReadTriedAt: null,
      lastAnswerSha256: null,
      consecutiveBadTries: 0,
      notBefore: null,
      alertState: NO_ALERT_STATE,
    });
    await deployment.insert("launchLibrary2QueryStates", [
      state("upcoming", nowMs - MINUTE),
      state("previous", nowMs - 6 * 60 * MINUTE),
    ]);
    const launch = launchNaming("launch-a", [], nowMs - 30 * MINUTE);
    await deployment.insert("launchLibrary2Launches", [
      {
        launchId: launch.id,
        launch,
        changedIn: "upcoming",
        changedByTriedAt: nowMs - MINUTE,
        firstSeenAt: nowMs - MINUTE,
        changedAt: nowMs - MINUTE,
      },
    ]);
    // The watch has seen fetching on for an hour, between missions.
    await deployment.insert("launchLibrary2Watchdog", [
      {
        watchingSince: nowMs - 60 * MINUTE,
        lastWatchedAt: nowMs - 4 * MINUTE,
        stall: null,
      },
    ]);
    expect(
      await deployment.mutation(internal.launchLibrary2Schedule.watch, {}),
    ).toMatchObject({ watched: true, finding: "settling", alerted: null });
    const [watchdog] = await deployment.all("launchLibrary2Watchdog");
    expect(watchdog?.liveWindowSeenSince).toBeGreaterThanOrEqual(nowMs);
    expect(await alertKinds()).toEqual([]);
  });
});

/**
 * Fires a planner run and a watchdog run together, `rounds` times, and
 * reads what the log says of them. The watchdog is sent 0 to 8 ms after the
 * planner, so that each commits first in some rounds: the cron jobs fire at
 * the same instant, but their runs need not start or end together.
 */
async function planAndWatchTogether(
  rounds: number,
  before: () => Promise<void> = () => Promise.resolve(),
) {
  const cursor = await deployment.logCursor();
  const planned: boolean[] = [];
  const scheduled: number[] = [];
  for (let round = 0; round < rounds; round += 1) {
    await before();
    const [planner] = await Promise.all([
      plan(),
      sleep((round % 5) * 2).then(watch),
    ]);
    planned.push(planner.planned);
    scheduled.push(planner.scheduled?.length ?? 0);
  }
  const entries = (await deployment.completionsSince(cursor)).filter(
    (entry) =>
      entry.identifier === "spacexSchedule:plan" ||
      entry.identifier === "spacexSchedule:watch",
  );
  // The log is complete: every round's planner run and watchdog run is in
  // it, completed once, so an empty list of retries below means none.
  for (const name of ["plan", "watch"]) {
    expect(
      entries.filter(
        (entry) =>
          entry.identifier === `spacexSchedule:${name}` &&
          entry.willRetry !== true,
      ),
    ).toHaveLength(rounds);
  }
  const retried = (name: string) =>
    entries.filter(
      (entry) =>
        entry.identifier === `spacexSchedule:${name}` &&
        (entry.occInfo != null || entry.willRetry === true),
    );
  return {
    planned,
    scheduled,
    entries,
    plannerRetries: retried("plan"),
    watchdogRetries: retried("watch"),
    overlapping: plannerCommitsDuringWatchdog(entries),
  };
}

/**
 * How many planner runs ended, and so committed, while a watchdog run was
 * under way: the case in which Convex retries the watchdog if it read what
 * the planner wrote. From the logged start, to the millisecond, and length.
 */
function plannerCommitsDuringWatchdog(entries: LogEntry[]): number {
  const span = (entry: LogEntry) => {
    const raw = entry as LogEntry & {
      executionTimestamp?: number;
      executionTime?: number;
    };
    const start = raw.executionTimestamp ?? entry.timestamp;
    return { start, end: start + (raw.executionTime ?? 0) };
  };
  const plans = entries
    .filter((entry) => entry.identifier === "spacexSchedule:plan")
    .map(span);
  const watches = entries
    .filter((entry) => entry.identifier === "spacexSchedule:watch")
    .map(span);
  return plans.filter((p) =>
    watches.some((w) => w.start < p.end && p.end < w.end),
  ).length;
}

describe("the planner and the watchdog, whose cron jobs fire at the same instant", () => {
  const ROUNDS = 100;
  /**
   * Fetching on, with the countdown file and the mission list read on the
   * planner's schedule, and planned again since, so nothing is due for
   * nearly 10 minutes. Mission details are left out, as fetching is to start.
   */
  const fetchingOnAndPlanned = async () => {
    await deployment.setEnv({
      SPACEX_SCHEDULED_FILES: "countdown,missionList",
    });
    spacex.queue(PATH.countdown, json(countdownA));
    spacex.queue(PATH.missionList, json(JSON.stringify([listEntry])));
    expect(await plan()).toMatchObject({ planned: true });
    await deployment.settle();
    // The answers recorded made the planner due again; nothing is.
    expect(await plan()).toMatchObject({ planned: true, scheduled: [] });
  };
  /**
   * As on a deployment whose cron jobs have run for some minutes: planner
   * runs in the slots the watchdog reads, those of 2 to 6 minutes back, and
   * the watchdog's own document. Without them the watchdog reads the
   * planner's document instead, as just after the tables were added.
   */
  const asOnARunningDeployment = async (fetchingOnSince: number | null) => {
    const minute = Math.floor(Date.now() / MINUTE);
    await deployment.insert(
      "spacexPlannerRuns",
      [2, 3, 4, 5, 6].map((back) => ({
        slot: (minute - back) % PLANNER_RUN_SLOTS,
        completedAt: (minute - back) * MINUTE + 30 * SECOND,
        fetchingOnSince,
      })),
    );
    expect(await watch()).toMatchObject({ stalls: [], alerted: [] });
  };

  test("with fetching off, runs fired together never conflict", async () => {
    await deployment.setEnv({ SPACEX_FETCHING: null });
    await plan();
    await asOnARunningDeployment(null);
    const result = await planAndWatchTogether(ROUNDS);
    console.info(
      `fetching off: ${String(result.overlapping)} of ${String(ROUNDS)} planner runs committed during a watchdog run; retries: planner ${String(result.plannerRetries.length)}, watchdog ${String(result.watchdogRetries.length)}`,
    );
    expect(result.plannerRetries).toEqual([]);
    expect(result.watchdogRetries).toEqual([]);
  });

  test("with fetching on and a planner that does not plan, runs fired together never conflict", async () => {
    await fetchingOnAndPlanned();
    await asOnARunningDeployment(Date.now() - 10 * MINUTE);
    const result = await planAndWatchTogether(ROUNDS);
    console.info(
      `fetching on, not planning: ${String(result.overlapping)} of ${String(ROUNDS)} planner runs committed during a watchdog run; retries: planner ${String(result.plannerRetries.length)}, watchdog ${String(result.watchdogRetries.length)}`,
    );
    expect(result.planned.every((planned) => !planned)).toBe(true);
    expect(result.plannerRetries).toEqual([]);
    expect(result.watchdogRetries).toEqual([]);
  });

  const summary = (
    label: string,
    result: Awaited<ReturnType<typeof planAndWatchTogether>>,
  ) => {
    console.info(
      `${label}: ${String(result.overlapping)} of ${String(ROUNDS)} planner runs committed during a watchdog run; retries: planner ${String(result.plannerRetries.length)}, watchdog ${String(result.watchdogRetries.length)}`,
      [...result.plannerRetries, ...result.watchdogRetries].map(
        (entry) =>
          `${String(entry.identifier)} retried: ${String(entry.occInfo?.tableName)} written by ${String((entry.occInfo as { writeSource?: string } | null | undefined)?.writeSource)}`,
      ),
    );
  };

  test("with fetching on and a planner that plans and schedules nothing, runs fired together never conflict", async () => {
    await fetchingOnAndPlanned();
    await asOnARunningDeployment(Date.now() - 10 * MINUTE);
    const [planner] = await deployment.all("spacexPlanner");
    const result = await planAndWatchTogether(ROUNDS, async () => {
      // Makes the next planner run plan, as a recorded answer or a cleared stop does.
      await deployment.patch("spacexPlanner", [String(planner?._id)], {
        nextPlanAt: 0,
      });
    });
    summary("fetching on, planning, nothing scheduled", result);
    expect(result.planned.every((planned) => planned)).toBe(true);
    expect(result.scheduled.every((count) => count === 0)).toBe(true);
    // Its one write to a file's state, the countdown file's
    // finalReadsScheduledFor, sets the value already stored.
    expect(result.plannerRetries).toEqual([]);
    expect(result.watchdogRetries).toEqual([]);
  });

  /**
   * Fetching on, and every round's planner run schedules a read of the
   * countdown file, writing its lastScheduledAt, whose job then records a
   * try: two writes to a file's state, which the watchdog reads.
   */
  const planningReads = async (beforeEachRound: () => Promise<void>) => {
    await fetchingOnAndPlanned();
    await asOnARunningDeployment(Date.now() - 10 * MINUTE);
    const [planner] = await deployment.all("spacexPlanner");
    const countdown = await stateOf("countdown");
    spacex.queue(
      PATH.countdown,
      ...Array.from({ length: ROUNDS }, () => json(countdownA)),
    );
    const result = await planAndWatchTogether(ROUNDS, async () => {
      // The round before's job finishes first, as a minute apart it would.
      // Without this, its writes to the files' states overlap this round's
      // runs too, and once made a run give up after Convex's own retries.
      await deployment.settle();
      await deployment.patch("spacexFileStates", [String(countdown?._id)], {
        lastScheduledAt: Date.now() - 11 * MINUTE,
      });
      await deployment.patch("spacexPlanner", [String(planner?._id)], {
        nextPlanAt: 0,
      });
      await beforeEachRound();
    });
    await deployment.settle();
    expect(result.scheduled.every((count) => count === 1)).toBe(true);
    expect(spacex.requestsFor(PATH.countdown)).toHaveLength(ROUNDS + 1);
    // Any retry was through the files' states. Nothing was lost: every run
    // completed, which planAndWatchTogether checks.
    expect(
      [...result.plannerRetries, ...result.watchdogRetries].map(
        (entry) => entry.occInfo?.tableName,
      ),
    ).toEqual(
      [...result.plannerRetries, ...result.watchdogRetries].map(
        () => "spacexFileStates",
      ),
    );
    return result;
  };

  test("with fetching on and a planner that schedules a read, a watchdog run that changes nothing is never retried", async () => {
    const result = await planningReads(() => Promise.resolve());
    summary("fetching on, a read scheduled", result);
    // Convex retries only a transaction that writes, and a patch that
    // leaves a document as it was is no write.
    expect(result.watchdogRetries).toEqual([]);
  });

  test("with fetching on and a planner that schedules a read, the known limit: a watchdog run that changes something can be retried, and nothing is lost", async () => {
    const result = await planningReads(async () => {
      // A stall it takes to be open, which this run closes: a real write.
      const [watchdog] = await deployment.all("spacexWatchdog");
      await deployment.patch("spacexWatchdog", [String(watchdog?._id)], {
        stallsOpen: ["tries"],
      });
    });
    summary(
      "fetching on, a read scheduled, the watchdog closing a stall",
      result,
    );
    // At least one, so the limit is shown to exist. How many varies from
    // run to run (54 to 63 in 100 rounds on 2026-11-16) and is not asserted.
    expect(result.watchdogRetries.length).toBeGreaterThan(0);
  });

  test.each([
    { stallsOpen: ["planner"], alerted: ["stall:planner:recovered"] },
    { stallsOpen: [], alerted: [] },
  ])(
    "just after the new tables were added, the watchdog goes on from the planner's document, with stallsOpen $stallsOpen",
    async ({ stallsOpen, alerted }) => {
      const now = Date.now();
      await deployment.insert("spacexPlanner", [
        {
          nextPlanAt: 0,
          lastCompletedAt: now - MINUTE,
          fetchingOnSince: now - 10 * MINUTE,
          stallsOpen,
        },
      ]);
      expect(await watch()).toMatchObject({ stalls: [], alerted });
      expect(
        (await deployment.all("spacexWatchdog")).map((doc) => doc.stallsOpen),
      ).toEqual([[]]);
    },
  );

  test("the planner's runs land in their minute's slot", async () => {
    await deployment.setEnv({ SPACEX_FETCHING: null });
    await plan();
    const runs = await deployment.all("spacexPlannerRuns");
    expect(runs).toHaveLength(1);
    const [run] = runs;
    expect(run?.slot).toBe(
      Math.floor(Number(run?.completedAt) / MINUTE) % PLANNER_RUN_SLOTS,
    );
  });
});

describe("answers recorded out of order", () => {
  const base = {
    file: "countdown" as const,
    link: null,
    finalReadFor: null,
    recordFailure: null,
  };

  test("a stale 503's Retry-After is honored", async () => {
    const start = Date.now() - 10 * SECOND;
    await deployment.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        ...base,
        triedAt: start + 2 * SECOND,
        answeredAt: start + 3 * SECOND,
        answer: {
          kind: "failed",
          outcome: { kind: "networkFailure", reason: "10 s" },
        },
      },
    });
    await deployment.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        ...base,
        triedAt: start,
        answeredAt: start + 4 * SECOND,
        answer: {
          kind: "failed",
          outcome: { kind: "serverError", status: 503, retryAfterSeconds: 300 },
        },
      },
    });
    expect((await stateOf("countdown"))?.notBefore).toBe(
      start + 4 * SECOND + 300 * SECOND,
    );
    // The gate refuses a request by hand before that time.
    expect(await fetchCountdown()).toMatchObject({ fetched: false });
  });

  test("a newer try recorded as a network failure keeps a 503's Retry-After", async () => {
    const start = Date.now() - 10 * SECOND;
    await deployment.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        ...base,
        triedAt: start,
        answeredAt: start + SECOND,
        answer: {
          kind: "failed",
          outcome: { kind: "serverError", status: 503, retryAfterSeconds: 900 },
        },
      },
    });
    await deployment.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        ...base,
        triedAt: start + SECOND / 2,
        answeredAt: start + 10 * SECOND,
        answer: {
          kind: "failed",
          outcome: { kind: "networkFailure", reason: "10 s" },
        },
      },
    });
    expect((await stateOf("countdown"))?.notBefore).toBe(
      start + SECOND + 900 * SECOND,
    );
  });

  test("content taken for unchanged while an overlapping try stored other content is stored", async () => {
    spacex.queue(PATH.countdown, json(countdownA));
    await fetchCountdown();
    // Job C starts first; job A starts while C waits for its answer, sees
    // what is stored, and gets its answer, the stored content, after C has
    // stored other content. Both run at once on the backend.
    let reachedA: () => void = () => undefined;
    const aAtFetch = new Promise<void>((resolve) => (reachedA = resolve));
    let releaseA: () => void = () => undefined;
    const aMayAnswer = new Promise<void>((resolve) => (releaseA = resolve));
    let jobA: Promise<unknown> = Promise.resolve();
    const forC: Script = async () => {
      jobA = fetchCountdown();
      await aAtFetch;
      return { status: 200, body: countdownMoved(60) };
    };
    const forA: Script = async () => {
      reachedA();
      await aMayAnswer;
      return { status: 200, body: countdownA };
    };
    spacex.queue(PATH.countdown, forC, forA);
    expect(await fetchCountdown()).toMatchObject({ outcome: "read" });
    releaseA();
    await jobA;
    const stored = await deployment.query(internal.spacexData.countdown, {});
    expect(stored.complete).toBe(true);
    expect(
      stored.complete &&
        stored.entries.find((entry) => entry.correlationId === FLIGHT_15)
          ?.tZeroMs,
    ).toBe(FLIGHT_15_T_ZERO);
    const state = await stateOf("countdown");
    expect(state?.storedSha256).toBe(state?.lastAnswerSha256);
  });
});

describe("stores of several steps, within Convex's own limits", () => {
  test("after a partly read countdown file, the original content is stored again", async () => {
    spacex.queue(PATH.countdown, json(countdownA));
    await fetchCountdown();
    const partly = JSON.parse(countdownMoved(900)) as Record<string, unknown>;
    partly["not a correlation id"] = {};
    spacex.queue(PATH.countdown, json(JSON.stringify(partly)));
    expect(await fetchCountdown()).toMatchObject({ outcome: "partlyRead" });
    spacex.queue(PATH.countdown, json(countdownA));
    await fetchCountdown();
    const stored = await deployment.query(internal.spacexData.countdown, {});
    expect(stored.complete).toBe(true);
    expect(
      stored.complete &&
        stored.entries.find((entry) => entry.correlationId === FLIGHT_15)
          ?.tZeroMs,
    ).toBe(FLIGHT_15_T_ZERO);
  });

  test("after a partly read mission list, the original list is stored again", async () => {
    const titled = (title: string) => ({ ...listEntry, title });
    spacex.queue(
      PATH.missionList,
      json(JSON.stringify([listEntry, listEntry])),
    );
    await fetchMissionList();
    spacex.queue(
      PATH.missionList,
      json(JSON.stringify([titled("Changed"), {}])),
    );
    expect(await fetchMissionList()).toMatchObject({ outcome: "partlyRead" });
    spacex.queue(
      PATH.missionList,
      json(JSON.stringify([listEntry, listEntry])),
    );
    await fetchMissionList();
    const page = await deployment.query(internal.spacexData.missionList, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(page.complete).toBe(true);
    expect(page.complete && page.entries.map((row) => row.entry.title)).toEqual(
      ["Starship Flight 15", "Starship Flight 15"],
    );
  });

  test("a mission list larger than SpaceX's, near its 8 MiB limit, is stored in batches and read back whole", async () => {
    const entries = Array.from({ length: 1300 }, (_, i) => ({
      ...listEntry,
      link: `mission-${String(i)}`,
      correlationId: i.toString(16).toUpperCase().padStart(64, "0"),
      title: `Mission ${String(i)}`,
    }));
    const body = JSON.stringify(entries);
    expect(body.length).toBeGreaterThan(7_000_000);
    expect(body.length).toBeLessThan(8 * 1024 * 1024);
    // Clearing the tables leaves earlier tests' files in file storage.
    const filesBefore = (await deployment.all("_storage")).length;
    spacex.queue(PATH.missionList, json(body));
    expect(await fetchMissionList()).toMatchObject({ outcome: "read" });
    const read: string[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page: FunctionReturnType<typeof internal.spacexData.missionList> =
        await deployment.query(internal.spacexData.missionList, {
          paginationOpts: { numItems: 200, cursor },
        });
      if (!page.complete) throw new Error("The list read as incomplete.");
      read.push(...page.entries.map((row) => row.link));
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(read).toHaveLength(1300);
    expect(new Set(read).size).toBe(1300);
    // The raw answer is kept in file storage, as one file.
    expect(await deployment.all("_storage")).toHaveLength(filesBefore + 1);
  });

  test("a vehicle tracker file with data is stored and read back", async () => {
    spacex.queue(PATH.tracker, json(trackerOn));
    expect(await fetchTracker()).toMatchObject({ outcome: "read" });
    expect(
      await deployment.query(internal.spacexData.vehicleTracker, {}),
    ).toMatchObject({
      complete: true,
      header: { state: "on" },
    });
  });
});

describe("soft blocks: three in a row across the files stop the source", () => {
  const html = "<!doctype html><html><body>One moment, please</body></html>";
  const redirect = status(302, { Location: "/challenge" });
  const softBlockAlerts = async () =>
    (await alertKinds()).filter((kind) => kind === "softBlocked");
  const recordLate = (
    triedAt: number,
    answer:
      | {
          kind: "failed";
          outcome: { kind: "redirected"; status: number; location: null };
        }
      | {
          kind: "answered";
          sha256: string;
          bytes: number;
          body: null;
          outcome: { kind: "read" };
          haveValue: boolean;
        },
  ) =>
    deployment.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        file: "countdown",
        link: null,
        finalReadFor: null,
        recordFailure: null,
        triedAt,
        answeredAt: Date.now(),
        answer,
      },
    });
  const lateRedirect = (triedAt: number) =>
    recordLate(triedAt, {
      kind: "failed",
      outcome: { kind: "redirected", status: 302, location: null },
    });

  test("three soft blocks in a row stop the source with one alert, and a fourth adds nothing", async () => {
    spacex.queue(PATH.countdown, () => ({ status: 200, body: html }));
    expect(await fetchCountdown()).toMatchObject({ outcome: "unusable" });
    spacex.queue(PATH.missionList, redirect);
    expect(await fetchMissionList()).toMatchObject({ outcome: "redirected" });
    expect(await openStops()).toHaveLength(0);
    spacex.queue(PATH.tracker, () => ({ status: 200, body: html }));
    expect(await fetchTracker()).toMatchObject({ outcome: "unusable" });
    expect(await openStops()).toHaveLength(1);
    expect(await softBlockAlerts()).toHaveLength(1);
    await lateRedirect(Date.now() - SECOND / 2);
    expect(await openStops()).toHaveLength(1);
    expect(await softBlockAlerts()).toHaveLength(1);
  });

  test("two soft blocks, a good read, then two more do not stop the source", async () => {
    spacex.queue(
      PATH.countdown,
      () => ({ status: 200, body: html }),
      json(countdownA),
      redirect,
    );
    spacex.queue(PATH.missionList, redirect);
    spacex.queue(PATH.tracker, () => ({ status: 200, body: html }));
    await fetchCountdown();
    await fetchMissionList();
    expect(await fetchCountdown()).toMatchObject({ outcome: "read" });
    await fetchTracker();
    await fetchCountdown();
    expect(await openStops()).toHaveLength(0);
    expect(await softBlockAlerts()).toHaveLength(0);
  });

  test("an HTML page is found after a byte-order mark, white space or a comment, and text before markup is not one", async () => {
    for (const [body, cause] of [
      ["﻿<!doctype html><html>", "html"],
      [" \n\t<html><body>One moment</body></html>", "html"],
      ["<!-- challenge --><html>", "html"],
      ["Access denied <html>", "notJson"],
    ] as const) {
      await deployment.clearTables();
      spacex.queue(PATH.countdown, () => ({ status: 200, body }));
      await fetchCountdown();
      expect((await stateOf("countdown"))?.lastOutcome).toMatchObject({
        kind: "unusable",
        cause,
      });
    }
  });

  test("clearing a stop resets the count", async () => {
    spacex.queue(
      PATH.missionList,
      redirect,
      redirect,
      redirect,
      redirect,
      redirect,
    );
    for (let i = 0; i < 3; i += 1) await fetchMissionList();
    expect(await openStops()).toHaveLength(1);
    await deployment.mutation(internal.sourceStops.clear, { source: "spacex" });
    for (let i = 0; i < 2; i += 1) await fetchMissionList();
    expect(await openStops()).toHaveLength(0);
  });

  test("the count is by request time, so answers recorded out of order count as if in order", async () => {
    const start = Date.now() - 10 * SECOND;
    await lateRedirect(start + 2 * SECOND);
    await lateRedirect(start + 3 * SECOND);
    // A read requested before both, recorded after them, does not reset them.
    await recordLate(start + SECOND, {
      kind: "answered",
      sha256: "0".repeat(64),
      bytes: 2,
      body: null,
      outcome: { kind: "read" },
      haveValue: false,
    });
    // A soft block requested before that read does not count.
    await lateRedirect(start);
    expect(await openStops()).toHaveLength(0);
    await lateRedirect(start + 4 * SECOND);
    expect(await openStops()).toHaveLength(1);
    expect(await softBlockAlerts()).toHaveLength(1);
  });
});

describe("the files the planner schedules", () => {
  test("only those SPACEX_SCHEDULED_FILES names are scheduled, and only those are requested", async () => {
    await deployment.setEnv({
      SPACEX_SCHEDULED_FILES: "countdown,missionList",
    });
    spacex.queue(PATH.countdown, json(countdownA), json(countdownA));
    spacex.queue(
      PATH.missionList,
      json(JSON.stringify([listEntry])),
      json(JSON.stringify([listEntry])),
    );
    await fetchCountdown();
    await fetchMissionList();
    const planned = await plan();
    expect((planned.scheduled ?? []).map((fetch) => fetch.file).sort()).toEqual(
      ["countdown", "missionList"],
    );
    await deployment.settle();
    expect(spacex.received.map((request) => request.path).sort()).toEqual(
      [
        PATH.countdown,
        PATH.countdown,
        PATH.missionList,
        PATH.missionList,
      ].sort(),
    );
    expect(spacex.drained).toBe(true);
  });
});
