// The CelesTrak job's rules, each kept by one of CelesTrak's (requests.ts
// quotes its usage policy): the format and the reader,
// the settings and the User-Agent, which launch is asked about and when,
// the deployment's limits, and the stop on an answer that is neither a 200 nor a 404.
import { describe, expect, test } from "vitest";
import { readCelesTrakOrbitData } from "./orbit-data";
import { csvRecords } from "./csv";
import { readCelesTrakFetchSettings } from "./fetch-settings";
import {
  afterAnswer,
  nextLaunchToAsk,
  readGpAnswer,
  requestGate,
  type CandidateLaunch,
  type KnownQuery,
} from "./orbit-data-job";
import { realGpExcerpt2026157 } from "./real-gp-excerpt";
import { gpQueryAddress, MAX_TRIES_PER_LAUNCH } from "./requests";
import { classifyStatus, type TryOutcome } from "../source-state";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-11-17T12:00:00Z");

describe("what the job asks, and how it reads the answer", () => {
  test("asks for one launch's first GP data in CSV at celestrak.org, and reads CelesTrak's real CSV as its JSON would read", () => {
    expect(gpQueryAddress("https://celestrak.org", "2026-157")).toBe(
      "https://celestrak.org/NORAD/elements/gp-first.php?INTDES=2026-157&FORMAT=CSV",
    );
    expect(gpQueryAddress("https://celestrak.org", "2026-157", "latest")).toBe(
      "https://celestrak.org/NORAD/elements/gp.php?INTDES=2026-157&FORMAT=CSV",
    );
    expect(() =>
      gpQueryAddress("https://celestrak.org", "2026-157A"),
    ).toThrow();

    const read = readGpAnswer(
      realGpExcerpt2026157,
      realGpExcerpt2026157.length,
      "2026-157",
    );
    expect(read.outcome).toEqual({ kind: "read" });
    expect(read.elementSets).toHaveLength(2);
    expect(read.elementSets[0]).toMatchObject({
      kind: "official",
      name: "STARLINK-37886",
      internationalDesignator: "2026-157A",
      catalogNumber: 69943,
      meanMotionRevPerDay: 15.34396063,
      eccentricity: 0.00008288,
      bstarPerEarthRadius: 0.00060182937,
    });
    expect(read.elementSets[0]?.epochMs).toBeCloseTo(
      Date.parse("2026-11-16T23:46:25.624Z") + 0.704,
      3,
    );
    // The same records as CelesTrak's JSON would give them read the same.
    const records = csvRecords(realGpExcerpt2026157);
    if (!records.ok) throw new Error(records.reason);
    const asJson = readCelesTrakOrbitData(
      JSON.parse(JSON.stringify(records.records)),
      "orbitData",
    );
    expect(asJson).toMatchObject({ outcome: "read", value: read.elementSets });
  });

  test("an answer that is not CSV, an HTML page, or one with another launch's element sets is reported", () => {
    expect(readGpAnswer(null, 3, "2026-157").outcome).toMatchObject({
      kind: "unusable",
      cause: "notUtf8",
    });
    expect(
      readGpAnswer("<html>Wait</html>", 17, "2026-157").outcome,
    ).toMatchObject({ kind: "unusable", cause: "html" });
    for (const broken of ["", "A,B\r\n1\r\n", 'A,"B\r\n']) {
      expect(
        readGpAnswer(broken, broken.length, "2026-157").outcome,
      ).toMatchObject({ kind: "unusable", cause: "reader" });
    }
    // A header with no rows is no element set: a shape change.
    const header = realGpExcerpt2026157.split("\r\n")[0] ?? "";
    expect(readGpAnswer(header, header.length, "2026-157").outcome.kind).toBe(
      "shapeChanged",
    );
    const other = realGpExcerpt2026157.replace("2026-157B", "2026-158B");
    const partly = readGpAnswer(other, other.length, "2026-157");
    expect(partly.outcome).toMatchObject({
      kind: "partlyRead",
      entriesNotRead: 1,
    });
    expect(
      partly.elementSets.map((set) => set.internationalDesignator),
    ).toEqual(["2026-157A"]);
  });
});

describe("the settings", () => {
  test("off unless switched on, only ever celestrak.org or a loopback stand-in, and the project's own User-Agent", () => {
    expect(readCelesTrakFetchSettings({})).toMatchObject({ enabled: false });
    expect(
      readCelesTrakFetchSettings({ CELESTRAK_FETCHING: "yes" }),
    ).toMatchObject({ enabled: false });
    expect(readCelesTrakFetchSettings({ CELESTRAK_FETCHING: "on" })).toEqual({
      enabled: true,
      baseUrl: "https://celestrak.org",
      userAgent: "OpenLaunchTracker/0.1",
    });
    // Another domain is answered with a 301, CelesTrak says: refused.
    for (const elsewhere of [
      "https://www.celestrak.org",
      "https://celestrak.com",
      "http://celestrak.org",
      "https://celestrak.org/NORAD",
      "https://example.org",
    ]) {
      expect(
        readCelesTrakFetchSettings({
          CELESTRAK_FETCHING: "on",
          CELESTRAK_BASE_URL: elsewhere,
        }),
      ).toMatchObject({ enabled: false });
    }
    expect(
      readCelesTrakFetchSettings({
        CELESTRAK_FETCHING: "on",
        CELESTRAK_BASE_URL: "http://127.0.0.1:8123",
        PROJECT_URL: "https://openlaunchtracker.org",
      }),
    ).toEqual({
      enabled: true,
      baseUrl: "http://127.0.0.1:8123",
      userAgent: "OpenLaunchTracker/0.1 (+https://openlaunchtracker.org)",
    });
  });
});

const LEO = { id: 8, name: "Low Earth Orbit", abbrev: "LEO" };
const launch = (
  designator: string | null,
  tZeroAgoMs: number,
  name = `Launch ${designator ?? "without a designator"}`,
): CandidateLaunch => ({
  launchId: `id-${name}`,
  name,
  scheduledTZeroMs: NOW - tZeroAgoMs,
  launchDesignator: designator,
  mission: { name, orbit: LEO, type: "Communications" },
});
const asked = (
  designator: string,
  state: KnownQuery["state"],
  tries: number,
  lastTriedAgoMs: number,
): [string, KnownQuery] => [
  designator,
  { designator, state, tries, lastTriedAt: NOW - lastTriedAgoMs },
];
const nextOf = (
  launches: CandidateLaunch[],
  known: [string, KnownQuery][] = [],
  nowMs = NOW,
) => {
  const next = nextLaunchToAsk(launches, new Map(known), nowMs);
  return next.due ? next.launch.launchDesignator : null;
};

describe("which launch is asked about, and when", () => {
  test("a launch with a designator, from 72 hours to 30 days after T-zero, the latest first, asked once", () => {
    expect(nextOf([launch(null, 5 * DAY)])).toBeNull();
    expect(nextOf([launch("2026-246", 71 * HOUR)])).toBeNull();
    expect(nextOf([launch("2026-246", 31 * DAY)])).toBeNull();
    expect(
      nextOf([launch("2026-244", 10 * DAY), launch("2026-246", 4 * DAY)]),
    ).toBe("2026-246");
    // Answered, with data or "no data", unreadable or given up: never again.
    for (const state of [
      "haveData",
      "noData",
      "unreadable",
      "gaveUp",
    ] as const) {
      expect(
        nextOf(
          [launch("2026-246", 4 * DAY)],
          [asked("2026-246", state, 1, 10 * DAY)],
        ),
      ).toBeNull();
    }
    // Two stored launches with one designator: neither is asked about.
    expect(
      nextOf([
        launch("2026-246", 4 * DAY, "One"),
        launch("2026-246", 5 * DAY, "Two"),
      ]),
    ).toBeNull();
  });

  test("a launch asked without an answer is not asked again within two hours, nor more than three times", () => {
    const pending = [launch("2026-246", 4 * DAY)];
    expect(
      nextOf(pending, [asked("2026-246", "asking", 1, 2 * HOUR + 9 * MINUTE)]),
    ).toBeNull();
    expect(
      nextOf(pending, [asked("2026-246", "asking", 1, 2 * HOUR + 10 * MINUTE)]),
    ).toBe("2026-246");
    expect(
      nextOf(pending, [asked("2026-246", "asking", MAX_TRIES_PER_LAUNCH, DAY)]),
    ).toBeNull();
  });

  test("a launch the maintainer had asked again is asked past 30 days after T-zero, never sooner than 72 hours; one not asked again is not", () => {
    const askedAgain = (designator: string): [string, KnownQuery] => [
      designator,
      {
        designator,
        state: "asking",
        tries: 0,
        lastTriedAt: NOW - 20 * DAY,
        askedAgainAt: NOW - HOUR,
      },
    ];
    expect(
      nextOf([launch("2026-237", 45 * DAY)], [askedAgain("2026-237")]),
    ).toBe("2026-237");
    expect(
      nextOf(
        [launch("2026-237", 45 * DAY)],
        [asked("2026-237", "asking", 1, 20 * DAY)],
      ),
    ).toBeNull();
    expect(
      nextOf([launch("2026-246", 71 * HOUR)], [askedAgain("2026-246")]),
    ).toBeNull();
  });
});

describe("the deployment's limits", () => {
  const request = (agoMs: number, error = false) => ({
    requestedAt: NOW - agoMs,
    error,
  });
  test("at most 6 requests an hour, a minute apart, and none after 5 errors in two hours", () => {
    expect(requestGate([], NOW)).toEqual({ go: true });
    expect(requestGate([request(59_000)], NOW)).toMatchObject({ go: false });
    expect(requestGate([request(MINUTE)], NOW)).toEqual({ go: true });
    const six = [1, 2, 3, 4, 5, 6].map((n) => request(n * 5 * MINUTE));
    expect(requestGate(six, NOW)).toMatchObject({ go: false });
    expect(requestGate(six.slice(1), NOW)).toEqual({ go: true });
    const fiveErrors = [1, 2, 3, 4, 5].map((n) =>
      request(HOUR + n * 10 * MINUTE, true),
    );
    expect(requestGate(fiveErrors, NOW)).toMatchObject({ go: false });
    expect(requestGate(fiveErrors.slice(1), NOW)).toEqual({ go: true });
  });
});

describe("what follows from an answer", () => {
  const statusOutcome = (status: number): TryOutcome => {
    const classified = classifyStatus(
      status,
      { retryAfter: null, location: null },
      NOW,
    );
    return classified === "success"
      ? { kind: "otherStatus", status }
      : classified;
  };

  test("any answer but a 200 stops the source, urgently, and counts as an error, but a 404 ends only its launch's query", () => {
    for (const status of [204, 301, 302, 400, 403, 410, 429, 500, 503]) {
      const effects = afterAnswer(statusOutcome(status), status, "2026-246", 0);
      expect(effects.stop, `HTTP ${String(status)}`).not.toBeNull();
      expect(effects.error).toBe(true);
      expect(effects.digest).toBeNull();
    }
    expect(afterAnswer(statusOutcome(403), 403, "2026-246", 0).stop?.kind).toBe(
      "blocked",
    );
    expect(afterAnswer(statusOutcome(429), 429, "2026-246", 0).stop?.kind).toBe(
      "rateLimited",
    );
    const noData = afterAnswer(statusOutcome(404), 404, "2026-246", 0);
    expect(noData).toMatchObject({
      state: "noData",
      stop: null,
      digest: { kind: "noData" },
      error: true,
    });
    expect(afterAnswer(statusOutcome(503), 503, "2026-246", 0).state).toBe(
      "asking",
    );
    // An HTML page sent as a 200 stops it too, but is no HTTP error.
    expect(
      afterAnswer(
        { kind: "unusable", cause: "html", reason: "an HTML page" },
        200,
        "2026-246",
        0,
      ),
    ).toMatchObject({ stop: { kind: "stoppedOnAnswer" }, error: false });
  });

  test("a 200 that reads ends the asking; one that does not goes in the digest; no answer at all is tried again, at most three times", () => {
    expect(afterAnswer({ kind: "read" }, 200, "2026-246", 0)).toEqual({
      state: "haveData",
      stop: null,
      digest: null,
      error: false,
    });
    expect(
      afterAnswer(
        { kind: "shapeChanged", differences: [], differencesNotKept: 0 },
        200,
        "2026-246",
        0,
      ),
    ).toMatchObject({
      state: "unreadable",
      stop: null,
      digest: { kind: "shapeChanged" },
    });
    const failure: TryOutcome = { kind: "networkFailure", reason: "timed out" };
    expect(afterAnswer(failure, null, "2026-246", 0)).toMatchObject({
      state: "asking",
      stop: null,
      digest: { kind: "failing" },
      error: false,
    });
    expect(
      afterAnswer(failure, null, "2026-246", MAX_TRIES_PER_LAUNCH - 1).state,
    ).toBe("gaveUp");
  });
});
