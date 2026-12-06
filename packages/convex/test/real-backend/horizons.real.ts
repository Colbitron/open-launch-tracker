// The Horizons job on Convex's local backend:
// horizons:refreshTrackedPositions through the real functions, against a
// stand-in for Horizons on the loopback address, with Roman kept Active by
// the table of mission settings, seeded from data/settings.json. The
// answers are the excerpts of the tables Horizons gave on 2026-11-18
// (test/horizons-recorded-answers.ts), sent compressed, a made-up new
// solution of them, and a 503. It waits the job's 10 s between requests on
// the real clock, about 30 s in all. Run with `pnpm test:real-backend`.
import { gzipSync } from "node:zlib";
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
import { internal } from "../../convex/_generated/api";
import {
  changedSolution,
  recordedProbe,
  recordedTable,
} from "../horizons-recorded-answers";
import { Deployment } from "./deployment";
import { StandIn, type Script } from "./stand-ins";

const { url, adminKey } = inject("backend");
const deployment = new Deployment(url, adminKey);
const horizons = new StandIn();
const API = "/api/horizons.api?";

const text =
  (body: string): Script =>
  () => ({
    status: 200,
    body: gzipSync(body),
    headers: {
      "Content-Type": "text/plain",
      "Content-Encoding": "gzip",
    },
  });
const run = () =>
  deployment.action(internal.horizons.refreshTrackedPositions, {});

beforeAll(async () => {
  await horizons.listen();
});

afterAll(async () => {
  await deployment.setEnv({
    HORIZONS_FETCHING: null,
    HORIZONS_BASE_URL: null,
  });
  await horizons.close();
});

beforeEach(async () => {
  // The base address first, so no setting below can reach the real host.
  await deployment.setEnv({ HORIZONS_BASE_URL: horizons.origin });
  await deployment.setEnv({ HORIZONS_FETCHING: "on" });
  await deployment.settle();
  await deployment.cancelScheduled();
  await deployment.clearTables();
  await deployment.mutation(internal.missionSettings.seedFromFile, {});
  horizons.reset();
});

afterEach(() => {
  expect(horizons.unexpected.map((request) => request.path)).toEqual([]);
});

describe("the Horizons job", () => {
  test("a new solution is fetched compressed, 10 s apart, and stored; a 503 then stops the source and keeps it", async () => {
    // A run with the header unchanged is left to the in-memory test: here
    // the present is the real clock's, and the data folder's path ends
    // within 30 days of it from 2026-12-18, when the job fetches again.
    horizons.queueByPrefix(
      API,
      text(changedSolution(recordedProbe())),
      text(changedSolution(recordedTable("minute"))),
      text(changedSolution(recordedTable("tenMinute"))),
      text(changedSolution(recordedTable("hourly"))),
    );
    expect(await run()).toMatchObject({
      result: "changed",
      requests: 4,
      stored: true,
    });
    const received = horizons.received;
    expect(received).toHaveLength(4);
    for (const request of received) {
      expect(request.headers["user-agent"]).toBe(
        "OpenLaunchTracker/0.1 (+https://github.com/Colbitron/open-launch-tracker)",
      );
      expect(request.headers["accept-encoding"]).toContain("gzip");
      expect(request.path).not.toContain("EMAIL_ADDR");
    }
    received.slice(1).forEach((request, index) => {
      expect(request.at - (received[index]?.at ?? 0)).toBeGreaterThanOrEqual(
        10_000,
      );
    });
    const [mission] = await deployment.all("horizonsMissions");
    expect(mission).toMatchObject({
      missionId: "roman",
      lease: null,
      lastRun: { result: "changed" },
      stored: {
        revised: "Nov 17, 2026",
        lastMeasurementMs: Date.UTC(2026, 10, 15),
        requestCount: 4,
      },
    });
    expect(await deployment.all("horizonsTrackedStates")).toHaveLength(1);

    horizons.queueByPrefix(API, () => ({ status: 503, body: "busy" }));
    expect(await run()).toMatchObject({ result: "stopped", stopped: true });
    const [after] = await deployment.all("horizonsMissions");
    expect(after?.stored).toEqual(mission?.stored);
    expect(await deployment.all("alerts")).toMatchObject([
      { source: "horizons", kind: "stoppedOnAnswer", severity: 0 },
    ]);
    expect(await run()).toMatchObject({ fetched: false });
    expect(horizons.received).toHaveLength(5);
  }, 120_000);

  test("switched off, it asks nothing and stores nothing", async () => {
    await deployment.setEnv({ HORIZONS_FETCHING: null });
    expect(await run()).toMatchObject({
      fetched: false,
      reason: expect.stringContaining("HORIZONS_FETCHING") as unknown,
    });
    expect(horizons.received).toEqual([]);
    expect(await deployment.all("horizonsMissions")).toEqual([]);
  });
});
