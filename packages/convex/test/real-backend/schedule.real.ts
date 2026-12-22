// The scheduled publisher on Convex's local backend, on the real clock:
// a generated Upcoming mission published by the cron's pass with the four
// hand-written missions, then its live window opening, its status file
// composed every 5 seconds and written when it changes, a T-zero change
// inside the window, and the window closing as T-zero slips out of it,
// all through the real functions and the real scheduler, against the
// loopback stand-in for R2 and Cloudflare (stand-ins.ts). The countdown
// file's tries are rows put in its table, each a read whose body is not
// kept, so the interpreter takes the stored entry. Nothing here requests
// anything of any host. Run with `pnpm test:real-backend`.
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
import {
  parseStatusFile,
  type MissionStatus,
} from "@open-launch-tracker/flight-model";
import { internal } from "../../convex/_generated/api";
import {
  countdownEntry,
  launchNaming,
  listEntry,
  sl1042MissionDetail,
} from "../../src/generation/test-rows";
import { Deployment } from "./deployment";
import { storeRows } from "./rows";
import { CloudflareStandIn } from "./stand-ins";

const { url, adminKey } = inject("backend");
const deployment = new Deployment(url, adminKey);
const ORIGIN = "https://data.example.org";
const SITE = "https://site.example.org";
const cloudflare = new CloudflareStandIn("olt-test-schedule", ORIGIN);

const MINUTE = 60_000;
const LINK = "sl-10-97";
const CORRELATION = `CORRELATION-${LINK}`;
const STATUS_KEY = `v1/missions/${LINK}/status.json`;
const LIST_KEY = "v1/missions.json";

const SETTINGS = {
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  R2_BUCKET: cloudflare.bucket,
  R2_ACCESS_KEY_ID: "test-access-key-id",
  R2_SECRET_ACCESS_KEY: "test-secret-access-key",
  CLOUDFLARE_ZONE_ID: "fedcba9876543210fedcba9876543210",
  CLOUDFLARE_PURGE_TOKEN: "test-purge-token",
  PUBLISHED_FILES_ORIGIN: ORIGIN,
  SITE_ORIGINS: SITE,
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const statusInBucket = (): MissionStatus | null => {
  const text = cloudflare.objects.get(STATUS_KEY);
  return text === undefined ? null : parseStatusFile(text);
};

const statusPuts = () =>
  cloudflare.requests.filter(
    ({ kind, key }) => kind === "put" && key === STATUS_KEY,
  );

/**
 * The countdown file read now, as the SpaceX job would leave it: a try
 * that read, the stored entry with `tZeroMs`, and the file's state saying
 * it was fetched now.
 */
async function countdownRead(tZeroMs: number): Promise<number> {
  const now = Date.now();
  const doc = (await deployment.all("spacexCountdown")).find(
    ({ correlationId }) => correlationId === CORRELATION,
  );
  await deployment.patch("spacexCountdown", [String(doc?._id)], {
    entry: countdownEntry(CORRELATION, tZeroMs),
    changedAt: now,
  });
  const state = (await deployment.all("spacexFileStates")).find(
    ({ file }) => file === "countdown",
  );
  await deployment.patch("spacexFileStates", [String(state?._id)], {
    storedFetchedAt: now,
    lastTriedAt: now,
  });
  await deployment.insert("spacexCountdownSightings", [
    {
      triedAt: now,
      answeredAt: now,
      rawAnswerId: null,
      outcomeKind: "read",
      finalReadFor: null,
      stale: false,
    },
  ]);
  return now;
}

/** A Launch Library 2 query's state, its stored answer read at `readAt`. */
function launchLibrary2QueryState(
  query: "upcoming" | "previous",
  readAt: number,
) {
  return {
    query,
    lastScheduledAt: null,
    lastTriedAt: readAt,
    contentTriedAt: readAt,
    lastOutcome: null,
    lastGoodAt: readAt,
    storedFetchedAt: readAt,
    storedVersion: 2,
    storedSha256: "a Launch Library 2 answer",
    pendingStore: null,
    batchInProgress: null,
    storedChangedAt: readAt,
    lastStaleAt: null,
    lastAnswerSha256: "a Launch Library 2 answer",
    lastReadTriedAt: readAt,
    consecutiveBadTries: 0,
    notBefore: null,
    alertState: { consecutiveFailures: 0, open: [], recentlyClosed: [] },
  };
}

/** Waits until `check` holds, looking every half second, for at most `ms`. */
async function until(check: () => boolean | Promise<boolean>, ms: number) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(500);
  }
  throw new Error(`not so within ${String(ms)} ms`);
}

beforeAll(async () => {
  await cloudflare.listen();
});

afterAll(async () => {
  await deployment.setEnv({
    PUBLISHER_SCHEDULED: null,
    ...Object.fromEntries(Object.keys(SETTINGS).map((key) => [key, null])),
    R2_ENDPOINT: null,
    CLOUDFLARE_API_BASE_URL: null,
  });
  await cloudflare.close();
});

beforeEach(async () => {
  await deployment.setEnv({ PUBLISHER_SCHEDULED: null });
  // The endpoints first, so no setting below can reach Cloudflare.
  await deployment.setEnv({
    R2_ENDPOINT: cloudflare.origin,
    CLOUDFLARE_API_BASE_URL: cloudflare.origin,
  });
  await deployment.setEnv(SETTINGS);
  await deployment.settle();
  await deployment.cancelScheduled();
  await deployment.clearTables();
  cloudflare.reset();
});

afterEach(async () => {
  await deployment.setEnv({ PUBLISHER_SCHEDULED: null });
  expect(cloudflare.unexpected).toEqual([]);
});

describe("the scheduled publisher", () => {
  test("off, nothing publishes by itself", async () => {
    const tick = await deployment.action(internal.publisherSchedule.tick, {});
    expect(tick.outcome).toContain("PUBLISHER_SCHEDULED");
    expect(cloudflare.requests).toEqual([]);
    expect(await deployment.all("publisherSchedule")).toEqual([]);
  });

  test("publishes a generated mission outside its window, every change inside it, a new T-zero, and stops when the window closes", async () => {
    // A generated Upcoming mission, its T-zero two hours away, and the
    // countdown file read.
    let tZeroMs = Date.now() + 2 * 60 * MINUTE;
    await storeRows(deployment, {
      missions: [listEntry(LINK)],
      countdown: [countdownEntry(CORRELATION, tZeroMs)],
      launches: [],
      details: { [LINK]: sl1042MissionDetail() },
    });
    await countdownRead(tZeroMs);
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    const generated = await deployment.action(internal.generation.run, {});
    expect(generated.outcome).toBe("ran");

    // The cron's pass: every mission due, the six hand-written and the
    // generated one, published once; no window open, so no chain.
    await deployment.setEnv({ PUBLISHER_SCHEDULED: "on" });
    const first = await deployment.action(internal.publisherSchedule.tick, {});
    expect(first.outcome).toBe("checked");
    expect(first.due?.toSorted()).toEqual(
      [
        "artemis-i",
        "artemis-ii",
        "nrol97",
        "roman",
        LINK,
        "sl-10-42",
        "starship-flight-15",
        "starship-flight-16",
      ].toSorted(),
    );
    expect(statusInBucket()).toMatchObject({
      lifecycleState: "Upcoming",
      timingSource: "spacex-countdown",
      tZeroMs,
    });
    // Generated, so its mission file says it has not been reviewed.
    const missionFile = JSON.parse(
      cloudflare.objects.get(`v1/missions/${LINK}/mission.json`) ?? "{}",
    ) as { reviewed?: boolean };
    expect(missionFile.reviewed).toBe(false);
    const list = JSON.parse(cloudflare.objects.get(LIST_KEY) ?? "{}") as {
      missions: { missionId: string }[];
    };
    expect(list.missions.map(({ missionId }) => missionId)).toContain(LINK);
    const schedule = await deployment.query(
      internal.publisherSchedule.status,
      {},
    );
    expect(schedule.link).toBeNull();
    expect(
      schedule.missions.find(({ missionId }) => missionId === LINK)?.window
        ?.opensAt,
    ).toBe(tZeroMs - 60 * MINUTE);
    expect(await deployment.all("publisherLease")).toEqual([]);

    // Nothing changed: the next pass writes nothing.
    cloudflare.requests = [];
    const second = await deployment.action(internal.publisherSchedule.tick, {});
    expect(second.outcome).toBe("nothing due");
    expect(cloudflare.requests).toEqual([]);

    // Launch Library 2 stores a new answer: the inputs changed, but not
    // the record, and the window is within three hours, so the next pass
    // checks the mission from the timing's inputs alone, finds the timing
    // as it was, and publishes nothing.
    await deployment.insert("launchLibrary2QueryStates", [
      {
        query: "upcoming",
        lastScheduledAt: null,
        lastTriedAt: 1,
        contentTriedAt: 1,
        lastOutcome: null,
        lastGoodAt: 1,
        storedFetchedAt: 1,
        storedVersion: 2,
        storedSha256: "a Launch Library 2 answer",
        pendingStore: null,
        batchInProgress: null,
        storedChangedAt: 1,
        lastStaleAt: null,
        lastAnswerSha256: "a Launch Library 2 answer",
        lastReadTriedAt: 1,
        consecutiveBadTries: 0,
        notBefore: null,
        alertState: { consecutiveFailures: 0, open: [], recentlyClosed: [] },
      },
    ]);
    const cheap = await deployment.action(internal.publisherSchedule.tick, {});
    expect(cheap).toMatchObject({ outcome: "checked", due: [LINK] });
    expect(cheap.pass?.published).toBe(0);
    expect(cloudflare.requests).toEqual([]);

    // The window opens: T-zero moves to 50 minutes away, and the
    // generation job makes the record again. The cron's pass publishes
    // it and hands on to the chain.
    tZeroMs = Date.now() + 50 * MINUTE;
    await countdownRead(tZeroMs);
    await deployment.action(internal.generation.run, {});
    const opened = await deployment.action(internal.publisherSchedule.tick, {});
    expect(opened.outcome).toBe("checked");
    expect(statusInBucket()?.tZeroMs).toBe(tZeroMs);
    await until(async () => {
      const state = await deployment.query(
        internal.publisherSchedule.status,
        {},
      );
      return state.link !== null;
    }, 10_000);

    // Inside the window, every change is written within a tick: the
    // countdown file read every 5 seconds gives a new status file each
    // time, as its sources' times change.
    cloudflare.requests = [];
    const reads: number[] = [];
    for (let i = 0; i < 3; i++) {
      reads.push(await countdownRead(tZeroMs));
      await sleep(5_000);
    }
    await until(() => statusPuts().length >= 3, 10_000);
    expect(statusInBucket()?.sourcesLastAnsweredMs["spacex-countdown"]).toBe(
      reads.at(-1),
    );
    // With nothing new, nothing is written, though the chain still ticks.
    await sleep(3_000);
    const quiet = statusPuts().length;
    await sleep(11_000);
    expect(statusPuts().length).toBe(quiet);
    const ticking = await deployment.query(
      internal.publisherSchedule.status,
      {},
    );
    expect(ticking.link).not.toBeNull();

    // A new T-zero inside the window: written at the next tick, and the
    // mission list, which gives the T-zero, too.
    cloudflare.requests = [];
    tZeroMs += 5 * MINUTE;
    await countdownRead(tZeroMs);
    await until(() => statusInBucket()?.tZeroMs === tZeroMs, 10_000);
    await until(
      () =>
        cloudflare.requests.some(
          ({ kind, key }) => kind === "put" && key === LIST_KEY,
        ),
      10_000,
    );

    // The window closes: T-zero slips three hours. The status file says
    // so, and the chain stops, giving up the lease.
    tZeroMs = Date.now() + 3 * 60 * MINUTE;
    await countdownRead(tZeroMs);
    await until(() => statusInBucket()?.tZeroMs === tZeroMs, 10_000);
    await until(async () => {
      const state = await deployment.query(
        internal.publisherSchedule.status,
        {},
      );
      return state.link === null;
    }, 15_000);
    await deployment.settle();
    expect(await deployment.all("publisherLease")).toEqual([]);
    cloudflare.requests = [];
    await sleep(6_000);
    expect(cloudflare.requests).toEqual([]);
    // No alert: nothing stalled, nothing refused.
    expect(
      (await deployment.all("alerts")).filter(
        ({ source }) => source === "publisher",
      ),
    ).toEqual([]);
  });

  test("within a link, a tick that writes the list with a state the mission's document did not record is followed by ticks that skip the list", async () => {
    // A generated mission in its live window, the chain running.
    let tZeroMs = Date.now() + 50 * MINUTE;
    await storeRows(deployment, {
      missions: [listEntry(LINK)],
      countdown: [countdownEntry(CORRELATION, tZeroMs)],
      launches: [],
      details: { [LINK]: sl1042MissionDetail() },
    });
    await countdownRead(tZeroMs);
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    await deployment.action(internal.generation.run, {});
    await deployment.setEnv({ PUBLISHER_SCHEDULED: "on" });
    expect(
      (await deployment.action(internal.publisherSchedule.tick, {})).outcome,
    ).toBe("checked");
    await until(async () => {
      const state = await deployment.query(
        internal.publisherSchedule.status,
        {},
      );
      return state.link !== null;
    }, 10_000);

    // The link's first ticks, which store the entry the pass left pending.
    await sleep(7_000);
    // The mission's document records another state than the list gives
    // it, as one whose state the next list write changes, and the link
    // reads it afresh after R2 refuses a status file, at the tick that
    // writes it again.
    const row = (await deployment.all("publishedListEntries")).find(
      ({ missionId }) => missionId === LINK,
    );
    await deployment.patch("publishedListEntries", [String(row?._id)], {
      confirmedListState: "Ended",
    });
    cloudflare.fault("accessDenied", (key) => key === STATUS_KEY);
    await countdownRead(tZeroMs);
    await until(
      () =>
        cloudflare.requests.some(
          ({ kind, key, status }) =>
            kind === "put" && key === STATUS_KEY && status === 403,
        ),
      10_000,
    );
    cloudflare.requests = [];

    await until(
      () =>
        cloudflare.requests.some(
          ({ kind, key, status }) =>
            kind === "put" && key === STATUS_KEY && status === 200,
        ),
      10_000,
    );

    // A new T-zero: a tick writes the list, with the mission's state.
    cloudflare.requests = [];
    const beforeWrite = await deployment.logCursor();
    tZeroMs += 5 * MINUTE;
    await countdownRead(tZeroMs);
    await until(
      () =>
        cloudflare.requests.some(
          ({ kind, key, status }) =>
            kind === "put" && key === LIST_KEY && status === 200,
        ),
      10_000,
    );
    const calls = async (cursor: number) =>
      (await deployment.completionsSince(cursor)).filter(
        ({ identifier }) => identifier === "publisherRecords:listEntries",
      ).length;
    expect(await calls(beforeWrite)).toBeGreaterThan(0);

    // The ticks after it skip the list: it gives the mission the entry the
    // link just wrote.
    const afterWrite = await deployment.logCursor();
    await sleep(12_000);
    const ticked = (await deployment.completionsSince(afterWrite)).filter(
      ({ identifier }) => identifier === "publisherRecords:beginMission",
    );
    expect(ticked).toEqual([]);
    expect(await calls(afterWrite)).toBe(0);
    const state = await deployment.query(internal.publisherSchedule.status, {});
    expect(state.link).not.toBeNull();
  });

  test("with about 210 missions listed, the cron's check of an unchanged mission whose entry is pending runs listEntries once, and the next check skips the list", async () => {
    // Invented Ended missions in the list, as the history makes them.
    const invented = Array.from({ length: 205 }, (_, index) => {
      const missionId = `invented-mission-${String(index).padStart(3, "0")}`;
      return {
        missionId,
        name: `Invented Mission ${String(index)}, a Falcon 9 launch of 24 satellites`,
        lifecycleState: "Ended",
        tZeroMs: Date.parse("2025-01-01T00:00:00Z") + index * 86_400_000,
        missionFile: `missions/${missionId}/mission.json`,
      };
    });
    for (let start = 0; start < invented.length; start += 50) {
      await deployment.insert(
        "publishedListEntries",
        invented.slice(start, start + 50),
      );
    }
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    await deployment.setEnv({ PUBLISHER_SCHEDULED: "on" });
    // The cron's pass publishes the hand-written missions, and the list
    // with them and the invented ones.
    expect(
      (await deployment.action(internal.publisherSchedule.tick, {})).outcome,
    ).toBe("checked");
    const listed = (await deployment.all("publishedListEntries")).length;
    expect(listed).toBeGreaterThan(invented.length);
    // nrol97's entry left pending, as the schedule left every mission it
    // published before it finished for the list.
    const pending = async () =>
      (await deployment.all("publishedMissions")).find(
        ({ missionId }) => missionId === "nrol97",
      )?.listPending;
    const doc = (await deployment.all("publishedMissions")).find(
      ({ missionId }) => missionId === "nrol97",
    );
    await deployment.patch("publishedMissions", [String(doc?._id)], {
      listPending: true,
    });

    const check = async () => {
      const cursor = await deployment.logCursor();
      const sent = cloudflare.requests.length;
      await deployment.action(internal.publisherSchedule.checkNow, {
        missionId: "nrol97",
      });
      const by: Record<string, { read: number; written: number }> = {};
      let read = 0;
      let written = 0;
      for (const {
        identifier,
        usageStats,
      } of await deployment.completionsSince(cursor)) {
        const name = identifier ?? "?";
        const now = by[name] ?? { read: 0, written: 0 };
        now.read += usageStats?.databaseIoReadBytes ?? 0;
        now.written += usageStats?.databaseIoWriteBytes ?? 0;
        read += usageStats?.databaseIoReadBytes ?? 0;
        written += usageStats?.databaseIoWriteBytes ?? 0;
        by[name] = now;
      }
      return {
        read,
        written,
        by,
        puts: cloudflare.requests
          .slice(sent)
          .filter(({ kind }) => kind === "put").length,
      };
    };
    const first = await check();
    const next = await check();
    console.log(
      `a scheduled check of nrol97, ${String(listed)} missions listed: ${JSON.stringify({ first, next })}`,
    );
    // Nothing of nrol97 changed: nothing written to R2 either time.
    expect([first.puts, next.puts]).toEqual([0, 0]);
    expect(first.by["publisherRecords:listEntries"]).toBeDefined();
    expect(await pending()).toBe(false);
    expect(next.by["publisherRecords:listEntries"]).toBeUndefined();
    expect(next.read).toBeLessThan(first.read / 2);
  });

  test("a link's first tick of a mission whose entry is pending, with a state the list does not give it, finds the list unchanged, and the ticks after skip it", async () => {
    const tZeroMs = Date.now() + 50 * MINUTE;
    await storeRows(deployment, {
      missions: [listEntry(LINK)],
      countdown: [countdownEntry(CORRELATION, tZeroMs)],
      launches: [],
      details: { [LINK]: sl1042MissionDetail() },
    });
    await countdownRead(tZeroMs);
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    await deployment.action(internal.generation.run, {});
    await deployment.setEnv({ PUBLISHER_SCHEDULED: "on" });
    expect(
      (await deployment.action(internal.publisherSchedule.tick, {})).outcome,
    ).toBe("checked");
    const linkIs = async (running: boolean) => {
      const state = await deployment.query(
        internal.publisherSchedule.status,
        {},
      );
      return (state.link !== null) === running;
    };
    await until(() => linkIs(true), 10_000);
    // The chain stopped, and the mission left as a hand-run
    // clearPossiblyLanded and the schedule before this change could leave
    // it: its entry pending, its document recording another state than the
    // list gives it.
    await deployment.setEnv({ PUBLISHER_SCHEDULED: null });
    await until(() => linkIs(false), 10_000);
    const doc = (await deployment.all("publishedMissions")).find(
      ({ missionId }) => missionId === LINK,
    );
    await deployment.patch("publishedMissions", [String(doc?._id)], {
      listPending: true,
    });
    const row = (await deployment.all("publishedListEntries")).find(
      ({ missionId }) => missionId === LINK,
    );
    expect(row?.lifecycleState).not.toBe("Ended");
    await deployment.patch("publishedListEntries", [String(row?._id)], {
      confirmedListState: "Ended",
    });

    // A new link: its first tick runs listEntries and finds the list
    // unchanged; the ticks after skip it.
    cloudflare.requests = [];
    const cursor = await deployment.logCursor();
    await deployment.setEnv({ PUBLISHER_SCHEDULED: "on" });
    expect(
      (await deployment.action(internal.publisherSchedule.tick, {})).outcome,
    ).toBe("chain started");
    await until(() => linkIs(true), 10_000);
    const calls = async (from: number, name: string) =>
      (await deployment.completionsSince(from)).filter(
        ({ identifier }) => identifier === `publisherRecords:${name}`,
      ).length;
    await until(async () => (await calls(cursor, "listEntries")) > 0, 10_000);
    // The tick after it reads the mission's stored state again, once; the
    // ticks after that read neither.
    await sleep(7_000);
    expect(await calls(cursor, "listEntries")).toBe(1);
    const later = await deployment.logCursor();
    await sleep(10_000);
    const ticked = (await deployment.completionsSince(later)).map(
      ({ identifier }) => identifier,
    );
    expect(ticked).not.toContain("publisherRecords:beginMission");
    expect(ticked).not.toContain("publisherRecords:listEntries");
    expect(ticked).toContain("publisherInputs:tickProbe");
    expect(cloudflare.requests.filter(({ key }) => key === LIST_KEY)).toEqual(
      [],
    );
    const after = (await deployment.all("publishedListEntries")).find(
      ({ missionId }) => missionId === LINK,
    );
    expect(after?.confirmedListState).toBe(row?.lifecycleState);
    expect(
      (await deployment.all("publishedMissions")).find(
        ({ missionId }) => missionId === LINK,
      )?.listPending,
    ).toBe(false);
    expect(await linkIs(true)).toBe(true);
  });

  test("a link reads a mission again at the tick after its matched Launch Library 2 launch changes, and a quiet tick reads no document of it", async () => {
    const LAUNCH = "launch-sl-10-97";
    const tZeroMs = Date.now() + 50 * MINUTE;
    await storeRows(deployment, {
      missions: [listEntry(LINK)],
      countdown: [countdownEntry(CORRELATION, tZeroMs)],
      launches: [launchNaming(LAUNCH, [LINK], tZeroMs)],
      details: { [LINK]: sl1042MissionDetail() },
    });
    const readAt = Date.now();
    await deployment.insert("launchLibrary2QueryStates", [
      launchLibrary2QueryState("upcoming", readAt),
    ]);
    await countdownRead(tZeroMs);
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    await deployment.action(internal.generation.run, {});
    await deployment.setEnv({ PUBLISHER_SCHEDULED: "on" });
    expect(
      (await deployment.action(internal.publisherSchedule.tick, {})).outcome,
    ).toBe("checked");
    expect(statusInBucket()?.sourcesLastAnsweredMs["launch-library-2"]).toBe(
      readAt,
    );
    await until(async () => {
      const state = await deployment.query(
        internal.publisherSchedule.status,
        {},
      );
      return state.link !== null;
    }, 10_000);
    await sleep(7_000);

    // Quiet ticks: the probe reads no document of the launch, and the
    // mission's reads are not read again.
    const quiet = await deployment.logCursor();
    await sleep(15_000);
    const quietCalls = await deployment.completionsSince(quiet);
    const probes = quietCalls.filter(
      ({ identifier }) => identifier === "publisherInputs:tickProbe",
    );
    expect(probes.length).toBeGreaterThanOrEqual(2);
    const probeBytes = probes.map(
      ({ usageStats }) => usageStats?.databaseIoReadBytes ?? 0,
    );
    console.log(
      `a quiet tick's probe, one matched launch: ${JSON.stringify(probeBytes)} bytes read`,
    );
    expect(Math.max(...probeBytes)).toBeLessThan(1_000);
    expect(
      quietCalls.filter(
        ({ identifier }) => identifier === "publisherInputs:missionReads",
      ),
    ).toEqual([]);

    // Launch Library 2 stores a change of the launch: its next read is
    // published within a tick or two, not at the reads' 5-minute refresh.
    const changedAt = Date.now();
    const doc = (await deployment.all("launchLibrary2Launches")).find(
      ({ launchId }) => launchId === LAUNCH,
    );
    await deployment.patch("launchLibrary2Launches", [String(doc?._id)], {
      launch: { ...launchNaming(LAUNCH, [LINK], tZeroMs), lastUpdatedMs: 1 },
      changedByTriedAt: changedAt,
      changedAt,
    });
    const state = (await deployment.all("launchLibrary2QueryStates")).find(
      ({ query }) => query === "upcoming",
    );
    await deployment.patch("launchLibrary2QueryStates", [String(state?._id)], {
      storedFetchedAt: changedAt,
    });
    const changed = await deployment.logCursor();
    await until(
      () =>
        statusInBucket()?.sourcesLastAnsweredMs["launch-library-2"] ===
        changedAt,
      12_000,
    );
    const changedCalls = await deployment.completionsSince(changed);
    const reread = changedCalls.filter(
      ({ identifier }) => identifier === "publisherInputs:missionReads",
    );
    console.log(
      `the tick after a change: ${JSON.stringify(
        changedCalls
          .filter(({ identifier }) =>
            [
              "publisherInputs:tickProbe",
              "publisherInputs:missionReads",
            ].includes(identifier ?? ""),
          )
          .map(({ identifier, usageStats }) => [
            identifier,
            usageStats?.databaseIoReadBytes ?? 0,
          ]),
      )}`,
    );
    expect(reread.length).toBeGreaterThanOrEqual(1);
    // Read again once, not at every tick after.
    await sleep(11_000);
    expect(
      (await deployment.completionsSince(changed)).filter(
        ({ identifier }) => identifier === "publisherInputs:missionReads",
      ),
    ).toHaveLength(reread.length);
  });

  test("switched off, a running chain stops within a tick and gives up the lease", async () => {
    const tZeroMs = Date.now() + 50 * MINUTE;
    await storeRows(deployment, {
      missions: [listEntry(LINK)],
      countdown: [countdownEntry(CORRELATION, tZeroMs)],
      launches: [],
      details: { [LINK]: sl1042MissionDetail() },
    });
    await countdownRead(tZeroMs);
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    await deployment.action(internal.generation.run, {});
    await deployment.setEnv({ PUBLISHER_SCHEDULED: "on" });
    expect(
      (await deployment.action(internal.publisherSchedule.tick, {})).outcome,
    ).toBe("checked");
    await until(async () => {
      const state = await deployment.query(
        internal.publisherSchedule.status,
        {},
      );
      return state.link !== null;
    }, 10_000);

    await deployment.setEnv({ PUBLISHER_SCHEDULED: null });
    await until(async () => {
      const state = await deployment.query(
        internal.publisherSchedule.status,
        {},
      );
      return state.link === null;
    }, 10_000);
    expect(await deployment.all("publisherLease")).toEqual([]);
    cloudflare.requests = [];
    await countdownRead(tZeroMs);
    await sleep(8_000);
    expect(cloudflare.requests).toEqual([]);
  });
});
