// The publisher on Convex's local backend: publisher:publishNow through the
// real functions, with one stand-in on the loopback address for R2 and
// Cloudflare's purge API, which keeps a bucket (stand-ins.ts). The sequences
// in which a publish stops part-way are made with `stopAfter`, which stops
// the action at that step as if it had died there, leaving its lease; the
// test then lets the lease run out, as time would, and publishes again.
// Run with `pnpm test:real-backend`.
import { createHash } from "node:crypto";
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
import { STOP_POINTS, type PublishReport } from "../../convex/publisher";
import { Deployment } from "./deployment";
import { CloudflareStandIn, type CloudflareRequest } from "./stand-ins";

const { url, adminKey } = inject("backend");
const deployment = new Deployment(url, adminKey);
const ORIGIN = "https://data.example.org";
const SITE = "https://site.example.org";
const cloudflare = new CloudflareStandIn("olt-test-published", ORIGIN);
/** NROL-97 builds in well under a second, so many publishes stay quick. */
const MISSION = "nrol97";
const STATUS_KEY = `v1/missions/${MISSION}/status.json`;
const MISSION_KEY = `v1/missions/${MISSION}/mission.json`;
const LIST_KEY = "v1/missions.json";
const isTrajectory = (key: string) => key.includes("/trajectories-");

const publishNow = (stopAfter?: string): Promise<PublishReport> =>
  deployment.action(internal.publisher.publishNow, {
    missionId: MISSION,
    ...(stopAfter === undefined ? {} : { stopAfter }),
  });

/**
 * The requests, with each purge's two copies, which the client sends at
 * once and which may arrive in either order, put in the client's order:
 * the copy with no Origin, then the site's.
 */
const inOrder = (requests: readonly CloudflareRequest[]) => {
  const ordered = [...requests];
  for (let i = 0; i < ordered.length; i++) {
    const [first, second] = [ordered[i], ordered[i + 1]];
    if (first?.kind !== "purge") continue;
    if (second?.kind === "purge" && second.key === first.key) {
      if (first.origin !== null && second.origin === null) {
        ordered[i] = second;
        ordered[i + 1] = first;
      }
      i++;
    }
  }
  return ordered;
};

/** As time would: the lease of a publish that stopped runs out. */
const leaseRunsOut = async () => {
  const leases = await deployment.all("publisherLease");
  await deployment.patch(
    "publisherLease",
    leases.map(({ _id }) => String(_id)),
    { expiresAt: 0 },
  );
};

/** As time would: every request that got no answer can no longer commit, so the fence has passed. */
const fenceRunsOut = async () => {
  for (const file of await deployment.all("publishedFiles")) {
    const maybe = file.maybe as Record<string, unknown>[];
    if (maybe.length === 0) continue;
    await deployment.patch("publishedFiles", [String(file._id)], {
      maybe: maybe.map((write) => ({ ...write, mayCommitUntil: 0 })),
    });
  }
};

const alertsOf = async () =>
  (await deployment.all("alerts")).map((alert) => ({
    source: alert.source,
    kind: alert.kind,
    link: alert.link,
  }));

/** The files a clean publish leaves in the bucket, by key. */
let reference: Map<string, string>;

beforeAll(async () => {
  await cloudflare.listen();
});

afterAll(async () => {
  await deployment.setEnv({
    R2_ACCOUNT_ID: null,
    R2_BUCKET: null,
    R2_ACCESS_KEY_ID: null,
    R2_SECRET_ACCESS_KEY: null,
    CLOUDFLARE_ZONE_ID: null,
    CLOUDFLARE_PURGE_TOKEN: null,
    PUBLISHED_FILES_ORIGIN: null,
    SITE_ORIGINS: null,
    R2_ENDPOINT: null,
    CLOUDFLARE_API_BASE_URL: null,
  });
  await cloudflare.close();
});

beforeEach(async () => {
  // The endpoints first, so no setting below can reach Cloudflare.
  await deployment.setEnv({
    R2_ENDPOINT: cloudflare.origin,
    CLOUDFLARE_API_BASE_URL: cloudflare.origin,
  });
  await deployment.setEnv({
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_BUCKET: cloudflare.bucket,
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: "test-secret-access-key",
    CLOUDFLARE_ZONE_ID: "fedcba9876543210fedcba9876543210",
    CLOUDFLARE_PURGE_TOKEN: "test-purge-token",
    PUBLISHED_FILES_ORIGIN: ORIGIN,
    SITE_ORIGINS: SITE,
  });
  await deployment.settle();
  await deployment.cancelScheduled();
  await deployment.clearTables();
  cloudflare.reset();
});

afterEach(() => {
  expect(cloudflare.unexpected).toEqual([]);
});

/**
 * Every file the store holds is confirmed in the bucket with those bytes,
 * nothing else may have landed or may still commit, and no lease is held:
 * a content kept past its confirmed write by the fence is only ever these
 * very bytes, from a request of them that got no answer or a publish that
 * stopped after beginning them.
 */
async function storeAgreesWithBucket() {
  for (const file of await deployment.all("publishedFiles")) {
    const latest = file.latest as { state: string; sha256: string };
    const confirmed = file.confirmed as { sha256: string } | null;
    expect(latest.state, String(file.path)).toBe("written");
    expect(confirmed?.sha256, String(file.path)).toBe(latest.sha256);
    expect(
      (file.maybe as { sha256: string }[]).filter(
        ({ sha256 }) => sha256 !== latest.sha256,
      ),
      String(file.path),
    ).toEqual([]);
    expect(file.purgeOwed, String(file.path)).toBe(false);
  }
  expect(await deployment.all("publisherLease")).toEqual([]);
}

describe("the publisher", () => {
  test("writes the trajectory file, the mission file, the status file and the mission list in that order, each purged, and the next publish writes nothing", async () => {
    const first = await publishNow();
    expect(first.outcome).toBe("published");
    const keys = inOrder(cloudflare.requests)
      .filter(({ kind }) => kind === "put")
      .map(({ key }) => key);
    expect(keys).toHaveLength(4);
    expect(isTrajectory(keys[0] ?? "")).toBe(true);
    expect(keys.slice(1)).toEqual([MISSION_KEY, STATUS_KEY, LIST_KEY]);
    expect(
      inOrder(cloudflare.requests).map(
        ({ kind, key, origin }) => `${kind} ${key} ${String(origin)}`,
      ),
    ).toEqual(
      keys.flatMap((key) => [
        `put ${key} null`,
        `purge ${key} null`,
        `purge ${key} ${SITE}`,
      ]),
    );
    expect(
      inOrder(cloudflare.requests)
        .filter(({ createOnly }) => createOnly)
        .map(({ key }) => key),
    ).toEqual([keys[0]]);
    expect(first.requests).toEqual({ writes: 4, purges: 8 });
    await storeAgreesWithBucket();
    reference = new Map(cloudflare.objects);

    cloudflare.requests = [];
    const again = await publishNow();
    expect(again.outcome).toBe("unchanged");
    expect(inOrder(cloudflare.requests)).toEqual([]);
    expect(await alertsOf()).toEqual([]);
  });

  test("a publish stopped at any step leaves the store saying what may be in the bucket, and the next publish repairs it", async () => {
    expect(reference.size).toBe(4);
    for (const point of STOP_POINTS) {
      await deployment.clearTables();
      cloudflare.reset();
      const stopped = await publishNow(point);
      expect(stopped.outcome, point).toBe("stopped");
      // Nothing the store holds says a file is in the bucket that is not.
      for (const file of await deployment.all("publishedFiles")) {
        const confirmed = file.confirmed as { sha256: string } | null;
        if (confirmed !== null) {
          expect(cloudflare.objects.has(`v1/${String(file.path)}`), point).toBe(
            true,
          );
        }
      }
      // While its lease stands, nothing else publishes.
      expect((await publishNow()).outcome, point).toBe("busy");

      await leaseRunsOut();
      const repaired = await publishNow();
      expect(["published", "unchanged"], point).toContain(repaired.outcome);
      expect(new Map(cloudflare.objects), point).toEqual(reference);
      await storeAgreesWithBucket();
      // The maintainer is told the publish never finished.
      expect(await alertsOf(), point).toEqual([
        { source: "publisher", kind: "notWritten", link: MISSION },
      ]);
      if (point === "trajectoryFile:sent") {
        // Its create-only write had landed: R2 refused the next as taken,
        // which the publisher read as its own.
        const puts = inOrder(cloudflare.requests).filter(
          ({ kind, key }) => kind === "put" && isTrajectory(key),
        );
        expect(
          puts.map(({ status }) => status),
          point,
        ).toEqual([200, 412]);
      }
      if (point === "beforeFinish") {
        expect(repaired.outcome, point).toBe("unchanged");
      }
    }
  });

  test("a write R2 does not answer is sent again with the same bytes, and a create-only write that had landed reads as written", async () => {
    cloudflare.fault("storeThenDrop", isTrajectory);
    cloudflare.fault("storeThenDrop", (key) => key === STATUS_KEY);
    const report = await publishNow();
    expect(report.outcome).toBe("published");
    const puts = inOrder(cloudflare.requests).filter(
      ({ kind }) => kind === "put",
    );
    expect(
      puts.map(({ key, status }) => [
        isTrajectory(key) ? "trajectory" : key,
        status,
      ]),
    ).toEqual([
      ["trajectory", null],
      ["trajectory", 412],
      [MISSION_KEY, 200],
      [STATUS_KEY, null],
      [STATUS_KEY, 200],
      [LIST_KEY, 200],
    ]);
    expect(new Map(cloudflare.objects)).toEqual(reference);
    // Each written in the end; the status file's request that got no
    // answer may still commit, which the fence guards, not the lease.
    expect(report.guardedUntil).toBeGreaterThan(Date.now());
    await storeAgreesWithBucket();
    expect(await alertsOf()).toEqual([]);
  });

  test("a publish whose write got no answer gives up its lease, and the next publish writes that file again at once", async () => {
    cloudflare.fault("storeThenDrop", (key) => key === STATUS_KEY, 3);
    const report = await publishNow();
    expect(report.outcome).toBe("notWritten");
    expect(report.guardedUntil).toBeGreaterThan(Date.now());
    expect(report.files.map(({ action }) => action)).toEqual([
      "written",
      "written",
      "unconfirmed",
    ]);
    expect(
      inOrder(cloudflare.requests).filter(({ key }) => key === STATUS_KEY),
    ).toHaveLength(3);
    // No lease waits the requests out: the fence keeps the bytes among
    // those that may be in the bucket, so the next publish writes again.
    expect(await deployment.all("publisherLease")).toEqual([]);
    cloudflare.requests = [];
    const next = await publishNow();
    expect(next.outcome).toBe("published");
    expect(
      inOrder(cloudflare.requests)
        .filter(({ kind }) => kind === "put")
        .map(({ key }) => key),
    ).toEqual([STATUS_KEY, LIST_KEY]);
    expect(new Map(cloudflare.objects)).toEqual(reference);
    await storeAgreesWithBucket();
    // The lease it waited out was no publish that died: no alert says so.
    expect((await alertsOf()).map(({ kind }) => kind)).toEqual([
      "notWritten",
      "recovered",
    ]);
  });

  test("a 503 after a first try with no answer leaves the bytes perhaps in the bucket and the lease to run out", async () => {
    cloudflare.fault("storeThenDrop", (key) => key === STATUS_KEY);
    cloudflare.fault("serviceUnavailable", (key) => key === STATUS_KEY, 2);
    const report = await publishNow();
    expect(report.outcome).toBe("notWritten");
    expect(report.guardedUntil).toBeGreaterThan(Date.now());
    expect(report.files.map(({ action }) => action)).toEqual([
      "written",
      "written",
      "unconfirmed",
    ]);
    expect(
      inOrder(cloudflare.requests)
        .filter(({ key }) => key === STATUS_KEY)
        .map(({ status }) => status),
    ).toEqual([null, 503, 503]);
    const status = (await deployment.all("publishedFiles")).find(
      ({ path }) => path === `missions/${MISSION}/status.json`,
    );
    expect((status?.maybe as unknown[]).length).toBe(1);
    expect((await publishNow()).outcome).toBe("published");
    expect(new Map(cloudflare.objects)).toEqual(reference);
    await storeAgreesWithBucket();
  });

  test("a 503 as the only answer is no proof of nothing written: a trajectory file R2 kept is then read as written, not as another's", async () => {
    cloudflare.fault("storeThenServiceUnavailable", isTrajectory);
    const report = await publishNow();
    expect(report.outcome).toBe("published");
    // A trajectory file is sent create-only, so a late commit can write
    // nothing over it: no fence.
    expect(report.guardedUntil).toBeNull();
    expect(
      inOrder(cloudflare.requests)
        .filter(({ kind, key }) => kind === "put" && isTrajectory(key))
        .map(({ status }) => status),
    ).toEqual([503, 412]);
    expect(new Map(cloudflare.objects)).toEqual(reference);
    await storeAgreesWithBucket();

    // Three 503s, nothing kept: unconfirmed, and still perhaps there.
    await deployment.clearTables();
    cloudflare.reset();
    cloudflare.fault("serviceUnavailable", isTrajectory, 3);
    const only503 = await publishNow();
    expect(only503.files.map(({ action }) => action)).toEqual([
      "unconfirmed",
      "notReached",
      "notReached",
    ]);
    expect(only503.guardedUntil).toBeNull();
    const [trajectory] = await deployment.all("publishedFiles");
    expect((trajectory?.maybe as unknown[]).length).toBe(1);
    await leaseRunsOut();
    expect((await publishNow()).outcome).toBe("published");
    expect(new Map(cloudflare.objects)).toEqual(reference);
  });

  test("an object this publisher never wrote at a trajectory file's key is refused on two publishes in a row", async () => {
    const [trajectoryKey] = [...reference.keys()].filter(isTrajectory);
    cloudflare.objects.set(trajectoryKey ?? "", "not this publisher's");
    for (const publish of [1, 2]) {
      const report = await publishNow();
      expect(report.outcome, `publish ${String(publish)}`).toBe("notWritten");
    }
    expect(
      inOrder(cloudflare.requests).map(
        ({ kind, status }) => `${kind} ${String(status)}`,
      ),
    ).toEqual(["put 412", "put 412"]);
    expect(cloudflare.objects.get(trajectoryKey ?? "")).toBe(
      "not this publisher's",
    );
    expect(cloudflare.objects.has(STATUS_KEY)).toBe(false);
    const [row] = await deployment.all("publishedFiles");
    expect(row?.confirmed).toBeNull();
    expect(row?.maybe).toEqual([]);
  });

  test("a publish whose lease was taken over can record nothing more", async () => {
    const stopped = await publishNow("begun");
    const staleRunId = stopped.runId ?? "";
    expect(staleRunId).not.toBe("");
    await leaseRunsOut();
    expect((await publishNow()).outcome).toBe("published");
    const path = `missions/${MISSION}/status.json`;
    const before = await deployment.all("publishedFiles");
    await expect(
      deployment.mutation(internal.publisherRecords.recordWrite, {
        runId: staleRunId,
        path,
        result: "notWritten",
        purged: false,
        at: Date.now(),
      }),
    ).rejects.toThrow(/no longer holds the publisher's lease/);
    await expect(
      deployment.mutation(internal.publisherRecords.finish, {
        runId: staleRunId,
        missionId: MISSION,
        startedAt: 0,
        found: [],
        clean: true,
        outcome: "published",
        at: Date.now(),
      }),
    ).rejects.toThrow(/no longer holds the publisher's lease/);
    expect(await deployment.all("publishedFiles")).toEqual(before);
  });

  test("a purge Cloudflare takes for one copy and not for the site's is retried alone, whole, and owed to the next publish if it still fails", async () => {
    cloudflare.fault(
      "purgeRefused",
      (key, origin) => key === STATUS_KEY && origin === SITE,
      3,
    );
    const report = await publishNow();
    expect(report.outcome).toBe("published");
    expect(
      inOrder(cloudflare.requests)
        .filter(({ key }) => key === STATUS_KEY)
        .map(
          ({ kind, origin, status }) =>
            `${kind} ${String(origin)} ${String(status)}`,
        ),
    ).toEqual([
      "put null 200",
      ...Array.from({ length: 3 }, () => [
        "purge null 200",
        `purge ${SITE} 400`,
      ]).flat(),
    ]);
    // Each try of the purge is two requests, one per copy.
    expect(report.requests).toEqual({ writes: 4, purges: 12 });
    expect(report.found).toEqual([
      {
        kind: "notPurged",
        message: `Cloudflare did not take the purge of ${STATUS_KEY} after 3 tries: at the last, the cached copy for Origin ${SITE} failed with status 400, code 1012. The file is written; the next publish of the mission purges every copy again.`,
      },
    ]);
    // Written all the same, and the list after it.
    expect(new Map(cloudflare.objects)).toEqual(reference);
    const status = (await deployment.all("publishedFiles")).find(
      ({ path }) => path === `missions/${MISSION}/status.json`,
    );
    expect(status?.purgeOwed).toBe(true);
    expect(await alertsOf()).toEqual([
      { source: "publisher", kind: "notPurged", link: MISSION },
    ]);

    cloudflare.requests = [];
    const next = await publishNow();
    expect(next.outcome).toBe("unchanged");
    expect(
      inOrder(cloudflare.requests).map(
        ({ kind, key, origin }) => `${kind} ${key} ${String(origin)}`,
      ),
    ).toEqual([`purge ${STATUS_KEY} null`, `purge ${STATUS_KEY} ${SITE}`]);
    expect(next.requests).toEqual({ writes: 0, purges: 2 });
    await storeAgreesWithBucket();
    expect((await alertsOf()).map(({ kind }) => kind)).toEqual([
      "notPurged",
      "recovered",
    ]);
  });

  test("a file R2 refuses ends the sequence, alerts the maintainer, and the next publish writes what is left", async () => {
    cloudflare.fault("accessDenied", (key) => key === MISSION_KEY);
    const report = await publishNow();
    expect(report.outcome).toBe("notWritten");
    expect(report.files.map(({ action }) => action)).toEqual([
      "written",
      "notWritten",
      "notReached",
    ]);
    // The trajectory file is in the bucket, and nothing names it yet.
    expect([...cloudflare.objects.keys()].filter(isTrajectory)).toHaveLength(1);
    expect(cloudflare.objects.has(STATUS_KEY)).toBe(false);
    expect(await alertsOf()).toEqual([
      { source: "publisher", kind: "notWritten", link: MISSION },
    ]);

    cloudflare.requests = [];
    const next = await publishNow();
    expect(next.outcome).toBe("published");
    expect(
      inOrder(cloudflare.requests)
        .filter(({ kind }) => kind === "put")
        .map(({ key }) => key),
    ).toEqual([MISSION_KEY, STATUS_KEY, LIST_KEY]);
    expect(new Map(cloudflare.objects)).toEqual(reference);
    await storeAgreesWithBucket();
    expect((await alertsOf()).map(({ kind }) => kind)).toEqual([
      "notWritten",
      "recovered",
    ]);
  });

  test("a mission list with too many writes that may have landed is cleared by hand once the lease has run out, and the content found is purged", async () => {
    expect((await publishNow()).outcome).toBe("published");
    // A publish of Roman dies once its mission list is sent: the bucket
    // holds the new list, which the store says only may have landed.
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    const roman = await deployment.action(internal.publisher.publishNow, {
      missionId: "roman",
      stopAfter: "missionList:sent",
    });
    expect(roman.outcome).toBe("stopped");
    const inBucket = cloudflare.objects.get(LIST_KEY) ?? "";
    const found = createHash("sha256").update(inBucket).digest("hex");
    const listRow = async () =>
      (await deployment.all("publishedFiles")).find(
        ({ path }) => path === "missions.json",
      );
    const row = await listRow();
    const [landed] = row?.maybe as Record<string, unknown>[];
    expect(landed?.sha256).toBe(found);
    // And nineteen more, as hours of R2 not answering would leave.
    await deployment.patch("publishedFiles", [String(row?._id)], {
      maybe: [
        landed,
        ...Array.from({ length: 19 }, (_, i) => ({
          ...landed,
          sha256: String(i).padStart(64, "0"),
        })),
      ],
    });
    const clear = (path: string, bucketHolds: string) =>
      deployment.mutation(internal.publisherRecords.clearPossiblyLanded, {
        path,
        bucketHolds,
        by: "maintainer",
        reason: "test",
      });
    await expect(clear("missions.json", found)).rejects.toThrow(
      /holds the publisher's lease/,
    );
    await leaseRunsOut();
    // A trajectory file's path is refused, whatever is said of it.
    const [trajectoryKey] = [...cloudflare.objects.keys()].filter(isTrajectory);
    await expect(
      clear((trajectoryKey ?? "").replace(/^v1\//, ""), "nothing"),
    ).rejects.toThrow(/is a trajectory file/);
    // The lease that ran out is still there, and refuses nothing.
    expect(await deployment.all("publisherLease")).toHaveLength(1);
    expect(await clear("missions.json", found)).toEqual({ cleared: 20 });
    const cleared = await listRow();
    expect((cleared?.confirmed as { sha256: string }).sha256).toBe(found);
    expect(cleared?.maybe).toEqual([]);
    expect(cleared?.purgeOwed).toBe(true);

    // The next publish takes the lease over, purges the list's address,
    // every copy, and has nothing to write.
    cloudflare.requests = [];
    const next = await publishNow();
    expect(next.outcome).toBe("unchanged");
    expect(
      inOrder(cloudflare.requests).map(
        ({ kind, key, origin }) => `${kind} ${key} ${String(origin)}`,
      ),
    ).toEqual([`purge ${LIST_KEY} null`, `purge ${LIST_KEY} ${SITE}`]);
    expect(cloudflare.objects.get(LIST_KEY)).toBe(inBucket);
    await storeAgreesWithBucket();
    // The maintainer is told the publish of Roman never finished.
    expect(await alertsOf()).toEqual([
      { source: "publisher", kind: "notWritten", link: "roman" },
    ]);
  });

  test("Roman kept Active through the table publishes the status file pinned in Node, and ended by the command, an Ended one", async () => {
    const roman = () =>
      deployment.action(internal.publisher.publishNow, { missionId: "roman" });
    const statusKey = "v1/missions/roman/status.json";
    // Unseeded, Roman's entry in data/settings.json would be lost.
    expect((await roman()).outcome).toBe("refused");
    expect(cloudflare.objects.has(statusKey)).toBe(false);

    expect(
      await deployment.mutation(internal.missionSettings.seedFromFile, {}),
    ).toMatchObject({ seeded: [{ missionId: "roman", entry: "keep-active" }] });
    await deployment.query(internal.missionSettings.checkFile, {});
    expect((await roman()).outcome).toBe("published");
    // The status file of packages/site/published-bytes.test.ts's table:
    // Roman is Active at any instant after T-zero while kept Active.
    const digest = () =>
      createHash("sha256")
        .update(cloudflare.objects.get(statusKey) ?? "")
        .digest("hex")
        .slice(0, 16);
    expect(digest()).toBe("045dd528268176f1");

    const ended = await deployment.mutation(internal.missionSettings.change, {
      missionId: "roman",
      lifecycle: "end",
      endsAt: "2026-11-15T00:00:00Z",
      decided: { by: "maintainer", on: "2026-11-15", words: "End it" },
    });
    expect(ended.publish.needed).toBe(true);
    expect(ended.settingsFile.agrees).toBe(false);
    await expect(
      deployment.query(internal.missionSettings.checkFile, {}),
    ).rejects.toThrow(/roman: the table says end at 2026-11-15T00:00:00Z/);

    const report = await roman();
    expect(report.outcome).toBe("published");
    expect(report.lifecycleState).toBe("Ended");
    expect(
      (
        JSON.parse(cloudflare.objects.get(statusKey) ?? "") as {
          lifecycleState: string;
        }
      ).lifecycleState,
    ).toBe("Ended");
    // Only the status file and the list changed.
    expect(report.files.map(({ kind, action }) => `${kind} ${action}`)).toEqual(
      [
        "trajectoryFile unchanged",
        "missionFile unchanged",
        "statusFile written",
        "missionList written",
      ],
    );
    const history = await deployment.query(internal.missionSettings.history, {
      missionId: "roman",
    });
    expect(
      history.map(({ from, lifecycle }) => `${from} ${lifecycle.kind}`),
    ).toEqual(["settingsFile keep-active", "command end"]);
  });

  test("the command says a publish is needed while a status file it does not account for may be in the bucket", async () => {
    const roman = () =>
      deployment.action(internal.publisher.publishNow, { missionId: "roman" });
    const statusKey = "v1/missions/roman/status.json";
    const lifecycle = (args: {
      lifecycle: "keep-active" | "end";
      words: string;
    }) =>
      deployment.mutation(internal.missionSettings.change, {
        missionId: "roman",
        lifecycle: args.lifecycle,
        ...(args.lifecycle === "end" ? { endsAt: "2026-11-15T00:00:00Z" } : {}),
        decided: { by: "maintainer", on: "2026-11-16", words: args.words },
      });
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    expect((await roman()).outcome).toBe("published");
    expect(
      (await lifecycle({ lifecycle: "end", words: "End it" })).publish.needed,
    ).toBe(true);

    // R2 keeps the Ended status file and never answers: the store can only
    // say it may have landed, and the bucket says Ended.
    cloudflare.fault("storeThenDrop", (key) => key === statusKey, 3);
    const unconfirmed = await roman();
    expect(unconfirmed.outcome).toBe("notWritten");
    expect(unconfirmed.guardedUntil).toBeGreaterThan(Date.now());
    expect(
      (
        JSON.parse(cloudflare.objects.get(statusKey) ?? "") as {
          lifecycleState: string;
        }
      ).lifecycleState,
    ).toBe("Ended");

    // Back to Active: the confirmed status file was made with that, but the
    // Ended one may be what the bucket holds, so a publish is needed.
    const back = await lifecycle({ lifecycle: "keep-active", words: "Back" });
    expect(back.publish.needed).toBe(true);
    expect(back.publish.reason).toContain("may have landed");

    await leaseRunsOut();
    // The unsettled Ended file is sent again first, alone, so that a run of
    // writes R2 does not answer cannot fill the path (`statusToResend`);
    // the next publish writes the Active one.
    const resent = await roman();
    expect(resent.outcome).toBe("published");
    expect(resent.reason).toContain("sent again");
    expect(
      (
        JSON.parse(cloudflare.objects.get(statusKey) ?? "") as {
          lifecycleState: string;
        }
      ).lifecycleState,
    ).toBe("Ended");
    expect((await roman()).outcome).toBe("published");
    expect(
      (
        JSON.parse(cloudflare.objects.get(statusKey) ?? "") as {
          lifecycleState: string;
        }
      ).lifecycleState,
    ).toBe("Active");
    // The Ended file's request that got no answer may still commit, so the
    // fence keeps it among what may be in the bucket, and a publish is
    // still needed.
    const fenced = await lifecycle({
      lifecycle: "keep-active",
      words: "Still",
    });
    expect(fenced.publish.needed).toBe(true);
    expect(fenced.publish.reason).toContain("may have landed");
    // Once it can no longer commit, the next publish writes the Active
    // file once more, and every status file that may be there is
    // accounted for.
    await fenceRunsOut();
    expect((await roman()).outcome).toBe("published");
    const again = await lifecycle({ lifecycle: "keep-active", words: "Again" });
    expect(again.publish.needed).toBe(false);
  });

  test("a mission list R2 refused leaves the command saying needed only while the list in the bucket gives another state", async () => {
    const roman = () =>
      deployment.action(internal.publisher.publishNow, { missionId: "roman" });
    const statusKey = "v1/missions/roman/status.json";
    const state = (key: string) => {
      const file = JSON.parse(cloudflare.objects.get(key) ?? "") as {
        lifecycleState?: string;
        missions?: { missionId: string; lifecycleState: string }[];
      };
      return (
        file.lifecycleState ??
        file.missions?.find(({ missionId }) => missionId === "roman")
          ?.lifecycleState
      );
    };
    const lifecycle = (args: {
      lifecycle: "keep-active" | "end";
      words: string;
    }) =>
      deployment.mutation(internal.missionSettings.change, {
        missionId: "roman",
        lifecycle: args.lifecycle,
        ...(args.lifecycle === "end" ? { endsAt: "2026-11-15T00:00:00Z" } : {}),
        decided: { by: "maintainer", on: "2026-11-16", words: args.words },
      });
    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    expect((await roman()).outcome).toBe("published");
    await lifecycle({ lifecycle: "end", words: "End it" });

    // R2 refuses the list outright: the status file says Ended, the list
    // in the bucket Active.
    cloudflare.fault("accessDenied", (key) => key === LIST_KEY, 1);
    expect((await roman()).outcome).toBe("notWritten");
    expect([state(statusKey), state(LIST_KEY)]).toEqual(["Ended", "Active"]);
    const again = await lifecycle({ lifecycle: "end", words: "End it again" });
    expect(again.publish.needed).toBe(true);
    expect(again.publish.reason).toContain("mission list in the bucket gives");

    // Back to Active: the status file is written, the list is unchanged,
    // and the two agree, though the refused write is still its latest.
    await lifecycle({ lifecycle: "keep-active", words: "Back" });
    const back = await roman();
    expect(back.outcome).toBe("published");
    expect(
      back.files.map(({ kind, action }) => `${kind} ${action}`).slice(2),
    ).toEqual(["statusFile written", "missionList unchanged"]);
    expect([state(statusKey), state(LIST_KEY)]).toEqual(["Active", "Active"]);
    const settled = await lifecycle({
      lifecycle: "keep-active",
      words: "Still",
    });
    expect(settled.publish.needed).toBe(false);
  });

  test("Convex's default runtime publishes the eighteen files with the bytes pinned in Node", async () => {
    // A copy of PINNED in packages/site/published-bytes.test.ts, which pins
    // the files in Node and runs in `pnpm check`; change this with it. It is
    // copied, not imported: that file is a test, which importing would run,
    // and exports nothing, and the site is not a dependency of this package.
    const pinned: Record<string, string> = {
      "missions/artemis-i/mission.json": "0b27c9a0a8f22fcc",
      "missions/artemis-i/status.json": "f6ed82ac8f889a59",
      "missions/artemis-i/trajectories-1-002a235bb6c738.json":
        "b964c57afdd4f044",
      "missions/artemis-ii/mission.json": "eac313400582bc7f",
      "missions/artemis-ii/status.json": "81b5ed05bac2e5e9",
      "missions/artemis-ii/trajectories-1-081f591179c7d6.json":
        "0a6abf2207c9f0f6",
      "missions/nrol97/mission.json": "533945222da2def2",
      "missions/nrol97/status.json": "6e0b381ef4708ace",
      "missions/nrol97/trajectories-1-000eb21f14610f.json": "e949fbbe5415359d",
      "missions/roman/mission.json": "a5ca4d2dfb4f0dc9",
      "missions/roman/status.json": "045dd528268176f1",
      "missions/roman/trajectories-1-0729ac4cc3ad1a.json": "773d8847f0f9e4ca",
      "missions/sl-10-42/mission.json": "2606507d955df81a",
      "missions/sl-10-42/status.json": "b1c0021db76f9f22",
      "missions/sl-10-42/trajectories-1-093968d44fba16.json":
        "b33571676f4c480c",
      "missions/starship-flight-15/mission.json": "87d74baf1f733ec3",
      "missions/starship-flight-15/status.json": "4207d737cce587c8",
      "missions/starship-flight-15/trajectories-1-1ebdb39c704bd1.json":
        "b27e947152d350a3",
      "missions/starship-flight-16/mission.json": "4effe1a57e28dfde",
      "missions/starship-flight-16/status.json": "d3cd46ecfcdb8476",
      "missions/starship-flight-16/trajectories-1-0f096e4248d60c.json":
        "12252455740fa480",
    };
    const made: Record<string, string> = {};
    for (const missionId of [
      "artemis-i",
      "artemis-ii",
      "nrol97",
      "roman",
      "sl-10-42",
      "starship-flight-15",
      "starship-flight-16",
    ]) {
      // At the instant the table is taken at, the dry run's default.
      const dry = await deployment.action(internal.publisher.dryRun, {
        missionId,
        runs: 2,
      });
      expect(dry.allRunsAgree, missionId).toBe(true);
      for (const { path, sha256First16 } of dry.files)
        made[path] = sha256First16;
    }
    expect(made).toEqual(pinned);
  });

  test("a dry run makes the files several times and writes nothing", async () => {
    const dry = (await deployment.action(internal.publisher.dryRun, {
      missionId: MISSION,
      runs: 3,
    })) as {
      runs: number;
      allRunsAgree: boolean;
      files: { path: string; bytes: number; sha256: string }[];
      msEach: number[];
    };
    expect(dry.runs).toBe(3);
    expect(dry.allRunsAgree).toBe(true);
    expect(
      dry.files.map(({ path }) =>
        path.replace(/trajectories-.*/, "trajectories"),
      ),
    ).toEqual([
      `missions/${MISSION}/trajectories`,
      `missions/${MISSION}/mission.json`,
      `missions/${MISSION}/status.json`,
    ]);
    expect(inOrder(cloudflare.requests)).toEqual([]);
    expect(await deployment.all("publishedFiles")).toEqual([]);
  });
});
