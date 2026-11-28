// Kept for as long as the cache measurement's script is kept (README, "The
// cache measurement"). The script against a stand-in on the loopback address that plays
// Cloudflare's cache in front of R2: a copy kept for each `Origin` a
// client sends, as Cloudflare's "Cache keys" page says, which a purge of
// the address alone clears only for requests with no `Origin`; a copy kept
// for a while after a write unless purged; an `Age` that runs; a 404 kept
// after the file appears; a dropped connection; and a redirect. No network.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  SENT_CACHE_CONTROL,
  STAGING_SITE_ORIGIN,
  attachNetwork,
  checks,
  formatRun,
  formatWrites,
  fromBrowserCache,
  hostResolverRules,
  revalidatedInBackground,
  measureOnce,
  parseKey,
  parseOrigin,
  parseOutFile,
  parseProbeResult,
  served,
  summarizeRun,
  summarizeWrites,
  watch,
  type NetworkSeen,
  type ProbeWrite,
  type RunHeader,
  type Sample,
} from "../scripts/measure-cache";
import { cacheControlFor } from "../src/cloudflare";

const CACHE_CONTROL = "max-age=2, stale-while-revalidate=3";

/** The stand-in's state: what R2 holds, and the copy the "edge" keeps for each `Origin` ("" for none). */
const file = {
  time: "",
  copies: new Map<string, { time: string; cachedAtMs: number }>(),
  keepUntilMs: 0,
};
const appearing = { atMs: Number.POSITIVE_INFINITY, missingForMs: 0, time: "" };
let elsewhereHits = 0;
let dropNext = false;

function body(time: string) {
  return JSON.stringify({ probe: "Open Launch Tracker", time });
}

/**
 * Writes the file at the origin. `address` purges the copy kept for no
 * `Origin` only; `both` the staging site's too. Every copy not purged is
 * kept for `keepMs`.
 */
function write(purge: "none" | "address" | "both", keepMs = 0): ProbeWrite {
  const now = Date.now();
  file.time = new Date(now).toISOString();
  if (purge !== "none") file.copies.delete("");
  if (purge === "both") file.copies.delete(STAGING_SITE_ORIGIN);
  file.keepUntilMs = now + keepMs;
  return {
    key: "probe/a.json",
    outcomeKind: purge === "none" ? "writtenNoPurgeAsked" : "written",
    fileKind: "statusFile",
    purge: purge !== "none",
    purgeOrigin: purge === "both" ? STAGING_SITE_ORIGIN : null,
    time: file.time,
    // The probe's answer comes after the write has landed: a request sent
    // in the same millisecond may have been answered before it.
    answeredAt: new Date(now + 1).toISOString(),
    source: `write-${purge}`,
  };
}

let edge: Server;
let elsewhere: Server;
let origin: string;

beforeAll(async () => {
  elsewhere = createServer((_request, response) => {
    elsewhereHits += 1;
    response.end("elsewhere");
  });
  const elsewhereOrigin = await listen(elsewhere);
  edge = createServer((request, response) => {
    if (dropNext) {
      dropNext = false;
      request.socket.destroy();
      return;
    }
    const url = new URL(request.url ?? "/", "http://stand-in");
    const now = Date.now();
    const headers: Record<string, string> = {
      Date: new Date(now).toUTCString(),
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "Date,Age",
      "Content-Type": "application/json",
    };
    const send = (status: number, text: string, extra = {}) => {
      response.writeHead(status, { ...headers, ...extra });
      response.end(request.method === "HEAD" ? undefined : text);
    };
    if (url.pathname === "/probe/moved.json") {
      send(301, "", { Location: `${elsewhereOrigin}/probe/a.json` });
      return;
    }
    if (url.pathname === "/probe/appears.json") {
      if (now < appearing.atMs + appearing.missingForMs) {
        send(404, "", {
          "CF-Cache-Status": now < appearing.atMs ? "MISS" : "HIT",
        });
      } else {
        send(200, body(appearing.time), {
          "Cache-Control": CACHE_CONTROL,
          "CF-Cache-Status": "MISS",
        });
      }
      return;
    }
    if (url.pathname !== "/probe/a.json") {
      send(404, "", { "CF-Cache-Status": "MISS" });
      return;
    }
    const originKey = request.headers.origin ?? "";
    const copy = file.copies.get(originKey);
    let time = file.time;
    let cacheStatus = "MISS";
    let age: string | undefined;
    if (url.search !== "") {
      // A query is its own cache entry: it goes to the origin.
    } else if (
      copy !== undefined &&
      (copy.time === file.time || now < file.keepUntilMs)
    ) {
      time = copy.time;
      cacheStatus = "HIT";
      age = String(Math.floor((now - copy.cachedAtMs) / 1000));
    } else {
      file.copies.set(originKey, { time, cachedAtMs: now });
    }
    const etag = `"${time}"`;
    const common = {
      "Cache-Control": CACHE_CONTROL,
      ETag: etag,
      "Last-Modified": new Date(time).toUTCString(),
      "CF-Cache-Status": cacheStatus,
      ...(age === undefined ? {} : { Age: age }),
    };
    if (
      request.headers["if-none-match"] === etag ||
      request.headers["if-modified-since"] === common["Last-Modified"]
    ) {
      send(304, "", common);
      return;
    }
    send(200, body(time), common);
  });
  origin = await listen(edge);
});

afterAll(() => {
  edge.close();
  elsewhere.close();
});

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${String(port)}`);
    });
  });
}

function runHeader(key: string, ticks: number | null = null): RunHeader {
  return {
    type: "run",
    command: "watch",
    origin,
    path: key,
    startedAt: new Date().toISOString(),
    startedAtMs: Date.now(),
    everyS: 0.1,
    seconds: 1,
    ticks,
    bust: true,
    pageOrigins: [STAGING_SITE_ORIGIN, null],
    pageAddress: null,
    node: process.version,
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("measure-cache", () => {
  test("tells a copy kept for the page's Origin from one the purge cleared, with and without a purge", async () => {
    write("both");
    const run = runHeader("probe/a.json", 31);
    const watching = watch(
      {
        origin,
        key: "probe/a.json",
        everyS: 0.1,
        seconds: 3,
        bust: true,
        pageOrigins: [STAGING_SITE_ORIGIN, null],
      },
      () => undefined,
    );
    await wait(1200);
    // The publisher's purge, the address alone: by the pages, the page's
    // copy, kept for its Origin, stays for 0.5 s here.
    const byAddress = write("address", 500);
    // A second before the next write, so that the offset of 0.6 s has
    // several ticks to land on even when ticks run late under load.
    await wait(1000);
    const both = write("both");
    const samples = await watching;
    const { summaries, notMeasured } = summarizeWrites(
      [{ run, samples }],
      [both, byAddress],
      [0.2, 0.6],
    );
    expect(notMeasured).toEqual([]);
    const row = (write: ProbeWrite, series: string) =>
      summaries.find((s) => s.write === write && s.series === series);
    const page = row(byAddress, `Origin ${STAGING_SITE_ORIGIN}`);
    const none = row(byAddress, "no Origin");
    expect(page?.firstFreshS).toBeGreaterThanOrEqual(0.45);
    expect(page?.firstFreshS).toBeLessThan(0.7);
    expect(page?.atOffsets.map((at) => at.served)).toEqual(["stale", "fresh"]);
    expect(page?.atOffsets[0]?.sample?.headers["cf-cache-status"]).toBe("HIT");
    // The copy cached at the start was a second old before the write.
    expect(page?.maxAge).toBe(1);
    expect(page?.cacheControlAsSent).toBe(true);
    expect(none?.firstFreshS).toBeLessThan(0.15);
    expect(none?.lastNotFreshS).toBeNull();
    expect(none?.firstFreshBustS).toBeLessThan(0.15);
    // The purge naming the Origin too clears both, measured until the end.
    for (const series of [`Origin ${STAGING_SITE_ORIGIN}`, "no Origin"]) {
      expect(row(both, series)?.firstFreshS, series).toBeLessThan(0.15);
      expect(row(both, series)?.lastNotFreshS, series).toBeNull();
    }
    const summary = summarizeRun(run, samples);
    expect(summary.bodies.map((seen) => seen.time)).toEqual([
      expect.any(String),
      byAddress.time,
      both.time,
    ]);
    expect(summary.allowOriginSeen).toEqual(["*"]);
    expect(summary.exposeHeadersSeen).toEqual(["Date,Age"]);
    expect(summary.redirects).toBe(0);
    expect(summary.ticks?.due).toBe(31);
    expect(summary.ticks?.longestGapS).toBeLessThan(0.15);
    const printed = formatWrites({ summaries, notMeasured });
    expect(printed).toContain("stale 200 HIT age");
    expect(printed).toContain("s ±1");
    expect(formatRun(summary)).toContain("no Origin");
  });

  test("leaves a request with no answer out of freshness and reports it, and skips a write no watch followed", async () => {
    write("both");
    const prepared = write("both");
    const samples: Sample[] = [];
    const checked = await checks(
      { origin, key: "probe/a.json" },
      () => undefined,
    );
    const measured = write("both");
    // The probe's answeredAt is a millisecond after the write: let it
    // pass, so that the watch's first request is measured against this
    // write and not the one before.
    await wait(5);
    const watching = watch(
      {
        origin,
        key: "probe/a.json",
        everyS: 0.1,
        seconds: 0.6,
        bust: false,
      },
      (sample) => samples.push(sample),
    );
    await wait(250);
    dropNext = true;
    await watching;
    const { summaries, notMeasured } = summarizeWrites(
      [
        {
          run: { ...runHeader("probe/a.json"), command: "checks" },
          samples: checked,
        },
        { run: runHeader("probe/a.json", 7), samples },
      ],
      [measured, prepared],
    );
    expect(notMeasured).toEqual([prepared]);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.errors).toBe(1);
    expect(summaries[0]?.lastNotFreshS).toBeNull();
    expect(summaries[0]?.requests).toBe(samples.length);
    expect(formatWrites({ summaries, notMeasured })).toContain(
      "Not measured, as no watch or browser run followed before the next write: write-both",
    );
  });

  test("tells how long a 404 is kept after the file appears", async () => {
    appearing.atMs = Date.now() + 300;
    appearing.missingForMs = 400;
    appearing.time = new Date(appearing.atMs).toISOString();
    const samples = await watch(
      {
        origin,
        key: "probe/appears.json",
        everyS: 0.1,
        seconds: 1.2,
        bust: false,
      },
      () => undefined,
    );
    const appeared: ProbeWrite = {
      key: "probe/appears.json",
      outcomeKind: "writtenNoPurgeAsked",
      fileKind: "statusFile",
      purge: false,
      purgeOrigin: null,
      time: appearing.time,
      answeredAt: appearing.time,
      source: "stand-in",
    };
    const [before] = samples;
    expect(before && served(before)).toBe("missing");
    const [summary] = summarizeWrites(
      [{ run: runHeader("probe/appears.json"), samples }],
      [appeared],
      [0.1],
    ).summaries;
    expect(summary?.atOffsets[0]?.served).toBe("stale");
    expect(summary?.atOffsets[0]?.sample?.status).toBe(404);
    expect(summary?.firstFreshS).toBeGreaterThanOrEqual(0.35);
    expect(summary?.firstFreshS).toBeLessThan(0.6);
  });

  test("makes the one-off checks, and follows no redirect", async () => {
    write("both");
    const samples = await checks(
      { origin, key: "probe/a.json" },
      () => undefined,
    );
    expect(
      samples.map((sample) => [
        sample.kind,
        sample.method,
        sample.status,
        sample.headers["cf-cache-status"],
      ]),
    ).toEqual([
      ["head", "HEAD", 200, "MISS"],
      ["plain", "GET", 200, "HIT"],
      ["plain", "GET", 200, "HIT"],
      ["plain", "GET", 200, "HIT"],
      ["bust", "GET", 200, "MISS"],
      ["conditionalEtag", "GET", 304, "HIT"],
      ["conditionalDate", "GET", 304, "HIT"],
      ["missing", "GET", 404, "MISS"],
      ["missing", "GET", 404, "MISS"],
    ]);
    expect(samples[0]?.bodySha256).toBeNull();
    expect(samples[1]?.bodyTime).toBe(file.time);
    expect(samples[1]?.originSent).toBe(STAGING_SITE_ORIGIN);
    expect(samples[3]?.headers.age).toBe("2");
    expect(samples[4]?.url).toMatch(/\/probe\/a\.json\?olt-measure=\d+-\d+$/);
    expect(samples[7]?.url).toMatch(/\/probe\/olt-measure-absent-\d+\.json$/);

    const moved = await measureOnce({
      origin,
      key: "probe/moved.json",
      kind: "plain",
      originHeader: null,
    });
    expect(served(moved)).toBe("redirect");
    expect(moved.headers.location).toMatch(/\/probe\/a\.json$/);
    expect(elsewhereHits).toBe(0);
    expect(summarizeRun(runHeader("probe/moved.json"), [moved]).redirects).toBe(
      1,
    );
  });

  test("reads the probe's result and Chrome's log, and refuses what it must not request or write", () => {
    const printed = `Running...\n${JSON.stringify(
      {
        answeredAt: "2026-11-17T10:00:01.250Z",
        bytes: 65,
        fileKind: "trajectoryFile",
        key: "probe/m-trajectory.json",
        outcome: {
          address: "https://data.example.org/probe/m-trajectory.json",
          kind: "written",
        },
        purge: true,
        purgeOrigin: STAGING_SITE_ORIGIN,
        time: "2026-11-17T10:00:00.900Z",
      },
      null,
      2,
    )}\n`;
    expect(parseProbeResult(printed, "w.json")).toEqual({
      key: "probe/m-trajectory.json",
      outcomeKind: "written",
      fileKind: "trajectoryFile",
      purge: true,
      purgeOrigin: STAGING_SITE_ORIGIN,
      time: "2026-11-17T10:00:00.900Z",
      answeredAt: "2026-11-17T10:00:01.250Z",
      source: "w.json",
    });
    expect(SENT_CACHE_CONTROL).toEqual({
      statusFile: cacheControlFor("statusFile"),
      trajectoryFile: cacheControlFor("trajectoryFile"),
    });

    expect(parseOrigin("https://staging-data.openlaunchtracker.org")).toBe(
      "https://staging-data.openlaunchtracker.org",
    );
    for (const bad of [
      "https://content.spacex.com",
      "https://ll.thespacedevs.com",
      "https://staging-data.openlaunchtracker.org.evil.example",
      "https://evilopenlaunchtracker.org",
      "http://staging-data.openlaunchtracker.org",
      "https://staging-data.openlaunchtracker.org:8443",
      "https://staging-data.openlaunchtracker.org/",
      "https://staging-data.openlaunchtracker.org/v1",
      "https://user@staging-data.openlaunchtracker.org",
    ]) {
      expect(() => parseOrigin(bad), bad).toThrow();
    }
    for (const bad of ["/probe/probe.json", "probe/../x", "probe/a.json?x=1"]) {
      expect(() => parseKey(bad), bad).toThrow();
    }

    const outside = realpathSync(
      mkdtempSync(path.join(tmpdir(), "olt-measure-")),
    );
    const repository = path.join(outside, "Repository");
    mkdirSync(path.join(repository, "nested"), { recursive: true });
    symlinkSync(repository, path.join(outside, "link"));
    // A different letter case reaches the same folder only on a disk that
    // ignores case, as this computer's does.
    const otherCase = path.join(outside, "repository", "nested");
    mkdirSync(path.join(repository, "..raw"));
    for (const inside of [
      path.join(repository, "raw.jsonl"),
      path.join(repository, "..raw", "raw.jsonl"),
      path.join(outside, "link", "raw.jsonl"),
      ...(existsSync(otherCase) ? [path.join(otherCase, "raw.jsonl")] : []),
    ]) {
      expect(() => parseOutFile(inside, repository), inside).toThrow(
        "inside the repository",
      );
    }
    expect(parseOutFile(path.join(outside, "raw.jsonl"), repository)).toBe(
      path.join(outside, "raw.jsonl"),
    );
    const actualRepository = fileURLToPath(
      new URL("../../../", import.meta.url),
    );
    expect(() =>
      parseOutFile(path.join(actualRepository, "raw.jsonl")),
    ).toThrow("inside the repository");

    // The browser's samples get what Chrome's log saw while each fetch ran.
    const sample = (sentAtMs: number): Sample => ({
      type: "sample",
      kind: "browser",
      method: "GET",
      url: `${origin}/probe/a.json`,
      originSent: STAGING_SITE_ORIGIN,
      sentHeaders: {},
      scheduledAtMs: sentAtMs,
      sentAt: new Date(sentAtMs).toISOString(),
      sentAtMs,
      receivedAtMs: sentAtMs + 100,
      status: 200,
      headers: {
        date: null,
        age: null,
        "cache-control": CACHE_CONTROL,
        expires: null,
        "cf-cache-status": null,
        etag: null,
        "last-modified": null,
        "access-control-allow-origin": null,
        "access-control-expose-headers": null,
        location: null,
        "content-type": null,
        "content-length": null,
        vary: null,
        "cf-ray": null,
      },
      bodyBytes: 0,
      bodySha256: null,
      bodyTime: null,
      error: null,
      network: null,
    });
    const seen = (
      requestId: string,
      wallTimeMs: number,
      fromDiskCache: boolean,
    ): NetworkSeen => ({
      requestId,
      wallTimeMs,
      status: 200,
      fromDiskCache,
      fromMemoryCache: false,
      cfCacheStatus: fromDiskCache ? null : "HIT",
      age: fromDiskCache ? null : "1",
      failed: null,
    });
    const fetches = [sample(1_000), sample(6_000), sample(11_000)];
    const unmatched = attachNetwork(fetches, [
      seen("a", 1_010, false),
      seen("b", 6_020, true),
      // Under stale-while-revalidate: the cache answers, and Chrome asks
      // the network again in the background at the same moment.
      seen("c", 11_010, true),
      seen("d", 11_011, false),
      seen("e", 15_000, false),
    ]);
    expect(unmatched.map((event) => event.requestId)).toEqual(["e"]);
    expect(fetches.map(fromBrowserCache)).toEqual([false, true, true]);
    expect(fetches.map(revalidatedInBackground)).toEqual([false, false, true]);
    expect(fetches[0]?.headers["cf-cache-status"]).toBe("HIT");
    expect(
      hostResolverRules([
        "staging.openlaunchtracker.org",
        "staging-data.openlaunchtracker.org",
      ]),
    ).toBe(
      "MAP * ~NOTFOUND, EXCLUDE staging.openlaunchtracker.org, EXCLUDE staging-data.openlaunchtracker.org",
    );
  });
});
