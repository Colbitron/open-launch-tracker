// The CelesTrak job's real handlers on the in-memory deployment in
// fake-convex.ts. No network: fetch is a stub that records each request,
// and the answers are the real excerpt of 2026-11-17, CelesTrak's real
// "no data" body, or invented ones. The launches are Flight 15's stored
// launch, given other ids, names, T-zeros and designators.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import {
  alertEmailContent,
  digestEmailContent,
  isEmailedAtOnce,
} from "../src/alert-email";
import {
  REAL_NO_DATA_BODY,
  realGpExcerpt2026157,
} from "../src/celestrak/real-gp-excerpt";
import { readGpAnswer } from "../src/celestrak/orbit-data-job";
import { readLaunchLibrary2Launches } from "../src/launch-library-2";
import { flight15Page } from "../src/launch-library-2/test-launches";
import { FakeConvex } from "./fake-convex";

const START = Date.parse("2026-11-17T12:00:00Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
let now = START;
const advance = (ms: number) => {
  now += ms;
  vi.setSystemTime(now);
};

interface Request {
  url: string;
  headers: Headers;
  redirect: RequestInit["redirect"];
}
let requests: Request[] = [];
let answers: {
  status: number;
  body?: string;
  headers?: Record<string, string>;
}[] = [];
let convex: FakeConvex;

const [flight15] = (() => {
  const result = readLaunchLibrary2Launches(flight15Page);
  if (result.outcome !== "read") throw new Error("Flight 15 does not read.");
  return result.value.launches;
})();

/**
 * Stores a Launch Library 2 launch as its job would, `tZeroAgoMs` before
 * now, named `missionName` (and given `missionType`) if given.
 */
async function storeLaunch(
  designator: string | null,
  tZeroAgoMs: number,
  missionName?: string,
  missionType?: string,
) {
  if (!flight15?.mission) throw new Error("No Flight 15 launch.");
  const id = `00000000-0000-4000-8000-${String(Math.round(tZeroAgoMs / MINUTE)).padStart(12, "0")}`;
  const launch = {
    ...flight15,
    id,
    name: `Falcon 9 Block 5 | ${missionName ?? `Invented launch ${designator ?? "none"}`}`,
    scheduledTZeroMs: now - tZeroAgoMs,
    launchDesignator: designator,
    mission:
      missionName === undefined
        ? flight15.mission
        : { ...flight15.mission, name: missionName, type: missionType },
  };
  await convex.db.ctx().db.insert("launchLibrary2Launches", {
    launchId: id,
    launch,
    changedIn: "previous",
    changedByTriedAt: 1,
    firstSeenAt: 1,
    changedAt: 1,
  });
  return launch;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  now = START;
  vi.setSystemTime(now);
  vi.stubEnv("CELESTRAK_FETCHING", "on");
  requests = [];
  answers = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    requests.push({
      url,
      headers: new Headers(init.headers),
      redirect: init.redirect,
    });
    const next = answers.shift();
    if (!next) throw new Error("No answer was set for this request.");
    return Promise.resolve(
      new Response(next.body ?? null, {
        status: next.status,
        headers: next.headers ?? {},
      }),
    );
  });
  convex = new FakeConvex();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Result = { skipped: string[] } & (
  | { fetched: false; reason: string }
  | {
      fetched: true;
      designator: string;
      outcome: string;
      state: string;
      stopped: boolean;
    }
);
const run = () =>
  convex.action(internal.celestrak.fetchOrbitData, {}) as Promise<Result>;
const clearStop = () =>
  convex.mutation(internal.sourceStops.clear, { source: "celestrak" });
const queryOf = (designator: string) =>
  convex.db
    .all("celestrakLaunchQueries")
    .find((query) => query.designator === designator);
const openStops = () =>
  convex.db.all("sourceStops").filter((stop) => stop.clearedAt === null);

describe("the CelesTrak job", () => {
  test("with fetching off, it makes no request and touches no table", async () => {
    vi.stubEnv("CELESTRAK_FETCHING", "");
    await storeLaunch("2026-157", 4 * DAY);
    expect(await run()).toMatchObject({
      fetched: false,
      reason: expect.stringContaining("CELESTRAK_FETCHING") as unknown,
    });
    expect(requests).toHaveLength(0);
    for (const table of [
      "celestrakLaunchQueries",
      "celestrakRequests",
      "celestrakRawAnswers",
      "celestrakElementSets",
    ]) {
      expect(convex.db.all(table)).toHaveLength(0);
    }
  });

  test("one run asks once, for each object's first element set, as CelesTrak asks to be asked, stores the raw answer and the element sets, and the launch is never asked again", async () => {
    await storeLaunch(null, 5 * DAY);
    await storeLaunch("2026-157", 4 * DAY);
    answers.push({
      status: 200,
      body: realGpExcerpt2026157,
      headers: { "Content-Type": "text/plain; charset=UTF-8" },
    });
    expect(await run()).toMatchObject({
      fetched: true,
      designator: "2026-157",
      outcome: "read",
      state: "haveData",
      stopped: false,
    });
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request?.url).toBe(
      "https://celestrak.org/NORAD/elements/gp-first.php?INTDES=2026-157&FORMAT=CSV",
    );
    expect(request?.headers.get("User-Agent")).toBe("OpenLaunchTracker/0.1");
    expect(request?.headers.get("Accept-Encoding")).toBe("gzip");
    expect(request?.headers.get("Accept")).toContain("text/csv");
    expect(request?.redirect).toBe("manual");

    const [raw] = convex.db.all("celestrakRawAnswers");
    expect(raw).toMatchObject({
      designator: "2026-157",
      path: "/NORAD/elements/gp-first.php?INTDES=2026-157&FORMAT=CSV",
      status: 200,
      requestedAt: START,
      bytes: realGpExcerpt2026157.length,
    });
    expect(await convex.db.fileTexts()).toEqual([realGpExcerpt2026157]);
    expect(
      convex.db
        .all("celestrakElementSets")
        .map(
          (row) => (row.elementSet as { catalogNumber: number }).catalogNumber,
        ),
    ).toEqual([69943, 69944]);
    expect(queryOf("2026-157")).toMatchObject({
      state: "haveData",
      tries: 1,
      elementSetCount: 2,
      query: "first",
    });
    expect(convex.db.all("alerts")).toEqual([]);

    // Days later the launch is not asked about again: no request at all.
    advance(3 * DAY);
    expect(await run()).toMatchObject({ fetched: false });
    expect(requests).toHaveLength(1);
  });

  test('a 404, CelesTrak\'s "No GP data found", stops the source with an urgent alert, and after the clear that launch is not asked again', async () => {
    await storeLaunch("2026-228", 4 * DAY);
    await storeLaunch("2026-157", 6 * DAY);
    answers.push({
      status: 404,
      body: REAL_NO_DATA_BODY,
      headers: { "Content-Type": "text/plain; charset=UTF-8" },
    });
    expect(await run()).toMatchObject({
      designator: "2026-228",
      outcome: "notFound",
      state: "noData",
      stopped: true,
    });
    expect(openStops()).toHaveLength(1);
    const [alert] = convex.db.all("alerts");
    expect(alert).toMatchObject({
      source: "celestrak",
      kind: "stoppedOnAnswer",
      severity: 0,
    });
    expect(isEmailedAtOnce("stoppedOnAnswer")).toBe(true);
    const email = alertEmailContent(
      {
        kind: "stoppedOnAnswer",
        source: "celestrak",
        file: null,
        link: null,
        message: String(alert?.message),
        raisedAt: now,
        lastRaisedAt: now,
        occurrences: 1,
      },
      "staging",
    );
    expect(email.text).toContain(
      `pnpm exec convex run sourceStops:clear '{"source": "celestrak"}'`,
    );
    expect(convex.db.all("celestrakRequests")).toMatchObject([
      { error: true, status: 404 },
    ]);

    // Stopped: nothing is asked until the maintainer clears it.
    advance(3 * HOUR);
    expect(await run()).toMatchObject({
      fetched: false,
      reason: expect.stringContaining("stopped") as unknown,
    });
    await clearStop();
    // Then the other launch is asked about, never the one with no data.
    answers.push({ status: 200, body: realGpExcerpt2026157 });
    expect(await run()).toMatchObject({
      designator: "2026-157",
      state: "haveData",
    });
    advance(DAY);
    expect(await run()).toMatchObject({ fetched: false });
    expect(requests.map((r) => r.url.split("INTDES=")[1])).toEqual([
      "2026-228&FORMAT=CSV",
      "2026-157&FORMAT=CSV",
    ]);
  });

  test("a redirect, a 403, a 429 or a 500 stops the source and is never followed; a network failure does not, and is tried again only two hours later", async () => {
    for (const [status, kind] of [
      [301, "stoppedOnAnswer"],
      [403, "blocked"],
      [429, "rateLimited"],
      [500, "stoppedOnAnswer"],
    ] as const) {
      convex = new FakeConvex();
      requests = [];
      await storeLaunch("2026-246", 4 * DAY);
      answers.push({
        status,
        headers:
          status === 301 ? { Location: "https://celestrak.org/elsewhere" } : {},
      });
      expect(await run()).toMatchObject({ stopped: true, state: "asking" });
      expect(convex.db.all("alerts")).toMatchObject([
        { kind, severity: 0, source: "celestrak" },
      ]);
      expect(requests).toHaveLength(1);
      // Cleared at once, the launch still waits out the two hours.
      advance(2 * MINUTE);
      await clearStop();
      expect(await run()).toMatchObject({ fetched: false });
      expect(requests).toHaveLength(1);
    }

    convex = new FakeConvex();
    requests = [];
    await storeLaunch("2026-246", 4 * DAY);
    vi.stubGlobal("fetch", (url: string) => {
      requests.push({ url, headers: new Headers(), redirect: "manual" });
      return Promise.reject(new Error("connection refused"));
    });
    expect(await run()).toMatchObject({
      outcome: "networkFailure",
      state: "asking",
      stopped: false,
    });
    expect(convex.db.all("alerts")).toMatchObject([
      { kind: "failing", severity: 1, link: "2026-246" },
    ]);
    // Its digest says what became of the launch, not "the last good data is kept".
    const [failing] = convex.db.all("alerts");
    const digest = digestEmailContent(
      [
        {
          kind: "failing",
          source: "celestrak",
          file: null,
          link: "2026-246",
          message: String(failing?.message),
          raisedAt: now,
          lastRaisedAt: now,
          occurrences: 1,
        },
      ],
      0,
      "staging",
    ).text;
    expect(digest).toContain("What the CelesTrak job did:");
    expect(digest).toContain("celestrakRecords:askAgain");
    expect(digest).not.toContain("last good data");
    advance(2 * HOUR);
    expect(await run()).toMatchObject({ fetched: false });
    advance(10 * MINUTE);
    expect(await run()).toMatchObject({
      outcome: "networkFailure",
      state: "asking",
    });
    advance(3 * HOUR);
    expect(await run()).toMatchObject({
      outcome: "networkFailure",
      state: "gaveUp",
    });
    advance(DAY);
    expect(await run()).toMatchObject({ fetched: false });
    expect(requests).toHaveLength(3);
    expect(openStops()).toHaveLength(0);
  });

  test("the newest launch due is classified: it is recorded as skipped, with why, never asked, and the next is asked instead", async () => {
    await storeLaunch("2026-246", 4 * DAY, "USSF-627", "Government/Top Secret");
    await storeLaunch("2026-157", 6 * DAY);
    // Asked before the rule, as Flight 15 was: it keeps its state.
    await storeLaunch("2026-240", 5 * DAY, "NROL-97", "Government/Top Secret");
    await convex.db.ctx().db.insert("celestrakLaunchQueries", {
      designator: "2026-240",
      launchId: "earlier",
      launchName: "Falcon 9 Block 5 | NROL-97",
      scheduledTZeroMs: now - 5 * DAY,
      state: "noData",
      tries: 1,
      lastTriedAt: now - DAY,
      lastAnsweredAt: now - DAY,
      lastStatus: 404,
      lastOutcome: { kind: "notFound", status: 404 },
      elementSetCount: 0,
    });
    const due = () =>
      convex.query(internal.celestrakRecords.due, {}) as Promise<{
        next: unknown;
        skipped: { designator: string; reason: string; recorded: boolean }[];
      }>;
    expect(await due()).toMatchObject({
      next: { designator: "2026-157" },
      skipped: [
        {
          designator: "2026-246",
          reason: expect.stringContaining('"USSF-627"') as unknown,
          recorded: false,
        },
      ],
    });

    answers.push({ status: 200, body: realGpExcerpt2026157 });
    const result = await run();
    expect(result).toMatchObject({ designator: "2026-157", state: "haveData" });
    expect(result.skipped).toEqual([
      expect.stringContaining("2026-246 (Falcon 9 Block 5 | USSF-627)"),
    ]);
    expect(queryOf("2026-246")).toMatchObject({
      state: "skipped",
      tries: 0,
      lastTriedAt: null,
      skip: { kind: "classified", at: now },
    });
    expect(queryOf("2026-240")).toMatchObject({ state: "noData", tries: 1 });
    expect((await due()).skipped).toMatchObject([
      { designator: "2026-246", recorded: true },
    ]);

    // Never asked by the job, however many runs.
    advance(DAY);
    expect(await run()).toMatchObject({
      fetched: false,
      reason: expect.stringContaining("1 is skipped") as unknown,
      skipped: [],
    });
    expect(requests.map((r) => r.url.split("INTDES=")[1])).toEqual([
      "2026-157&FORMAT=CSV",
    ]);

    // The maintainer can have a wrong skip asked.
    await convex.mutation(internal.celestrakRecords.askAgain, {
      designator: "2026-246",
    });
    answers.push({ status: 404, body: REAL_NO_DATA_BODY });
    expect(await run()).toMatchObject({
      designator: "2026-246",
      state: "noData",
    });
    expect(queryOf("2026-246")?.skip).toBeUndefined();
  });

  test("a launch whose latest sets are stored, asked again past 30 days after T-zero, is asked once for its first sets, which are kept beside the latest", async () => {
    // As on the development deployment before 2026-11-18: asked with
    // gp.php, so its records and sets name no query and read as latest.
    const launch = await storeLaunch("2026-157", 20 * DAY);
    const latest = readGpAnswer(
      realGpExcerpt2026157,
      realGpExcerpt2026157.length,
      "2026-157",
    ).elementSets;
    const db = convex.db.ctx().db;
    await db.insert("celestrakLaunchQueries", {
      designator: "2026-157",
      launchId: launch.id,
      launchName: launch.name,
      scheduledTZeroMs: launch.scheduledTZeroMs,
      state: "haveData",
      tries: 1,
      lastTriedAt: now,
      lastAnsweredAt: now,
      lastStatus: 200,
      lastOutcome: { kind: "read" },
      elementSetCount: latest.length,
    });
    for (const elementSet of latest) {
      await db.insert("celestrakElementSets", {
        launchDesignator: "2026-157",
        elementSet,
        requestedAt: now,
        answeredAt: now,
      });
    }
    // An older launch asked without an answer, not asked again by the maintainer.
    const old = await storeLaunch("2026-120", 40 * DAY);
    await db.insert("celestrakLaunchQueries", {
      designator: "2026-120",
      launchId: old.id,
      launchName: old.name,
      scheduledTZeroMs: old.scheduledTZeroMs,
      state: "asking",
      tries: 1,
      lastTriedAt: now - 10 * DAY,
      lastAnsweredAt: now - 10 * DAY,
      lastStatus: null,
      lastOutcome: { kind: "networkFailure", reason: "connection refused" },
      elementSetCount: 0,
    });
    advance(11 * DAY);
    expect(await run()).toMatchObject({ fetched: false });

    await convex.mutation(internal.celestrakRecords.askAgain, {
      designator: "2026-157",
    });
    // Invented first sets: 2026-157A's earlier, before its orbit was
    // raised; 2026-157B's the same as its latest, its only one.
    const first = realGpExcerpt2026157.replace(
      "2026-11-16T23:46:25.624704,15.34396063",
      "2026-10-28T10:00:03.000096,16.02718211",
    );
    answers.push({ status: 200, body: first });
    expect(await run()).toMatchObject({
      designator: "2026-157",
      state: "haveData",
    });
    expect(requests.map((r) => r.url)).toEqual([
      "https://celestrak.org/NORAD/elements/gp-first.php?INTDES=2026-157&FORMAT=CSV",
    ]);
    expect(
      convex.db.all("celestrakElementSets").map((row) => ({
        catalogNumber: (row.elementSet as { catalogNumber: number })
          .catalogNumber,
        query: row.query,
      })),
    ).toEqual([
      { catalogNumber: 69943, query: undefined },
      { catalogNumber: 69944, query: "first" },
      { catalogNumber: 69943, query: "first" },
    ]);
    expect(queryOf("2026-157")).toMatchObject({
      state: "haveData",
      query: "first",
      elementSetCount: 3,
    });

    // Asked once: neither launch is asked again on its own.
    advance(DAY);
    expect(await run()).toMatchObject({ fetched: false });
    expect(requests).toHaveLength(1);
  });

  test("a launch's measured orbit is kept from its first element sets only, with its link and pad from SpaceX's list, and the backfill finds nothing to change", async () => {
    // Stored before 2026-11-18, with gp.php: latest, and no query record.
    const stored = await storeLaunch("2026-157", 4 * DAY);
    const db = convex.db.ctx().db;
    const row = convex.db
      .all("launchLibrary2Launches")
      .find(({ launchId }) => launchId === stored.id);
    if (!row) throw new Error("The launch is not stored.");
    await db.patch(row._id, {
      launch: {
        ...stored,
        spaceXInfoUrls: ["https://www.spacex.com/launches/sl-10-42"],
        spaceXUpdateUrls: [],
      },
    });
    await db.insert("spacexMissionList", {
      link: "sl-10-42",
      occurrence: 0,
      correlationId: null,
      entry: {
        link: "sl-10-42",
        title: "Starlink Mission",
        vehicle: "Falcon 9",
        launchSite: "SLC-40, Florida",
        launchDate: null,
        launchTime: null,
        missionStatus: "completed",
        correlationId: null,
        returnSite: "Droneship",
      },
      listed: true,
      lastListedIn: 1,
      firstSeenAt: 1,
      changedAt: 1,
    });
    const latest = readGpAnswer(
      realGpExcerpt2026157,
      realGpExcerpt2026157.length,
      "2026-157",
    ).elementSets;
    for (const elementSet of latest) {
      await db.insert("celestrakElementSets", {
        launchDesignator: "2026-157",
        elementSet,
        requestedAt: now,
        answeredAt: now,
      });
    }
    // Invented first sets: 2026-157A's earlier, at another mean motion and
    // inclination; 2026-157B's the same as its latest, its only one.
    answers.push({
      status: 200,
      body: realGpExcerpt2026157.replace(
        "2026-11-16T23:46:25.624704,15.34396063,.00008288,53.1584",
        "2026-11-15T23:46:25.624704,15.80000000,.00008288,53.2000",
      ),
    });
    expect(await run()).toMatchObject({ state: "haveData" });

    const [kept, ...others] = convex.db.all("celestrakMeasuredOrbits");
    expect(others).toEqual([]);
    expect(kept).toMatchObject({
      designator: "2026-157",
      launchId: stored.id,
      query: "first",
      tZeroMs: stored.scheduledTZeroMs,
      spacexLink: "sl-10-42",
      name: "Starlink Group 10-42",
      padSiteId: "slc-40",
      notUsable: null,
      measured: { launchDesignator: "2026-157", elementSetCount: 2 },
    });
    // The median of the two first sets, not of the latest 2026-157A's 53.1584°.
    const measured = kept?.measured as { inclinationRad: number };
    expect((measured.inclinationRad * 180) / Math.PI).toBeCloseTo(
      (53.2 + 53.1587) / 2,
      9,
    );

    // Read back with its fields in another order, it is still unchanged.
    if (!kept) throw new Error("No measured orbit is kept.");
    const reversed = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reversed)
        : value !== null && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .reverse()
                .map(([key, field]) => [key, reversed(field)]),
            )
          : value;
    convex.db
      .table("celestrakMeasuredOrbits")
      .set(kept._id, reversed(kept) as typeof kept);
    advance(MINUTE);
    const backfill = (await convex.mutation(
      internal.celestrakRecords.backfillMeasuredOrbits,
      {},
    )) as { launches: { designator: string; written: boolean }[] };
    expect(backfill.launches).toMatchObject([
      { designator: "2026-157", written: false },
    ]);
    expect(convex.db.all("celestrakMeasuredOrbits")[0]?.madeAt).toBe(
      kept.madeAt,
    );
  });

  test("runs started over and over make one request a minute at most, and at most six in any hour", async () => {
    for (let n = 0; n < 8; n += 1) {
      await storeLaunch(`2026-${String(200 + n)}`, 4 * DAY + n * HOUR);
    }
    // Each launch's answer is the excerpt under its own designator.
    vi.stubGlobal("fetch", (url: string) => {
      requests.push({ url, headers: new Headers(), redirect: "manual" });
      const designator = /INTDES=(\d{4}-\d{3})/.exec(url)?.[1] ?? "";
      return Promise.resolve(
        new Response(realGpExcerpt2026157.replaceAll("2026-157", designator), {
          status: 200,
        }),
      );
    });
    // A run every 20 seconds for two hours.
    for (let n = 0; n < 360; n += 1) {
      await run();
      advance(20 * SECOND);
    }
    const times = convex.db
      .all("celestrakRequests")
      .map((row) => row.requestedAt as number)
      .sort((a, b) => a - b);
    expect(requests).toHaveLength(8);
    expect(times.filter((time) => time < START + HOUR)).toHaveLength(6);
    for (const [index, time] of times.entries()) {
      if (index > 0) {
        expect(time - (times[index - 1] ?? 0)).toBeGreaterThanOrEqual(MINUTE);
      }
      expect(
        times.filter((other) => other > time - HOUR && other <= time).length,
      ).toBeLessThanOrEqual(6);
    }
    expect(
      convex.db.all("celestrakLaunchQueries").map((query) => query.state),
    ).toEqual(Array<string>(8).fill("haveData"));
  });
});
