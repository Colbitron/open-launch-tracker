import { describe, expect, test } from "vitest";
import {
  effectiveNotBefore,
  alertSeverity,
  capAlert,
  afterStore,
  afterTry,
  afterTryBackoff,
  backoff,
  classifyStatus,
  jobGate,
  mayFetch,
  MAX_NEW_ALERTS_PER_DAY,
  NO_ALERT_STATE,
  parseRetryAfter,
  REOPEN_WINDOW_MS,
  type AlertDay,
  type AlertInstruction,
  type AlertState,
  type FetchSettings,
  type SourceStop,
  type TryOutcome,
} from "./source-state";
import {
  readScheduledFiles,
  readSpaceXFetchSettings,
} from "./spacex/fetch-settings";

const SUBJECT = "SpaceX countdown file";
const MINUTE = 60_000;
const NOW = Date.parse("2026-11-14T12:00:00Z");
const difference = (pattern: string) => ({
  pattern,
  firstPath: pattern,
  occurrences: 1,
  expected: "a string",
  found: "a number",
  message: `SpaceX countdown file, ${pattern}: expected a string, found a number.`,
});
const shapeChanged = (pattern: string): TryOutcome => ({
  kind: "shapeChanged",
  differences: [difference(pattern)],
  differencesNotKept: 0,
});
const serverError: TryOutcome = {
  kind: "serverError",
  status: 502,
  retryAfterSeconds: null,
};
const read: TryOutcome = { kind: "read" };

/**
 * Applies outcomes a minute apart, as the record mutation does, and
 * returns the alerts as "op kind" strings.
 */
function run(
  outcomes: readonly TryOutcome[],
  options: { stopped?: boolean; stepMs?: number } = {},
) {
  let state: AlertState = NO_ALERT_STATE;
  let stopped = options.stopped ?? false;
  const alerts: AlertInstruction[] = [];
  let stops = 0;
  for (const [index, outcome] of outcomes.entries()) {
    const after = afterTry(
      state,
      outcome,
      NOW + index * (options.stepMs ?? MINUTE),
      SUBJECT,
      stopped,
    );
    state = after.state;
    alerts.push(...after.alerts);
    if (after.stop) {
      stops += 1;
      stopped = true;
    }
  }
  return {
    state,
    alerts: alerts.map((alert) => `${alert.op} ${alert.kind}`),
    keys: alerts.map((alert) => alert.key),
    stops,
  };
}

describe("what each answer means", () => {
  test("only a success goes on to a reader; a redirect is an outcome of its own", () => {
    const none = { retryAfter: null, location: null };
    expect(classifyStatus(200, none, NOW)).toBe("success");
    expect(
      classifyStatus(
        302,
        { retryAfter: null, location: "http://127.0.0.1:9/elsewhere" },
        NOW,
      ),
    ).toEqual({
      kind: "redirected",
      status: 302,
      location: "http://127.0.0.1:9/elsewhere",
    });
    expect(classifyStatus(403, none, NOW)).toEqual({
      kind: "blocked",
      status: 403,
    });
    expect(classifyStatus(404, none, NOW)).toEqual({
      kind: "notFound",
      status: 404,
    });
    expect(classifyStatus(400, none, NOW)).toEqual({
      kind: "otherStatus",
      status: 400,
    });
  });

  test("Retry-After keeps only a bounded number of seconds; a Location is bounded", () => {
    expect(parseRetryAfter("120", NOW)).toBe(120);
    expect(parseRetryAfter("Sat, 14 Nov 2026 12:05:00 GMT", NOW)).toBe(300);
    expect(parseRetryAfter("99999999999", NOW)).toBeNull();
    expect(parseRetryAfter("9999999999", NOW)).toBe(30 * 24 * 3600);
    expect(parseRetryAfter("soon, please".repeat(100), NOW)).toBeNull();
    expect(
      classifyStatus(503, { retryAfter: "60", location: null }, NOW),
    ).toEqual({ kind: "serverError", status: 503, retryAfterSeconds: 60 });
    const long = classifyStatus(
      301,
      { retryAfter: null, location: `https://x/${"a".repeat(5000)}\u0000` },
      NOW,
    );
    expect(
      long !== "success" && "location" in long && long.location?.length,
    ).toBe(201);
  });
});

describe("the gate before a request", () => {
  const settings: FetchSettings = {
    enabled: true,
    baseUrl: "http://127.0.0.1:8787",
    userAgent: "OpenLaunchTracker/0.1",
  };
  const stop: SourceStop = { stoppedAt: NOW, reason: "429", clearedAt: null };

  test("a job requests only when fetching is on, the source is not stopped and a final read is still wanted", () => {
    expect(jobGate(settings, null, null, null, NOW)).toMatchObject({
      go: true,
    });
    expect(jobGate(settings, null, { wanted: true }, null, NOW)).toMatchObject({
      go: true,
    });
    expect(jobGate(settings, null, { wanted: false }, null, NOW).go).toBe(
      false,
    );
    expect(jobGate(settings, stop, null, null, NOW).go).toBe(false);
    expect(
      jobGate(settings, { ...stop, clearedAt: NOW + 1 }, null, null, NOW).go,
    ).toBe(true);
    expect(
      jobGate({ enabled: false, reason: "off" }, null, null, null, NOW),
    ).toEqual({
      go: false,
      reason: "off",
    });
    // No request, a final read or any other, before the file's not-before
    // time; one further ahead than any Retry-After honored is ignored.
    expect(jobGate(settings, null, null, NOW + 5 * MINUTE, NOW).go).toBe(false);
    expect(
      jobGate(settings, null, { wanted: true }, NOW + MINUTE, NOW).go,
    ).toBe(false);
    expect(jobGate(settings, null, null, NOW - 1, NOW).go).toBe(true);
    expect(jobGate(settings, null, null, NOW + 3 * 3600_000, NOW).go).toBe(
      true,
    );
    // Item 8: a full-length Retry-After survives a reader whose clock is behind.
    expect(effectiveNotBefore(NOW + 30 * MINUTE + 1, NOW)).toBe(
      NOW + 30 * MINUTE + 1,
    );
  });
});

describe("back-off", () => {
  test("after repeated bad tries the interval doubles to 10 minutes, or 2 inside a live window", () => {
    expect(
      [1, 2, 3, 4, 5, 6, 20].map((n) => backoff(n, false) / MINUTE),
    ).toEqual([0, 0, 2, 4, 8, 10, 10]);
    expect([2, 3, 4, 20].map((n) => backoff(n, true) / MINUTE)).toEqual([
      0, 2, 2, 2,
    ]);
  });

  test("a good answer resets it, an HTML page with status 200 counts as bad, and Retry-After is honored up to 30 minutes", () => {
    const html: TryOutcome = {
      kind: "unusable",
      cause: "html",
      reason: "an HTML page",
    };
    expect(afterTryBackoff(2, html, NOW)).toEqual({
      badTries: 3,
      notBefore: null,
    });
    expect(afterTryBackoff(7, read, NOW)).toEqual({
      badTries: 0,
      notBefore: null,
    });
    expect(
      afterTryBackoff(0, { ...serverError, retryAfterSeconds: 300 }, NOW),
    ).toEqual({ badTries: 1, notBefore: NOW + 5 * MINUTE });
    expect(
      afterTryBackoff(0, { ...serverError, retryAfterSeconds: 86_400 }, NOW)
        .notBefore,
    ).toBe(NOW + 30 * MINUTE);
  });
});

describe("alerts", () => {
  test("a changed shape alerts once, a different change alerts again, and a read says it recovered; details that vary between answers make no new alert", () => {
    expect(
      run([
        read,
        shapeChanged("webcasts"),
        shapeChanged("webcasts"),
        shapeChanged("vehicleTrackerEnabled"),
        read,
        read,
      ]).alerts,
    ).toEqual(["raise shapeChanged", "raise shapeChanged", "raise recovered"]);

    const notJson = (bytes: number): TryOutcome => ({
      kind: "unusable",
      cause: "notJson",
      reason: `the answer is not JSON (${String(bytes)} bytes).`,
    });
    expect(
      run([notJson(512), notJson(513), notJson(900), notJson(4), notJson(77)])
        .alerts,
      "details that vary",
    ).toEqual(["raise unusable"]);
  });

  test("failures alert only on the third in a row, once, and recovery is reported", () => {
    const timeout: TryOutcome = { kind: "networkFailure", reason: "10 s" };
    const redirect: TryOutcome = {
      kind: "redirected",
      status: 302,
      location: null,
    };
    expect(run([serverError, serverError, read]).alerts).toEqual([]);
    expect(
      run([serverError, timeout, redirect, timeout, serverError, read]).alerts,
    ).toEqual(["raise failing", "raise recovered"]);
  });

  test("a failing file and its open shape change are kept apart", () => {
    const result = run([
      shapeChanged("webcasts"),
      serverError,
      serverError,
      serverError,
    ]);
    expect(result.alerts).toEqual(["raise shapeChanged", "raise failing"]);
    expect(result.state.open.map((open) => open.kind)).toEqual([
      "shapeChanged",
      "failing",
    ]);
  });

  test("a condition that returns soon after recovering is counted on its earlier alerts", () => {
    const flapping = Array.from({ length: 10 }, () => [
      shapeChanged("webcasts"),
      read,
    ]).flat();
    const result = run(flapping);
    expect(result.alerts.filter((alert) => alert.startsWith("raise"))).toEqual([
      "raise shapeChanged",
      "raise recovered",
    ]);
    expect(result.alerts).toHaveLength(20);
    // Twenty occurrences on two alerts, not twenty alerts.
    expect(new Set(result.keys).size).toBe(2);
    // After the window it is a new condition again.
    const later = run(
      [shapeChanged("webcasts"), read, shapeChanged("webcasts")],
      { stepMs: REOPEN_WINDOW_MS },
    );
    expect(later.alerts).toEqual([
      "raise shapeChanged",
      "raise recovered",
      "raise shapeChanged",
    ]);
  });

  test("the daily cap holds for every way a row is created: 360 changing shapes a day make 11 rows", () => {
    // Rows as alerts:applyAlerts creates them: a repeat counts on its row,
    // or creates one, and every row created passes the cap.
    const rows = new Map<string, number>();
    let day: AlertDay | null = null;
    const create = (instruction: AlertInstruction, at: number) => {
      if (instruction.op === "repeat" && rows.has(instruction.key)) {
        rows.set(instruction.key, (rows.get(instruction.key) ?? 0) + 1);
        return;
      }
      const cap = capAlert(day, instruction.kind, at);
      day = cap.day;
      if (cap.create === "alert") rows.set(instruction.key, 1);
      if (cap.create === "tooMany") rows.set("tooMany", 1);
    };
    let state: AlertState = NO_ALERT_STATE;
    for (let minute = 0; minute < 360; minute += 1) {
      const at = NOW + minute * MINUTE;
      // Each shape returns within the reopen window of the last time.
      const outcome =
        minute % 2 === 0 ? shapeChanged(`field${String(minute % 7)}`) : read;
      const after = afterTry(state, outcome, at, SUBJECT, false);
      state = after.state;
      for (const instruction of after.alerts) create(instruction, at);
    }
    expect(rows.size).toBe(MAX_NEW_ALERTS_PER_DAY + 1);
    expect(rows.has("tooMany")).toBe(true);
    // A new day starts a new count.
    expect(capAlert(day, "stalled", NOW + 86_400_000).create).toBe("alert");
    // A refusal is always created: each needs the maintainer to clear a stop.
    expect(capAlert(day, "rateLimited", NOW).create).toBe("alert");
    // Item 6: a stall is never hidden behind the cap.
    expect(capAlert(day, "stalled", NOW).create).toBe("alert");
  });

  test("the most urgent alerts come first: blocks, rate limits and stalls", () => {
    expect(alertSeverity("blocked")).toBe(0);
    expect(alertSeverity("rateLimited")).toBe(0);
    expect(alertSeverity("stalled")).toBe(0);
    expect(alertSeverity("shapeChanged")).toBe(1);
    expect(alertSeverity("recovered")).toBe(2);
  });

  test("a failure to store is alerted once and its end is reported", () => {
    const failed = afterStore(
      NO_ALERT_STATE,
      { stored: false, reason: "too large" },
      NOW,
      SUBJECT,
    );
    expect(failed.alerts.map((alert) => alert.kind)).toEqual(["notStored"]);
    const again = afterStore(
      failed.state,
      { stored: false, reason: "too large" },
      NOW + MINUTE,
      SUBJECT,
    );
    expect(again.alerts).toEqual([]);
    // A read does not end it; only a store that succeeds does.
    const readAgain = afterTry(
      again.state,
      read,
      NOW + 2 * MINUTE,
      SUBJECT,
      false,
    );
    expect(readAgain.alerts).toEqual([]);
    expect(
      afterStore(
        readAgain.state,
        { stored: true },
        NOW + 3 * MINUTE,
        SUBJECT,
      ).alerts.map((alert) => alert.kind),
    ).toEqual(["recovered"]);
  });
});

describe("stopping and clearing", () => {
  const enabled: FetchSettings = {
    enabled: true,
    baseUrl: "http://127.0.0.1:8787",
    userAgent: "OpenLaunchTracker/0.1",
  };
  const stop: SourceStop = {
    stoppedAt: 0,
    reason: "SpaceX countdown file: rate-limited (HTTP 429).",
    clearedAt: null,
  };
  const rateLimited: TryOutcome = {
    kind: "rateLimited",
    status: 429,
    retryAfterSeconds: null,
  };

  test("a rate-limit answer or a block stops the source and alerts once", () => {
    const result = run([read, rateLimited, rateLimited]);
    expect(result.stops).toBe(1);
    expect(result.alerts).toEqual(["raise rateLimited"]);
    expect(
      run([{ kind: "blocked", status: 403 }], { stopped: true }),
    ).toMatchObject({
      stops: 0,
      alerts: [],
    });
  });

  test("nothing is fetched while stopped, and fetching resumes once the maintainer clears the stop", () => {
    expect(mayFetch(enabled, null)).toEqual({ may: true });
    expect(mayFetch(enabled, stop).may).toBe(false);
    expect(mayFetch(enabled, { ...stop, clearedAt: 60_000 })).toEqual({
      may: true,
    });
    expect(run([rateLimited, read]).alerts).toEqual([
      "raise rateLimited",
      "raise recovered",
    ]);
  });

  test("fetching is off unless switched on, over https or to a loopback address", () => {
    const on = {
      SPACEX_FETCHING: "on",
      SPACEX_BASE_URL: "http://127.0.0.1:8787/",
    };
    expect(readSpaceXFetchSettings(on)).toEqual({
      enabled: true,
      baseUrl: "http://127.0.0.1:8787",
      userAgent: "OpenLaunchTracker/0.1",
    });
    for (const baseUrl of [
      "https://content.spacex.com",
      "http://localhost:8787",
      "http://[::1]:8787",
      "https://content.spacex.com:443",
    ]) {
      expect(
        readSpaceXFetchSettings({ ...on, SPACEX_BASE_URL: baseUrl }).enabled,
      ).toBe(true);
    }
    for (const env of [
      {},
      { ...on, SPACEX_FETCHING: "true" },
      { ...on, SPACEX_BASE_URL: undefined },
      { ...on, SPACEX_BASE_URL: "http://content.spacex.com" },
      { ...on, SPACEX_BASE_URL: "http://127.0.0.1.example.com" },
      { ...on, SPACEX_BASE_URL: "https://content.spacex.com:0" },
      { ...on, SPACEX_BASE_URL: "https://content.spacex.com:65536" },
      { ...on, SPACEX_BASE_URL: "https://content.spacex.com/api" },
      { ...on, SPACEX_BASE_URL: "https://user@content.spacex.com" },
    ]) {
      const settings = readSpaceXFetchSettings(env);
      expect(settings.enabled).toBe(false);
      expect(mayFetch(settings, null).may).toBe(false);
    }
  });

  test("SPACEX_SCHEDULED_FILES: unset schedules all four, a list only those, and a typo or a blank nothing", () => {
    const unset = readScheduledFiles({});
    expect(unset.ok && unset.files.size).toBe(4);
    const allowed = readScheduledFiles({
      SPACEX_SCHEDULED_FILES: "countdown, missionList",
    });
    expect(allowed.ok && [...allowed.files].sort()).toEqual([
      "countdown",
      "missionList",
    ]);
    for (const value of ["countdown,tracker", " "]) {
      expect(
        readScheduledFiles({ SPACEX_SCHEDULED_FILES: value }),
      ).toMatchObject({ ok: false });
    }
  });

  test("the User-Agent names the project, and its address only when PROJECT_URL holds a well-formed https one", () => {
    const on = {
      SPACEX_FETCHING: "on",
      SPACEX_BASE_URL: "https://content.spacex.com",
    };
    expect(readSpaceXFetchSettings(on)).toMatchObject({
      enabled: true,
      userAgent: "OpenLaunchTracker/0.1",
    });
    expect(
      readSpaceXFetchSettings({ ...on, PROJECT_URL: "https://example.org" }),
    ).toMatchObject({
      enabled: true,
      userAgent: "OpenLaunchTracker/0.1 (+https://example.org)",
    });
    // A malformed address is not sent: nothing is fetched, and the reason says why.
    for (const address of [
      "http://example.org",
      "example.org",
      "https://example.org/a b",
      "https://example.org/(x)",
      "https://example.org/\u00e9",
      "https://example.org:0",
      "https://example.org:00080",
      `https://example.org/${"a".repeat(200)}`,
      "https://example.org\n",
    ]) {
      const settings = readSpaceXFetchSettings({ ...on, PROJECT_URL: address });
      expect(settings).toMatchObject({ enabled: false });
      expect(settings.enabled ? "" : settings.reason).toContain("PROJECT_URL");
    }
  });
});
