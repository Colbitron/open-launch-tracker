// The scheduled publisher's watch and hand-over on the in-memory stand-in
// for Convex (fake-convex.ts): a cron run while a link runs raises no
// stall; a link found dead raises one, damped; and a link that throws
// hands on no sooner than the floor, with an alert after three such ends
// in a row. No request is made: the R2 client's endpoints are a refused
// loopback port, and the link throws before any publish. The schedule on
// Convex's local backend is test/real-backend/schedule.real.ts.
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { internal } from "../convex/_generated/api";
import {
  HAND_OVER_FLOOR_MS,
  liveWindow,
  SHORT_ENDS_ALERTED,
  STALL_EMAIL_SPACING_MS,
} from "../src/publisher/schedule";
import type {
  MissionSchedule,
  ScheduleState,
} from "../src/publisher/schedule-values";
import { FakeConvex } from "./fake-convex";

const SETTINGS = {
  PUBLISHER_SCHEDULED: "on",
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  R2_BUCKET: "olt-test-published",
  R2_ACCESS_KEY_ID: "test-access-key-id",
  R2_SECRET_ACCESS_KEY: "test-secret-access-key",
  CLOUDFLARE_ZONE_ID: "fedcba9876543210fedcba9876543210",
  CLOUDFLARE_PURGE_TOKEN: "test-purge-token",
  PUBLISHED_FILES_ORIGIN: "https://data.example.org",
  SITE_ORIGINS: "https://site.example.org",
  // A refused port: nothing here may reach any host.
  R2_ENDPOINT: "http://127.0.0.1:9",
  CLOUDFLARE_API_BASE_URL: "http://127.0.0.1:9",
};
const MINUTE = 60_000;

let convex: FakeConvex;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  convex = new FakeConvex();
  for (const [key, value] of Object.entries(SETTINGS)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }
});

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
});

/** A generated mission in its live window, its last success `sinceMs` ago. */
function liveMission(now: number, sinceMs: number): MissionSchedule {
  return {
    missionId: "ussf317",
    kind: "generated",
    window: liveWindow(now + 30 * MINUTE, 3 * 3600),
    nextCheckAt: now + 6 * 60 * MINUTE,
    lastCheckedAt: now - sinceMs,
    lastSuccessAt: now - sinceMs,
    stamp: "a",
    ended: false,
    lastCompose: null,
    stall: null,
    lastTiming: null,
    retired: null,
  };
}

async function schedule(state: Partial<ScheduleState>) {
  await convex.db.ctx().db.insert("publisherSchedule", {
    missions: [],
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
    ...state,
  });
}

const alerts = () =>
  convex.db.all("alerts").map(({ kind, link }) => ({ kind, link }));

describe("the scheduled publisher's watch", () => {
  test("a cron run while a link runs raises no stall, though the link's last success it can see is past the limit", async () => {
    const now = Date.now();
    await schedule({
      missions: [liveMission(now, 61_000)],
      link: {
        runId: "running",
        startedAt: now - 3 * MINUTE,
        heartbeatAt: now - MINUTE,
      },
    });
    const tick = (await convex.action(internal.publisherSchedule.tick, {})) as {
      outcome: string;
    };
    expect(tick.outcome).toBe("a link is running");
    expect(alerts()).toEqual([]);
    expect(convex.db.all("publisherSchedule")[0]?.missions).toEqual([
      liveMission(now, 61_000),
    ]);
  });

  test("a record from outside a running link, as checkNow's or a busy pass's, runs no stall watch", async () => {
    const now = Date.now();
    await schedule({
      missions: [liveMission(now, 61_000)],
      link: {
        runId: "running",
        startedAt: now - 3 * MINUTE,
        heartbeatAt: now - MINUTE,
      },
    });
    await convex.mutation(internal.publisherSchedule.record, {
      at: now,
      missions: [],
      runId: null,
    });
    expect(alerts()).toEqual([]);
    // The link itself, recording, watches its own.
    await convex.mutation(internal.publisherSchedule.record, {
      at: now,
      missions: [],
      runId: "running",
    });
    expect(alerts()).toEqual([{ kind: "stalled", link: "ussf317" }]);
  });

  test("a link found dead in a live window raises an urgent stall, damped, and is cleared", async () => {
    const now = Date.now();
    await schedule({
      missions: [liveMission(now, 9 * MINUTE)],
      link: {
        runId: "dead",
        startedAt: now - 9 * MINUTE,
        heartbeatAt: now - 9 * MINUTE,
      },
    });
    const died = (await convex.mutation(internal.publisherSchedule.linkDied, {
      runId: "dead",
      at: now,
    })) as { chainNeeded: boolean };
    expect(died.chainNeeded).toBe(true);
    expect(alerts()).toEqual([{ kind: "stalled", link: "ussf317" }]);
    const [state] = convex.db.all("publisherSchedule");
    expect(state?.link).toBeNull();
    // Another within the spacing is held.
    await convex.db.ctx().db.patch(String(state?._id), {
      link: { runId: "dead too", startedAt: now, heartbeatAt: now },
    });
    await convex.mutation(internal.publisherSchedule.linkDied, {
      runId: "dead too",
      at: now + STALL_EMAIL_SPACING_MS - 1,
    });
    expect(alerts()).toHaveLength(1);
  });
});

describe("the scheduled publisher's hand-over", () => {
  test("a link that throws hands on no sooner than the floor, and three in a row raise an alert", async () => {
    // The chain is needed, by a late commit guarded.
    await schedule({ guardedUntil: Date.now() + 10 * MINUTE });
    convex.beforeMutation = (name) => {
      if (name === "publisherRecords:beginMission") {
        throw new Error("the store is not answering");
      }
    };
    for (let end = 1; end <= SHORT_ENDS_ALERTED; end++) {
      const before = Date.now();
      await expect(
        convex.action(internal.publisherSchedule.link, {}),
      ).rejects.toThrow("the store is not answering");
      const next = convex.db.scheduled.filter(
        ({ reference }) =>
          getFunctionName(reference as never) === "publisherSchedule:link",
      );
      expect(
        next.map(({ atMs }) => atMs >= before + HAND_OVER_FLOOR_MS),
      ).toEqual([true]);
      convex.db.scheduled = [];
      expect(convex.db.all("publisherSchedule")[0]?.shortEnds).toBe(end);
      expect(convex.db.all("publisherLease")).toEqual([]);
    }
    expect(alerts()).toEqual([
      { kind: "notWritten", link: "(scheduled publisher)" },
    ]);
  });

  test("a link that ends because no window is open is no short end", async () => {
    const later = Date.now() + 24 * 60 * MINUTE;
    await schedule({
      // Nothing due: each hand-written mission checked, its next check later.
      missions: [
        "artemis-i",
        "artemis-ii",
        "nrol97",
        "roman",
        "sl-10-42",
        "starship-flight-15",
        "starship-flight-16",
      ].map((missionId) => ({
        ...liveMission(Date.now(), 0),
        missionId,
        kind: "handWritten" as const,
        window: null,
        nextCheckAt: later,
      })),
      shortEnds: SHORT_ENDS_ALERTED - 1,
    });
    const ran = (await convex.action(internal.publisherSchedule.link, {})) as {
      outcome: string;
      ticks: number;
    };
    expect(ran).toMatchObject({ outcome: "ran", ticks: 1 });
    expect(convex.db.all("publisherSchedule")[0]?.shortEnds).toBe(0);
    expect(alerts()).toEqual([]);
    expect(
      convex.db.scheduled.filter(
        ({ reference }) =>
          getFunctionName(reference as never) === "publisherSchedule:link",
      ),
    ).toEqual([]);
  });
});

describe("the scheduled publisher's one-off checks", () => {
  test("checkNow passes over an Ended mission, and while a link holds the lease tries again when it runs out, a bounded number of times", async () => {
    const now = Date.now();
    const ended = {
      ...liveMission(now, MINUTE),
      missionId: "flown",
      ended: true,
    };
    await schedule({ missions: [liveMission(now, MINUTE), ended] });
    expect(
      await convex.action(internal.publisherSchedule.checkNow, {
        missionId: "flown",
        ifNotEnded: true,
      }),
    ).toMatchObject({ outcome: "ended or not scheduled" });

    const expiresAt = now + 8 * MINUTE;
    await convex.db.ctx().db.insert("publisherLease", {
      runId: "running",
      missionId: "(scheduled publisher)",
      startedAt: now,
      expiresAt,
      holder: "schedule",
    });
    const checkNow = (args: { missionId: string; retry?: number }) =>
      convex.action(internal.publisherSchedule.checkNow, args) as Promise<{
        outcome: string;
      }>;
    const retries = () =>
      convex.db.scheduled.filter(
        ({ reference }) =>
          getFunctionName(
            reference as FunctionReference<"action", "internal">,
          ) === "publisherSchedule:checkNow",
      );
    expect((await checkNow({ missionId: "ussf317" })).outcome).toContain(
      "busy",
    );
    expect(retries()).toEqual([
      expect.objectContaining({
        args: { missionId: "ussf317", retry: 1 },
        atMs: expiresAt + 1_000,
      }),
    ]);
    convex.db.scheduled = [];
    await checkNow({ missionId: "ussf317", retry: 10 });
    expect(retries()).toEqual([]);
  });
});
