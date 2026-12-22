// publisher:publishNow's real handlers on the in-memory deployment in
// fake-convex.ts, with fetch stubbed as a bucket and a purge API that keep
// what they are sent: no network. The sequences in which a publish stops
// part-way, R2 gives no answer, or a lease is taken over, run on Convex's
// local backend (test/real-backend/publisher.real.ts).
import {
  serializeMissionList,
  type MissionListEntry,
} from "@open-launch-tracker/flight-model";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import nrol97Record from "../../../data/missions/nrol97.json";
import { internal } from "../convex/_generated/api";
import type { PublishReport } from "../convex/publisher";
import { FakeConvex } from "./fake-convex";

/**
 * NROL-97's record, as the publisher imports it: a test changes it in
 * place, as an edit of the data folder would, and it is put back after
 * each test.
 */
const record = nrol97Record as unknown as {
  vehicles: { id: string; plannedEndPoint?: unknown }[];
  events: { name: string; missionClockSeconds?: number }[];
};
const recordAsItWas = structuredClone(nrol97Record);
const eventOf = (name: string) => {
  const event = record.events.find((one) => one.name === name);
  if (event === undefined) throw new Error(`NROL-97 has no ${name}`);
  return event;
};

const R2 = "http://127.0.0.1:9001";
const API = "http://127.0.0.1:9002";
const BUCKET = "olt-test-published";
const SITE = "https://site.example.org";

/** The stand-in bucket: what each key holds, and every request, in order. */
let objects: Map<string, string>;
let requests: { kind: "put" | "purge"; key: string; origin?: string | null }[];
let convex: FakeConvex;
/** Keys whose create-only writes R2 refuses as taken, as if another had written them. */
let foreign: (key: string) => boolean;
/** Keys R2 refuses with 403, a definite refusal. */
let failing: (key: string) => boolean;
/** Keys whose purge Cloudflare refuses, for the copy of each `Origin` (null for none). */
let unpurgeable: (key: string, origin: string | null) => boolean;
/** Called as each PUT arrives. */
let onPut: (key: string) => void;

beforeEach(() => {
  objects = new Map();
  requests = [];
  foreign = () => false;
  failing = () => false;
  unpurgeable = () => false;
  onPut = () => undefined;
  for (const [name, value] of Object.entries({
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_BUCKET: BUCKET,
    R2_ACCESS_KEY_ID: "test-access-key-id",
    R2_SECRET_ACCESS_KEY: "test-secret",
    CLOUDFLARE_ZONE_ID: "fedcba9876543210fedcba9876543210",
    CLOUDFLARE_PURGE_TOKEN: "test-token",
    PUBLISHED_FILES_ORIGIN: "https://data.example.org",
    SITE_ORIGINS: SITE,
    R2_ENDPOINT: R2,
    CLOUDFLARE_API_BASE_URL: API,
  })) {
    vi.stubEnv(name, value);
  }
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    if (url.startsWith(`${R2}/${BUCKET}/`)) {
      const key = url.slice(`${R2}/${BUCKET}/`.length);
      requests.push({ kind: "put", key });
      onPut(key);
      if (
        headers.get("If-None-Match") === "*" &&
        (objects.has(key) || foreign(key))
      ) {
        return Promise.resolve(
          new Response("<Error><Code>PreconditionFailed</Code></Error>", {
            status: 412,
          }),
        );
      }
      if (failing(key)) {
        return Promise.resolve(
          new Response("<Error><Code>AccessDenied</Code></Error>", {
            status: 403,
          }),
        );
      }
      objects.set(key, new TextDecoder().decode(init.body as Uint8Array));
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    const { files } = JSON.parse(init.body as string) as {
      files: (string | { url: string; headers: { Origin: string } })[];
    };
    const [file] = files;
    const address = typeof file === "string" ? file : (file?.url ?? "");
    const origin = typeof file === "object" ? file.headers.Origin : null;
    const key = address.replace("https://data.example.org/", "");
    requests.push({ kind: "purge", key, origin });
    const taken = !unpurgeable(key, origin);
    return Promise.resolve(
      new Response(
        JSON.stringify({
          success: taken,
          errors: taken ? [] : [{ code: 1012 }],
        }),
        { status: taken ? 200 : 400 },
      ),
    );
  });
  convex = new FakeConvex();
});

afterEach(() => {
  // The tests change only the record's vehicles and events, which this
  // replaces whole.
  Object.assign(record, structuredClone(recordAsItWas));
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const isTrajectory = (key: string) => key.includes("/trajectories-");
const rowOf = (kind: string) =>
  convex.db.all("publishedFiles").find((row) => row.kind === kind);

const publishNow = async (missionId: string) =>
  (await convex.action(internal.publisher.publishNow, {
    missionId,
  })) as PublishReport;

const statusOf = (missionId: string) =>
  JSON.parse(objects.get(`v1/missions/${missionId}/status.json`) ?? "null") as {
    lifecycleState: string;
    missionFileRevision: number;
    trajectoryFile: {
      path: string;
      revision: number;
      upgraded: { vehicleId: string; revision: number }[];
    };
  };

// The tests and the block given 30_000 ms below are heavy: each publishes
// Roman's trajectories more than once, 1.6 to 3.6 s alone, and vitest's
// default 5 s fails under load from parallel checks.
describe("publishNow", () => {
  test("writes the trajectory file, the mission file, the status file and the mission list in that order, each purged, and the next publish writes nothing", async () => {
    const report = await publishNow("nrol97");
    expect(report.outcome).toBe("published");
    const status = statusOf("nrol97");
    const trajectoryKey = `v1/${status.trajectoryFile.path}`;
    const written = [
      trajectoryKey,
      "v1/missions/nrol97/mission.json",
      "v1/missions/nrol97/status.json",
      "v1/missions.json",
    ];
    expect(requests).toEqual(
      written.flatMap((key) => [
        { kind: "put", key },
        { kind: "purge", key, origin: null },
        { kind: "purge", key, origin: SITE },
      ]),
    );
    expect(report.requests).toEqual({ writes: 4, purges: 8 });
    expect(status.trajectoryFile).toMatchObject({ revision: 1, upgraded: [] });
    expect(JSON.parse(objects.get("v1/missions.json") ?? "")).toMatchObject({
      missions: [{ missionId: "nrol97", lifecycleState: "Ended" }],
    });

    // Its entry unchanged and the list settled: the mission list is
    // neither read nor written.
    requests = [];
    const again = await publishNow("nrol97");
    expect(again.outcome).toBe("unchanged");
    expect(requests).toEqual([]);
    expect(again.files.map(({ kind, action }) => `${kind} ${action}`)).toEqual([
      "trajectoryFile unchanged",
      "missionFile unchanged",
      "statusFile unchanged",
    ]);
  });

  test("applies the mission's entry in the table of mission settings, and lists every mission published", async () => {
    await publishNow("nrol97");
    // Unseeded, Roman would lose its entry in data/settings.json:
    // refused, with nothing written.
    const unseeded = await publishNow("roman");
    expect(unseeded.outcome).toBe("refused");
    expect(unseeded.reason).toContain("missionSettings:seedFromFile");
    expect(objects.has("v1/missions/roman/status.json")).toBe(false);

    await convex.mutation(internal.missionSettings.seedFromFile, {});
    const report = await publishNow("roman");
    // The seeded entry keeps Roman Active until the maintainer ends it.
    expect(report.lifecycleState).toBe("Active");
    expect(statusOf("roman").lifecycleState).toBe("Active");
    expect(
      (
        JSON.parse(objects.get("v1/missions.json") ?? "") as {
          missions: { missionId: string }[];
        }
      ).missions.map(({ missionId }) => missionId),
    ).toEqual(["nrol97", "roman"]);
  });

  test("a list write refused, or never begun, after the entry was stored is written by the next publish, not skipped over", async () => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    expect((await publishNow("roman")).lifecycleState).toBe("Active");
    const listedState = () =>
      (
        JSON.parse(objects.get("v1/missions.json") ?? "") as {
          missions: { missionId: string; lifecycleState: string }[];
        }
      ).missions.find(({ missionId }) => missionId === "roman")?.lifecycleState;
    const end = (words: string) =>
      convex.mutation(internal.missionSettings.change, {
        missionId: "roman",
        lifecycle: "end",
        endsAt: "2026-11-15T00:00:00Z",
        decided: { by: "maintainer", on: "2026-11-21", words },
      }) as Promise<{ publish: { needed: boolean } }>;

    // Refused: R2 answers 403 for the list, after its entry was stored.
    await end("End it");
    failing = (key) => key === "v1/missions.json";
    expect((await publishNow("roman")).outcome).toBe("notWritten");
    expect(statusOf("roman").lifecycleState).toBe("Ended");
    expect(listedState()).toBe("Active");
    failing = () => false;
    const refused = await publishNow("roman");
    expect(refused.files.at(-1)).toMatchObject({
      kind: "missionList",
      action: "written",
    });
    expect(listedState()).toBe("Ended");
    expect((await end("End it, as I said")).publish.needed).toBe(false);

    // An entry changed beyond its lifecycle state, which the list's row
    // does not record: NROL-97 renamed, refused, then never sent.
    await publishNow("nrol97");
    const nameOf = () =>
      (
        JSON.parse(objects.get("v1/missions.json") ?? "") as {
          missions: { missionId: string; name: string }[];
        }
      ).missions.find(({ missionId }) => missionId === "nrol97")?.name;
    const title = (record as unknown as { mission: { title: string } }).mission;
    title.title = "NROL-97, renamed";
    failing = (key) => key === "v1/missions.json";
    expect((await publishNow("nrol97")).outcome).toBe("notWritten");
    failing = () => false;
    await publishNow("nrol97");
    expect(nameOf()).toBe("NROL-97, renamed");

    // Never begun: the publish dies once its entry is stored, before the
    // list's write begins; the next takes its lease over.
    title.title = "NROL-97, renamed again";
    const stopped = (await convex.action(internal.publisher.publishNow, {
      missionId: "nrol97",
      stopAfter: "missionList:entriesStored",
    })) as PublishReport;
    expect(stopped.outcome).toBe("stopped");
    expect(nameOf()).toBe("NROL-97, renamed");
    await convex.db.transaction(async () => {
      const { db } = convex.db.ctx();
      for (const { _id } of convex.db.all("publisherLease")) {
        await db.patch(_id, { expiresAt: 0 });
      }
    });
    const neverBegun = await publishNow("nrol97");
    expect(neverBegun.files.map(({ kind }) => kind)).toContain("missionList");
    expect(nameOf()).toBe("NROL-97, renamed again");

    // Once the list has landed, the next publish skips it again.
    const settled = await publishNow("nrol97");
    expect(settled.files.map(({ kind }) => kind)).not.toContain("missionList");
  });

  test("keeps every entry in a table of its own, which gives the list every mission's document gives, byte for byte, and is built from them when empty", async () => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    await publishNow("nrol97");
    await publishNow("roman");
    const listed = () =>
      serializeMissionList({
        missions: convex.db
          .all("publishedListEntries")
          .map(
            (row) =>
              Object.fromEntries(
                Object.entries(row).filter(([key]) => !key.startsWith("_")),
              ) as unknown as MissionListEntry,
          )
          .toSorted((a, b) => (a.missionId < b.missionId ? -1 : 1)),
      });
    const fromTable = serializeMissionList({
      missions: convex.db
        .all("publishedMissions")
        .map(({ listEntry }) => listEntry as MissionListEntry)
        .toSorted((a, b) => (a.missionId < b.missionId ? -1 : 1)),
    });
    expect(convex.db.all("publishedListEntries")).toHaveLength(2);
    expect(listed()).toBe(fromTable);
    expect(objects.get("v1/missions.json")).toBe(fromTable);

    // A deployment that published before the table existed: the next
    // list write builds it, and writes the same bytes.
    await convex.db.transaction(async () => {
      const { db } = convex.db.ctx();
      for (const { _id } of convex.db.all("publishedListEntries")) {
        await db.delete(_id);
      }
      // Owed, so that the list is not settled and is written again.
      await db.patch(String(rowOf("missionList")?._id), { purgeOwed: true });
    });
    requests = [];
    const report = await publishNow("roman");
    expect(report.files.at(-1)).toMatchObject({
      kind: "missionList",
      action: "unchanged",
    });
    expect(listed()).toBe(fromTable);
    expect(objects.get("v1/missions.json")).toBe(fromTable);

    // A decision given again in other words leaves Roman's status
    // file as it was, so its entry too; the list is read once more to
    // record, on the status file, the change it now stands for.
    await convex.mutation(internal.missionSettings.change, {
      missionId: "roman",
      lifecycle: "keep-active",
      decided: { by: "maintainer", on: "2026-11-21", words: "Keep it active" },
    });
    const [change] = convex.db.all("missionSettingsChanges").slice(-1);
    const again = await publishNow("roman");
    expect(again.outcome).toBe("unchanged");
    expect(again.files.map(({ kind }) => kind)).toContain("missionList");
    const romanStatus = convex.db
      .all("publishedFiles")
      .find(({ path }) => path === "missions/roman/status.json") as unknown as {
      confirmed: { status: { settingsChange: string } };
    };
    expect(romanStatus.confirmed.status.settingsChange).toBe(change?._id);

    // Entries stored before the list carried a rocket, launch site and
    // reviewed, as every entry is when that change is pushed: a mission's
    // next publish stores its own and writes the list with them, and every
    // other entry stays without them until its mission is published again.
    await convex.db.transaction(async () => {
      const { db } = convex.db.ctx();
      const before = { rocket: undefined, launchSite: undefined };
      for (const { _id } of convex.db.all("publishedListEntries")) {
        await db.patch(_id, { ...before, reviewed: undefined });
      }
      for (const { _id, listEntry } of convex.db.all("publishedMissions")) {
        await db.patch(_id, {
          listEntry: {
            ...(listEntry as object),
            ...before,
            reviewed: undefined,
          },
        });
      }
    });
    const entryOf = (missionId: string) =>
      (
        JSON.parse(objects.get("v1/missions.json") ?? "") as {
          missions: { missionId: string }[];
        }
      ).missions.find((entry) => entry.missionId === missionId);
    const filled = await publishNow("nrol97");
    expect(filled.files.at(-1)).toMatchObject({
      kind: "missionList",
      action: "written",
    });
    expect(entryOf("nrol97")).toMatchObject({
      rocket: { name: "Falcon Heavy" },
      launchSite: { name: "Launch Complex 39A" },
      reviewed: true,
    });
    expect(entryOf("roman")).not.toHaveProperty("rocket");
  });

  test("never stores an entry with only some of its rocket, launch site and reviewed, which the list's reader would refuse", async () => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    await publishNow("nrol97");
    const stored = convex.db.all("publishedListEntries");
    await expect(
      convex.mutation(internal.publisherRecords.listEntries, {
        runId: "any",
        missionId: "nrol97",
        entry: {
          missionId: "nrol97",
          name: "NROL-97",
          lifecycleState: "Upcoming",
          missionFile: "missions/nrol97/mission.json",
          rocket: { name: "Falcon Heavy" },
        },
        statusFileSha256: "",
        settingsChange: null,
      }),
    ).rejects.toThrow(
      'the entry of nrol97 gives "rocket" without "launchSite", "reviewed"',
    );
    expect(convex.db.all("publishedListEntries")).toEqual(stored);
  });

  test("a mission ended by the command is published Ended at its next publish, and the command says when a publish is needed", async () => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    expect((await publishNow("roman")).lifecycleState).toBe("Active");
    const end = (words: string) =>
      convex.mutation(internal.missionSettings.change, {
        missionId: "roman",
        lifecycle: "end",
        endsAt: "2026-11-15T00:00:00Z",
        decided: { by: "maintainer", on: "2026-11-15", words },
      }) as Promise<{ publish: { needed: boolean; reason: string } }>;
    const ended = await end("End it");
    expect(ended.publish.needed).toBe(true);
    expect(ended.publish.reason).toContain("publisher:publishNow");
    // The change reaches the files only at the next publish.
    expect(statusOf("roman").lifecycleState).toBe("Active");

    const report = await publishNow("roman");
    expect(report.lifecycleState).toBe("Ended");
    expect(statusOf("roman").lifecycleState).toBe("Ended");
    // The same lifecycle, decided again in other words: nothing to publish.
    expect((await end("End it, as I said")).publish.needed).toBe(false);
  });

  test("after a first publish that stopped once its status file was begun, the command says a publish is needed", async () => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    const change = (lifecycle: "keep-active" | "end", words: string) =>
      convex.mutation(internal.missionSettings.change, {
        missionId: "roman",
        lifecycle,
        ...(lifecycle === "end" ? { endsAt: "2026-11-15T00:00:00Z" } : {}),
        decided: { by: "maintainer", on: "2026-11-16", words },
      }) as Promise<{ publish: { needed: boolean; reason: string } }>;
    expect((await change("end", "End it")).publish.needed).toBe(false);
    // The action dies once the Ended status file's write is begun: its
    // bytes may have landed, though nothing was confirmed.
    const stopped = (await convex.action(internal.publisher.publishNow, {
      missionId: "roman",
      stopAfter: "statusFile:writeBegun",
    })) as PublishReport;
    expect(stopped.outcome).toBe("stopped");
    await convex.db.transaction(async () => {
      for (const lease of convex.db.all("publisherLease")) {
        await convex.db.ctx().db.patch(lease._id, { expiresAt: 0 });
      }
    });
    const back = await change("keep-active", "Back");
    expect(back.publish.needed).toBe(true);
    // The lease left by the dead publish says so first.
    expect(back.publish.reason).toContain("never finished");
  });

  describe("the command says a publish is needed until its change has reached the status file and the mission list, both settled", () => {
    const change = (
      lifecycle: "keep-active" | "end" | "clear",
      words: string,
    ) =>
      convex.mutation(internal.missionSettings.change, {
        missionId: "roman",
        lifecycle,
        ...(lifecycle === "end" ? { endsAt: "2026-11-15T00:00:00Z" } : {}),
        decided: { by: "maintainer", on: "2026-11-16", words },
      }) as Promise<{ publish: { needed: boolean; reason: string } }>;
    const listed = () =>
      (
        JSON.parse(objects.get("v1/missions.json") ?? "") as {
          missions: { missionId: string; lifecycleState: string }[];
        }
      ).missions.find(({ missionId }) => missionId === "roman")?.lifecycleState;

    beforeEach(async () => {
      await convex.mutation(internal.missionSettings.seedFromFile, {});
      expect((await publishNow("roman")).outcome).toBe("published");
      expect((await change("end", "End it")).publish.needed).toBe(true);
    });

    test("while the mission list did not land", async () => {
      failing = (key) => key === "v1/missions.json";
      expect((await publishNow("roman")).outcome).toBe("notWritten");
      expect(statusOf("roman").lifecycleState).toBe("Ended");
      expect(listed()).toBe("Active");
      const again = await change("end", "End it, as I said");
      expect(again.publish.needed).toBe(true);
      // The refused write leaves the confirmed list the truth: it gives
      // Roman another state than the status file does.
      expect(again.publish.reason).toContain(
        "mission list in the bucket gives roman as Active, its status file as Ended",
      );

      failing = () => false;
      expect((await publishNow("roman")).outcome).toBe("published");
      expect(listed()).toBe("Ended");
      expect((await change("end", "Ended")).publish.needed).toBe(false);
    });

    test("while the status file's purge is owed", async () => {
      unpurgeable = (key) => key.endsWith("roman/status.json");
      expect((await publishNow("roman")).outcome).toBe("published");
      const again = await change("end", "End it, as I said");
      expect(again.publish.needed).toBe(true);
      expect(again.publish.reason).toContain("purge is owed");

      unpurgeable = () => false;
      expect((await publishNow("roman")).outcome).toBe("unchanged");
      expect((await change("end", "Ended")).publish.needed).toBe(false);
    });

    test("while the mission list in the bucket does not say what it lists, until a publish finds it unchanged", async () => {
      expect((await publishNow("roman")).outcome).toBe("published");
      const list = () =>
        convex.db
          .all("publishedFiles")
          .find(({ path }) => path === "missions.json");
      // As a list confirmed before what it lists was recorded, in
      // `listed` or `listedSha256`.
      await convex.db.transaction(async () => {
        const { db } = convex.db.ctx();
        const row = list();
        const confirmed = { ...(row?.confirmed as Record<string, unknown>) };
        delete confirmed.listedSha256;
        await db.patch(String(row?._id), { confirmed });
        for (const { _id } of convex.db.all("publishedListEntries")) {
          await db.patch(_id, { confirmedListState: undefined });
        }
      });
      const unknown = await change("end", "End it, as I said");
      expect(unknown.publish.needed).toBe(true);
      expect(unknown.publish.reason).toContain("does not say which state");

      expect((await publishNow("roman")).outcome).toBe("unchanged");
      expect(
        (list()?.confirmed as { listedSha256?: string }).listedSha256,
      ).toBeDefined();
      expect(
        convex.db
          .all("publishedListEntries")
          .map(({ missionId, confirmedListState }) => [
            missionId,
            confirmedListState,
          ]),
      ).toEqual([["roman", "Ended"]]);
      expect((await change("end", "Ended")).publish.needed).toBe(false);
    });

    test("from a mission list stored before `listedSha256`, which keeps what it lists in `listed`, until the next list write records each mission's state on its own document", async () => {
      expect((await publishNow("roman")).outcome).toBe("published");
      await publishNow("nrol97");
      const list = () =>
        convex.db
          .all("publishedFiles")
          .find(({ path }) => path === "missions.json") as unknown as {
          _id: string;
          latest: Record<string, unknown>;
          confirmed: Record<string, unknown>;
        };
      const rows = () =>
        convex.db
          .all("publishedListEntries")
          .map(({ missionId, confirmedListState }) => [
            missionId,
            confirmedListState,
          ])
          .toSorted();
      expect(rows()).toEqual([
        ["nrol97", "Ended"],
        ["roman", "Ended"],
      ]);
      // The list's row as it was written before this change: what it
      // lists, in its latest and its confirmed content; nothing on each
      // mission's document.
      const listed = [
        { missionId: "nrol97", lifecycleState: "Ended" },
        { missionId: "roman", lifecycleState: "Ended" },
      ];
      await convex.db.transaction(async () => {
        const { db } = convex.db.ctx();
        const old = (content: Record<string, unknown>) => {
          const rest: Record<string, unknown> = { ...content, listed };
          delete rest.listedSha256;
          delete rest.listedChanges;
          return rest;
        };
        const row = list();
        await db.patch(row._id, {
          latest: old(row.latest),
          confirmed: old(row.confirmed),
        });
        for (const { _id } of convex.db.all("publishedListEntries")) {
          await db.patch(_id, { confirmedListState: undefined });
        }
      });
      const before = objects.get("v1/missions.json");

      // It reads: a publish of an unchanged mission skips the list, and
      // Roman's end has reached it.
      const skipped = await publishNow("roman");
      expect(skipped.outcome).toBe("unchanged");
      expect(skipped.files.map(({ kind }) => kind)).not.toContain(
        "missionList",
      );
      expect((await change("end", "Ended")).publish.needed).toBe(false);
      expect(list().confirmed.listed).toEqual(listed);

      // The next list write lists every mission's state on its document
      // once, and keeps the digest alone in the list's row.
      const title = (record as unknown as { mission: { title: string } })
        .mission;
      title.title = "NROL-97, renamed";
      const renamed = await publishNow("nrol97");
      expect(renamed.files.at(-1)).toMatchObject({
        kind: "missionList",
        action: "written",
      });
      expect(objects.get("v1/missions.json")).not.toBe(before);
      expect(list().confirmed.listed).toBeUndefined();
      expect(list().confirmed.listedSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(list().confirmed.listedChanges).toBeUndefined();
      expect(rows()).toEqual([
        ["nrol97", "Ended"],
        ["roman", "Ended"],
      ]);
      // Roman's change of settings is recorded on its status file once,
      // by a list write of the same bytes; then the list is skipped.
      expect((await publishNow("roman")).files.at(-1)).toMatchObject({
        kind: "missionList",
        action: "unchanged",
      });
      const again = await publishNow("roman");
      expect(again.files.map(({ kind }) => kind)).not.toContain("missionList");
      expect((await change("end", "Ended still")).publish.needed).toBe(false);
    });

    test("while a list confirmed before `listedSha256` has no entry for the mission, even with a status file whose state cannot be read", async () => {
      // Kept Active: no check before the list's reads the status file's
      // state, as one for an end that has passed does.
      await change("keep-active", "Keep it Active");
      expect((await publishNow("roman")).lifecycleState).toBe("Active");
      expect((await change("keep-active", "Active")).publish.needed).toBe(
        false,
      );
      await convex.db.transaction(async () => {
        const { db } = convex.db.ctx();
        const rows = convex.db.all("publishedFiles");
        const list = rows.find(({ path }) => path === "missions.json");
        const status = rows.find(
          ({ path }) => path === "missions/roman/status.json",
        );
        const confirmed: Record<string, unknown> = {
          ...(list?.confirmed as Record<string, unknown>),
          listed: [{ missionId: "nrol97", lifecycleState: "Ended" }],
        };
        delete confirmed.listedSha256;
        await db.patch(String(list?._id), { confirmed });
        const statusConfirmed = status?.confirmed as {
          status: Record<string, unknown>;
        };
        await db.patch(String(status?._id), {
          confirmed: {
            ...statusConfirmed,
            status: { ...statusConfirmed.status, text: "{}" },
          },
        });
      });
      const unlisted = await change("keep-active", "Active, as I said");
      expect(unlisted.publish.needed).toBe(true);
      expect(unlisted.publish.reason).toContain(
        "mission list in the bucket gives roman no entry",
      );
    });

    test("and an unchanged publish of a change that gives the same bytes settles it", async () => {
      // Cleared, Roman is Ended by the rule: the same status file as the
      // end before, so the next publish writes nothing.
      expect((await publishNow("roman")).lifecycleState).toBe("Ended");
      expect(
        (await change("clear", "Let the rule decide")).publish.needed,
      ).toBe(true);
      expect((await publishNow("roman")).outcome).toBe("unchanged");
      expect((await change("end", "End it again")).publish.needed).toBe(true);
      expect((await publishNow("roman")).outcome).toBe("unchanged");
      expect((await change("end", "Ended")).publish.needed).toBe(false);
    });
  });

  test("the command says an end still to come takes effect only at a publish after it, whatever its answer", async () => {
    await convex.mutation(internal.missionSettings.seedFromFile, {});
    expect((await publishNow("roman")).outcome).toBe("published");
    const endsAt = new Date(Math.ceil(Date.now() / 1000) * 1000 + 3_600_000)
      .toISOString()
      .replace(".000Z", "Z");
    const end = (words: string) =>
      convex.mutation(internal.missionSettings.change, {
        missionId: "roman",
        lifecycle: "end",
        endsAt,
        decided: { by: "maintainer", on: "2026-11-16", words },
      }) as Promise<{ publish: { needed: boolean; reason: string } }>;
    const first = await end("End it in an hour");
    expect(first.publish.needed).toBe(true);
    expect(first.publish.reason).toContain(
      `still to come: it takes effect at the first publish at or after ${endsAt}`,
    );
    // Active either way until then: the same status file.
    expect((await publishNow("roman")).outcome).toBe("unchanged");
    const again = await end("End it in an hour, as I said");
    expect(again.publish.needed).toBe(false);
    expect(again.publish.reason).toContain("still to come");
  });

  test("numbers revisions from what the store says was published, and records a superseded trajectory file as due for removal", async () => {
    await publishNow("nrol97");
    const first = statusOf("nrol97");
    // Make the store say that revision 1 of each held other content: a
    // ship trajectory that differed and a mission file that differed.
    const rows = convex.db.all("publishedFiles");
    const trajectory = rows.find(({ kind }) => kind === "trajectoryFile");
    const missionFile = rows.find(({ kind }) => kind === "missionFile");
    const older = "missions/nrol97/trajectories-1-00000000000000.json";
    const digests = trajectory?.vehicleDigests as {
      vehicleId: string;
      sha256: string;
    }[];
    await convex.db.transaction(async () => {
      const { db } = convex.db.ctx();
      await db.insert("publishedFiles", {
        ...trajectory,
        _id: undefined,
        _creationTime: undefined,
        path: older,
        vehicleDigests: digests.map((digest, index) =>
          index === 0 ? { ...digest, sha256: "changed" } : digest,
        ),
        // Built from other data, from the same sources: the trajectory
        // that differs is not upgraded.
        dataSha256: "other data",
      });
      const status = rows.find(({ kind }) => kind === "statusFile");
      const confirmed = status?.confirmed as {
        status: { names: { trajectoryFile: { path: string } } };
      };
      confirmed.status.names.trajectoryFile.path = older;
      await db.patch(String(status?._id), {
        confirmed,
        latest: {
          ...confirmed,
          begunAt: 0,
          state: "written",
          earlierAttempt: false,
        },
      });
      const mission = missionFile?.confirmed as { sha256: string };
      await db.patch(String(missionFile?._id), {
        confirmed: { ...mission, sha256: "0".repeat(64) },
        latest: {
          ...mission,
          sha256: "0".repeat(64),
          begunAt: 0,
          state: "written",
          earlierAttempt: false,
        },
      });
    });

    requests = [];
    const report = await publishNow("nrol97");
    expect(report.outcome).toBe("published");
    expect(report.revisions).toEqual({
      missionFile: 2,
      trajectoryFile: 2,
      upgraded: [],
    });
    const status = statusOf("nrol97");
    expect(status.trajectoryFile.path).toBe(
      first.trajectoryFile.path.replace("trajectories-1-", "trajectories-2-"),
    );
    expect(status.missionFileRevision).toBe(2);
    expect(requests.filter(({ kind }) => kind === "put")).toHaveLength(3);

    // Both earlier trajectory files are superseded, kept an hour and five
    // seconds, and never removed: the client has no delete.
    const due = (at: number) => {
      vi.setSystemTime(at);
      return convex.query(internal.publisher.dueForRemoval, {}) as Promise<
        { key: string }[]
      >;
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const now = Date.now();
      expect(await due(now + 3_600_000)).toEqual([]);
      expect((await due(now + 3_606_000)).map(({ key }) => key).sort()).toEqual(
        [`v1/${first.trajectoryFile.path}`, `v1/${older}`].sort(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  test("a trajectory file whose content changed takes the next revision, upgraded or not, and the status file follows", async () => {
    const trajectoryKeys = () => [...objects.keys()].filter(isTrajectory);
    const publish = async (missionFileRevision: number) => {
      requests = [];
      const report = await publishNow("nrol97");
      expect(report.outcome).toBe("published");
      // Every file in the bucket as built, and the store says so.
      for (const row of convex.db.all("publishedFiles")) {
        const latest = row.latest as { state: string; sha256: string };
        expect(latest.state, String(row.path)).toBe("written");
        expect(row.maybe, String(row.path)).toEqual([]);
      }
      const status = statusOf("nrol97");
      expect(status.missionFileRevision).toBe(missionFileRevision);
      expect(trajectoryKeys()).toContain(`v1/${status.trajectoryFile.path}`);
      return { report, status };
    };
    await publishNow("nrol97");

    // Only its events: the fairing's separation concerns the upper stage
    // alone, which has no trajectory. Revision 2, nothing upgraded, at a
    // new address; the mission file is unchanged.
    eventOf("fairing-separation").missionClockSeconds = 258;
    const eventsOnly = await publish(1);
    expect(eventsOnly.report.revisions).toEqual({
      missionFile: 1,
      trajectoryFile: 2,
      upgraded: [],
    });
    expect(eventsOnly.status.trajectoryFile.path).toMatch(/trajectories-2-/);
    expect(
      requests.filter(({ kind }) => kind === "put").map(({ key }) => key),
    ).toEqual([
      `v1/${eventsOnly.status.trajectoryFile.path}`,
      "v1/missions/nrol97/status.json",
    ]);
    expect(trajectoryKeys()).toHaveLength(2);

    // The center core's trajectory changed by an event time in the
    // record: revision 3, redrawn silently, upgraded nothing.
    eventOf("stage-separation").missionClockSeconds = 235;
    const changed = await publish(1);
    expect(changed.status.trajectoryFile).toMatchObject({
      revision: 3,
      upgraded: [],
    });

    // The center core loses its trajectory: revision 4, and its upgrade
    // goes, or every page would refuse the files.
    const core = record.vehicles.find(({ id }) => id === "center-core");
    delete core?.plannedEndPoint;
    const lost = await publish(1);
    expect(lost.report.withoutTrajectory).toEqual([
      "center-core",
      "upper-stage",
    ]);
    expect(lost.status.trajectoryFile).toMatchObject({
      revision: 4,
      upgraded: [],
    });
    expect(trajectoryKeys()).toHaveLength(4);
    expect(
      convex.db
        .all("publishedFiles")
        .filter(
          ({ kind, supersededAt }) =>
            kind === "trajectoryFile" && supersededAt === null,
        )
        .map(({ path }) => path),
    ).toEqual([lost.status.trajectoryFile.path]);
    expect(convex.db.all("alerts")).toEqual([]);
  });

  test("a trajectory the library changed, from the same data, takes the next revision and upgrades nothing", async () => {
    await publishNow("nrol97");
    const first = statusOf("nrol97");
    // As if the file in the bucket had been built by another version of
    // the library, from the data as it is now, with a key this one does
    // not write: the same data, another trajectory, another address.
    const trajectory = rowOf("trajectoryFile");
    const status = rowOf("statusFile");
    const older = "missions/nrol97/trajectories-1-00000000000000.json";
    const digests = trajectory?.vehicleDigests as { sha256: string }[];
    await convex.db.transaction(async () => {
      const { db } = convex.db.ctx();
      await db.insert("publishedFiles", {
        ...trajectory,
        _id: undefined,
        _creationTime: undefined,
        path: older,
        vehicleDigests: digests.map((digest) => ({
          ...digest,
          sha256: `${digest.sha256} with a key`,
        })),
      });
      const confirmed = status?.confirmed as {
        status: { names: { trajectoryFile: { path: string } } };
      };
      confirmed.status.names.trajectoryFile.path = older;
      await db.patch(String(status?._id), { confirmed });
    });
    expect(trajectory?.dataSha256).toEqual(expect.any(String));

    const report = await publishNow("nrol97");
    expect(report.outcome).toBe("published");
    expect(report.revisions).toEqual({
      missionFile: 1,
      trajectoryFile: 2,
      upgraded: [],
    });
    expect(statusOf("nrol97").trajectoryFile.path).toBe(
      first.trajectoryFile.path.replace("trajectories-1-", "trajectories-2-"),
    );
  });

  test("refuses, before any write, files that pages holding a status file that may be in the bucket would reject", async () => {
    await publishNow("nrol97");
    // A status file that may have landed gave revision 1 to another
    // address: the next files, at revision 1 at the address they have,
    // do not agree with it.
    const status = rowOf("statusFile");
    const confirmed = status?.confirmed as {
      sha256: string;
      status: {
        names: { trajectoryFile: { path: string } };
        text: string;
      };
    };
    const other = "missions/nrol97/trajectories-1-00000000000000.json";
    const text = JSON.parse(confirmed.status.text) as {
      trajectoryFile: { path: string };
    };
    text.trajectoryFile.path = other;
    const maybe = structuredClone(confirmed) as typeof confirmed & {
      writtenAt?: number;
      begunAt?: number;
    };
    delete maybe.writtenAt;
    maybe.begunAt = 0;
    maybe.sha256 = "f".repeat(64);
    maybe.status.names.trajectoryFile.path = other;
    maybe.status.text = JSON.stringify(text);
    await convex.db.transaction(async () => {
      await convex.db.ctx().db.patch(String(status?._id), { maybe: [maybe] });
    });
    // So the status file must be written again.
    requests = [];
    const report = await publishNow("nrol97");
    expect(report.outcome).toBe("refused");
    expect(report.reason).toContain("do not agree");
    expect(requests).toEqual([]);
    expect(convex.db.all("alerts").map(({ kind }) => kind)).toEqual([
      "publishRefused",
    ]);
  });

  test("refuses a trajectory file's path the store says held other bytes, and alerts the maintainer", async () => {
    await publishNow("nrol97");
    const trajectory = convex.db
      .all("publishedFiles")
      .find(({ kind }) => kind === "trajectoryFile");
    const confirmed = trajectory?.confirmed as Record<string, unknown>;
    await convex.db.transaction(async () => {
      await convex.db.ctx().db.patch(String(trajectory?._id), {
        confirmed: { ...confirmed, sha256: "other" },
      });
    });
    // So the next publish must write it, and finds the path taken.
    const status = convex.db
      .all("publishedFiles")
      .find(({ kind }) => kind === "statusFile");
    await convex.db.transaction(async () => {
      await convex.db.ctx().db.patch(String(status?._id), {
        confirmed: null,
        latest: { ...(status?.latest as object), state: "notWritten" },
      });
    });
    requests = [];
    const report = await publishNow("nrol97");
    expect(report.outcome).toBe("refused");
    expect(requests).toEqual([]);
    expect(
      convex.db.all("alerts").map(({ source, kind, link }) => ({
        source,
        kind,
        link,
      })),
    ).toEqual([
      { source: "publisher", kind: "publishRefused", link: "nrol97" },
    ]);
  });

  test("an object this publisher never wrote at a trajectory file's key is refused on every publish, never adopted", async () => {
    foreign = isTrajectory;
    for (const publish of [1, 2]) {
      const report = await publishNow("nrol97");
      expect(report.outcome, `publish ${String(publish)}`).toBe("notWritten");
      expect(report.files.map(({ action }) => action)).toEqual([
        "notWritten",
        "notReached",
        "notReached",
      ]);
    }
    const trajectory = rowOf("trajectoryFile");
    expect(trajectory?.confirmed).toBeNull();
    expect(trajectory?.maybe).toEqual([]);
    expect(objects.has("v1/missions/nrol97/status.json")).toBe(false);
    expect(requests.filter(({ kind }) => kind === "purge")).toEqual([]);
  });

  test("a write that may have landed is kept when a later write to its path is refused, and revisions count from it", async () => {
    await publishNow("nrol97");
    // X, revision 2 of the mission file, sent and given no answer.
    const mission = rowOf("missionFile");
    const x = {
      ...(mission?.confirmed as object),
      sha256: "f".repeat(64),
      revision: 2,
      begunAt: 0,
    };
    await convex.db.transaction(async () => {
      await convex.db.ctx().db.patch(String(mission?._id), {
        latest: { ...x, state: "unconfirmed", earlierAttempt: false },
        maybe: [x],
      });
    });
    failing = (key) => key.endsWith("/mission.json");
    const refused = await publishNow("nrol97");
    expect(refused.revisions?.missionFile).toBe(3);
    expect(refused.files.map(({ action }) => action)).toEqual([
      "unchanged",
      "notWritten",
      "notReached",
    ]);
    // X may still be in the bucket, so the next publish writes revision 3.
    expect(
      (rowOf("missionFile")?.maybe as { revision: number }[]).map(
        ({ revision }) => revision,
      ),
    ).toEqual([2]);
    failing = () => false;
    requests = [];
    const next = await publishNow("nrol97");
    expect(next.revisions?.missionFile).toBe(3);
    expect(
      requests.filter(({ kind }) => kind === "put").map(({ key }) => key),
    ).toEqual([
      "v1/missions/nrol97/mission.json",
      "v1/missions/nrol97/status.json",
    ]);
    expect(rowOf("missionFile")?.maybe).toEqual([]);
    expect(
      JSON.parse(objects.get("v1/missions/nrol97/mission.json") ?? ""),
    ).toMatchObject({ revision: 3 });
  });

  test("a purge the time limit cuts off is reported, alerted and owed, not counted as recovered", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // The status file's PUT lands six minutes into the publish, past the
    // time after which it sends no request, and its purge is refused.
    onPut = (key) => {
      if (key.endsWith("/status.json"))
        vi.setSystemTime(Date.now() + 6 * 60_000);
    };
    unpurgeable = (key) => key.endsWith("/status.json");
    const report = await publishNow("nrol97");
    // Past the limit the mission list is not sent either.
    expect(report.outcome).toBe("notWritten");
    expect(report.found.map(({ kind }) => kind)).toEqual([
      "notPurged",
      "notWritten",
    ]);
    expect(objects.has("v1/missions.json")).toBe(false);
    expect(rowOf("statusFile")?.purgeOwed).toBe(true);
    expect(convex.db.all("alerts").map(({ kind }) => kind)).toEqual([
      "notPurged",
      "notWritten",
    ]);
    const mission = convex.db.all("publishedMissions")[0];
    expect(
      (mission?.conditions as { open: { kind: string }[] }).open.map(
        ({ kind }) => kind,
      ),
    ).toEqual(["notPurged", "notWritten"]);
  });

  test("stopAfter is refused unless R2's endpoint and Cloudflare's API are loopback stand-ins", async () => {
    const stop = () =>
      convex.action(internal.publisher.publishNow, {
        missionId: "nrol97",
        stopAfter: "begun",
      });
    // R2's real endpoint, which the client accepts: refused.
    for (const endpoint of [
      "",
      "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
    ]) {
      vi.stubEnv("R2_ENDPOINT", endpoint);
      await expect(stop(), endpoint).rejects.toThrow(
        /stopAfter is for the tests/,
      );
    }
    // Cloudflare's own API with a loopback R2: refused too.
    vi.stubEnv("R2_ENDPOINT", R2);
    vi.stubEnv("CLOUDFLARE_API_BASE_URL", "");
    await expect(stop()).rejects.toThrow(/stopAfter is for the tests/);
    expect(requests).toEqual([]);
    expect(convex.db.all("publisherLease")).toEqual([]);
    // Both loopback: it stops where it is told.
    vi.stubEnv("CLOUDFLARE_API_BASE_URL", API);
    expect(((await stop()) as PublishReport).outcome).toBe("stopped");
  });

  test("a path at its limit of writes that may have landed refuses new content until cleared by hand, after a look at the bucket", async () => {
    await publishNow("nrol97");
    const list = rowOf("missionList");
    const listed = list?.confirmed as { sha256: string };
    const { bytes, revision, status } = list?.confirmed as {
      bytes: number;
      revision: number | null;
      status: null;
    };
    const maybe = Array.from({ length: 20 }, (_, i) => ({
      sha256: String(i).padStart(64, "0"),
      bytes,
      revision,
      status,
      begunAt: 0,
    }));
    await convex.db.transaction(async () => {
      await convex.db.ctx().db.patch(String(list?._id), { maybe });
    });
    // Wedged: the list's own content is not among the twenty.
    const wedged = await publishNow("nrol97");
    expect(wedged.outcome).toBe("refused");
    expect(wedged.reason).toContain("publisherRecords:clearPossiblyLanded");
    expect(convex.db.all("alerts").map(({ kind }) => kind)).toEqual([
      "publishRefused",
    ]);

    const clear = (bucketHolds: string) =>
      convex.mutation(internal.publisherRecords.clearPossiblyLanded, {
        path: "missions.json",
        bucketHolds,
        by: "maintainer",
        reason: "test",
      });
    // Not what the store says may be there: refused.
    await expect(clear("f".repeat(64))).rejects.toThrow(/none of the contents/);
    // Never while a publish holds the lease.
    await convex.db.transaction(async () => {
      await convex.db.ctx().db.insert("publisherLease", {
        runId: "another",
        missionId: "roman",
        startedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        keptAfterUnconfirmedWrite: false,
      });
    });
    await expect(clear(listed.sha256)).rejects.toThrow(
      /holds the publisher's lease/,
    );
    // A lease that has run out holds nothing back.
    await convex.db.transaction(async () => {
      for (const lease of convex.db.all("publisherLease")) {
        await convex.db.ctx().db.patch(lease._id, { expiresAt: 0 });
      }
    });
    // A trajectory file's path is never cleared by hand.
    await expect(
      convex.mutation(internal.publisherRecords.clearPossiblyLanded, {
        path: String(rowOf("trajectoryFile")?.path),
        bucketHolds: "nothing",
        by: "maintainer",
        reason: "test",
      }),
    ).rejects.toThrow(/is a trajectory file/);
    // The bucket holds what R2 last took: cleared, and recorded.
    expect(await clear(listed.sha256)).toEqual({ cleared: 20 });
    expect(rowOf("missionList")?.maybe).toEqual([]);
    expect(convex.db.all("publisherRepairs")).toMatchObject([
      {
        path: "missions.json",
        by: "maintainer",
        reason: "test",
        bucketHolds: listed.sha256,
      },
    ]);
    requests = [];
    expect((await publishNow("nrol97")).outcome).toBe("unchanged");
    expect(requests).toEqual([]);

    // The bucket holds another content, which may list other states: no
    // mission's document is known to record what it gives any more, and
    // the next publish writes the list, which records them again.
    const states = () =>
      convex.db
        .all("publishedListEntries")
        .map(({ confirmedListState }) => confirmedListState);
    expect(states()).toEqual(["Ended"]);
    await convex.db.transaction(async () => {
      await convex.db.ctx().db.patch(String(rowOf("missionList")?._id), {
        maybe: maybe.slice(0, 1),
      });
    });
    expect(await clear("0".repeat(64))).toEqual({ cleared: 1 });
    expect(states()).toEqual([undefined]);
    const repaired = await publishNow("nrol97");
    expect(repaired.files.at(-1)).toMatchObject({
      kind: "missionList",
      action: "written",
    });
    expect(states()).toEqual(["Ended"]);
  });
});

describe("Launch Library 2's report on how the vehicles ended", () => {
  test("a hand-written mission's vehicles reported short are drawn only to staging, hand facts win, and a correction restores them", async () => {
    const { db } = convex.db.ctx();
    // The generation job's match, kept by the mission's link.
    await db.insert("generatedMissions", {
      link: "nrol97",
      latest: { inputs: { launch: { launchId: "nrol97-launch" } } },
      record: null,
      notConsidered: null,
      firstSeenAt: 0,
    });
    const stored = await db.insert("launchLibrary2Launches", {
      launchId: "nrol97-launch",
      launch: { status: { id: 4, name: "Launch Failure" }, stages: [] },
      changedIn: "previous",
      changedByTriedAt: 0,
      firstSeenAt: 0,
      changedAt: 0,
    });
    const missionFile = () =>
      JSON.parse(objects.get("v1/missions/nrol97/mission.json") ?? "null") as {
        drawnOnlyToStaging?: true;
        reportedNotSuccessful?: unknown;
      };
    expect((await publishNow("nrol97")).outcome).toBe("published");
    // The side boosters' outcomes are the record's, by hand, and its upper
    // stage has no course drawn, so only the center core is drawn short.
    expect(missionFile()).toMatchObject({
      drawnOnlyToStaging: true,
      reportedNotSuccessful: [
        {
          vehicleId: "center-core",
          reported: "launch-failure",
          reportedBy: "launch-library-2",
        },
      ],
    });
    await db.patch(stored, {
      launch: { status: { id: 3, name: "Launch Successful" }, stages: [] },
    });
    expect((await publishNow("nrol97")).outcome).toBe("published");
    expect(missionFile()).not.toHaveProperty("reportedNotSuccessful");
    expect(missionFile()).not.toHaveProperty("drawnOnlyToStaging");
  });
});
