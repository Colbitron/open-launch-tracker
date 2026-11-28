// The real Convex handlers driven through sequences that once went wrong,
// on the in-memory deployment in fake-convex.ts. No network: fetch is a
// stub, as are the deployment's settings.
import { readFileSync } from "node:fs";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import { UNFINISHED_STORE_MS } from "../src/attempts";
import { PLANNER_RUN_SLOTS } from "../src/spacex/cadence";
import { MAX_RUNS_DELETED, RUN_KEPT_MS } from "../convex/generationRecords";
import type { KeptReport } from "../src/generation/upcoming";
import { conflicts, FakeConvex } from "./fake-convex";

const SNAPSHOTS = new URL(
  "../../../data/snapshots/spacex/starship-flight-15/",
  import.meta.url,
);
const snapshot = (name: string) =>
  readFileSync(new URL(name, SNAPSHOTS), "utf8");
const countdownA = snapshot("countdown.json");
const detail = JSON.parse(snapshot("mission-detail.json")) as Record<
  string,
  unknown
>;
const listEntry = JSON.parse(snapshot("mission-list-entry.json")) as unknown;
const trackerOff = snapshot("vehicle-tracker.json");
const trackerOn = snapshot("vehicle-tracker-with-data-wayback.json");
const FLIGHT_15 =
  "7123D367E354BAEFC7131376B2E3BBAB1055DD45BA920B9F1EE2047CB1B72EFC";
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

const START = Date.parse("2026-11-14T12:00:00Z");
const SECOND = 1000;
let now = START;
const advance = (ms: number) => {
  now += ms;
  vi.setSystemTime(now);
};

/** What the stub answers next, as a body and status, or a function giving one. */
let answers: (() => Promise<{
  status: number;
  body: string;
  headers?: Record<string, string>;
}>)[] = [];
const answer =
  (body: string, status = 200, headers: Record<string, string> = {}) =>
  () =>
    Promise.resolve({ status, body, headers });

let convex: FakeConvex;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  now = START;
  vi.setSystemTime(now);
  vi.stubEnv("SPACEX_FETCHING", "on");
  vi.stubEnv("SPACEX_BASE_URL", "http://127.0.0.1:8787");
  answers = [];
  vi.stubGlobal("fetch", async () => {
    const next = answers.shift();
    if (!next) throw new Error("No answer was set for this request.");
    const { status, body, headers } = await next();
    return new Response(status === 200 ? body : null, {
      status,
      headers: headers ?? {},
    });
  });
  convex = new FakeConvex();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const fetchFile = (
  job: "fetchCountdown" | "fetchMissionList" | "fetchVehicleTracker",
  args = {},
) => {
  advance(SECOND);
  return convex.action(internal.spacex[job], args);
};
const fetchDetail = () => {
  advance(SECOND);
  return convex.action(internal.spacex.fetchMissionDetail, {
    link: "starship-flight-15",
  });
};
const stateOf = (file: string, link: string | null = null) =>
  convex.db
    .all("spacexFileStates")
    .find((state) => state.file === file && state.link === link);

/** Makes the job die at the named mutation: it and every later one throw. */
function dieAt(name: string) {
  let dead = false;
  convex.beforeMutation = (mutation) => {
    if (mutation === name) dead = true;
    if (dead) throw new Error(`the job died at ${mutation}`);
  };
}
const revive = () => {
  convex.beforeMutation = () => undefined;
};

describe("the real handlers, in sequences that once went wrong", () => {
  test("a tracker store that died, then the stored content again, leaves the record complete", async () => {
    answers.push(answer(trackerOff));
    await fetchFile("fetchVehicleTracker");
    answers.push(answer(trackerOn));
    dieAt("spacexRecords:finishTracker");
    await expect(fetchFile("fetchVehicleTracker")).rejects.toThrow();
    revive();
    advance(UNFINISHED_STORE_MS + 60 * SECOND);
    await convex.mutation(internal.spacexSchedule.watch, {});
    answers.push(answer(trackerOff));
    await fetchFile("fetchVehicleTracker");
    expect(stateOf("vehicleTracker")?.batchInProgress).toBeNull();
    expect(
      await convex.query(internal.spacexData.vehicleTracker, {}),
    ).toMatchObject({ complete: true, header: { state: "off" } });
  });

  test("a mission list store that died part-way, then the stored list again, unlists the extra rows", async () => {
    answers.push(answer(JSON.stringify([listEntry, listEntry])));
    await fetchFile("fetchMissionList");
    answers.push(answer(JSON.stringify([listEntry, listEntry, listEntry])));
    dieAt("spacexRecords:unlistMissingMissions");
    await expect(fetchFile("fetchMissionList")).rejects.toThrow();
    revive();
    answers.push(answer(JSON.stringify([listEntry, listEntry])));
    await fetchFile("fetchMissionList");
    const page = (await convex.query(internal.spacexData.missionList, {
      paginationOpts: { numItems: 10, cursor: null },
    })) as { complete: boolean; entries?: unknown[] };
    expect(page.complete).toBe(true);
    expect(page.entries).toHaveLength(2);
  });

  test("a stale 503's Retry-After is honored", async () => {
    const base = {
      file: "countdown" as const,
      link: null,
      finalReadFor: null,
      recordFailure: null,
    };
    await convex.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        ...base,
        triedAt: START + 2 * SECOND,
        answeredAt: START + 3 * SECOND,
        answer: {
          kind: "failed",
          outcome: { kind: "networkFailure", reason: "10 s" },
        },
      },
    });
    await convex.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        ...base,
        triedAt: START,
        answeredAt: START + 4 * SECOND,
        answer: {
          kind: "failed",
          outcome: { kind: "serverError", status: 503, retryAfterSeconds: 300 },
        },
      },
    });
    expect(stateOf("countdown")?.notBefore).toBe(
      START + 4 * SECOND + 300 * SECOND,
    );
  });

  test("a 429 stops the source even when the try cannot be recorded at all", async () => {
    answers.push(answer("", 429, { "Retry-After": "120" }));
    convex.beforeMutation = (name) => {
      if (name === "spacexRecords:recordAttempt")
        throw new Error("cannot record");
    };
    await expect(fetchFile("fetchCountdown")).rejects.toThrow("cannot record");
    expect(convex.db.all("sourceStops")).toHaveLength(1);
    // Round 5, item 4: the file's own state is written too.
    expect(stateOf("countdown")).toMatchObject({
      consecutiveBadTries: 1,
      notBefore: now + 120 * SECOND,
    });
    expect(convex.db.all("alerts").map((alert) => alert.kind)).toEqual([
      "rateLimited",
    ]);
  });

  test("content taken for unchanged while an overlapping try stored other content is stored", async () => {
    answers.push(answer(countdownA));
    await fetchFile("fetchCountdown");
    // Job C starts first; job A starts while C waits for its answer, sees A
    // stored, and gets its answer, the stored content, after C has stored.
    let reachedFetch: () => void = () => undefined;
    const aAtFetch = new Promise<void>((resolve) => (reachedFetch = resolve));
    let releaseA: () => void = () => undefined;
    const aMayAnswer = new Promise<void>((resolve) => (releaseA = resolve));
    let jobA: Promise<unknown> = Promise.resolve();
    answers.push(async () => {
      advance(SECOND);
      jobA = convex.action(internal.spacex.fetchCountdown, {});
      await aAtFetch;
      return { status: 200, body: countdownMoved(60) };
    });
    answers.push(async () => {
      reachedFetch();
      await aMayAnswer;
      return { status: 200, body: countdownA };
    });
    await fetchFile("fetchCountdown");
    releaseA();
    await jobA;
    const stored = (await convex.query(internal.spacexData.countdown, {})) as {
      complete: boolean;
      entries: { correlationId: string; tZeroMs: number | null }[];
    };
    expect(stored.complete).toBe(true);
    expect(
      stored.entries.find((entry) => entry.correlationId === FLIGHT_15)
        ?.tZeroMs,
    ).toBe(Date.parse("2026-11-13T22:47:36Z"));
    expect(stateOf("countdown")?.storedSha256).toBe(
      stateOf("countdown")?.lastAnswerSha256,
    );
  });

  test("after a failed finishStore the countdown file and a mission detail read as incomplete", async () => {
    answers.push(answer(countdownA));
    await fetchFile("fetchCountdown");
    answers.push(answer(JSON.stringify(detail)));
    await fetchDetail();
    convex.beforeMutation = (name) => {
      if (name === "spacexRecords:finishStore")
        throw new Error("finish failed");
    };
    answers.push(answer(countdownMoved(60)));
    await expect(fetchFile("fetchCountdown")).rejects.toThrow("finish failed");
    const changed = { ...detail, vehicleTrackerEnabled: true };
    answers.push(answer(JSON.stringify(changed)));
    await expect(fetchDetail()).rejects.toThrow("finish failed");
    // Also once the watchdog has given up the pending stores.
    revive();
    advance(UNFINISHED_STORE_MS + 60 * SECOND);
    await convex.mutation(internal.spacexSchedule.watch, {});
    expect(stateOf("countdown")?.pendingStore).toBeNull();
    expect(await convex.query(internal.spacexData.countdown, {})).toEqual({
      complete: false,
    });
    expect(
      await convex.query(internal.spacexData.missionDetail, {
        link: "starship-flight-15",
      }),
    ).toEqual({ complete: false });
  });

  test("after a partly read countdown file, the original content is stored again", async () => {
    answers.push(answer(countdownA));
    await fetchFile("fetchCountdown");
    const partly = JSON.parse(countdownMoved(900)) as Record<string, unknown>;
    partly["not a correlation id"] = {};
    answers.push(answer(JSON.stringify(partly)));
    expect(await fetchFile("fetchCountdown")).toMatchObject({
      outcome: "partlyRead",
    });
    answers.push(answer(countdownA));
    await fetchFile("fetchCountdown");
    const stored = (await convex.query(internal.spacexData.countdown, {})) as {
      complete: boolean;
      entries: { correlationId: string; tZeroMs: number | null }[];
    };
    expect(stored.complete).toBe(true);
    expect(
      stored.entries.find((entry) => entry.correlationId === FLIGHT_15)
        ?.tZeroMs,
    ).toBe(Date.parse("2026-11-13T22:47:36Z"));
  });

  test("after a partly read mission list, stored in several steps, the original list is stored again", async () => {
    const titled = (title: string) => ({ ...(listEntry as object), title });
    answers.push(answer(JSON.stringify([listEntry, listEntry])));
    await fetchFile("fetchMissionList");
    answers.push(answer(JSON.stringify([titled("Changed"), {}])));
    expect(await fetchFile("fetchMissionList")).toMatchObject({
      outcome: "partlyRead",
    });
    answers.push(answer(JSON.stringify([listEntry, listEntry])));
    await fetchFile("fetchMissionList");
    const page = (await convex.query(internal.spacexData.missionList, {
      paginationOpts: { numItems: 10, cursor: null },
    })) as { complete: boolean; entries: { entry: { title: string } }[] };
    expect(page.complete).toBe(true);
    expect(page.entries.map((row) => row.entry.title)).toEqual([
      "Starship Flight 15",
      "Starship Flight 15",
    ]);
  });

  test("a tracker answer that changed only its current sample and died before finishStore reads as incomplete", async () => {
    answers.push(answer(trackerOn));
    await fetchFile("fetchVehicleTracker");
    const moved = JSON.parse(trackerOn) as Record<
      string,
      { current?: { speed: number } }
    >;
    for (const vehicle of Object.values(moved)) {
      if (vehicle.current) vehicle.current.speed += 1;
    }
    answers.push(answer(JSON.stringify(moved)));
    dieAt("spacexRecords:finishStore");
    await expect(fetchFile("fetchVehicleTracker")).rejects.toThrow();
    revive();
    advance(UNFINISHED_STORE_MS + 60 * SECOND);
    await convex.mutation(internal.spacexSchedule.watch, {});
    expect(await convex.query(internal.spacexData.vehicleTracker, {})).toEqual({
      complete: false,
    });
  });

  test("a newer try recorded as a network failure keeps a 503's Retry-After", async () => {
    const base = {
      file: "countdown" as const,
      link: null,
      finalReadFor: null,
      recordFailure: null,
    };
    await convex.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        ...base,
        triedAt: START,
        answeredAt: START + SECOND,
        answer: {
          kind: "failed",
          outcome: { kind: "serverError", status: 503, retryAfterSeconds: 900 },
        },
      },
    });
    await convex.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        ...base,
        triedAt: START + SECOND / 2,
        answeredAt: START + 10 * SECOND,
        answer: {
          kind: "failed",
          outcome: { kind: "networkFailure", reason: "10 s" },
        },
      },
    });
    expect(stateOf("countdown")?.notBefore).toBe(START + SECOND + 900 * SECOND);
  });
});

describe("email delivery cannot hold up recording", () => {
  test("with the email state's writes failing, a 403 and a 429 each still stop the source with their alert", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_TEST_not_a_real_key_0123456789");
    vi.stubEnv("ALERT_EMAIL_TO", "maintainer@example.com");
    vi.stubEnv("ALERT_EMAIL_FROM", "alerts@example.com");
    vi.stubEnv("RESEND_BASE_URL", "http://127.0.0.1:9");
    for (const [status, kind] of [
      [403, "blocked"],
      [429, "rateLimited"],
    ] as const) {
      convex = new FakeConvex();
      convex.db.failWritesTo = new Set(["alertEmailState", "alertEmails"]);
      answers.push(answer("", status));
      expect(await fetchFile("fetchCountdown")).toMatchObject({
        outcome: kind,
      });
      expect(convex.db.all("sourceStops")).toHaveLength(1);
      expect(convex.db.all("alerts").map((alert) => alert.kind)).toEqual([
        kind,
      ]);
    }
  });
});

describe("soft blocks: three in a row across the files stop the source", () => {
  const html = "<!doctype html><html><body>One moment, please</body></html>";
  const redirect = answer("", 302, { Location: "/challenge" });
  const stops = () => convex.db.all("sourceStops");
  const softBlockAlerts = () =>
    convex.db.all("alerts").filter((alert) => alert.kind === "softBlocked");
  /** Records a try of the countdown file directly, as if its answer came late. */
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
    convex.mutation(internal.spacexRecords.recordAttempt, {
      attempt: {
        file: "countdown",
        link: null,
        finalReadFor: null,
        recordFailure: null,
        triedAt,
        answeredAt: now,
        answer,
      },
    });
  const lateRedirect = (triedAt: number) =>
    recordLate(triedAt, {
      kind: "failed",
      outcome: { kind: "redirected", status: 302, location: null },
    });

  test("three soft blocks in a row stop the source with one alert, the third even when its try cannot be recorded", async () => {
    answers.push(answer(html));
    expect(await fetchFile("fetchCountdown")).toMatchObject({
      outcome: "unusable",
    });
    answers.push(redirect);
    expect(await fetchFile("fetchMissionList")).toMatchObject({
      outcome: "redirected",
    });
    expect(stops()).toHaveLength(0);
    answers.push(answer(html));
    convex.beforeMutation = (name) => {
      if (name === "spacexRecords:recordAttempt")
        throw new Error("cannot record");
    };
    await expect(fetchFile("fetchVehicleTracker")).rejects.toThrow(
      "cannot record",
    );
    revive();
    expect(stops()).toHaveLength(1);
    expect(softBlockAlerts()).toHaveLength(1);
    // A fourth, under way when the source stopped, adds nothing.
    advance(SECOND);
    await lateRedirect(now - SECOND / 2);
    expect(stops()).toHaveLength(1);
    expect(softBlockAlerts()).toHaveLength(1);
  });

  test("two soft blocks, a good read, then two more do not stop the source", async () => {
    answers.push(answer(html));
    await fetchFile("fetchCountdown");
    answers.push(redirect);
    await fetchFile("fetchMissionList");
    answers.push(answer(countdownA));
    expect(await fetchFile("fetchCountdown")).toMatchObject({
      outcome: "read",
    });
    answers.push(answer(html));
    await fetchFile("fetchVehicleTracker");
    answers.push(redirect);
    await fetchFile("fetchCountdown");
    expect(stops()).toHaveLength(0);
    expect(softBlockAlerts()).toHaveLength(0);
  });

  test("an HTML page is found after a byte-order mark, white space or a comment, and text before markup is not one", async () => {
    for (const [body, cause] of [
      ["\uFEFF<!doctype html><html>", "html"],
      [" \n\t<html><body>One moment</body></html>", "html"],
      ["<!-- challenge --><html>", "html"],
      ["Access denied <html>", "notJson"],
    ] as const) {
      convex = new FakeConvex();
      answers.push(answer(body));
      await fetchFile("fetchCountdown");
      expect(stateOf("countdown")?.lastOutcome).toMatchObject({
        kind: "unusable",
        cause,
      });
    }
  });

  test("clearing a stop resets the count", async () => {
    for (let i = 0; i < 3; i += 1) {
      answers.push(redirect);
      await fetchFile("fetchMissionList");
    }
    expect(stops()).toHaveLength(1);
    advance(SECOND);
    await convex.mutation(internal.sourceStops.clear, { source: "spacex" });
    for (let i = 0; i < 2; i += 1) {
      answers.push(redirect);
      await fetchFile("fetchMissionList");
    }
    expect(stops().filter((stop) => stop.clearedAt === null)).toHaveLength(0);
  });

  test("the count is by request time, so answers recorded out of order count as if in order", async () => {
    advance(10 * SECOND);
    await lateRedirect(START + 2 * SECOND);
    await lateRedirect(START + 3 * SECOND);
    // A read requested before both, recorded after them, does not reset them.
    await recordLate(START + SECOND, {
      kind: "answered",
      sha256: "0".repeat(64),
      bytes: 2,
      body: null,
      outcome: { kind: "read" },
      haveValue: false,
    });
    // A soft block requested before that read does not count.
    await lateRedirect(START);
    expect(stops()).toHaveLength(0);
    await lateRedirect(START + 4 * SECOND);
    expect(stops()).toHaveLength(1);
    expect(softBlockAlerts()).toHaveLength(1);
  });
});

describe("the files the planner schedules", () => {
  test("only those SPACEX_SCHEDULED_FILES names are scheduled", async () => {
    vi.stubEnv("SPACEX_SCHEDULED_FILES", "countdown,missionList");
    answers.push(answer(countdownA));
    await fetchFile("fetchCountdown");
    answers.push(answer(JSON.stringify([listEntry])));
    await fetchFile("fetchMissionList");
    convex.db.scheduled = [];
    advance(SECOND);
    const planned = (await convex.mutation(
      internal.spacexSchedule.plan,
      {},
    )) as {
      scheduled: { file: string }[];
    };
    expect(planned.scheduled.map((fetch) => fetch.file).sort()).toEqual([
      "countdown",
      "missionList",
    ]);
    expect(
      convex.db.scheduled
        .map((call) => getFunctionName(call.reference as never))
        .sort(),
    ).toEqual(["spacex:fetchCountdown", "spacex:fetchMissionList"]);
  });
});

describe("the planner and the watchdog, whose cron jobs fire at the same instant", () => {
  const MINUTE = 60 * SECOND;
  const at = (ms: number) => {
    now = ms;
    vi.setSystemTime(now);
  };
  const plan = () => convex.mutationAccess(internal.spacexSchedule.plan, {});
  const watch = () => convex.mutationAccess(internal.spacexSchedule.watch, {});

  test.each(["off", "on"])(
    "with fetching %s, a planner run that does not plan and a watchdog run that overlaps it never read what the other writes",
    async (fetching) => {
      vi.stubEnv("SPACEX_FETCHING", fetching);
      // Both have run before. With fetching on, the first run plans, and
      // nothing is due again for nearly 10 minutes.
      for (let minute = 0; minute < 7; minute += 1) {
        at(START + minute * MINUTE);
        await plan();
      }
      await watch();
      const checked = new Set<number>();
      for (let minute = 7; minute < 10; minute += 1) {
        // Either side of the minute's start, and in its middle.
        for (const phase of [-500, 500, 30 * SECOND]) {
          for (const apart of [-900, 0, 900]) {
            const planAt = START + minute * MINUTE + phase;
            at(planAt);
            const planner = await plan();
            at(planAt + apart);
            const watchdog = await watch();
            expect(planner.result).toMatchObject({ planned: false });
            expect(conflicts(watchdog.access, planner.access)).toEqual([]);
            expect(conflicts(planner.access, watchdog.access)).toEqual([]);
            checked.add(Math.floor(planAt / MINUTE) % PLANNER_RUN_SLOTS);
          }
        }
      }
      if (fetching === "off") {
        // Every slot, with fetching off, where the planner never plans.
        for (let minute = 10; minute < 10 + PLANNER_RUN_SLOTS; minute += 1) {
          at(START + minute * MINUTE);
          const planner = await plan();
          const watchdog = await watch();
          expect(conflicts(watchdog.access, planner.access)).toEqual([]);
          expect(conflicts(planner.access, watchdog.access)).toEqual([]);
          checked.add(minute % PLANNER_RUN_SLOTS);
        }
        expect(checked.size).toBe(PLANNER_RUN_SLOTS);
      }
    },
  );

  test.each([
    { stallsOpen: ["planner"], alerted: ["stall:planner:recovered"] },
    { stallsOpen: [], alerted: [] },
  ])(
    "just after the new tables were added, the watchdog goes on from the planner's document, with stallsOpen $stallsOpen",
    async ({ stallsOpen, alerted }) => {
      // A deployment from before `spacexPlannerRuns` and `spacexWatchdog`:
      // the planner ran a minute ago, and the watchdog's open stalls are on
      // the planner's document.
      await convex.db.ctx().db.insert("spacexPlanner", {
        nextPlanAt: 0,
        lastCompletedAt: START - MINUTE,
        fetchingOnSince: START - 10 * MINUTE,
        stallsOpen,
      });
      const { result } = await watch();
      expect(result).toMatchObject({ stalls: [], alerted });
      expect(
        convex.db.all("spacexWatchdog").map((doc) => doc.stallsOpen),
      ).toEqual([[]]);
    },
  );

  test("the watchdog still alerts when the planner stops completing runs, and when it runs again", async () => {
    const alerted: Record<number, unknown> = {};
    const run = async (minute: number, planner: boolean) => {
      at(START + minute * MINUTE);
      if (planner) await plan();
      if (minute % 5 === 0) {
        const { result } = await watch();
        alerted[minute] = (result as { alerted: string[] }).alerted;
      }
    };
    for (let minute = 0; minute <= 20; minute += 1) await run(minute, true);
    // The planner's last run is at minute 20.
    for (let minute = 21; minute <= 30; minute += 1) await run(minute, false);
    for (let minute = 31; minute <= 35; minute += 1) await run(minute, true);
    expect(alerted).toEqual({
      0: [],
      5: [],
      10: [],
      15: [],
      20: [],
      25: [],
      30: ["stall:planner"],
      35: ["stall:planner:recovered"],
    });
  });
});

describe("the generation job's store", () => {
  /** A run's summary as generation:run passes it, the sources fetched at `fetchedAt`. */
  const runSummary = (
    runId: string,
    fetchedAt: number,
    listReadInFull = true,
  ) => ({
    runId,
    startedAt: now,
    presentMs: now,
    missionList: { version: 1, entries: 2, fetchedAt },
    listReadInFull,
    countdown: { version: 2, fetchedAt },
    launches: 0,
    matching: { held: !listReadInFull, heldFrom: null, matches: [] },
    pastTZero: [],
    otherRockets: [],
    refused: [],
    matchingNotAlerted: [],
  });
  /** A mission's result as generation:run passes it; `store` sets when its sources were fetched. */
  const result = (link: string, recordText: string | null) => ({
    link,
    outcome: recordText === null ? "awaitingDetail" : "generated",
    timing: {
      source: "launchLibrary2",
      tZeroUtc: "2030-01-02T03:04:00Z",
      precision: "minute",
      pastStatedTZero: false,
      why: [],
    },
    reports: [] as KeptReport[],
    reportsLeftOut: 0,
    inputs: {
      listEntry: { version: 1, sha256: `entry of ${link}` },
      detail: null,
      countdown: null,
      launch: null,
      overlay: null,
      data: [],
      matchesHeld: false,
      fetchedAt: { missionList: 0, countdown: 0 },
    },
    record:
      recordText === null
        ? null
        : { text: recordText, sha256: `sha256 of ${recordText}` },
  });
  const store = async (
    runId: string,
    missions: ReturnType<typeof result>[],
    listReadInFull = true,
    /** Listed links the run did not consider, each lifted off. */
    liftedOff: string[] = [],
  ) => {
    advance(10 * 60 * SECOND);
    const { access, result: stored } = await convex.mutationAccess(
      internal.generationRecords.store,
      {
        run: runSummary(runId, now - SECOND, listReadInFull),
        missions: missions.map((mission) => ({
          ...mission,
          inputs: {
            ...mission.inputs,
            fetchedAt: { missionList: now - SECOND, countdown: now - SECOND },
          },
        })),
        notConsidered: liftedOff.map((link) => ({
          link,
          reason: "liftedOff",
          note: "Its countdown T-zero has come.",
        })),
        alerts: [],
      },
    );
    return {
      ...access,
      stored: stored as { alertsRaised: number; alertsHeldByCap: number },
    };
  };
  const writesTo = (access: { writes: { table: string }[] }, table: string) =>
    access.writes.filter((write) => write.table === table).length;
  const recordOf = (link: string) =>
    convex.query(internal.generationRecords.record, { link }) as Promise<{
      latest: { runId: string; at: number };
      notConsidered: { runId: string; reason: string } | null;
      record: { runId: string; firstMadeAt: number; lastMadeAt: number };
    } | null>;

  test("a run on unchanged inputs writes only its own document, and the record's query still answers as of the latest run", async () => {
    const both = [result("a", "record A"), result("b", null)];
    await store("run-1", both);
    const firstMadeAt = now;
    const second = await store("run-2", both);
    expect(writesTo(second, "generatedMissions")).toBe(0);
    expect(writesTo(second, "generationRuns")).toBe(1);
    expect(await recordOf("a")).toMatchObject({
      latest: { runId: "run-2", at: now },
      notConsidered: null,
      record: { runId: "run-2", firstMadeAt, lastMadeAt: now },
    });
    // When the sources were fetched is the latest run's, which the status
    // composer reads for source ages.
    const fetchedAt = { missionList: now - SECOND, countdown: now - SECOND };
    expect(
      await convex.query(internal.generationRecords.generated, { link: "a" }),
    ).toMatchObject([
      { latest: { inputs: { fetchedAt } }, record: { inputs: { fetchedAt } } },
    ]);

    // A real change is written; a mission leaving the run is stamped once,
    // its result kept as of the last run that considered it.
    const third = await store("run-3", [result("a", "record A2")]);
    expect(writesTo(third, "generatedMissions")).toBe(2);
    const fourth = await store("run-4", [result("a", "record A2")]);
    expect(writesTo(fourth, "generatedMissions")).toBe(0);
    expect(await recordOf("a")).toMatchObject({
      latest: { runId: "run-4" },
      record: { runId: "run-4", firstMadeAt: now - 10 * 60 * SECOND },
    });
    expect(await recordOf("b")).toMatchObject({
      latest: { runId: "run-2" },
      notConsidered: { runId: "run-4", reason: "notListed" },
    });

    // Considered again, with the result it had, it is written again.
    const fifth = await store("run-5", [
      result("a", "record A2"),
      result("b", null),
    ]);
    expect(writesTo(fifth, "generatedMissions")).toBe(1);
    expect(await recordOf("b")).toMatchObject({
      latest: { runId: "run-5" },
      notConsidered: null,
    });
  });

  test("a mission alerts when its state changes: once refused, once more for other reasons, once when, generated, it is no longer listed", async () => {
    /** Refused for `codes`, each message naming the moment, so that no two runs word it alike. */
    const refused = (link: string, ...codes: string[]) => ({
      ...result(link, null),
      outcome: "refused",
      reports: codes.map((code) => ({
        code,
        severity: "refused" as const,
        message: `Refused for ${code} at ${String(now)}.`,
        entries: [],
        vehicleIds: [],
      })),
    });
    const alerted = () =>
      convex.db
        .all("alerts")
        .map(({ kind, link, alertKey }) => ({ kind, link, alertKey }));
    const one = {
      kind: "missionRefused",
      link: "a",
      alertKey: '["generation",null,"a","missionRefused:no-t-zero"]',
    };

    // b is generated, c awaits its detail, d is generated and lifts off.
    const others = [
      result("b", "record B"),
      result("c", null),
      result("d", "record D"),
    ];
    await store("run-1", [refused("a", "no-t-zero"), ...others]);
    expect(alerted()).toEqual([one]);
    // The same codes, worded otherwise, are the same refusal.
    await store("run-2", [refused("a", "no-t-zero"), ...others]);
    expect(alerted()).toEqual([one]);

    // Another reason raises one more. b, generated, dropping out of the
    // list raises one; c, of which nothing was made, none; d lifts off,
    // which raises none, and then drops out of the list, which raises none
    // either. Again, nothing.
    const twice = [refused("a", "not-one-separation", "no-t-zero")];
    await store("run-3", twice, true, ["d"]);
    await store("run-4", twice);
    await store("run-5", twice);
    expect(alerted()).toEqual([
      one,
      {
        kind: "missionRefused",
        link: "a",
        alertKey:
          '["generation",null,"a","missionRefused:no-t-zero,not-one-separation"]',
      },
      {
        kind: "missionNotListed",
        link: "b",
        alertKey: '["generation",null,"b","missionNotListed"]',
      },
    ]);

    // Past a mission's cap of 10 a day, its alert is held back and counted.
    // a has raised 2 today; 8 more changes reach the cap.
    for (let i = 0; i < 8; i++) {
      const { stored } = await store(`flip-${String(i)}`, [
        refused("a", i % 2 === 0 ? "no-t-zero" : "not-one-separation"),
      ]);
      expect(stored).toEqual({ alertsRaised: 1, alertsHeldByCap: 0 });
    }
    const { stored } = await store("capped", [
      refused("a", "list-entry-not-one"),
    ]);
    expect(stored).toEqual({ alertsRaised: 0, alertsHeldByCap: 1 });
    expect(convex.db.all("generationRuns").at(-1)).toMatchObject({
      runId: "capped",
      alertsRaised: 0,
      alertsHeldByCap: 1,
    });
    expect(alerted().at(-1)).toMatchObject({ kind: "tooMany", link: "a" });
  });

  test("a run reads only the rows it can change: none of many kept rows of missions long past", async () => {
    interface Why {
      link: string;
      reason: string;
      note: string;
    }
    /** A run as generation:run passes it: what it generated, why it did not consider each listed link, the links listed no more. */
    const run = async (
      runId: string,
      missions: ReturnType<typeof result>[],
      notConsidered: Why[],
      unlisted: string[],
    ) => {
      advance(10 * 60 * SECOND);
      const before = convex.db.all("generatedMissions");
      const { access } = await convex.mutationAccess(
        internal.generationRecords.store,
        {
          run: runSummary(runId, now - SECOND),
          missions,
          notConsidered,
          unlisted,
          alerts: [],
        },
      );
      return {
        read: before
          .filter((row) =>
            access.reads.some(
              ({ table, matches }) =>
                table === "generatedMissions" && matches(row),
            ),
          )
          .map(({ link }) => String(link))
          .sort(),
        written: writesTo(access, "generatedMissions"),
      };
    };
    const upcoming = ["up-a", "up-b", "up-c"].map((link) =>
      result(link, `record ${link}`),
    );
    const old = Array.from(
      { length: 50 },
      (_, i) => `old-${String(i).padStart(2, "0")}`,
    );
    const status = (link: string, missionStatus = "success") => ({
      link,
      reason: "statusNotUpcoming",
      note: `SpaceX's mission list gives its status as "${missionStatus}"`,
    });
    // Forty past missions SpaceX lists as flown, five it lists on another
    // rocket, and five it lists no more, each generated once.
    const longPast = [
      ...old.slice(0, 40).map((link) => status(link)),
      ...old.slice(40, 45).map((link) => ({
        link,
        reason: "otherRocket",
        note: "Another rocket",
      })),
    ];
    const dropped = old.slice(45);
    await run(
      "run-1",
      [...upcoming, ...old.map((link) => result(link, `record ${link}`))],
      [],
      [],
    );
    expect(
      await run(
        "run-2",
        upcoming,
        old.map((link) => ({ link, reason: "liftedOff", note: "Lifted off" })),
        [],
      ),
    ).toMatchObject({ written: 50 });
    expect(await run("run-3", upcoming, longPast, dropped)).toMatchObject({
      written: 50,
    });

    // On the same inputs, a run reads the three Upcoming missions' rows
    // and none of the fifty, and writes none.
    expect(await run("run-4", upcoming, longPast, dropped)).toEqual({
      read: ["up-a", "up-b", "up-c"],
      written: 0,
    });
    // Its queries answer as of the newest run, the row unread.
    expect(await recordOf("old-07")).toMatchObject({
      latest: { runId: "run-1" },
      notConsidered: { runId: "run-4", reason: "statusNotUpcoming" },
      record: { runId: "run-1" },
    });

    // A long-past mission whose status changes, and one SpaceX stops
    // listing, are each read once and stamped again; a mission that comes
    // back is read and considered again, as before.
    const fifth = await run(
      "run-5",
      [...upcoming, result("old-02", "record old-02")],
      [
        status("old-00", "failure"),
        ...longPast.filter(
          ({ link }) => !["old-00", "old-01", "old-02"].includes(link),
        ),
      ],
      dropped,
    );
    expect(fifth).toEqual({
      read: ["old-00", "old-01", "old-02", "up-a", "up-b", "up-c"],
      written: 3,
    });
    expect(await recordOf("old-00")).toMatchObject({
      notConsidered: {
        runId: "run-5",
        reason: "statusNotUpcoming",
        note: `SpaceX's mission list gives its status as "failure"`,
      },
    });
    expect(await recordOf("old-01")).toMatchObject({
      notConsidered: { runId: "run-5", reason: "notListed" },
    });
    expect(await recordOf("old-02")).toMatchObject({
      latest: { runId: "run-5" },
      notConsidered: null,
    });
    expect(convex.db.all("alerts")).toEqual([]);
  });

  test("runs older than 30 days are deleted, a bounded number a run, keeping the last whose list read in full", async () => {
    await store("full-old", []);
    for (let i = 0; i < MAX_RUNS_DELETED + 2; i++) {
      await store(`partly-${String(i)}`, [], false);
    }
    advance(RUN_KEPT_MS);
    const runIds = () =>
      convex.db.all("generationRuns").map(({ runId }) => String(runId));
    await store("late-1", [], false);
    expect(runIds()).toEqual(["full-old", "partly-20", "partly-21", "late-1"]);

    // What a run reads of the runs is only the expired ones it deletes.
    const before = convex.db.all("generationRuns");
    const access = await store("late-2", [], false);
    const deleted = access.writes
      .filter(({ table, after }) => table === "generationRuns" && !after)
      .map(({ before: doc }) => doc?.runId);
    const read = before
      .filter((doc) =>
        access.reads.some(
          ({ table, matches }) => table === "generationRuns" && matches(doc),
        ),
      )
      .map(({ runId }) => runId);
    expect(deleted).toEqual(["partly-20", "partly-21"]);
    expect(read).toEqual(deleted);
    expect(
      await convex.query(internal.generationRecords.heldMatches, {}),
    ).toMatchObject({ runId: "full-old" });

    // A run whose list read in full is the newest such, and deletes the old one.
    await store("late-3", []);
    expect(runIds()).toEqual(["late-1", "late-2", "late-3"]);
    expect(
      await convex.query(internal.generationRecords.heldMatches, {}),
    ).toMatchObject({ runId: "late-3" });
  });
});
