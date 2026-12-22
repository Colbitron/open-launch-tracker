// The Launch Library 2 job's real handlers on the in-memory deployment in
// fake-convex.ts. No network: fetch is a stub that records each request,
// and every answer is the Flight 15 excerpt or an invented one.
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import { applyAlerts } from "../convex/alerts";
import { alertEmailContent, digestEmailContent } from "../src/alert-email";
import {
  IN_FLIGHT_MS,
  MAX_REQUESTS_PER_HOUR,
  REQUEST_SPACING_MS,
  SCHEDULED_JOB_LIMIT_MS,
} from "../src/launch-library-2/cadence";
import {
  flight15Page,
  INVENTED_PERSONAL_TEXT,
  INVENTED_SPACEX_PAGE,
  inventedPageWithPersonalFields,
} from "../src/launch-library-2/test-launches";
import { FakeConvex } from "./fake-convex";

const START = Date.parse("2026-11-14T12:00:00Z");
const SECOND = 1000;
const HOUR = 3600 * SECOND;
let now = START;
const advance = (ms: number) => {
  now += ms;
  vi.setSystemTime(now);
};

/** Each request the stub received. */
let requests: { url: string; userAgent: string | null }[] = [];
/** What the stub answers next. */
let answers: {
  status: number;
  body: string;
  headers?: Record<string, string>;
  /** The answer comes only once this settles. */
  held?: Promise<void>;
}[] = [];
const ok = (page: unknown) => ({ status: 200, body: JSON.stringify(page) });
let convex: FakeConvex;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  now = START;
  vi.setSystemTime(now);
  vi.stubEnv("LAUNCH_LIBRARY_2_FETCHING", "on");
  requests = [];
  answers = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    requests.push({
      url,
      userAgent: new Headers(init.headers).get("User-Agent"),
    });
    const next = answers.shift();
    if (!next) throw new Error("No answer was set for this request.");
    const response = new Response(next.status === 200 ? next.body : null, {
      status: next.status,
      headers: next.headers ?? {},
    });
    return next.held
      ? next.held.then(() => response)
      : Promise.resolve(response);
  });
  convex = new FakeConvex();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const fetchQuery = (query: "upcoming" | "previous") => {
  advance(SECOND);
  return convex.action(internal.launchLibrary2.fetchLaunches, {
    query,
  }) as Promise<{
    fetched: boolean;
    outcome?: string;
    reason?: string;
  }>;
};
const plan = () =>
  convex.mutation(internal.launchLibrary2Schedule.plan, {}) as Promise<{
    planned: boolean;
    scheduled?: { query: string }[];
  }>;

describe("the Launch Library 2 job", () => {
  test("with fetching off, neither the planner nor the job makes a request or touches the database", async () => {
    vi.stubEnv("LAUNCH_LIBRARY_2_FETCHING", "");
    expect(await plan()).toMatchObject({ planned: false });
    expect(await fetchQuery("upcoming")).toMatchObject({
      fetched: false,
      reason: expect.stringContaining("LAUNCH_LIBRARY_2_FETCHING") as unknown,
    });
    expect(requests).toHaveLength(0);
    expect(convex.db.scheduled).toHaveLength(0);
    for (const table of [
      "launchLibrary2QueryStates",
      "launchLibrary2Requests",
    ]) {
      expect(convex.db.all(table)).toHaveLength(0);
    }
  });

  test("inside the live window of a launch it has stored, the planner asks each query twice an hour, then hourly from 3 hours after T-zero until a final status, and twice a day otherwise", async () => {
    const tZero = START + 2 * HOUR;
    const at = new Date(tZero).toISOString().replace(".000Z", "Z");
    const page = {
      ...flight15Page,
      results: flight15Page.results.map((launch) => ({
        ...launch,
        net: at,
        window_start: at,
        window_end: at,
      })),
    };
    const planAt = (ms: number) => {
      now = ms;
      vi.setSystemTime(now);
      return plan();
    };
    expect((await plan()).scheduled).toHaveLength(2);
    answers.push(ok(page));
    expect(await fetchQuery("upcoming")).toMatchObject({ fetched: true });

    // Half an hour on, before the live window: nothing is due.
    expect((await planAt(START + HOUR / 2)).scheduled).toEqual([]);
    // From an hour before T-zero, every half hour, at T-zero + 2 minutes
    // and every half hour either side of it: the first at T-0:58.
    const minutes = (n: number) => n * 60 * SECOND;
    expect((await planAt(tZero - HOUR)).scheduled).toEqual([]);
    expect((await planAt(tZero - minutes(58))).scheduled).toHaveLength(2);
    expect((await planAt(tZero - minutes(33))).scheduled).toEqual([]);
    expect((await planAt(tZero - minutes(28))).scheduled).toHaveLength(2);
    expect((await planAt(tZero + minutes(2))).scheduled).toHaveLength(2);
    // After T-zero with no final status ("Payload Deployed" is not one):
    // from 3 hours after it, hourly.
    expect((await planAt(tZero + 3 * HOUR)).scheduled).toHaveLength(2);
    expect((await planAt(tZero + 3.5 * HOUR)).scheduled).toEqual([]);
    // A final status stored, the ship's landing with no result yet: still
    // hourly. Its result stored too: back to twice a day.
    const finalPage = (success: boolean | null) =>
      ok({
        ...page,
        results: page.results.map((launch) => ({
          ...launch,
          status: { ...launch.status, id: 3, name: "Launch Successful" },
          rocket: {
            ...launch.rocket,
            spacecraft_stage: launch.rocket.spacecraft_stage.map((stage) => ({
              ...stage,
              landing: { ...stage.landing, attempt: true, success },
            })),
          },
        })),
      });
    answers.push(finalPage(null));
    expect(await fetchQuery("upcoming")).toMatchObject({ fetched: true });
    expect((await planAt(tZero + 4 * HOUR)).scheduled).toHaveLength(2);
    answers.push(finalPage(true));
    expect(await fetchQuery("upcoming")).toMatchObject({ fetched: true });
    expect((await planAt(tZero + 5 * HOUR)).scheduled).toEqual([]);
    expect((await planAt(tZero + 16 * HOUR)).scheduled).toHaveLength(2);
  });

  test("the hourly count stops the seventh request in any 60 minutes, whoever asks; one exactly an hour old no longer counts", async () => {
    expect(MAX_REQUESTS_PER_HOUR).toBe(6);
    const at = (ms: number) => {
      now = ms;
      vi.setSystemTime(now);
    };
    const fetchAt = (ms: number) => {
      at(ms);
      return convex.action(internal.launchLibrary2.fetchLaunches, {
        query: "upcoming",
      }) as Promise<{ fetched: boolean; reason?: string }>;
    };
    // The planner's two, then the maintainer's by hand: 6 in all.
    expect((await plan()).scheduled?.map(({ query }) => query)).toEqual([
      "upcoming",
      "previous",
    ]);
    const first = START + SECOND;
    for (let i = 0; i < 6; i += 1) {
      answers.push(ok(flight15Page));
      expect(await fetchAt(first + i * SECOND)).toMatchObject({
        fetched: true,
      });
    }
    expect(await fetchAt(first + 6 * SECOND)).toMatchObject({
      fetched: false,
      reason: expect.stringContaining("in the last hour") as unknown,
    });
    expect(requests).toHaveLength(6);
    // A millisecond short of an hour after the first, it still counts:
    // neither the job nor the planner makes a seventh.
    expect(await fetchAt(first + HOUR - 1)).toMatchObject({ fetched: false });
    convex.db.scheduled = [];
    expect((await plan()).scheduled).toEqual([]);
    expect(requests).toHaveLength(6);
    // Exactly an hour old, it no longer counts, so one more may go.
    answers.push(ok(flight15Page));
    expect(await fetchAt(first + HOUR)).toMatchObject({ fetched: true });
    expect(requests).toHaveLength(7);
  });

  test("an answer that names people is read and stored without them, from the main service, with the project's User-Agent", async () => {
    answers.push(ok(inventedPageWithPersonalFields));
    expect(await fetchQuery("upcoming")).toMatchObject({
      fetched: true,
      outcome: "read",
    });
    expect(requests).toEqual([
      {
        url: "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?lsp__name=SpaceX&mode=detailed&limit=10&ordering=net&format=json",
        userAgent: "OpenLaunchTracker/0.1",
      },
    ]);
    const [stored] = convex.db.all("launchLibrary2Launches");
    expect(stored).toMatchObject({
      launchId: "11111111-2222-4333-8444-555555555555",
      changedIn: "upcoming",
      launch: {
        name: "Invented launch",
        spaceXInfoUrls: [INVENTED_SPACEX_PAGE],
        spaceXUpdateUrls: [INVENTED_SPACEX_PAGE],
      },
    });
    // The raw answer is kept, reduced to the fields kept, and it too names
    // nobody.
    const [raw = ""] = await convex.db.fileTexts();
    expect(raw).toContain('"name":"Invented launch"');
    expect(raw).toContain(`"info_url":"${INVENTED_SPACEX_PAGE}"`);
    const everything = [
      raw,
      ...[
        "launchLibrary2Launches",
        "launchLibrary2RawAnswers",
        "launchLibrary2QueryStates",
        "alerts",
      ].map((table) => JSON.stringify(convex.db.all(table))),
    ].join("\n");
    for (const personal of INVENTED_PERSONAL_TEXT) {
      expect(everything).not.toContain(personal);
    }
    for (const field of [
      "created_by",
      "profile_image",
      "comment",
      "launch_crew",
      "astronaut",
      "vid_urls",
      "administrator",
      "credit",
      "image",
    ]) {
      expect(raw).not.toContain(`"${field}"`);
    }
  });

  test("three soft blocks across its queries stop Launch Library 2 alone, as they stop SpaceX, until the maintainer clears the stop", async () => {
    const html = "<!doctype html><html><body>One moment, please</body></html>";
    answers.push({ status: 200, body: html });
    expect(await fetchQuery("upcoming")).toMatchObject({ outcome: "unusable" });
    answers.push({
      status: 302,
      body: "",
      headers: { Location: "/challenge" },
    });
    expect(await fetchQuery("previous")).toMatchObject({
      outcome: "redirected",
    });
    expect(convex.db.all("sourceStops")).toHaveLength(0);
    answers.push({ status: 200, body: html });
    await fetchQuery("upcoming");
    const stops = () =>
      convex.db.all("sourceStops").filter((stop) => stop.clearedAt === null);
    expect(stops().map((stop) => stop.source)).toEqual(["launchLibrary2"]);
    const softBlocked = convex.db
      .all("alerts")
      .filter((alert) => alert.kind === "softBlocked");
    expect(softBlocked).toMatchObject([
      { source: "launchLibrary2", file: "upcoming" },
    ]);

    // While stopped: no request, and the planner schedules nothing.
    const made = requests.length;
    expect(await fetchQuery("previous")).toMatchObject({ fetched: false });
    expect(await plan()).toMatchObject({ planned: false });
    expect(requests).toHaveLength(made);

    // Cleared by the maintainer: it fetches again.
    advance(SECOND);
    await convex.mutation(internal.sourceStops.clear, {
      source: "launchLibrary2",
    });
    answers.push(ok(flight15Page));
    expect(await fetchQuery("previous")).toMatchObject({ fetched: true });
  });

  // A single 429 stopped production's Launch Library 2 twice, and the
  // T-zero it alone gives aged out before the stop was cleared by hand.
  type Query = "upcoming" | "previous";
  interface Try {
    query: Query;
    status: 200 | 429;
    retryAfterSeconds?: number;
    /** How long after the try the planner runs. */
    thenMinutes?: number;
    /** Both tries to record the answer fail, so only the fallback records it. */
    recordFails?: boolean;
    /** Its answer comes, and is recorded, only after every later try. */
    recordedLast?: boolean;
    /**
     * A job the planner scheduled for the query, rather than a run by hand:
     * the latest, or the one before it, which a later schedule superseded.
     */
    scheduled?: "latest" | "superseded";
  }
  const up = (status: 200 | 429, more: Partial<Try> = {}): Try => ({
    query: "upcoming",
    status,
    ...more,
  });
  const prev = (status: 200 | 429, more: Partial<Try> = {}): Try => ({
    query: "previous",
    status,
    ...more,
  });
  /** Runs a job the planner scheduled for `query`, a second on. */
  const runScheduled = (query: Query, which: "latest" | "superseded") => {
    advance(SECOND);
    const indexes = convex.db.scheduled.flatMap((call, index) =>
      (call.args as { query?: string }).query === query ? [index] : [],
    );
    const index = indexes.at(which === "latest" ? -1 : -2) ?? -1;
    const [call] = index < 0 ? [] : convex.db.scheduled.splice(index, 1);
    if (!call) throw new Error(`Nothing is scheduled for ${query}.`);
    return convex.action(call.reference, call.args) as ReturnType<
      typeof fetchQuery
    >;
  };
  test.each<{
    name: string;
    tries: Try[];
    alerts: string[];
    stops?: boolean;
  }>([
    { name: "one 429", tries: [up(429)], alerts: [] },
    {
      name: "two 429s across its queries",
      tries: [up(429), prev(429)],
      alerts: [],
    },
    {
      name: "a third 429 in a row stops it",
      tries: [up(429), prev(429), up(429)],
      alerts: ["rateLimited"],
      stops: true,
    },
    {
      name: "a successful read between 429s",
      tries: [up(429), prev(429), up(200), prev(429)],
      alerts: [],
    },
    {
      name: "one query refused again and again while the other reads",
      tries: [up(429), prev(200), up(429), prev(200), up(429)],
      alerts: ["failing"],
    },
    {
      name: "a Retry-After of an hour",
      tries: [
        up(429, { retryAfterSeconds: 3600, thenMinutes: 40 }),
        up(429, { thenMinutes: 25 }),
      ],
      alerts: [],
    },
    {
      name: "a 429, then a read, only the fallback could record",
      tries: [
        up(429, { recordFails: true }),
        up(200, { recordFails: true, thenMinutes: 10 }),
      ],
      alerts: [],
    },
    {
      name: "a request by hand while an earlier one has no recorded answer",
      tries: [
        up(429),
        up(200, { recordedLast: true, thenMinutes: 0 }),
        up(429),
      ],
      alerts: [],
    },
    {
      name: "a 429 retry queued, then taken for dead and superseded",
      tries: [
        up(429),
        prev(200),
        prev(200),
        up(429, { scheduled: "superseded" }),
        up(429, { scheduled: "latest" }),
      ],
      alerts: [],
    },
    {
      name: "a scheduled read refused while one by hand has no recorded answer",
      tries: [
        prev(200, { recordedLast: true, thenMinutes: 0 }),
        up(200, { scheduled: "latest" }),
      ],
      alerts: [],
    },
  ])(
    "$name: Launch Library 2 stops only at the third 429 in a row; until then the planner asks again at its next run, once the Retry-After has passed",
    async ({ tries, alerts, stops = false }) => {
      // Both queries were scheduled just now, so neither is due on its own.
      await plan();
      /** When the planner last scheduled each query, and when each was last tried. */
      const scheduledAt = new Map<Query, number>([
        ["upcoming", now],
        ["previous", now],
      ]);
      const triedAt: Partial<Record<Query, number>> = {};
      /** A job scheduled and not yet tried holds its query back until it is taken for dead. */
      const jobPending = (query: Query) => {
        const at = scheduledAt.get(query);
        return (
          at !== undefined &&
          (triedAt[query] ?? -Infinity) < at &&
          now - at < SCHEDULED_JOB_LIMIT_MS
        );
      };
      const lastStatus: Partial<Record<Query, number>> = {};
      const notBefore: Partial<Record<Query, number>> = {};
      let release: () => void = () => undefined;
      let recordedLast: Promise<unknown> | null = null;
      let heldSince: number | null = null;
      /** Scheduled, refused, and so due at the next planner run. */
      const refused = new Set<Query>();
      for (const {
        query,
        status,
        retryAfterSeconds = 2,
        thenMinutes = 5,
        recordFails = false,
        recordedLast: late = false,
        scheduled,
      } of tries) {
        // fetchQuery tries a second on.
        const inFlight =
          heldSince !== null && now + SECOND - heldSince < IN_FLIGHT_MS;
        const superseded = scheduled === "superseded";
        const may =
          !inFlight && !superseded && now + SECOND >= (notBefore[query] ?? 0);
        if (late) {
          const held = new Promise<void>((resolve) => {
            release = resolve;
          });
          answers.push({ ...ok(flight15Page), held });
          const made = requests.length;
          recordedLast = fetchQuery(query);
          heldSince = now;
          await vi.waitFor(() => {
            expect(requests).toHaveLength(made + 1);
          });
          advance(thenMinutes * 60 * SECOND);
          continue;
        }
        if (may) {
          answers.push(
            status === 200
              ? ok(flight15Page)
              : {
                  status,
                  body: "",
                  headers: { "Retry-After": String(retryAfterSeconds) },
                },
          );
        }
        convex.beforeMutation = (name) => {
          if (recordFails && name === "launchLibrary2Records:recordAttempt") {
            throw new Error("recording failed");
          }
        };
        const fetched = scheduled
          ? runScheduled(query, scheduled)
          : fetchQuery(query);
        if (scheduled === "latest" && !may) {
          refused.add(query);
          scheduledAt.delete(query);
        }
        if (superseded) {
          await expect(fetched).resolves.toMatchObject({
            fetched: false,
            reason: expect.stringContaining("superseded") as unknown,
          });
        } else if (inFlight) {
          await expect(fetched).resolves.toMatchObject({
            fetched: false,
            reason: expect.stringContaining("no recorded answer") as unknown,
          });
        } else if (!may)
          await expect(fetched).resolves.toMatchObject({ fetched: false });
        else if (recordFails)
          await expect(fetched).rejects.toThrow("recording failed");
        else await expect(fetched).resolves.toMatchObject({ fetched: true });
        convex.beforeMutation = () => undefined;
        if (may) {
          triedAt[query] = now;
          lastStatus[query] = status;
          notBefore[query] =
            status === 429 ? now + retryAfterSeconds * SECOND : 0;
        }
        advance(thenMinutes * 60 * SECOND);
        const planned = await plan();
        if (planned.planned) {
          expect(planned.scheduled?.map((fetch) => fetch.query)).toEqual(
            (["upcoming", "previous"] as const).filter(
              (asked) =>
                !jobPending(asked) &&
                (refused.has(asked) ||
                  (lastStatus[asked] === 429 &&
                    now >= (notBefore[asked] ?? 0))),
            ),
          );
          refused.clear();
          for (const fetch of planned.scheduled ?? []) {
            scheduledAt.set(fetch.query as Query, now);
          }
        }
      }
      release();
      if (recordedLast) {
        await expect(recordedLast).resolves.toMatchObject({ fetched: true });
      }
      const stopped = convex.db
        .all("sourceStops")
        .filter((stop) => stop.clearedAt === null);
      expect(stopped.length).toBe(stops ? 1 : 0);
      expect(await plan()).toMatchObject({ planned: !stops });
      const raised = convex.db.all("alerts");
      expect(raised.map((alert) => alert.kind)).toEqual(alerts);
      if (raised[0]?.kind !== "rateLimited") return;
      const email = alertEmailContent(
        raised[0] as unknown as Parameters<typeof alertEmailContent>[0],
        null,
      );
      expect(email.subject).toBe(
        "[Open Launch Tracker] Launch Library 2 upcoming SpaceX launches: rate-limited by Launch Library 2",
      );
      expect(email.text).toContain(
        `pnpm exec convex run sourceStops:clear '{"source": "launchLibrary2"}'`,
      );
    },
  );
});

describe("alert keys", () => {
  test("SpaceX's keep the form they had before there was a second source, so a repeat finds an alert stored then", async () => {
    // A SpaceX alert as stored before Launch Library 2 had alerts.
    const oldKey = JSON.stringify(["countdown", null, "answer:x"]);
    await convex.db.transaction(() =>
      convex.db.ctx().db.insert("alerts", {
        source: "spacex",
        file: "countdown",
        link: null,
        kind: "shapeChanged",
        severity: 1,
        alertKey: oldKey,
        message: "SpaceX countdown file: changed shape.",
        raisedAt: START,
        lastRaisedAt: START,
        occurrences: 1,
        deliveredAt: START,
        awaitingEmail: false,
        emailId: null,
        emailFailure: null,
      }),
    );
    const repeat = (subject: Parameters<typeof applyAlerts>[1]) =>
      convex.db.transaction(() =>
        applyAlerts(
          convex.db.ctx() as unknown as Parameters<typeof applyAlerts>[0],
          subject,
          [
            {
              op: "repeat",
              key: "answer:x",
              kind: "shapeChanged",
              message: "changed shape again.",
            },
          ],
          START + HOUR,
        ),
      );
    await repeat({ file: "countdown", link: null });
    // Launch Library 2's own keys begin with its name, so the same key
    // there is another alert.
    await repeat({ source: "launchLibrary2", file: "upcoming", link: null });
    expect(
      convex.db.all("alerts").map(({ source, alertKey, occurrences }) => ({
        source,
        alertKey,
        occurrences,
      })),
    ).toEqual([
      { source: "spacex", alertKey: oldKey, occurrences: 2 },
      {
        source: "launchLibrary2",
        alertKey: JSON.stringify([
          "launchLibrary2",
          "upcoming",
          null,
          "answer:x",
        ]),
        occurrences: 1,
      },
    ]);
  });
});

describe("the stall watch, run by hand, on a fake clock", () => {
  const MINUTE = 60 * SECOND;
  const at = (ms: number) => {
    now = ms;
    vi.setSystemTime(now);
  };
  const watch = () =>
    convex.mutation(internal.launchLibrary2Schedule.watch, {}) as Promise<{
      watched: boolean;
      finding?: string;
      alerted?: string | null;
    }>;
  /** A planner run at `ms`, each request it schedules answered with `page`, and the jobs run once both are due. */
  const planAndFetch = async (ms: number, page: unknown = flight15Page) => {
    at(ms);
    const { scheduled = [] } = await plan();
    answers.push(...scheduled.map(() => ok(page)));
    at(ms + REQUEST_SPACING_MS);
    await convex.runDue();
    return scheduled.length;
  };
  /** The watch every 5 minutes after `fromMs` up to `untilMs`, as its cron job runs it; what it alerted, and when. */
  const watchUntil = async (fromMs: number, untilMs: number) => {
    const alerted: { atMs: number; kind: string }[] = [];
    for (let t = fromMs + 5 * MINUTE; t <= untilMs; t += 5 * MINUTE) {
      at(t);
      const result = await watch();
      if (result.alerted) alerted.push({ atMs: t, kind: result.alerted });
    }
    return alerted;
  };
  const watchAlerts = () =>
    convex.db
      .all("alerts")
      .filter(
        (alert) => alert.kind === "stalled" || alert.kind === "recovered",
      );
  type ForEmail = Parameters<typeof alertEmailContent>[0];

  test("between missions, one stalled at the first run past 13 hours with no try, none more while it lasts, and one recovery once a try succeeds; and what their emails say", async () => {
    expect(await planAndFetch(START)).toBe(2);
    // The planner stops: no try after START + 30 s.
    expect(await watchUntil(START, START + 16 * HOUR)).toEqual([
      { atMs: START + 13 * HOUR + 5 * MINUTE, kind: "stalled" },
    ]);
    // The planner runs again, and both queries read.
    expect(await planAndFetch(START + 16 * HOUR + MINUTE)).toBe(2);
    expect(await watchUntil(START + 16 * HOUR, START + 17 * HOUR)).toEqual([
      { atMs: START + 16 * HOUR + 5 * MINUTE, kind: "recovered" },
    ]);

    const [stalled, recovered] = watchAlerts();
    expect(watchAlerts()).toHaveLength(2);
    expect(stalled).toMatchObject({
      source: "launchLibrary2",
      file: null,
      link: null,
      kind: "stalled",
      severity: 0,
    });
    expect(recovered).toMatchObject({
      source: "launchLibrary2",
      file: null,
      kind: "recovered",
      severity: 2,
    });
    // Urgent, so an email of its own at the next delivery run.
    const email = alertEmailContent(stalled as unknown as ForEmail, "staging");
    expect(email.subject).toBe(
      "[Open Launch Tracker staging] Launch Library 2 source: fetching has stalled",
    );
    expect(email.text).toBe(
      [
        "Launch Library 2 upcoming SpaceX launches and Launch Library 2 previous SpaceX launches have not been tried in over 13 hours, while fetching is on and the source is not stopped. The planner may not be running, or the job may fail before it records a try: see the deployment's logs.",
        "",
        "When: 2026-11-15 01:05:00 UTC",
        "About: Launch Library 2 source",
        "",
        "What the jobs did: Launch Library 2 upcoming SpaceX launches and Launch Library 2 previous SpaceX launches are late: they have not been tried within their limits. Fetching is still switched on and the last good data is kept. The stall watch tells you once each has been tried again.",
        "",
        "What to do next:",
        "Read the deployment's logs in the Convex dashboard. To switch fetching off:",
        "  pnpm exec convex env remove LAUNCH_LIBRARY_2_FETCHING",
        "",
        "Alerts not yet delivered are listed by:",
        "  pnpm exec convex run alerts:undelivered '{}'",
        "",
        "--",
        "Sent by the Open Launch Tracker's jobs. Text from Launch Library 2's answers appears only as a short summary, cut short and limited to printable characters.",
      ].join("\n"),
    );
    // Not urgent, so in the hourly digest.
    const digest = digestEmailContent(
      [recovered as unknown as ForEmail],
      0,
      "staging",
    );
    expect(digest.subject).toBe(
      "[Open Launch Tracker staging] 1 alert about Launch Library 2's answers: recovered",
    );
    expect(digest.text).toBe(
      [
        "1 alert that need no action at once, oldest first:",
        "",
        "- Launch Library 2 source: recovered, 2026-11-15 04:05:00 UTC",
        "  Launch Library 2 upcoming SpaceX launches and Launch Library 2 previous SpaceX launches are tried again.",
        "",
        "What the jobs did: none of these stops fetching. The last good data is kept, and fetching continues.",
        "",
        "What to do next, if you want fetching to stop:",
        `  pnpm exec convex run sourceStops:stop '{"source": "launchLibrary2", "reason": "..."}'`,
        "",
        "Alerts not yet delivered are listed by:",
        "  pnpm exec convex run alerts:undelivered '{}'",
        "",
        "--",
        "Sent by the Open Launch Tracker's jobs. Text from Launch Library 2's answers appears only as a short summary, cut short and limited to printable characters.",
      ].join("\n"),
    );
  });

  test("no stall while fetching is off, while a stop is in place, or while a query waits for its Retry-After; and none as fetching comes back on or the stop is cleared", async () => {
    await planAndFetch(START);
    // Fetching off for 20 hours: the watch writes nothing.
    vi.stubEnv("LAUNCH_LIBRARY_2_FETCHING", "");
    expect(await watchUntil(START, START + 20 * HOUR)).toEqual([]);
    expect(await watch()).toMatchObject({ watched: false });
    expect(convex.db.all("launchLibrary2Watchdog")).toEqual([]);
    // Back on: the tries are 20 hours old, but the planner has not run
    // since, so the watch waits for it, and its first run asks both.
    vi.stubEnv("LAUNCH_LIBRARY_2_FETCHING", "on");
    at(START + 20 * HOUR + 4 * MINUTE);
    expect(await watch()).toMatchObject({ finding: "settling" });
    expect(await planAndFetch(START + 20 * HOUR + 5 * MINUTE)).toBe(2);
    expect(
      await watchUntil(START + 20 * HOUR + 5 * MINUTE, START + 21 * HOUR),
    ).toEqual([]);

    // A stop for 20 hours, the planner not asking: nothing is written.
    const before = convex.db.all("launchLibrary2Watchdog");
    await convex.mutation(internal.sourceStops.stop, {
      source: "launchLibrary2",
      reason: "A test.",
    });
    expect(await watchUntil(START + 21 * HOUR, START + 41 * HOUR)).toEqual([]);
    expect(convex.db.all("launchLibrary2Watchdog")).toEqual(before);
    // Cleared: the planner's next run asks both, and nothing is raised.
    await convex.mutation(internal.sourceStops.clear, {
      source: "launchLibrary2",
    });
    expect(await planAndFetch(START + 41 * HOUR + 3 * MINUTE)).toBe(2);
    expect(await watchUntil(START + 41 * HOUR, START + 42 * HOUR)).toEqual([]);

    // previous last tried 14 hours ago, but waiting for a Retry-After that
    // ends in 20 minutes: stalled only once it has ended and the planner
    // has had a run to ask it, at the first watch after 25.5 minutes.
    const state = convex.db
      .all("launchLibrary2QueryStates")
      .find((row) => row.query === "previous");
    await convex.db.transaction(() =>
      convex.db.ctx().db.patch(String(state?._id), {
        lastTriedAt: now - 14 * HOUR,
        notBefore: now + 20 * MINUTE,
      }),
    );
    const waitFrom = now;
    expect(await watchUntil(waitFrom, waitFrom + 15 * MINUTE)).toEqual([]);
    expect(await watchUntil(waitFrom + 15 * MINUTE, waitFrom + HOUR)).toEqual([
      { atMs: waitFrom + 30 * MINUTE, kind: "stalled" },
    ]);
    expect(watchAlerts().map(({ kind }) => kind)).toEqual(["stalled"]);

    // A stop of 5 minutes, cleared: the watch's time goes on, but the
    // planner may not have run since the clear, so the watch waits for it.
    await convex.mutation(internal.sourceStops.stop, {
      source: "launchLibrary2",
      reason: "A test.",
    });
    at(now + 5 * MINUTE);
    await convex.mutation(internal.sourceStops.clear, {
      source: "launchLibrary2",
    });
    at(now + MINUTE);
    expect(await watch()).toMatchObject({ finding: "settling" });
  });

  test("the 45-minute limit applies only inside a live window, counted from its opening", async () => {
    // A launch at START + 5 h: its live window opens at START + 4 h.
    const tZero = START + 5 * HOUR;
    const iso = new Date(tZero).toISOString().replace(".000Z", "Z");
    const page = {
      ...flight15Page,
      results: flight15Page.results.map((launch) => ({
        ...launch,
        net: iso,
        window_start: iso,
        window_end: iso,
      })),
    };
    await planAndFetch(START, page);
    // The planner stops. Hours without a try before the window raise
    // nothing; inside it, the first run past 45 minutes from its opening.
    expect(await watchUntil(START, START + 6 * HOUR)).toEqual([
      { atMs: tZero - HOUR + 50 * MINUTE, kind: "stalled" },
    ]);
    expect(watchAlerts()[0]?.message).toContain(
      "have not been tried in over 45 minutes inside a live window",
    );
    // The watch keeps since when it has seen the window open, and drops it
    // at its first run after the window closes, at T-zero + 3 hours.
    const watchdog = () => convex.db.all("launchLibrary2Watchdog")[0];
    expect(watchdog()?.liveWindowSeenSince).toBe(tZero - HOUR);
    expect(
      await watchUntil(START + 6 * HOUR, tZero + 3 * HOUR - 5 * MINUTE),
    ).toEqual([]);
    expect(watchdog()?.liveWindowSeenSince).toBe(tZero - HOUR);
    at(tZero + 3 * HOUR);
    await watch();
    expect(watchdog()).not.toHaveProperty("liveWindowSeenSince");
    expect(watchdog()?.stall).not.toBeNull();
  });
});

describe("the store tells the scheduled publisher of a matched launch's new status, net, window or landing", () => {
  test("a change of status, net or landing of the launch a scheduled generated mission matched schedules a check of it, and a change of report checks an Ended one too; no other change does", async () => {
    vi.stubEnv("PUBLISHER_SCHEDULED", "on");
    const [first] = flight15Page.results;
    if (first === undefined) throw new Error("no launch in the excerpt");
    const mission = (missionId: string, ended: boolean) => ({
      missionId,
      kind: "generated" as const,
      window: null,
      nextCheckAt: null,
      lastCheckedAt: null,
      lastSuccessAt: null,
      stamp: null,
      ended,
      lastCompose: null,
      stall: null,
      lastTiming: {
        launchId: first.id,
        runId: "run-1",
        recordSha256: null,
        digest: "[]",
      },
      retired: null,
    });
    await convex.db.ctx().db.insert("publisherSchedule", {
      missions: [mission("flight15", false), mission("flown", true)],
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
    const checks = () =>
      convex.db.scheduled
        .filter(
          ({ reference }) =>
            getFunctionName(
              reference as FunctionReference<"action", "internal">,
            ) === "publisherSchedule:checkNow",
        )
        .map(({ args }) => args);

    answers.push(ok(flight15Page));
    expect(await fetchQuery("upcoming")).toMatchObject({ fetched: true });
    // Another field changed, not the status: no check.
    answers.push(
      ok({
        ...flight15Page,
        results: [{ ...first, name: `${first.name} (renamed)` }],
      }),
    );
    expect(await fetchQuery("upcoming")).toMatchObject({ fetched: true });
    expect(checks()).toEqual([]);
    // The status changed: a check of each mission matched to it, the Ended
    // one too, since the report can change what is drawn after the end.
    answers.push(
      ok({
        ...flight15Page,
        results: [
          {
            ...first,
            name: `${first.name} (renamed)`,
            status: { ...first.status, id: 3, name: "Launch Successful" },
          },
        ],
      }),
    );
    expect(await fetchQuery("upcoming")).toMatchObject({ fetched: true });
    expect(checks()).toEqual([
      { missionId: "flight15", reported: true },
      { missionId: "flown", reported: true },
    ]);
    // Only net changed, a minute later, as a correction after the status:
    // one more check, of the mission not Ended. The liftoff rule reads net
    // and the window too.
    const moved = new Date(Date.parse(first.net) + 60_000)
      .toISOString()
      .replace(".000Z", "Z");
    answers.push(
      ok({
        ...flight15Page,
        results: [
          {
            ...first,
            name: `${first.name} (renamed)`,
            status: { ...first.status, id: 3, name: "Launch Successful" },
            net: moved,
          },
        ],
      }),
    );
    expect(await fetchQuery("upcoming")).toMatchObject({ fetched: true });
    expect(checks()).toEqual([
      { missionId: "flight15", reported: true },
      { missionId: "flown", reported: true },
      { missionId: "flight15" },
    ]);
    // Only the ship's landing changed, to not successful, after the
    // mission Ended: each matched mission is checked, the Ended one too.
    answers.push(
      ok({
        ...flight15Page,
        results: [
          {
            ...first,
            name: `${first.name} (renamed)`,
            status: { ...first.status, id: 3, name: "Launch Successful" },
            net: moved,
            rocket: {
              ...first.rocket,
              spacecraft_stage: first.rocket.spacecraft_stage.map((stage) => ({
                ...stage,
                landing: { ...stage.landing, attempt: true, success: false },
              })),
            },
          },
        ],
      }),
    );
    expect(await fetchQuery("upcoming")).toMatchObject({ fetched: true });
    expect(checks().slice(3)).toEqual([
      { missionId: "flight15", reported: true },
      { missionId: "flown", reported: true },
    ]);
  });
});
