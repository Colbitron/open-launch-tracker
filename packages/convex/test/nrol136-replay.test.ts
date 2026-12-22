// NROL-136's launch of 2026-11-22, replayed through the scheduled
// publisher's real chain on the in-memory deployment in fake-convex.ts,
// on a simulated clock, with fetch stubbed as a bucket and a purge API:
// no network. Liftoff was at 12:23:56 UTC, the countdown file's T-zero.
// Launch Library 2's read at 12:28:29 stored "Launch in Flight". On the
// development deployment, the chain's link went on composing from its copy
// of the stores, about 5 minutes old, and the store's `checkNow` met the
// link's lease: Active was never published, and Ended was written at
// 12:31:59. Here, Active is published at the tick after that store, and
// Ended when the rule says, 454 s after T-zero (12:31:30), with no
// liftoff-assumed alert raised.
//
// The countdown file's answer is one body, read every minute, giving
// T-zero 12:23:56 unpaused, as NROL-136's file did through liftoff. The
// record is the composer tests' one, sl-10-42's committed detail under
// NROL-136's link, its timeline cut to end 454 s after T-zero.
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import {
  countdownEntry,
  launchNaming,
  listEntry,
  sl1042MissionDetail,
} from "../src/generation/test-rows";
import { missionIdsOfDataFolder } from "../src/publisher";
import { splitMissionDetail } from "../src/spacex/storing";
import { FakeConvex } from "./fake-convex";
import { fileState } from "./real-backend/rows";

const LINK = "nrol136";
/** A correlation id of the countdown file's form, 64 hexadecimal digits; not NROL-136's. */
const CORRELATION = "0136".repeat(16);
const LAUNCH_ID = "nrol136-launch";
const STATUS_KEY = `v1/missions/${LINK}/status.json`;
const T = Date.parse("2026-11-22T12:23:56Z");
const LAST_PLANNED_EVENT_SECONDS = 454;
const ENDED_AT = T + LAST_PLANNED_EVENT_SECONDS * 1000;
/** Launch Library 2's read that stored "Launch in Flight": started at 12:28:27, stored at 12:28:29. */
const IN_FLIGHT_TRIED_AT = Date.parse("2026-11-22T12:28:27Z");
const IN_FLIGHT_STORED_AT = Date.parse("2026-11-22T12:28:29Z");
/** The read before it, the last before T-zero. */
const BEFORE_T_STORED_AT = Date.parse("2026-11-22T11:58:30Z");
const START = Date.parse("2026-11-22T12:19:00Z");
const UNTIL = Date.parse("2026-11-22T12:33:00Z");
const MINUTE = 60_000;

const R2 = "http://127.0.0.1:9001";
const API = "http://127.0.0.1:9002";
const BUCKET = "olt-test-published";

let convex: FakeConvex;
/** Each status file written, with the simulated moment its request was made. */
let statusPuts: { at: number; lifecycleState: string }[];

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout"],
    now: START,
  });
  statusPuts = [];
  for (const [name, value] of Object.entries({
    PUBLISHER_SCHEDULED: "on",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_BUCKET: BUCKET,
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: "test-secret",
    CLOUDFLARE_ZONE_ID: "fedcba9876543210fedcba9876543210",
    CLOUDFLARE_PURGE_TOKEN: "test-token",
    PUBLISHED_FILES_ORIGIN: "https://data.example.org",
    SITE_ORIGINS: "https://site.example.org",
    R2_ENDPOINT: R2,
    CLOUDFLARE_API_BASE_URL: API,
  })) {
    vi.stubEnv(name, value);
  }
  const objects = new Map<string, string>();
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    activity += 1;
    const headers = new Headers(init.headers);
    if (url.startsWith(`${R2}/${BUCKET}/`)) {
      const key = url.slice(`${R2}/${BUCKET}/`.length);
      if (headers.get("If-None-Match") === "*" && objects.has(key)) {
        return Promise.resolve(new Response(null, { status: 412 }));
      }
      const text = new TextDecoder().decode(init.body as Uint8Array);
      objects.set(key, text);
      if (key === STATUS_KEY) {
        const { lifecycleState } = JSON.parse(text) as {
          lifecycleState: string;
        };
        statusPuts.push({ at: Date.now(), lifecycleState });
      }
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    return Promise.resolve(
      new Response(JSON.stringify({ success: true, errors: [] }), {
        status: 200,
      }),
    );
  });
  convex = new FakeConvex();
  for (const method of ["query", "mutation", "action"] as const) {
    const call = convex[method].bind(convex);
    convex[method] = (reference: unknown, args: unknown) => {
      activity += 1;
      return call(reference, args);
    };
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** NROL-136's launch as Launch Library 2 gave it: `net` the countdown file's T-zero, its window 12:16 to 12:46. */
function launch(status: { id: number; name: string }) {
  return {
    ...launchNaming(LAUNCH_ID, [LINK], T, {
      status,
      precision: { id: 0, name: "Second" },
    }),
    name: "Falcon 9 Block 5 | NROL-136",
    launchWindow: {
      openMs: Date.parse("2026-11-22T12:16:00Z"),
      closeMs: Date.parse("2026-11-22T12:46:00Z"),
    },
  };
}

/** The stores as the fetch jobs left them at 12:19, and the generation job's record. */
async function seed() {
  const { db, storage } = convex.db.ctx();
  await db.insert("spacexFileStates", {
    ...fileState("missionList", null, "a list read in full"),
    storedFetchedAt: START - 30 * MINUTE,
  });
  await db.insert("spacexFileStates", {
    ...fileState("countdown", null, "a countdown file read in full"),
    storedFetchedAt: START - MINUTE,
  });
  await db.insert("spacexFileStates", {
    ...fileState("missionDetail", LINK, `the detail of ${LINK}`),
    storedFetchedAt: START - 5 * MINUTE,
  });
  const entry = listEntry(LINK, {
    correlationId: CORRELATION,
    title: "NROL-136",
    launchSite: "SLC-4E, California",
    launchDate: "2026-11-22",
  });
  await db.insert("spacexMissionList", {
    link: LINK,
    occurrence: 0,
    correlationId: CORRELATION,
    entry,
    listed: true,
    lastListedIn: 1,
    firstSeenAt: 1,
    changedAt: 1,
  });
  const firstSeenAt = T - 20 * 60 * MINUTE;
  await db.insert("spacexCountdown", {
    correlationId: CORRELATION,
    entry: countdownEntry(CORRELATION, T),
    listed: true,
    firstSeenAt,
    changedAt: firstSeenAt,
  });
  // The countdown file's one answer, its body kept.
  const body = JSON.stringify({
    [CORRELATION]: {
      Id: 0,
      CorrelationId: CORRELATION,
      MissionNumber: 0,
      Name: "",
      VehicleName: "",
      PrimaryLaunchDate: null,
      LaunchSite: null,
      LandingSites: [],
      PrimaryLaunchWindow: null,
      TZeroValue: null,
      TZeroLaunchDate: { Seconds: T / 1000, Nanos: 0 },
      TZeroPaused: false,
      TZeroChanged: null,
      TZeroStale: null,
      IsPrimaryLaunchTimeGiven: false,
      Order: 0,
    },
  });
  const storageId = await storage.store(new Blob([body]));
  rawAnswerId = await db.insert("spacexRawAnswers", {
    file: "countdown",
    link: null,
    sha256: "the countdown file's answer",
    storageId,
    bytes: body.length,
    outcomeKind: "read",
    firstSeenAt,
    lastSeenAt: firstSeenAt,
    timesSeen: 1,
  });
  // Read every minute, at 43 s past, as on the day; the reads before 12:19
  // from an hour before the entry was first stored.
  for (let at = firstSeenAt - 17_000; at < START; at += MINUTE) {
    await countdownRead(at);
  }
  // The detail, its timeline cut to end 454 s after T-zero.
  const detail = sl1042MissionDetail();
  const { head, timelineChunks } = splitMissionDetail({
    ...detail,
    postLaunchTimeline: (detail.postLaunchTimeline ?? [])
      .filter(
        ({ missionClockSeconds }) =>
          missionClockSeconds < LAST_PLANNED_EVENT_SECONDS,
      )
      .concat({
        id: 99_003,
        time: "00:07:34",
        missionClockSeconds: LAST_PLANNED_EVENT_SECONDS,
        description: "2nd stage engine cutoff (SECO-1)",
      }),
  });
  await db.insert("spacexMissionDetails", {
    link: LINK,
    head,
    valueSha256: `the detail of ${LINK}`,
    firstSeenAt: 1,
    changedAt: 1,
  });
  for (const chunk of timelineChunks) {
    await db.insert("spacexMissionDetailTimelines", { link: LINK, ...chunk });
  }
  // Launch Library 2: "Go for Launch", as its 11:58:30 read left it.
  await db.insert("launchLibrary2Launches", {
    launchId: LAUNCH_ID,
    launch: launch({ id: 1, name: "Go for Launch" }),
    changedIn: "upcoming",
    changedByTriedAt: BEFORE_T_STORED_AT - 2_000,
    firstSeenAt: BEFORE_T_STORED_AT,
    changedAt: BEFORE_T_STORED_AT,
  });
  for (const query of ["upcoming", "previous"] as const) {
    await db.insert("launchLibrary2QueryStates", {
      query,
      lastScheduledAt: BEFORE_T_STORED_AT - 2_000,
      lastTriedAt: BEFORE_T_STORED_AT - 2_000,
      contentTriedAt: BEFORE_T_STORED_AT - 2_000,
      lastOutcome: null,
      lastGoodAt: BEFORE_T_STORED_AT,
      storedFetchedAt: BEFORE_T_STORED_AT,
      storedVersion: 1,
      storedSha256: `the ${query} answer`,
      pendingStore: null,
      batchInProgress: null,
      storedChangedAt: BEFORE_T_STORED_AT,
      lastStaleAt: null,
      lastAnswerSha256: `the ${query} answer`,
      lastReadTriedAt: BEFORE_T_STORED_AT - 2_000,
      consecutiveBadTries: 0,
      notBefore: null,
      alertState: { consecutiveFailures: 0, open: [], recentlyClosed: [] },
    });
  }
  const generated = (await convex.action(internal.generation.run, {})) as {
    outcome: string;
  };
  expect(generated.outcome).toBe("ran");
  // The hand-written missions, published already and not due in this
  // half hour, so that only NROL-136 is published.
  await db.insert("publisherSchedule", {
    missions: missionIdsOfDataFolder().map((missionId) => ({
      missionId,
      kind: "handWritten" as const,
      window: null,
      nextCheckAt: START + 6 * 60 * MINUTE,
      lastCheckedAt: START - MINUTE,
      lastSuccessAt: START - MINUTE,
      stamp: null,
      ended: false,
      lastCompose: null,
      stall: null,
      lastTiming: null,
      retired: null,
    })),
    link: null,
    guardedUntil: null,
    stallEmails: {
      day: 0,
      count: 0,
      lastAt: null,
      heldSinceLast: 0,
      windowOpensAt: null,
      windowCount: 0,
    },
    shortEnds: 0,
  });
}

let rawAnswerId: string;

/** Counts each function call and request, so that `settle` can tell when the functions running have stopped. */
let activity = 0;
/** Hashes and signatures under way: real work, on other threads. */
let hashing = 0;
for (const name of ["digest", "sign"] as const) {
  const real = crypto.subtle[name].bind(crypto.subtle) as (
    ...args: unknown[]
  ) => Promise<ArrayBuffer>;
  vi.spyOn(crypto.subtle, name).mockImplementation(
    async (...args: unknown[]) => {
      hashing += 1;
      try {
        return await real(...args);
      } finally {
        hashing -= 1;
        activity += 1;
      }
    },
  );
}

/**
 * Lets the functions running finish what they can before the simulated
 * clock moves on: hashing and signing are real work, outside the faked
 * timers, so each step waits on the event loop until no call or request
 * has been made for 50 turns and 5 ms and no hash is under way, or 5 s have
 * passed.
 */
async function settle() {
  const giveUpAt = performance.now() + 5_000;
  let seen = activity;
  let quietTurns = 0;
  let quietSince = performance.now();
  while (performance.now() < giveUpAt) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (activity !== seen || hashing > 0) {
      seen = activity;
      quietTurns = 0;
      quietSince = performance.now();
    } else if (++quietTurns >= 50 && performance.now() - quietSince >= 5) {
      return;
    }
  }
}

/** The countdown file read at `at`, as the SpaceX job records it. */
async function countdownRead(at: number) {
  const { db } = convex.db.ctx();
  await db.insert("spacexCountdownSightings", {
    triedAt: at,
    answeredAt: at + 200,
    rawAnswerId,
    outcomeKind: "read",
    finalReadFor: null,
    stale: false,
  });
  const state = convex.db
    .all("spacexFileStates")
    .find(({ file }) => file === "countdown");
  await db.patch(String(state?._id), {
    storedFetchedAt: at,
    lastTriedAt: at,
  });
}

/** Launch Library 2's read of 12:28:27, stored through the store's own mutation, which also schedules its `checkNow`. */
async function storeInFlight() {
  const { db } = convex.db.ctx();
  const state = convex.db
    .all("launchLibrary2QueryStates")
    .find(({ query }) => query === "upcoming");
  await db.patch(String(state?._id), {
    lastTriedAt: IN_FLIGHT_TRIED_AT,
    pendingStore: {
      triedAt: IN_FLIGHT_TRIED_AT,
      sha256: "the upcoming answer, in flight",
      startedAt: IN_FLIGHT_STORED_AT,
    },
  });
  await convex.mutation(internal.launchLibrary2Records.storeLaunches, {
    query: "upcoming",
    triedAt: IN_FLIGHT_TRIED_AT,
    at: IN_FLIGHT_STORED_AT,
    launches: [launch({ id: 6, name: "Launch in Flight" })],
  });
  // What `finishStore` leaves.
  await db.patch(String(state?._id), {
    pendingStore: null,
    batchInProgress: null,
    storedVersion: IN_FLIGHT_TRIED_AT,
    storedFetchedAt: IN_FLIGHT_STORED_AT,
    storedChangedAt: IN_FLIGHT_STORED_AT,
    storedSha256: "the upcoming answer, in flight",
  });
}

test('NROL-136: Active at the tick after Launch Library 2\'s read stores "Launch in Flight", Ended 454 s after T-zero, and no liftoff-assumed alert', async () => {
  await seed();
  // Every function scheduled, run when due, as Convex's scheduler would,
  // each left to run while the clock moves on.
  const running: Promise<unknown>[] = [];
  const failures: unknown[] = [];
  const startDue = () => {
    for (;;) {
      const index = convex.db.scheduled.findIndex(
        ({ atMs }) => atMs <= Date.now(),
      );
      if (index < 0) return;
      const [call] = convex.db.scheduled.splice(index, 1);
      if (call === undefined) return;
      const name = getFunctionName(call.reference as never);
      const run = name.startsWith("publisherSchedule:")
        ? convex.action(call.reference, call.args)
        : convex.mutation(call.reference, call.args);
      running.push(run.catch((error: unknown) => failures.push(error)));
    }
  };

  // The cron's run at 12:20: the window has been open since 11:23:56, so
  // its pass publishes NROL-136 and hands on to the chain.
  vi.setSystemTime(START + MINUTE);
  running.push(
    convex
      .action(internal.publisherSchedule.tick, {})
      .catch((error: unknown) => failures.push(error)),
  );
  let stored = false;
  const toldInAccount = new Set<string>();
  for (let at = START + MINUTE; at < UNTIL; at += 1_000) {
    if (at % MINUTE === 43_000) await countdownRead(at);
    if (!stored && at >= IN_FLIGHT_STORED_AT) {
      await storeInFlight();
      stored = true;
    }
    startDue();
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    const recorded = (
      convex.db.all("publisherSchedule")[0]?.missions as {
        missionId: string;
        lastCompose: { toAlert: string[] } | null;
      }[]
    ).find(({ missionId }) => missionId === LINK);
    for (const kind of recorded?.lastCompose?.toAlert ?? []) {
      toldInAccount.add(kind);
    }
  }
  // Switched off: the link stops at its next tick.
  vi.stubEnv("PUBLISHER_SCHEDULED", "off");
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(1_000);
  await Promise.all(running);
  expect(failures).toEqual([]);

  const states = statusPuts.map(({ lifecycleState }) => lifecycleState);
  const firstActive = statusPuts.find(
    ({ lifecycleState }) => lifecycleState === "Active",
  );
  const firstEnded = statusPuts.find(
    ({ lifecycleState }) => lifecycleState === "Ended",
  );
  // Upcoming until Launch Library 2's read is stored, as liftoff is only
  // taken from the countdown file, and not shown.
  expect(
    statusPuts
      .filter(({ at }) => at < IN_FLIGHT_STORED_AT)
      .every(({ lifecycleState }) => lifecycleState === "Upcoming"),
  ).toBe(true);
  // Active at the next tick, a tick being 5 seconds.
  expect(firstActive?.at).toBeGreaterThanOrEqual(IN_FLIGHT_STORED_AT);
  expect(firstActive?.at).toBeLessThanOrEqual(IN_FLIGHT_STORED_AT + 6_000);
  // Ended when the rule says, at the tick that reaches it.
  expect(firstEnded?.at).toBeGreaterThanOrEqual(ENDED_AT);
  expect(firstEnded?.at).toBeLessThanOrEqual(ENDED_AT + 6_000);
  // Never back to Upcoming once Active, nor back to Active once Ended.
  const activeAt = states.indexOf("Active");
  const endedAt = states.indexOf("Ended");
  expect(activeAt).toBeGreaterThanOrEqual(0);
  expect(states.slice(activeAt)).not.toContain("Upcoming");
  expect(states.slice(endedAt)).toEqual(
    states.slice(endedAt).map(() => "Ended"),
  );

  // The liftoff taken from 12:24:56 was held while Launch Library 2's read
  // after T-zero was due, and that read reported the launch: no alert, so
  // nothing in the maintainer's digest. The composer's account still gave it.
  const notices = convex.db
    .all("alerts")
    .filter(({ source, link }) => source === "publisher" && link === LINK);
  expect(notices).toEqual([]);
  expect([...toldInAccount]).toEqual(["liftoffAssumedNotShown"]);
  const mission = (
    convex.db.all("publisherSchedule")[0]?.missions as {
      missionId: string;
      ended: boolean;
    }[]
  ).find(({ missionId }) => missionId === LINK);
  expect(mission?.ended).toBe(true);
}, 120_000);
