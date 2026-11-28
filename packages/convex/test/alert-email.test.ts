// Email delivery of alerts, through the real handlers on the in-memory
// deployment in fake-convex.ts, against a stand-in for Resend's API on
// 127.0.0.1. No request leaves this machine.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { internal } from "../convex/_generated/api";
import { emailDeliveryLine } from "../convex/alertEmail";
import {
  alertEmailContent,
  digestEmailContent,
  heldNoticeContent,
  isEmailedAtOnce,
  MAX_ALERT_EMAILS_PER_DAY,
  readAlertEmailSettings,
} from "../src/alert-email";
import { FakeConvex } from "./fake-convex";

const KEY = "re_TEST_not_a_real_key_0123456789";
const TO = "maintainer@example.com";
const FROM = "Open Launch Tracker <alerts@example.com>";
const START = Date.parse("2026-11-14T12:00:00Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;

interface Received {
  path: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body: { from: string; to: string[]; subject: string; text: string };
}
let received: Received[] = [];
/** What the stand-in answers next; a 200 with an id when empty. */
let answers: {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}[] = [];
let resend: Server;
let port = 0;

beforeAll(async () => {
  resend = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk: Buffer) => (data += chunk.toString("utf8")));
    request.on("end", () => {
      received.push({
        path: request.url ?? "",
        method: request.method ?? "",
        headers: request.headers,
        body: JSON.parse(data) as Received["body"],
      });
      const next = answers.shift() ?? {
        status: 200,
        body: { id: `email-${String(received.length)}` },
      };
      response.writeHead(next.status, {
        "Content-Type": "application/json",
        ...next.headers,
      });
      response.end(JSON.stringify(next.body));
    });
  });
  await new Promise<void>((resolve) =>
    resend.listen(0, "127.0.0.1", () => {
      port = (resend.address() as AddressInfo).port;
      resolve();
    }),
  );
});
afterAll(
  () =>
    new Promise<void>((resolve) => {
      resend.close(() => {
        resolve();
      });
    }),
);

let now = START;
const advance = (ms: number) => {
  now += ms;
  vi.setSystemTime(now);
};
let convex: FakeConvex;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  now = START;
  vi.setSystemTime(now);
  vi.stubEnv("RESEND_API_KEY", KEY);
  vi.stubEnv("ALERT_EMAIL_TO", TO);
  vi.stubEnv("ALERT_EMAIL_FROM", FROM);
  vi.stubEnv("RESEND_BASE_URL", `http://127.0.0.1:${String(port)}`);
  // As locally and in tests: no environment named, so subjects are as before.
  vi.stubEnv("ALERT_EMAIL_ENVIRONMENT", undefined);
  vi.stubEnv("CONVEX_CLOUD_URL", undefined);
  received = [];
  answers = [];
  convex = new FakeConvex();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** One delivery run, as the cron job starts it, and the sends it starts. */
async function deliver() {
  await convex.mutation(internal.alertEmail.tick, {});
  do advance(SECOND);
  while ((await convex.runDue()) > 0);
}

/** Records a try of `file` that gave `outcome`, raising its alerts. */
const recordTry = (
  file: "countdown" | "missionList" | "vehicleTracker",
  outcome:
    | { kind: "blocked"; status: number }
    | { kind: "unusable"; cause: "notJson"; reason: string },
) =>
  convex.mutation(internal.spacexRecords.recordAttempt, {
    attempt: {
      file,
      link: null,
      finalReadFor: null,
      recordFailure: null,
      triedAt: now,
      answeredAt: now,
      answer: { kind: "failed", outcome },
    },
  });
const blocked = () => recordTry("countdown", { kind: "blocked", status: 403 });
const unusable = (file: "missionList" | "vehicleTracker") =>
  recordTry(file, { kind: "unusable", cause: "notJson", reason: "not JSON" });
const undelivered = () =>
  convex.db.all("alerts").filter((alert) => alert.deliveredAt === null);

describe("alerts reach the maintainer by email", () => {
  test("an urgent alert is emailed at the next delivery run: one email, with the right subject, and the key in no email or stored document", async () => {
    await blocked();
    await deliver();
    expect(received).toHaveLength(1);
    const [email] = received;
    expect(email?.method).toBe("POST");
    expect(email?.path).toBe("/emails");
    expect(email?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(email?.headers["idempotency-key"]).toMatch(/^alert-email\//);
    expect(email?.body.to).toEqual([TO]);
    expect(email?.body.from).toBe(FROM);
    expect(email?.body.subject).toBe(
      "[Open Launch Tracker] SpaceX countdown file: blocked by SpaceX",
    );
    expect(email?.body.text).toContain(
      "Fetching from SpaceX has stopped until you clear the stop.",
    );
    expect(email?.body.text).toContain(
      `pnpm exec convex run sourceStops:clear '{"source": "spacex"}'`,
    );
    expect(JSON.stringify(email?.body)).not.toContain(KEY);
    for (const table of ["alerts", "alertEmails", "alertEmailState"]) {
      expect(JSON.stringify(convex.db.all(table))).not.toContain(KEY);
    }
    expect(undelivered()).toHaveLength(0);
  });

  test("alerts that are not urgent wait for the digest, at most one an hour", async () => {
    await unusable("missionList");
    await unusable("vehicleTracker");
    await deliver();
    advance(58 * MINUTE);
    await deliver();
    expect(received).toHaveLength(0);
    advance(2 * MINUTE);
    await deliver();
    expect(received).toHaveLength(1);
    expect(received[0]?.body.subject).toBe(
      "[Open Launch Tracker] 2 alerts about SpaceX's files: unusable answers",
    );
    expect(undelivered()).toHaveLength(0);
    // One more, soon after: it waits for the next hour.
    advance(10 * MINUTE);
    await recordTry("missionList", {
      kind: "unusable",
      cause: "notJson",
      reason: "still not JSON",
    });
    await convex.mutation(internal.alertEmail.tick, {});
    await deliver();
    expect(received).toHaveLength(1);
  });

  test("the daily ceiling holds: 30 emails, the last saying more are waiting, and the rest the next day", async () => {
    for (let i = 0; i < 20; i += 1) {
      advance(SECOND);
      await convex.mutation(internal.sourceStops.stop, {
        source: "spacex",
        reason: `test ${String(i)}`,
      });
      advance(SECOND);
      await convex.mutation(internal.sourceStops.clear, { source: "spacex" });
    }
    for (let run = 0; run < 6; run += 1) await deliver();
    expect(received).toHaveLength(MAX_ALERT_EMAILS_PER_DAY);
    expect(received.at(-1)?.body.subject).toBe(
      "[Open Launch Tracker] More alerts are waiting; delivery resumes tomorrow",
    );
    expect(undelivered()).toHaveLength(40 - (MAX_ALERT_EMAILS_PER_DAY - 1));
    advance(12 * 60 * MINUTE);
    for (let run = 0; run < 3; run += 1) await deliver();
    expect(received).toHaveLength(MAX_ALERT_EMAILS_PER_DAY + 11);
    expect(undelivered()).toHaveLength(0);
  });

  test("a 429 or a 5xx is retried, then recorded as failed on the alert, and never sent again", async () => {
    answers.push(
      {
        status: 429,
        body: { name: "rate_limit_exceeded" },
        headers: { "Retry-After": "1" },
      },
      { status: 503, body: { name: "service_unavailable" } },
      { status: 500, body: { name: "application_error" } },
      { status: 503, body: { name: "service_unavailable" } },
    );
    await blocked();
    await deliver();
    for (const wait of [MINUTE, 5 * MINUTE, 15 * MINUTE]) {
      advance(wait);
      await convex.runDue();
    }
    expect(received).toHaveLength(4);
    expect(
      new Set(received.map((email) => email.headers["idempotency-key"])).size,
    ).toBe(1);
    const [alert] = convex.db.all("alerts");
    expect(alert?.deliveredAt).toBeNull();
    expect(alert?.emailFailure).toMatch(
      /^Its email failed after 4 tries.*HTTP 503 service_unavailable/,
    );
    const listed = (await convex.query(internal.alerts.undelivered, {})) as {
      alerts: { emailFailure?: string | null }[];
    };
    expect(listed.alerts[0]?.emailFailure).toBe(alert?.emailFailure);
    // Later runs send nothing more for it.
    for (let run = 0; run < 3; run += 1) {
      advance(60 * MINUTE);
      await deliver();
    }
    expect(received).toHaveLength(4);
  });

  test("with a setting missing nothing is sent, the alert is stored, and the listing says why", async () => {
    vi.stubEnv("ALERT_EMAIL_TO", undefined);
    await blocked();
    await deliver();
    expect(received).toHaveLength(0);
    expect(undelivered()).toHaveLength(1);
    expect(convex.db.all("alertEmails")).toHaveLength(0);
    const listed = (await convex.query(internal.alerts.undelivered, {})) as {
      emailDelivery: string;
    };
    expect(listed.emailDelivery).toBe(
      "Email delivery is off: ALERT_EMAIL_TO is not set, so alerts are stored and not emailed.",
    );
    // Resend's API is reached only at its own https origin, or a stand-in on a loopback address.
    const env = {
      RESEND_API_KEY: KEY,
      ALERT_EMAIL_TO: TO,
      ALERT_EMAIL_FROM: FROM,
    };
    for (const baseUrl of [
      "https://api.resend.com/",
      "http://127.0.0.1:9",
      undefined,
    ]) {
      expect(
        readAlertEmailSettings({ ...env, RESEND_BASE_URL: baseUrl }).enabled,
      ).toBe(true);
    }
    for (const baseUrl of [
      "http://api.resend.com",
      "https://api.resend.com.example.com",
      "https://example.com",
    ]) {
      const settings = readAlertEmailSettings({
        ...env,
        RESEND_BASE_URL: baseUrl,
      });
      expect(settings).toMatchObject({ enabled: false });
      expect(JSON.stringify(settings)).not.toContain(KEY);
    }
  });

  test("each subject names the environment: the setting, else the cloud deployment's name, else nothing, as before", () => {
    const env = {
      RESEND_API_KEY: KEY,
      ALERT_EMAIL_TO: TO,
      ALERT_EMAIL_FROM: FROM,
    };
    const cloud = "https://example-deployment-123.convex.cloud";
    const alert = {
      kind: "blocked" as const,
      source: "spacex" as const,
      file: "countdown" as const,
      link: null,
      message: "SpaceX answered 403.",
      raisedAt: START,
      lastRaisedAt: START,
      occurrences: 1,
    };
    const digestAlert = { ...alert, kind: "unusable" as const };
    const subjects = (extra: Record<string, string>) => {
      const settings = readAlertEmailSettings({ ...env, ...extra });
      if (!settings.enabled) throw new Error(settings.reason);
      return [
        alertEmailContent(alert, settings.environment).subject,
        digestEmailContent([digestAlert, digestAlert], 0, settings.environment)
          .subject,
        heldNoticeContent(START, settings.environment).subject,
      ];
    };
    const forms = (tag: string) => [
      `[${tag}] SpaceX countdown file: blocked by SpaceX`,
      `[${tag}] 2 alerts about SpaceX's files: unusable answers`,
      `[${tag}] More alerts are waiting; delivery resumes tomorrow`,
    ];
    expect(
      subjects({ ALERT_EMAIL_ENVIRONMENT: "staging", CONVEX_CLOUD_URL: cloud }),
    ).toEqual(forms("Open Launch Tracker staging"));
    expect(subjects({ CONVEX_CLOUD_URL: cloud })).toEqual(
      forms("Open Launch Tracker example-deployment-123"),
    );
    // A local deployment's address names no deployment.
    for (const extra of [{}, { CONVEX_CLOUD_URL: "http://127.0.0.1:3210" }]) {
      expect(subjects(extra)).toEqual(forms("Open Launch Tracker"));
    }
  });

  test("a malformed environment is refused and reported, never stops an email, and an email keeps the subject it was created with", async () => {
    const env = {
      RESEND_API_KEY: KEY,
      ALERT_EMAIL_TO: TO,
      ALERT_EMAIL_FROM: FROM,
      CONVEX_CLOUD_URL: "https://example-deployment-123.convex.cloud",
    };
    for (const value of [
      "staging production",
      "[production]",
      "staging\r\nBcc: someone@example.com",
      "stäging",
      "a".repeat(25),
    ]) {
      const settings = readAlertEmailSettings({
        ...env,
        ALERT_EMAIL_ENVIRONMENT: value,
      });
      expect(settings).toMatchObject({
        enabled: true,
        environment: "example-deployment-123",
      });
      expect(emailDeliveryLine(settings, null, START)).toContain(
        "ALERT_EMAIL_ENVIRONMENT is not 1 to 24 letters, digits or hyphens, so it is not used, and subjects name the environment example-deployment-123 instead.",
      );
    }
    // Retried after the setting changed, an email is sent as it was created.
    vi.stubEnv("ALERT_EMAIL_ENVIRONMENT", "staging");
    answers.push({ status: 503, body: { name: "service_unavailable" } });
    await blocked();
    await deliver();
    vi.stubEnv("ALERT_EMAIL_ENVIRONMENT", "production");
    advance(MINUTE);
    await convex.runDue();
    expect(received.map((email) => email.body.subject)).toEqual([
      "[Open Launch Tracker staging] SpaceX countdown file: blocked by SpaceX",
      "[Open Launch Tracker staging] SpaceX countdown file: blocked by SpaceX",
    ]);
  });
});

describe("SpaceX's emails", () => {
  test("are as they were before Launch Library 2 had alerts: one body, pinned exactly", () => {
    const { text } = alertEmailContent(
      {
        kind: "blocked",
        source: "spacex",
        file: "countdown",
        link: null,
        message: "SpaceX answered 403.",
        raisedAt: START,
        lastRaisedAt: START,
        occurrences: 1,
      },
      null,
    );
    expect(text).toBe(
      [
        "SpaceX answered 403.",
        "",
        "When: 2026-11-14 12:00:00 UTC",
        "About: SpaceX countdown file",
        "",
        "What the jobs did: Fetching from SpaceX has stopped until you clear the stop. Nothing is requested from SpaceX meanwhile.",
        "",
        "What to do next:",
        "See the stop in place:",
        `  pnpm exec convex run sourceStops:current '{"source": "spacex"}'`,
        "Once the cause is dealt with, clear it:",
        `  pnpm exec convex run sourceStops:clear '{"source": "spacex"}'`,
        "",
        "Alerts not yet delivered are listed by:",
        "  pnpm exec convex run alerts:undelivered '{}'",
        "",
        "--",
        "Sent by the Open Launch Tracker's jobs. Text from SpaceX's answers appears only as a short summary, cut short and limited to printable characters.",
      ].join("\n"),
    );
  });

  test("a SpaceX stall keeps SpaceX's own line, and a Launch Library 2 stall naming no query has the line for one", () => {
    const stalled = (source: "spacex" | "launchLibrary2", message: string) =>
      alertEmailContent(
        {
          kind: "stalled",
          source,
          file: null,
          link: null,
          message,
          raisedAt: START,
          lastRaisedAt: START,
          occurrences: 1,
        },
        null,
      )
        .text.split("\n")
        .find((line) => line.startsWith("What the jobs did: "));
    expect(stalled("spacex", "The countdown file has not been read.")).toBe(
      "What the jobs did: Nothing is being read from SpaceX. Fetching is still switched on and the jobs keep running; you are told again when reading resumes.",
    );
    expect(stalled("launchLibrary2", "A query has not been tried.")).toBe(
      "What the jobs did: A Launch Library 2 query is late: it has not been tried within its limit. Fetching is still switched on and the last good data is kept. The stall watch tells you once it has been tried again.",
    );
  });
});

describe("The publisher's emails", () => {
  test("name the mission's published files and the command that publishes it again, beside a source's alerts", () => {
    const publisher = {
      kind: "notWritten" as const,
      source: "publisher" as const,
      file: null,
      link: "roman",
      message:
        "R2 did not take v1/missions/roman/status.json: status 500. The mission's files after it are not written.",
      raisedAt: START,
      lastRaisedAt: START,
      occurrences: 1,
    };
    const spacex = {
      ...publisher,
      kind: "unusable" as const,
      source: "spacex" as const,
      file: "countdown" as const,
      link: null,
      message: "SpaceX countdown file: not JSON.",
    };
    const alone = digestEmailContent([publisher], 0, "staging");
    expect(alone.subject).toBe(
      "[Open Launch Tracker staging] 1 alert about the published files: not written",
    );
    expect(alone.text).toContain(
      `- Published files of "roman": not written, 2026-11-14 12:00:00 UTC`,
    );
    expect(alone.text).toContain(
      `  pnpm exec convex run publisher:publishNow '{"missionId": "roman"}'`,
    );
    expect(alone.text).not.toContain("fetching");

    const both = digestEmailContent([spacex, publisher], 0, "staging").text;
    expect(both).toContain(
      "What the jobs did: none of these stops fetching. The last good data is kept, and fetching continues.",
    );
    expect(both).toContain(
      `  pnpm exec convex run sourceStops:stop '{"source": "spacex", "reason": "..."}'`,
    );
    expect(both).toContain(
      `  pnpm exec convex run publisher:publishNow '{"missionId": "roman"}'`,
    );
  });

  test("name the scheduled publisher's own alert, about its links, with its own commands and no mission's", () => {
    const shortEnds = {
      kind: "notWritten" as const,
      source: "publisher" as const,
      file: null,
      link: "(scheduled publisher)",
      message:
        "The scheduled publisher's links ended 3 times in a row by an error; each hands on to the next no sooner than 10 seconds later. The last: R2 did not answer.",
      raisedAt: START,
      lastRaisedAt: START,
      occurrences: 1,
    };
    const roman = {
      ...shortEnds,
      link: "roman",
      message: "R2 did not take it.",
    };
    for (const { text } of [
      digestEmailContent([shortEnds], 0, "staging"),
      alertEmailContent(shortEnds, "staging"),
    ]) {
      expect(text).toContain("The scheduled publisher");
      expect(text).not.toContain("Published files of");
      expect(text).not.toContain("publisher:publishNow");
      expect(text).toContain(
        "  pnpm exec convex run publisherSchedule:status '{}'",
      );
    }
    // Beside a mission's alert, only the mission gets the command.
    const both = digestEmailContent([shortEnds, roman], 0, "staging").text;
    expect(both.match(/publisher:publishNow/g)).toEqual([
      "publisher:publishNow",
    ]);
    expect(both).toContain(`'{"missionId": "roman"}'`);
  });
});

describe("The generation job's emails about a mission", () => {
  test("a refused mission goes in the digest, named, with what to look at and nothing urgent: pinned exactly", () => {
    const refused = {
      kind: "missionRefused" as const,
      source: "generation" as const,
      file: null,
      link: "sl-10-97",
      message:
        'The generation job refused SpaceX\'s mission "sl-10-97" (launch-site-unknown). It has no record kept. launch-site-unknown: No site is known for "Somewhere, Nowhere".',
      raisedAt: START,
      lastRaisedAt: START,
      occurrences: 1,
    };
    expect(isEmailedAtOnce(refused.kind)).toBe(false);
    const { subject, text } = digestEmailContent([refused], 0, "staging");
    expect(subject).toBe(
      "[Open Launch Tracker staging] 1 alert about the generated missions: mission refused",
    );
    expect(text).toBe(
      [
        "1 alert that need no action at once, oldest first:",
        "",
        '- Generation job for "sl-10-97": mission refused, 2026-11-14 12:00:00 UTC',
        '  The generation job refused SpaceX\'s mission "sl-10-97" (launch-site-unknown). It has no record kept. launch-site-unknown: No site is known for "Somewhere, Nowhere".',
        "",
        "What the generation job did about the missions refused or no longer listed: it kept each mission's last record, if it had one, and went on with the others. Nothing is published from generated records yet, so nothing needs doing at once. A mission is not raised again while nothing changes: only if it is refused for other reasons, refused again after any other result, or listed again and then dropped.",
        "",
        "What to do next, if you want to look: see what the job keeps of each, with every reason; once a cause is put right and the functions pushed, run the job again.",
        `  pnpm exec convex run generationRecords:generated '{"link": "sl-10-97"}'`,
        "  pnpm exec convex run generation:run '{}'",
        "",
        "Alerts not yet delivered are listed by:",
        "  pnpm exec convex run alerts:undelivered '{}'",
        "",
        "--",
        "Sent by the Open Launch Tracker's jobs. Text from SpaceX's and Launch Library 2's answers appears only as a short summary, cut short and limited to printable characters.",
      ].join("\n"),
    );
  });
  test("a mission past its daily cap is told as a mission, its later changes dropped: pinned exactly, in the digest and alone", () => {
    const capped = {
      kind: "tooMany" as const,
      source: "generation" as const,
      file: null,
      link: "sl-10-97",
      message:
        'More than 10 alerts today (UTC) for the generation job\'s mission "sl-10-97"; later ones today are not listed. Its state shows the latest outcome.',
      raisedAt: START,
      lastRaisedAt: START,
      occurrences: 1,
    };
    const footer = [
      "",
      "Alerts not yet delivered are listed by:",
      "  pnpm exec convex run alerts:undelivered '{}'",
      "",
      "--",
      "Sent by the Open Launch Tracker's jobs. Text from SpaceX's and Launch Library 2's answers appears only as a short summary, cut short and limited to printable characters.",
    ];
    const digest = digestEmailContent([capped], 0, "staging");
    expect(digest.subject).toBe(
      "[Open Launch Tracker staging] 1 alert about the generated missions: too many alerts today",
    );
    expect(digest.text).toBe(
      [
        "1 alert that need no action at once, oldest first:",
        "",
        '- Generation job for "sl-10-97": too many alerts today, 2026-11-14 12:00:00 UTC',
        `  ${capped.message}`,
        "",
        "What the generation job did about the missions refused or no longer listed: it kept each mission's last record, if it had one, and went on with the others. Nothing is published from generated records yet, so nothing needs doing at once. A mission is not raised again while nothing changes: only if it is refused for other reasons, refused again after any other result, or listed again and then dropped. Past a mission's 10 alerts in a UTC day, its later changes that day are dropped, not raised later; what the job keeps of it shows its latest result.",
        "",
        "What to do next, if you want to look: see what the job keeps of each, with every reason; once a cause is put right and the functions pushed, run the job again.",
        `  pnpm exec convex run generationRecords:generated '{"link": "sl-10-97"}'`,
        "  pnpm exec convex run generation:run '{}'",
        ...footer,
      ].join("\n"),
    );
    expect(alertEmailContent(capped, "staging")).toEqual({
      subject:
        '[Open Launch Tracker staging] Generation job for "sl-10-97": too many alerts today',
      text: [
        capped.message,
        "",
        "When: 2026-11-14 12:00:00 UTC",
        'About: Generation job for "sl-10-97"',
        "",
        "What the jobs did: The generation job kept the mission's last record, if it had one, and went on with every other mission. Nothing is published from generated records yet, so nothing needs doing at once. Past a mission's 10 alerts in a UTC day, its later changes that day are dropped, not raised later; what the job keeps of it shows its latest result.",
        "",
        "What to do next:",
        "If you want to look, see what the job keeps of the mission, with every reason:",
        `  pnpm exec convex run generationRecords:generated '{"link": "sl-10-97"}'`,
        "Once a cause is put right and the functions pushed, run the job again:",
        "  pnpm exec convex run generation:run '{}'",
        ...footer,
      ].join("\n"),
    });
  });
});
