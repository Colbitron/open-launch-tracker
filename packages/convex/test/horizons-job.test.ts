// The Horizons job's real handlers on the in-memory deployment in
// fake-convex.ts, and the publisher's build of Roman with what it stores.
// No network: fetch is a stub that records each request, answered from
// the excerpts of the tables Horizons gave on 2026-11-18
// (test/horizons-recorded-answers.ts), a made-up new solution of them, a
// 503, or Horizons' own error text; and a bucket that takes every write.
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import type { PublishReport } from "../convex/publisher";
import {
  changedSolution,
  recordedProbe,
  recordedTable,
} from "./horizons-recorded-answers";
import { FakeConvex } from "./fake-convex";

const HORIZONS = "http://127.0.0.1:9101";
const R2 = "http://127.0.0.1:9001";
const BUCKET = "olt-test-published";
const START = Date.parse("2026-11-19T07:23:00Z");

interface Request {
  url: string;
  at: number;
  headers: Headers;
}
let requests: Request[];
let answers: (() => Response | Promise<Response>)[];
let objects: Map<string, string>;
let convex: FakeConvex;

const text =
  (body: string, status = 200) =>
  () =>
    new Response(body, {
      status,
      headers: { "Content-Type": "text/plain" },
    });
/** A new solution's first request and its three tables. */
const newSolution = (revised?: string, lastTracking?: string) => [
  text(changedSolution(recordedProbe(), revised, lastTracking)),
  text(changedSolution(recordedTable("minute"), revised, lastTracking)),
  text(changedSolution(recordedTable("tenMinute"), revised, lastTracking)),
  text(changedSolution(recordedTable("hourly"), revised, lastTracking)),
];

beforeEach(() => {
  // The job waits 10 s between requests on the clock, so the clock is
  // faked whole and run on by `run` while the job waits.
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(START);
  vi.stubEnv("HORIZONS_FETCHING", "on");
  vi.stubEnv("HORIZONS_BASE_URL", HORIZONS);
  requests = [];
  answers = [];
  objects = new Map();
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.startsWith(HORIZONS)) {
      requests.push({
        url,
        at: Date.now(),
        headers: new Headers(init.headers),
      });
      const next = answers.shift();
      if (!next) throw new Error("No answer was set for this request.");
      return Promise.resolve(next());
    }
    // The bucket and the purge API take everything.
    if (url.startsWith(`${R2}/${BUCKET}/`)) {
      objects.set(
        url.slice(`${R2}/${BUCKET}/`.length),
        new TextDecoder().decode(init.body as Uint8Array),
      );
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    return Promise.resolve(
      new Response(JSON.stringify({ success: true, errors: [] })),
    );
  });
  convex = new FakeConvex();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Result =
  | { fetched: false; reason: string }
  | {
      fetched: true;
      result: string;
      requests: number;
      stopped: boolean;
      stored: boolean;
      summary: string;
    };

/** One run of the job, the faked clock run on while it waits. */
async function run(): Promise<Result> {
  const state = { done: false };
  const result = (
    convex.action(
      internal.horizons.refreshTrackedPositions,
      {},
    ) as Promise<Result>
  ).finally(() => {
    state.done = true;
  });
  // Handled here too, so a run that throws is not reported as unhandled
  // while the clock runs on.
  void result.catch(() => undefined);
  while (!state.done) await vi.advanceTimersByTimeAsync(500);
  return await result;
}

const seed = () => convex.mutation(internal.missionSettings.seedFromFile, {});
const romanDoc = () =>
  convex.db.all("horizonsMissions").find((doc) => doc.missionId === "roman") as
    | {
        lease: { runId: number } | null;
        lastRun: { result: string; requests: number } | null;
        stored: {
          digest: string;
          lastMeasurementMs: number;
          stateCount: number;
          requestCount: number;
        } | null;
      }
    | undefined;
const openStops = () =>
  convex.db
    .all("sourceStops")
    .filter((stop) => stop.source === "horizons" && stop.clearedAt === null);

describe("the Horizons job", () => {
  test("switched off, it makes no request, touches no table, and says so", async () => {
    vi.stubEnv("HORIZONS_FETCHING", "");
    await seed();
    expect(await run()).toMatchObject({
      fetched: false,
      reason: expect.stringContaining("HORIZONS_FETCHING") as unknown,
    });
    expect(requests).toHaveLength(0);
    for (const table of [
      "horizonsMissions",
      "horizonsRequests",
      "horizonsTrackedStates",
    ]) {
      expect(convex.db.all(table)).toHaveLength(0);
    }
  });

  test("with the header unchanged, it makes one small request, stores nothing, and records the run as unchanged", async () => {
    await seed();
    answers.push(text(recordedProbe()));
    expect(await run()).toMatchObject({
      fetched: true,
      result: "unchanged",
      requests: 1,
      stored: false,
    });
    expect(requests).toHaveLength(1);
    const [probe] = requests;
    const address = new URL(probe?.url ?? "");
    expect(address.pathname).toBe("/api/horizons.api");
    expect(address.searchParams.get("COMMAND")).toBe("'-211'");
    expect(address.searchParams.get("OBJ_DATA")).toBe("'YES'");
    expect(address.searchParams.get("START_TIME")).toBe("'2026-11-19 07:23'");
    expect(address.searchParams.get("STOP_TIME")).toBe("'2026-11-19 07:24'");
    // No identity field, and the project's User-Agent.
    expect([...address.searchParams.keys()]).not.toContain("EMAIL_ADDR");
    expect(probe?.headers.get("User-Agent")).toBe(
      "OpenLaunchTracker/0.1 (+https://github.com/Colbitron/open-launch-tracker)",
    );
    expect(convex.db.all("horizonsTrackedStates")).toHaveLength(0);
    expect(romanDoc()).toMatchObject({
      lastRun: { result: "unchanged" },
      stored: null,
    });
  });

  test("with a new solution, it fetches the three tables 10 s apart, stores the published states with their digest, and the digest moves with the next solution", async () => {
    await seed();
    answers.push(...newSolution());
    expect(await run()).toMatchObject({
      fetched: true,
      result: "changed",
      requests: 4,
      stored: true,
      stopped: false,
    });
    expect(requests).toHaveLength(4);
    requests.slice(1).forEach((request, index) => {
      expect(request.at - (requests[index]?.at ?? 0)).toBeGreaterThanOrEqual(
        10_000,
      );
    });
    expect(
      requests.map((request) =>
        new URL(request.url).searchParams.get("STEP_SIZE"),
      ),
    ).toEqual(["'1 m'", "'1 m'", "'10 m'", "'1 h'"]);
    // The hourly table runs to 60 days past now, to the hour.
    expect(new URL(requests[3]?.url ?? "").searchParams.get("STOP_TIME")).toBe(
      "'2027-01-18 07:00'",
    );
    const first = romanDoc()?.stored;
    expect(first).toMatchObject({
      revised: "Nov 17, 2026",
      lastMeasurementMs: Date.UTC(2026, 10, 15),
      requestCount: 4,
    });
    expect(first?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(convex.db.all("horizonsTrackedStates")).toHaveLength(1);

    // A day later, another new solution.
    vi.setSystemTime(START + 86_400_000);
    answers.push(...newSolution("Nov 18, 2026", "November 17"));
    expect(await run()).toMatchObject({ result: "changed", stored: true });
    const second = romanDoc()?.stored;
    expect(second?.digest).not.toBe(first?.digest);
    expect(second?.lastMeasurementMs).toBe(Date.UTC(2026, 10, 17));
    // Only the latest states are kept.
    expect(convex.db.all("horizonsTrackedStates")).toHaveLength(1);
  });

  test("a 503 or Horizons' error text stops the source with an urgent alert, keeps the last good positions, and nothing is asked until the stop is cleared", async () => {
    await seed();
    answers.push(...newSolution());
    await run();
    const kept = romanDoc()?.stored;
    expect(kept).not.toBeNull();

    vi.setSystemTime(START + 86_400_000);
    answers.push(text("Service Unavailable", 503));
    expect(await run()).toMatchObject({ result: "stopped", stopped: true });
    expect(openStops()).toHaveLength(1);
    expect(romanDoc()?.stored).toEqual(kept);
    const [alert] = convex.db
      .all("alerts")
      .filter((one) => one.source === "horizons");
    expect(alert).toMatchObject({ kind: "stoppedOnAnswer", severity: 0 });
    expect(alert?.message).toContain("503");

    // Stopped: no request.
    const before = requests.length;
    expect(await run()).toMatchObject({ fetched: false });
    expect(requests).toHaveLength(before);

    // Cleared, Horizons answers 200 with its error text instead of a table.
    await convex.mutation(internal.sourceStops.clear, { source: "horizons" });
    answers.push(
      text(
        'API VERSION: 1.2\nAPI SOURCE: NASA/JPL Horizons API\n\nCannot interpret date. Type "?!" or try YYYY-MMM-DD {HH:MN} format.\n',
      ),
    );
    expect(await run()).toMatchObject({ result: "stopped", stopped: true });
    expect(openStops()).toHaveLength(1);
    expect(romanDoc()?.stored).toEqual(kept);
    expect(
      convex.db
        .all("alerts")
        .filter(
          (one) => one.source === "horizons" && one.kind === "stoppedOnAnswer",
        )
        .map((one) => one.message as string)
        .at(-1),
    ).toContain("Cannot interpret date");
  });
  test("a throw after the lease is taken records the run as failed, raises a digest alert, gives the lease back, and stops nothing", async () => {
    await seed();
    answers.push(...newSolution());
    // The gate before the second request fails, as an unexpected fault
    // would, after the first request was made and answered.
    const mutation = convex.mutation.bind(convex);
    let gates = 0;
    const faulty = vi
      .spyOn(convex, "mutation")
      .mockImplementation((reference, args) => {
        if (
          getFunctionName(
            reference as FunctionReference<"mutation", "internal">,
          ) === "horizonsRecords:beforeRequest" &&
          (gates += 1) === 2
        ) {
          return Promise.reject(new Error("an unexpected fault"));
        }
        return mutation(reference, args);
      });
    await expect(run()).rejects.toThrow("an unexpected fault");
    expect(requests).toHaveLength(1);
    expect(romanDoc()).toMatchObject({
      lease: null,
      lastRun: { result: "failed", requests: 1 },
      stored: null,
    });
    expect(openStops()).toHaveLength(0);
    const [alert] = convex.db
      .all("alerts")
      .filter((one) => one.source === "horizons");
    expect(alert).toMatchObject({ kind: "failing" });
    expect(alert?.message).toContain("an unexpected fault");
    // The first request's answer was recorded on its row.
    expect(convex.db.all("horizonsRequests")).toMatchObject([
      { request: "probe", status: 200, error: false },
    ]);

    // With the lease given back, the next run goes ahead at once.
    faulty.mockRestore();
    answers.length = 0;
    answers.push(...newSolution());
    expect(await run()).toMatchObject({ result: "changed", stored: true });
  });

  test("where the failed run cannot be recorded either, the source stops and the run's own fault is thrown on", async () => {
    await seed();
    answers.push(...newSolution());
    const mutation = convex.mutation.bind(convex);
    let gates = 0;
    vi.spyOn(convex, "mutation").mockImplementation((reference, args) => {
      const name = getFunctionName(
        reference as FunctionReference<"mutation", "internal">,
      );
      if (name === "horizonsRecords:beforeRequest" && (gates += 1) === 2) {
        return Promise.reject(new Error("an unexpected fault"));
      }
      if (name === "horizonsRecords:failRun") {
        return Promise.reject(new Error("the record failed too"));
      }
      return mutation(reference, args);
    });
    await expect(run()).rejects.toThrow("an unexpected fault");
    expect(openStops()).toHaveLength(1);
    expect(
      convex.db.all("alerts").filter((one) => one.source === "horizons"),
    ).toMatchObject([{ kind: "stoppedOnAnswer" }]);
  });

  test("a run started just after a slow answer waits 10 s from that answer, not from its request", async () => {
    await seed();
    // The first run's only request is answered 30 s after it was made.
    answers.push(
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => {
            resolve(text(recordedProbe())());
          }, 30_000);
        }),
    );
    expect(await run()).toMatchObject({ result: "unchanged", requests: 1 });
    const answeredAt = (requests[0]?.at ?? 0) + 30_000;
    // A run by hand at once: the gate holds its request until 10 s after
    // that answer, though the request before was made 30 s earlier.
    answers.push(text(recordedProbe()));
    expect(await run()).toMatchObject({ result: "unchanged", requests: 1 });
    expect((requests[1]?.at ?? 0) - answeredAt).toBeGreaterThanOrEqual(10_000);
    expect(convex.db.all("horizonsRequests")).toMatchObject([
      { request: "probe", answeredAt },
      { request: "probe" },
    ]);
  });
});

describe("the publisher, with what the Horizons job stores", () => {
  const trackedRead = vi.fn<(name: string) => void>();
  const publishRoman = async () =>
    (await convex.action(internal.publisher.publishNow, {
      missionId: "roman",
    })) as PublishReport;
  const romanTrajectory = () =>
    [...objects.entries()].find(([key]) =>
      key.startsWith("v1/missions/roman/trajectories-"),
    );

  beforeEach(() => {
    for (const [name, value] of Object.entries({
      R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      R2_BUCKET: BUCKET,
      R2_ACCESS_KEY_ID: "test-access-key-id",
      R2_SECRET_ACCESS_KEY: "test-secret",
      CLOUDFLARE_ZONE_ID: "fedcba9876543210fedcba9876543210",
      CLOUDFLARE_PURGE_TOKEN: "test-token",
      PUBLISHED_FILES_ORIGIN: "https://data.example.org",
      SITE_ORIGINS: "https://site.example.org",
      R2_ENDPOINT: R2,
      CLOUDFLARE_API_BASE_URL: "http://127.0.0.1:9002",
    })) {
      vi.stubEnv(name, value);
    }
    trackedRead.mockClear();
    const query = convex.query.bind(convex);
    vi.spyOn(convex, "query").mockImplementation((reference, args) => {
      trackedRead(
        getFunctionName(reference as FunctionReference<"query", "internal">),
      );
      return query(reference, args);
    });
  });

  test("reads the stored states only once a solution is stored that was fetched after the data folder's, and then publishes them", async () => {
    // The publisher's own waits run on the real clock; only its present is set.
    const publishAt = (ms: number) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(ms);
    };
    publishAt(START - 3_600_000);
    await seed();
    // Nothing stored: the mission's one document is read, and the data
    // folder's file is published.
    expect((await publishRoman()).outcome).toBe("published");
    const fromFile = romanTrajectory();
    const names = () => trackedRead.mock.calls.map(([name]) => name);
    expect(names()).toContain("horizonsRecords:storedSolution");
    expect(names()).not.toContain("horizonsRecords:storedStates");

    // The job stores a new solution: the next build reads its states,
    // and the trajectory file is new.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(START);
    answers.push(...newSolution());
    expect(await run()).toMatchObject({ stored: true });
    publishAt(START + 3_600_000);
    trackedRead.mockClear();
    expect((await publishRoman()).outcome).toBe("published");
    expect(names()).toContain("horizonsRecords:storedStates");
    const fromJob = [...objects.entries()].filter(([key]) =>
      key.startsWith("v1/missions/roman/trajectories-"),
    );
    expect(fromJob.map(([key]) => key)).not.toEqual([fromFile?.[0]]);
  });
});
