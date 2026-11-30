// The mission list's entries on Convex's local backend, with 220 invented
// missions published: what one list write reads and writes, measured from
// the function log's usage, and what building the table that holds every
// entry costs, the first time it is empty, as on a deployment that
// published before it existed. Run with `pnpm test:real-backend`; see the
// package README, "The mission list's entries".
import { createHash } from "node:crypto";
import {
  MISSION_LIST_PATH,
  serializeMissionList,
  type MissionListEntry,
} from "@open-launch-tracker/flight-model";
import { beforeEach, describe, expect, inject, test } from "vitest";
import { internal } from "../../convex/_generated/api";
import { listedSha256, type ListedMission } from "../../src/publisher";
import { Deployment, type LogEntry } from "./deployment";

const { url, adminKey } = inject("backend");
const deployment = new Deployment(url, adminKey);
const MISSIONS = 220;
const RUN = "measure-run";
const STATUS_SHA256 = "5".repeat(64);

/**
 * An invented mission's entry, about the size of a real one, with the
 * rocket, launch site and reviewed every entry has carried since the
 * library wrote them.
 */
const entryOf = (
  index: number,
  name = "a Falcon 9 launch of 24 satellites",
) => {
  const missionId = `invented-mission-${String(index).padStart(3, "0")}`;
  return {
    missionId,
    name: `Invented Mission ${String(index)}, ${name}`,
    lifecycleState: "Ended" as const,
    tZeroMs: Date.parse("2025-01-01T00:00:00Z") + index * 86_400_000,
    liveWindowEndMissionClockSeconds: 3_900,
    missionFile: `missions/${missionId}/mission.json`,
    rocket: { name: "Falcon 9" },
    launchSite: { name: "Space Launch Complex 40" },
    reviewed: false,
  };
};

/**
 * The rows 220 publishes leave in `publishedMissions`, the lease of a
 * publish of the first, and its status file, confirmed in the bucket, so
 * that its entry is stored.
 */
async function published(
  count = MISSIONS,
  entry: (index: number) => { missionId: string } = entryOf,
) {
  const rows = Array.from({ length: count }, (_, index) => ({
    missionId: entry(index).missionId,
    listEntry: entry(index),
    conditions: { open: [], recentlyClosed: [] },
    lastPublish: {
      runId: `run-${String(index)}`,
      startedAt: 1_763_000_000_000,
      finishedAt: 1_763_000_004_000,
      outcome: "unchanged",
    },
  }));
  for (let start = 0; start < rows.length; start += 50) {
    await deployment.insert("publishedMissions", rows.slice(start, start + 50));
  }
  const { missionId } = entryOf(0);
  await deployment.insert("publisherLease", [
    {
      runId: RUN,
      missionId,
      startedAt: Date.now(),
      expiresAt: Date.now() + 600_000,
      holder: "hand",
    },
  ]);
  const content = {
    sha256: STATUS_SHA256,
    bytes: 600,
    revision: null,
    status: {
      names: { trajectoryFile: null, missionFileRevision: 1 },
      text: "{}",
      settingsChange: null,
    },
  };
  await deployment.insert("publishedFiles", [
    {
      path: `missions/${missionId}/status.json`,
      kind: "statusFile",
      missionId,
      latest: {
        ...content,
        begunAt: 1,
        state: "written",
        earlierAttempt: false,
      },
      confirmed: { ...content, writtenAt: 1 },
      maybe: [],
      firstWrittenAt: 1,
      purgeOwed: false,
      vehicleDigests: null,
      supersededAt: null,
      removableFrom: null,
    },
  ]);
}

/** What one `listEntries` read and wrote, by the function log, for the first mission's entry. */
async function listWrite(entry: ReturnType<typeof entryOf>): Promise<{
  usage: NonNullable<LogEntry["usageStats"]>;
  entries: unknown[];
}> {
  const cursor = await deployment.logCursor();
  const listed = await deployment.mutation(
    internal.publisherRecords.listEntries,
    {
      runId: RUN,
      missionId: entry.missionId,
      entry,
      statusFileSha256: STATUS_SHA256,
      settingsChange: null,
    },
  );
  const [completion] = (await deployment.completionsSince(cursor)).filter(
    ({ identifier }) => identifier === "publisherRecords:listEntries",
  );
  return { usage: completion?.usageStats ?? {}, entries: listed.entries };
}

const summary = ({ usage }: { usage: NonNullable<LogEntry["usageStats"]> }) =>
  JSON.stringify({
    readBytes: usage.databaseReadBytes,
    readDocuments: usage.databaseReadDocuments,
    writeBytes: usage.databaseWriteBytes,
    writeDocuments: usage.databaseWriteDocuments,
  });

beforeEach(async () => {
  await deployment.settle();
  await deployment.cancelScheduled();
  await deployment.clearTables();
});

describe("the mission list's entries", () => {
  test("with 220 missions published, a list write reads the entries alone, after a first that builds them from every mission's document", async () => {
    await published();
    // The first, on a deployment whose table of entries is empty.
    const first = await listWrite(entryOf(0));
    // The entry as stored: nothing to change.
    const unchanged = await listWrite(entryOf(0));
    // The entry changed, as by a new name.
    const renamed = entryOf(0, "renamed");
    const changed = await listWrite(renamed);
    console.log(
      `listEntries with ${String(MISSIONS)} missions: first ${summary(first)}; entry unchanged ${summary(unchanged)}; entry changed ${summary(changed)}`,
    );
    expect(first.entries).toHaveLength(MISSIONS);
    expect(unchanged.entries).toEqual(first.entries);
    expect(changed.entries).toEqual([renamed, ...first.entries.slice(1)]);
    // The entries, about 375 bytes each, not every mission's document,
    // about 550; and a changed entry writes its own document alone.
    for (const { usage } of [unchanged, changed]) {
      expect(usage.databaseReadBytes).toBeLessThan(
        (first.usage.databaseReadBytes ?? 0) * 0.7,
      );
    }
    expect(changed.usage.databaseWriteDocuments).toBe(2);
    expect(changed.usage.databaseWriteBytes).toBeLessThan(2_000);
  });
});

/** An invented mission's entry the library takes: Ended, so with no live window end. */
const endedEntryOf = (index: number, name?: string) => {
  const entry: Partial<ReturnType<typeof entryOf>> = entryOf(index, name);
  delete entry.liveWindowEndMissionClockSeconds;
  return entry as Omit<
    ReturnType<typeof entryOf>,
    "liveWindowEndMissionClockSeconds"
  >;
};
type Usage = Record<string, { read: number; written: number }>;

/** What each function a call ran read and wrote, by the function log. */
async function usageOf(call: () => Promise<unknown>) {
  const cursor = await deployment.logCursor();
  const value = await call();
  const by: Usage = {};
  for (const { identifier, usageStats } of await deployment.completionsSince(
    cursor,
  )) {
    const name = (identifier ?? "?").replace("publisherRecords:", "");
    const now = by[name] ?? { read: 0, written: 0 };
    now.read += usageStats?.databaseReadBytes ?? 0;
    now.written += usageStats?.databaseWriteBytes ?? 0;
    by[name] = now;
  }
  return { value, by };
}

const sha256Hex = (text: string) =>
  Promise.resolve(createHash("sha256").update(text).digest("hex"));

/**
 * A publish's records of the mission list, as `publishMissionUnder` makes
 * them for a mission whose status file is in the bucket: begun, the entry
 * stored and every entry read, the list built as the action builds it,
 * its write begun and recorded as written, and finished.
 */
async function publishListWrite(entry: MissionListEntry) {
  const steps: Usage = {};
  const run = async (call: () => Promise<unknown>) => {
    const { value, by } = await usageOf(call);
    Object.assign(steps, by);
    return value;
  };
  await run(() =>
    deployment.mutation(internal.publisherRecords.beginMission, {
      runId: RUN,
      missionId: entry.missionId,
    }),
  );
  const listed = (await run(() =>
    deployment.mutation(internal.publisherRecords.listEntries, {
      runId: RUN,
      missionId: entry.missionId,
      entry,
      statusFileSha256: STATUS_SHA256,
      settingsChange: null,
    }),
  )) as {
    entries: MissionListEntry[];
    listedChanges: ListedMission[];
  };
  const missions = listed.entries.toSorted((a, b) =>
    a.missionId < b.missionId ? -1 : a.missionId > b.missionId ? 1 : 0,
  );
  const text = serializeMissionList({ missions });
  const content = {
    sha256: await sha256Hex(text),
    bytes: Buffer.byteLength(text),
    revision: null,
    status: null,
    listedSha256: await listedSha256(missions, sha256Hex),
    listedChanges: listed.listedChanges,
  };
  await run(() =>
    deployment.mutation(internal.publisherRecords.beginWrite, {
      runId: RUN,
      path: MISSION_LIST_PATH,
      kind: "missionList",
      missionId: null,
      content,
      vehicleDigests: null,
      at: Date.now(),
    }),
  );
  await run(() =>
    deployment.mutation(internal.publisherRecords.recordWrite, {
      runId: RUN,
      path: MISSION_LIST_PATH,
      result: "written",
      purged: true,
      at: Date.now(),
    }),
  );
  await run(() =>
    deployment.mutation(internal.publisherRecords.finishMission, {
      runId: RUN,
      missionId: entry.missionId,
      startedAt: 1,
      found: [],
      clean: true,
      listInBucket: true,
      outcome: "published",
      at: Date.now(),
    }),
  );
  return { steps, text, changes: listed.listedChanges.length };
}

const total = (steps: Usage) =>
  Object.values(steps).reduce(
    (sum, { read, written }) => ({
      read: sum.read + read,
      written: sum.written + written,
    }),
    { read: 0, written: 0 },
  );

/**
 * The list's SHA-256 after the writes below. First taken from the code
 * before `listedSha256`, on 2026-11-21, with entries then without their
 * rocket, launch site and reviewed; taken again with them on 2026-11-30.
 */
const LIST_SHA256_BEFORE =
  "a74cf6eb19a7965e446662f97eceb21c60725b3a3b70c10754f624704ea4724e";

describe("the mission list's own row", () => {
  test("with 210 missions listed, a list write reads and writes the list's row at about the same size whatever their number, and a publish that skips the list reads it small", async () => {
    const LISTED = 210;
    await published(LISTED, endedEntryOf);
    // The first list write, which builds the table of entries and records
    // every mission's state on its document.
    const first = await publishListWrite(endedEntryOf(0));
    // An entry changed, its state not; then its state changed too.
    const renamed = await publishListWrite(endedEntryOf(0, "renamed"));
    const active = await publishListWrite({
      ...entryOf(0, "renamed"),
      lifecycleState: "Active",
    });
    // A publish that skips the list reads it in `beginMission` alone.
    const skip: Usage = {};
    for (const call of [
      () =>
        deployment.mutation(internal.publisherRecords.beginMission, {
          runId: RUN,
          missionId: entryOf(5).missionId,
        }),
      () =>
        deployment.mutation(internal.publisherRecords.finishMission, {
          runId: RUN,
          missionId: entryOf(5).missionId,
          startedAt: 1,
          found: [],
          clean: true,
          outcome: "unchanged",
          at: Date.now(),
        }),
    ]) {
      Object.assign(skip, (await usageOf(call)).by);
    }
    console.log(
      `the mission list's own row, ${String(LISTED)} missions: ${JSON.stringify(
        {
          first: first.steps,
          renamed: renamed.steps,
          active: active.steps,
          skip,
          totals: {
            renamed: total(renamed.steps),
            active: total(active.steps),
            skip: total(skip),
          },
        },
      )}`,
    );

    // The same bytes as before the change, for the same missions.
    expect(await sha256Hex(active.text)).toBe(LIST_SHA256_BEFORE);
    expect([first.changes, renamed.changes, active.changes]).toEqual([
      LISTED,
      0,
      1,
    ]);
    // Each mission's state on its own document, as the list gives it.
    const rows = (await deployment.all("publishedListEntries")) as {
      missionId: string;
      confirmedListState?: string;
    }[];
    expect(rows).toHaveLength(LISTED);
    for (const { missionId, confirmedListState } of rows) {
      expect(confirmedListState).toBe(
        missionId === entryOf(0).missionId ? "Active" : "Ended",
      );
    }
    // The list's row, read and written by beginMission, beginWrite and
    // recordWrite, is about 1 KB, not the 24 KB it was at 210 missions.
    for (const steps of [renamed.steps, active.steps]) {
      expect(steps.beginMission?.read).toBeLessThan(3_000);
      expect(steps.beginWrite?.read).toBeLessThan(3_000);
      expect(steps.beginWrite?.written).toBeLessThan(3_000);
      expect(steps.recordWrite?.read).toBeLessThan(4_000);
      expect(steps.recordWrite?.written).toBeLessThan(3_000);
    }
    expect(skip.beginMission?.read).toBeLessThan(3_000);
  });
});
