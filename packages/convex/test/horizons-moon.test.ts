// The Horizons job's Moon, on the in-memory deployment in fake-convex.ts:
// the data folder's file of the Moon over Roman cut short, so that the
// path in use runs past it, its states the made-up ones of the Moon table
// fetch answers, and fetch a stub answered from the excerpt of the table
// of Roman (test/horizons-recorded-answers.ts) and a Moon table with a
// real header and made-up states (test/horizons-recorded-moon.ts). No
// network.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import type { PublishReport } from "../convex/publisher";
import { recordedProbe } from "./horizons-recorded-answers";
import { madeUpMoonState, recordedMoonTable } from "./horizons-recorded-moon";
import { FakeConvex } from "./fake-convex";

/**
 * The data folder's file of the Moon over Roman, ending 2026-12-31, with
 * the made-up states the Moon tables here give.
 */
vi.mock("../../../data/body-positions/roman.json", async (importOriginal) => {
  const real = await importOriginal<{
    default: { ephemeris: { states: [string, ...number[]][] } };
  }>();
  const file = structuredClone(real.default);
  file.ephemeris.states = file.ephemeris.states
    .filter(([utc]) => utc < "2026-12-31")
    .map(([utc]) => [
      utc,
      ...madeUpMoonState(Date.parse(utc)).map((km) => km * 1000),
    ]);
  return { default: file };
});

const HORIZONS = "http://127.0.0.1:9101";
const R2 = "http://127.0.0.1:9001";
const BUCKET = "olt-test-published";
// After the data folder's file of the Moon was fetched (2026-12-06), so
// that the Moon the job stores is the one in use.
const START = Date.parse("2026-12-10T07:23:00Z");

const MOON_START_MS = Date.parse("2026-08-16T11:26:04Z");
const MOON_STOP_MS = Date.parse("2027-03-02T05:26:04Z");
/** Two steps before the last state of the data folder's file, as cut here. */
const SUFFIX_START_MS = Date.parse("2026-12-30T11:26:04Z");

let requests: { url: string; at: number; headers: Headers }[];
let answers: (() => Response | Promise<Response>)[];
let objects: Map<string, string>;
let convex: FakeConvex;
const text = (body: string) => () =>
  new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/plain" },
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(START);
  for (const [name, value] of Object.entries({
    HORIZONS_FETCHING: "on",
    HORIZONS_BASE_URL: HORIZONS,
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

/** One run of the job, the faked clock run on while it waits. */
async function run(): Promise<Record<string, unknown>> {
  const state = { done: false };
  const result = (
    convex.action(internal.horizons.refreshTrackedPositions, {}) as Promise<
      Record<string, unknown>
    >
  ).finally(() => {
    state.done = true;
  });
  void result.catch(() => undefined);
  while (!state.done) await vi.advanceTimersByTimeAsync(500);
  return await result;
}

test("when the Moon's positions in use end less than 14 days after the path, one more request fetches only what they miss, 30 days further, stored once with them, and the publisher publishes them", async () => {
  await convex.mutation(internal.missionSettings.seedFromFile, {});
  // The path in use, the data folder's, ends 2027-01-17: the Moon is
  // wanted to 2027-01-31, and asked to 30 days past that, on six-hour steps
  // from two steps before the file's last state, 2026-12-30 23:26:04.
  answers.push(
    text(recordedProbe()),
    text(recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS)),
  );
  expect(await run()).toMatchObject({
    result: "unchanged",
    requests: 2,
    stored: false,
    moonStored: true,
    stopped: false,
  });
  const moon = new URL(requests[1]?.url ?? "");
  expect(moon.searchParams.get("COMMAND")).toBe("'301'");
  expect(moon.searchParams.get("CENTER")).toBe("'500@399'");
  expect(moon.searchParams.get("START_TIME")).toBe("'2026-12-30 11:26:04'");
  expect(moon.searchParams.get("STOP_TIME")).toBe("'2027-03-02 05:26:04'");
  expect(moon.searchParams.get("STEP_SIZE")).toBe("'6 h'");
  expect(
    (requests[1]?.at ?? 0) - (requests[0]?.at ?? 0),
  ).toBeGreaterThanOrEqual(10_000);
  expect(requests[1]?.headers.get("User-Agent")).toBe(
    "OpenLaunchTracker/0.1 (+https://github.com/Colbitron/open-launch-tracker)",
  );
  expect(convex.db.all("horizonsMoonStates")).toHaveLength(1);

  // The next day the stored Moon runs far enough: the first request only.
  vi.setSystemTime(START + 86_400_000);
  answers.push(text(recordedProbe()));
  expect(await run()).toMatchObject({ requests: 1, moonStored: false });
  expect(convex.db.all("horizonsMoonStates")).toHaveLength(1);

  // The publisher builds Roman with the stored Moon, to 2027-03-02.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START + 2 * 86_400_000);
  const report = (await convex.action(internal.publisher.publishNow, {
    missionId: "roman",
  })) as PublishReport;
  expect(report.outcome).toBe("published");
  const [, trajectory] =
    [...objects.entries()].find(([key]) =>
      key.startsWith("v1/missions/roman/trajectories-"),
    ) ?? [];
  const file = JSON.parse(trajectory ?? "{}") as {
    bodies?: { paths: { points: number[][] }[] };
  };
  // From 14 days before T-zero, as the file's, to the end fetched.
  const points = file.bodies?.paths[0]?.points ?? [];
  const tZeroMs = Date.parse("2026-08-30T11:26:04Z");
  expect(tZeroMs + (points[0]?.[0] ?? 0) * 1000).toBe(MOON_START_MS);
  expect(tZeroMs + (points.at(-1)?.[0] ?? 0) * 1000).toBe(MOON_STOP_MS);
});
const openStops = () =>
  convex.db
    .all("sourceStops")
    .filter((stop) => stop.source === "horizons" && stop.clearedAt === null);
const lastRun = () =>
  (
    convex.db.all("horizonsMissions")[0] as
      { lastRun: { result: string; summary: string } | null } | undefined
  )?.lastRun;

test.each([
  {
    case: "a table of another target",
    answer: text(
      recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS).replace(
        "Moon (301)",
        "Mars (499)",
      ),
    ),
    result: "stopped",
    stops: 1,
    says: "not 301",
  },
  {
    case: "a table that ends too soon",
    answer: text(
      recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS - 30 * 86_400_000),
    ),
    result: "stopped",
    stops: 1,
    says: "every 6 hours",
  },
  {
    case: "a table with states missing from its grid",
    answer: text(
      (() => {
        const lines = recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS).split(
          "\n",
        );
        const first = lines.indexOf("$$SOE") + 1;
        // All but the first and the last states left out.
        const last = lines.indexOf("$$EOE") - 1;
        return [...lines.slice(0, first + 1), ...lines.slice(last)].join("\n");
      })(),
    ),
    result: "stopped",
    stops: 1,
    says: "every 6 hours",
  },
  {
    case: "a table that differs from the one in use where they overlap",
    answer: text(recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS, 5)),
    result: "stopped",
    stops: 1,
    says: "the ephemeris has changed",
  },
  {
    case: "another API version",
    answer: text(
      recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS).replace(
        "API VERSION: 1.2",
        "API VERSION: 1.3",
      ),
    ),
    result: "stopped",
    stops: 1,
    says: "API version 1.3",
  },
  {
    case: "no API version",
    answer: text(
      recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS).replace(
        "API VERSION: 1.2\n",
        "",
      ),
    ),
    result: "stopped",
    stops: 1,
    says: "no API version",
  },
  {
    case: "HTTP 503",
    answer: () => new Response("Service Unavailable", { status: 503 }),
    result: "stopped",
    stops: 1,
    says: "503",
  },
  {
    case: "no answer at all",
    answer: () => Promise.reject(new TypeError("fetch failed")),
    result: "noAnswer",
    stops: 0,
    says: "no complete answer",
  },
  {
    case: "the hourly limit reached",
    answer: undefined,
    result: "unchanged",
    stops: 0,
    says: "not asked for",
  },
])(
  "the Moon's table refused for $case: nothing of the Moon is stored, the run records $result, and $stops stop",
  async ({ answer, result, stops, says }) => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    if (answer === undefined) {
      // Five requests in the last hour already: the first is the sixth,
      // the most allowed, and the Moon's is not made.
      const { db } = convex.db.ctx();
      for (let index = 0; index < 5; index += 1) {
        await db.insert("horizonsRequests", {
          requestedAt: START - 1_800_000 + index * 60_000,
          missionId: "roman",
          request: "probe",
          status: 200,
          error: false,
          answeredAt: START - 1_800_000 + index * 60_000 + 1000,
        });
      }
      answers.push(text(recordedProbe()));
    } else {
      answers.push(text(recordedProbe()), answer);
    }
    expect(await run()).toMatchObject({
      result,
      stored: false,
      moonStored: false,
    });
    expect(requests).toHaveLength(answer === undefined ? 1 : 2);
    expect(convex.db.all("horizonsMoonStates")).toHaveLength(0);
    expect(lastRun()).toMatchObject({ result });
    expect(lastRun()?.summary).toContain(says);
    expect(openStops()).toHaveLength(stops);
  },
);

test("a Moon the job stored before the data folder's file was fetched is not the one in use: the job asks again, and the publisher builds with the file", async () => {
  await convex.mutation(internal.missionSettings.seedFromFile, {});
  // Stored on 2026-11-20, before the file's fetch on 2026-12-06.
  vi.setSystemTime(Date.parse("2026-11-20T07:23:00Z"));
  answers.push(
    text(recordedProbe()),
    text(recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS)),
  );
  expect(await run()).toMatchObject({ moonStored: true });

  // The publisher builds Roman with the file's Moon, to 2026-12-30 23:26:04.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  expect(
    (
      (await convex.action(internal.publisher.publishNow, {
        missionId: "roman",
      })) as PublishReport
    ).outcome,
  ).toBe("published");
  const [, trajectory] =
    [...objects.entries()].find(([key]) =>
      key.startsWith("v1/missions/roman/trajectories-"),
    ) ?? [];
  const file = JSON.parse(trajectory ?? "{}") as {
    bodies?: { paths: { points: number[][] }[] };
  };
  const tZeroMs = Date.parse("2026-08-30T11:26:04Z");
  expect(
    tZeroMs + (file.bodies?.paths[0]?.points.at(-1)?.[0] ?? 0) * 1000,
  ).toBe(Date.parse("2026-12-30T23:26:04Z"));

  // The job, on 2026-12-10, finds the file in use, short, and asks again.
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(START);
  answers.push(
    text(recordedProbe()),
    text(recordedMoonTable(SUFFIX_START_MS, MOON_STOP_MS)),
  );
  expect(await run()).toMatchObject({ requests: 2, moonStored: true });
});
