// The generation job's scheduled tick, the real handlers on the in-memory
// deployment in fake-convex.ts, over hand-made rows as the fetch jobs store
// them: one Upcoming mission with a countdown T-zero and no detail. Each
// tick is one cron run; a run is one document in generationRuns.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import { countdownEntry, listEntry } from "../src/generation/test-rows";
import { FakeConvex } from "./fake-convex";

const START = Date.parse("2026-11-20T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The mission's T-zero, from the countdown file: 2 hours 32 minutes after the first tick. */
const T_ZERO = START + 2 * HOUR + 32 * MINUTE;

let convex: FakeConvex;
let now = START;
const at = (ms: number) => {
  now = ms;
  vi.setSystemTime(now);
};

/** A file's state as a finished store leaves it, with only what the readers use. */
const fileState = (file: string, storedFetchedAt: number) => ({
  file,
  link: null,
  storedVersion: 1,
  storedFetchedAt,
  storedSha256: `${file} read in full`,
  pendingStore: null,
  batchInProgress: null,
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(START);
  convex = new FakeConvex();
  const { db } = convex.db.ctx();
  const entry = listEntry("m1");
  await db.insert("spacexFileStates", fileState("missionList", START - MINUTE));
  await db.insert("spacexFileStates", fileState("countdown", START - MINUTE));
  await db.insert("spacexMissionList", {
    link: "m1",
    occurrence: 0,
    correlationId: entry.correlationId,
    entry,
    listed: true,
    lastListedIn: 1,
    firstSeenAt: 1,
    changedAt: 1,
  });
  await db.insert("spacexCountdown", {
    correlationId: entry.correlationId,
    entry: countdownEntry(entry.correlationId ?? "", T_ZERO),
    listed: true,
    firstSeenAt: 1,
    changedAt: 1,
  });
  for (const query of ["upcoming", "previous"]) {
    await db.insert("launchLibrary2QueryStates", { query, storedVersion: 1 });
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const runs = () => convex.db.all("generationRuns").length;
const tick = async (ms: number) => {
  at(ms);
  return (await convex.action(internal.generation.tick, {})) as {
    ran: boolean;
    decision?: string;
    reason?: string;
  };
};
/** What the fetch jobs would change: a state's fields, by its file or query. */
const patchState = async (
  table: "spacexFileStates" | "launchLibrary2QueryStates",
  key: string,
  fields: Record<string, unknown>,
) => {
  const doc = convex.db
    .all(table)
    .find((row) => row.file === key || row.query === key);
  if (!doc) throw new Error(`no state for ${key}`);
  await convex.db.ctx().db.patch(doc._id, fields);
};

test("ticks every 5 minutes run the job once for each change and each moment, the gap holding the rest", async () => {
  // Off until the setting is "on": nothing read, nothing run.
  expect(await tick(START)).toMatchObject({ ran: false });
  expect(runs()).toBe(0);
  vi.stubEnv("GENERATION_SCHEDULED", "on");

  expect(await tick(START)).toMatchObject({ ran: true, decision: "firstRun" });
  expect(runs()).toBe(1);
  const trigger = convex.db.all("generationTrigger");

  // Unchanged inputs: no run, and nothing written.
  for (let minutes = 5; minutes <= 30; minutes += 5) {
    expect(await tick(START + minutes * MINUTE)).toMatchObject({
      ran: false,
      decision: "unchanged",
    });
  }
  expect(runs()).toBe(1);
  expect(convex.db.all("generationTrigger")).toEqual(trigger);

  // Launch Library 2 stores new content: held by the gap, then one run.
  await patchState("launchLibrary2QueryStates", "upcoming", {
    storedVersion: 2,
  });
  expect(await tick(START + 35 * MINUTE)).toMatchObject({
    ran: false,
    decision: "waitingForGap",
  });
  expect(await tick(START + 2 * HOUR)).toMatchObject({
    ran: true,
    decision: "inputsChanged",
  });
  expect(await tick(START + 2 * HOUR + 5 * MINUTE)).toMatchObject({
    decision: "unchanged",
  });
  expect(runs()).toBe(2);

  // Another change 25 minutes later waits for the gap again.
  await patchState("spacexFileStates", "countdown", { storedVersion: 2 });
  expect(await tick(START + 2 * HOUR + 25 * MINUTE)).toMatchObject({
    decision: "waitingForGap",
  });
  expect(runs()).toBe(2);

  // T-zero comes, 35 minutes after the last run: one run, not held by the
  // gap. The countdown file was last fetched before it, so the mission is
  // past its stated T-zero, and stays in the run.
  expect(await tick(START + 2 * HOUR + 35 * MINUTE)).toMatchObject({
    ran: true,
    decision: "tZeroCame",
  });
  expect(runs()).toBe(3);
  expect(convex.db.all("generationRuns").at(-1)).toMatchObject({
    missions: [{ link: "m1" }],
    pastTZero: [],
  });

  // The file is fetched again, the same content, 90 seconds after T-zero:
  // its version stays, but the fetch time shows a liftoff. One run.
  await patchState("spacexFileStates", "countdown", {
    storedFetchedAt: T_ZERO + 90_000,
  });
  expect(await tick(START + 2 * HOUR + 40 * MINUTE)).toMatchObject({
    ran: true,
    decision: "liftoffRead",
  });
  expect(convex.db.all("generationRuns").at(-1)).toMatchObject({
    missions: [],
    pastTZero: [{ link: "m1" }],
  });
  for (let minutes = 45; minutes <= 60; minutes += 5) {
    expect(await tick(START + 2 * HOUR + minutes * MINUTE)).toMatchObject({
      ran: false,
    });
  }
  // The countdown change waited only for the gap, and was read by the runs since.
  expect(runs()).toBe(4);
});
