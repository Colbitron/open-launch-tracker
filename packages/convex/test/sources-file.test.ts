// The sources file's real handlers on the in-memory deployment in
// fake-convex.ts: what a note keeps and asks for, and what a write puts in
// the bucket. fetch is a stub: a bucket that takes every write, and a
// purge API that takes every purge.
import { parseSourcesFile } from "@open-launch-tracker/flight-model";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import { digestEmailContent, type AlertForEmail } from "../src/alert-email";
import { GATHER_MS } from "../src/sources-file/rules";
import { FakeConvex } from "./fake-convex";

const R2 = "http://127.0.0.1:9001";
const API = "http://127.0.0.1:9002";
const BUCKET = "olt-test-published";
const START = Date.parse("2026-11-20T21:17:00Z");
const KEY = "v1/sources.json";

let objects: Map<string, string>;
let puts: string[];
let purges: number;
/** How R2 and the purge API answer: 200, or the status given. */
let r2Status: number;
let purgeStatus: number;
let convex: FakeConvex;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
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
    CLOUDFLARE_API_BASE_URL: API,
  })) {
    vi.stubEnv(name, value);
  }
  objects = new Map();
  puts = [];
  purges = 0;
  r2Status = 200;
  purgeStatus = 200;
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.startsWith(`${R2}/${BUCKET}/`)) {
      const key = url.slice(`${R2}/${BUCKET}/`.length);
      puts.push(key);
      if (r2Status !== 200) {
        return Promise.resolve(new Response(null, { status: r2Status }));
      }
      objects.set(key, new TextDecoder().decode(init.body as Uint8Array));
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    purges += 1;
    return Promise.resolve(
      new Response(
        JSON.stringify({ success: purgeStatus === 200, errors: [] }),
        { status: purgeStatus },
      ),
    );
  });
  convex = new FakeConvex();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const noteNothingToAsk = () =>
  convex.mutation(internal.sourcesFile.noteNothingToAsk, {
    source: "celestrak",
  });

describe("the sources file", () => {
  test("switched off, a note reads and writes nothing and asks for no write", async () => {
    await noteNothingToAsk();
    expect(convex.db.all("sourceRecords")).toEqual([]);
    expect(convex.db.all("sourcesFileState")).toEqual([]);
    expect(convex.db.scheduled).toEqual([]);
  });

  test("gathers the notes of five minutes into one write, seeded from the stores, and writes it again only when it changes", async () => {
    vi.stubEnv("SOURCES_FILE_PUBLISHING", "on");
    // What the stores already hold when the switch is first on.
    const countdownAt = START - 4 * 60_000;
    await convex.db.ctx().db.insert("spacexFileStates", {
      file: "countdown",
      link: null,
      storedFetchedAt: countdownAt,
      lastOutcome: { kind: "read" },
      lastTriedAt: countdownAt,
    });
    await convex.db.ctx().db.insert("spacexFileStates", {
      file: "missionDetail",
      link: "sl-10-50",
      storedFetchedAt: START - 50 * 60_000,
      lastOutcome: { kind: "shapeChanged", differences: [] },
      lastTriedAt: START - 50 * 60_000,
    });

    await noteNothingToAsk();
    vi.setSystemTime(START + 60_000);
    await noteNothingToAsk();
    expect(convex.db.scheduled.map(({ atMs }) => atMs)).toEqual([
      START + GATHER_MS,
    ]);

    vi.setSystemTime(START + GATHER_MS);
    expect(await convex.runDue()).toBe(1);
    expect(puts).toEqual([KEY]);
    // The copy with no Origin, and the site's.
    expect(purges).toBe(2);
    expect(parseSourcesFile(objects.get(KEY) ?? "")).toEqual({
      sources: {
        "spacex-countdown": { lastAnsweredMs: countdownAt },
        "spacex-mission-detail": {
          lastAnsweredMs: START - 50 * 60_000,
          shapeChanged: true,
        },
        celestrak: { lastNothingToAskMs: START + 60_000 },
      },
    });

    // A write of the same bytes puts nothing in the bucket.
    expect(await convex.action(internal.sourcesFile.write, {})).toMatchObject({
      outcome: "unchanged",
    });
    expect(puts).toEqual([KEY]);
  });

  test("a failing write is tried four more times over 18 minutes and then alerted once; a refused purge is not tried again; a success closes the alert", async () => {
    vi.stubEnv("SOURCES_FILE_PUBLISHING", "on");
    const alerts = () =>
      convex.db.all("alerts").map(({ kind, link }) => ({ kind, link }));
    // R2 answers 503: a server error, which may pass.
    r2Status = 503;
    await noteNothingToAsk();
    let at = START + GATHER_MS;
    vi.setSystemTime(at);
    await convex.runDue();
    for (const minutes of [1, 2, 5, 10]) {
      expect(convex.db.scheduled.map(({ atMs }) => atMs - at)).toEqual([
        minutes * 60_000,
      ]);
      expect(alerts()).toEqual([]);
      at += minutes * 60_000;
      vi.setSystemTime(at);
      await convex.runDue();
    }
    expect(puts).toHaveLength(5);
    expect(convex.db.scheduled).toEqual([]);
    expect(alerts()).toEqual([{ kind: "notWritten", link: "sources.json" }]);

    // The next note's write succeeds, and closes it.
    r2Status = 200;
    await noteNothingToAsk();
    at += GATHER_MS;
    vi.setSystemTime(at);
    await convex.runDue();
    expect(puts).toHaveLength(6);
    expect(alerts().map(({ kind }) => kind)).toEqual([
      "notWritten",
      "recovered",
    ]);

    // A purge refused outright, as with a revoked token: written, not
    // tried again, and alerted at once.
    purgeStatus = 403;
    await noteNothingToAsk();
    at += GATHER_MS;
    vi.setSystemTime(at);
    await convex.runDue();
    expect(puts).toHaveLength(7);
    expect(convex.db.scheduled).toEqual([]);
    expect(alerts().map(({ kind }) => kind)).toEqual([
      "notWritten",
      "recovered",
      "notPurged",
    ]);

    // Its digest names the sources file and its own commands, and never
    // the publisher's command for a mission.
    const [row] = convex.db
      .all("alerts")
      .filter(({ kind }) => kind === "notPurged");
    const digest = digestEmailContent(
      [row as unknown as AlertForEmail],
      0,
      "staging",
    );
    expect(digest.text).toContain("- The sources file: not purged,");
    expect(digest.text).not.toContain("publisher:publishNow");
    expect(digest.text).not.toContain("What the publisher did");
    expect(digest.text).toContain(
      "  pnpm exec convex run sourcesFile:status '{}'",
    );
    expect(digest.text).toContain(
      "  pnpm exec convex run sourcesFile:write '{}'",
    );
  });
});
