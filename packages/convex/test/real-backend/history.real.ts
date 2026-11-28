// History records on Convex's local backend: the import command's code
// against historyRecords:importRecords, historyRecords:publish against the
// loopback stand-in for R2 and Cloudflare (stand-ins.ts), and the
// scheduled publisher's pass after it, which must leave every history
// mission alone. Every record is invented (history.ts). Run with
// `pnpm test:real-backend`; see the package README, "History records".
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
import {
  flightsEndMissionClockSeconds,
  parseStatusFile,
  readEventCatalog,
  readMissionPlan,
  readSites,
} from "@open-launch-tracker/flight-model";
import { internal } from "../../convex/_generated/api";
import {
  countdownEntry,
  FUTURE_T_ZERO_MS,
  listEntry,
  sl1042MissionDetail,
} from "../../src/generation/test-rows";
import { Deployment } from "./deployment";
import {
  importFolder,
  inventedRecord,
  pointAt,
  runnerFolder,
  UNSET,
} from "./history";
import { storeRows } from "./rows";
import { CloudflareStandIn } from "./stand-ins";

const { url, adminKey } = inject("backend");
const deployment = new Deployment(url, adminKey);
const cloudflare = new CloudflareStandIn(
  "olt-test-history",
  "https://data.example.org",
);
const A = "invented-history-a";
const B = "invented-history-b";
/** A link the generation job keeps a record of, Upcoming. */
const KEPT = "sl-10-97";

const keysOf = (missionId: string) =>
  [...cloudflare.objects.keys()].filter((key) =>
    key.startsWith(`v1/missions/${missionId}/`),
  );
const publish = (batch: number, retryRefused = false) =>
  deployment.action(internal.historyRecords.publish, { batch, retryRefused });
const MINUTE = 60_000;
const dataFile = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../../../../data/${name}`, import.meta.url), "utf8"),
  );
const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The scheduled publisher's document, knowing one generated mission whose live window opens at `opensAt`, 4 hours long. */
const scheduleWith = (opensAt: number) => ({
  missions: [
    {
      missionId: "invented-upcoming",
      kind: "generated",
      window: { opensAt, closesAt: opensAt + 240 * MINUTE },
      nextCheckAt: null,
      lastCheckedAt: null,
      lastSuccessAt: null,
      stamp: null,
      ended: false,
      lastCompose: null,
      stall: null,
      retired: null,
      lastTiming: null,
    },
  ],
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

beforeAll(async () => {
  await cloudflare.listen();
});

afterAll(async () => {
  await deployment.setEnv(UNSET);
  await cloudflare.close();
});

beforeEach(async () => {
  await deployment.setEnv({ PUBLISHER_SCHEDULED: null });
  await pointAt(deployment, cloudflare);
  await deployment.settle();
  await deployment.cancelScheduled();
  await deployment.clearTables();
  cloudflare.reset();
});

afterEach(async () => {
  await deployment.setEnv({ PUBLISHER_SCHEDULED: null });
  expect(cloudflare.unexpected).toEqual([]);
});

describe("history records", () => {
  test("the import refuses what is not the runner's or is published by another path, changes no row when run again, and replaces a changed record", async () => {
    // The generation job keeps a record of KEPT.
    await storeRows(deployment, {
      missions: [listEntry(KEPT)],
      countdown: [countdownEntry(`CORRELATION-${KEPT}`, FUTURE_T_ZERO_MS)],
      launches: [],
      details: { [KEPT]: sl1042MissionDetail() },
    });
    expect((await deployment.action(internal.generation.run, {})).outcome).toBe(
      "ran",
    );

    const folder = runnerFolder({
      [A]: inventedRecord(A),
      [B]: inventedRecord(B),
      "invented-no-marker": inventedRecord("invented-no-marker", "x", false),
      "invented-named-wrong": inventedRecord("someone-else"),
      "sl-10-42": inventedRecord("sl-10-42"),
      [KEPT]: inventedRecord(KEPT),
    });
    const outcomes = (results: Awaited<ReturnType<typeof importFolder>>) =>
      Object.fromEntries(
        results.map(({ missionId, outcome, reason }) => [
          missionId,
          reason === null ? outcome : `${outcome}: ${reason}`,
        ]),
      );
    const first = outcomes(await importFolder(deployment, folder));
    expect(first).toEqual({
      [A]: "imported",
      [B]: "imported",
      "invented-no-marker": expect.stringMatching(
        /^refused: .*history marker/,
      ) as unknown,
      "invented-named-wrong": expect.stringMatching(
        /^refused: the record is of mission "someone-else"/,
      ) as unknown,
      "sl-10-42": expect.stringMatching(
        /^refused: data\/missions\/ has a hand-written record/,
      ) as unknown,
      [KEPT]: expect.stringMatching(
        /^refused: the generation job keeps a record/,
      ) as unknown,
    });
    const rows = async () => ({
      records: await deployment.all("historyRecords"),
      missions: await deployment.all("historyMissions"),
    });
    const afterFirst = await rows();
    expect(afterFirst.records.map(({ missionId }) => missionId)).toEqual([
      A,
      B,
    ]);
    expect(afterFirst.missions.map(({ state }) => state)).toEqual([
      "due",
      "due",
    ]);

    // The same folder again: nothing changed, no row written.
    const again = outcomes(await importFolder(deployment, folder));
    expect(again[A]).toBe("unchanged");
    expect(again[B]).toBe("unchanged");
    expect(await rows()).toEqual(afterFirst);

    // A's record changed: its row replaced, B's left as it was.
    writeFileSync(
      join(folder, "missions", `${A}.json`),
      `${JSON.stringify(inventedRecord(A, "Renamed"), null, 2)}\n`,
    );
    const changed = outcomes(await importFolder(deployment, folder));
    expect(changed[A]).toBe("replaced");
    expect(changed[B]).toBe("unchanged");
    const afterChange = await rows();
    expect(afterChange.records).toHaveLength(2);
    expect(afterChange.records[1]).toEqual(afterFirst.records[1]);
    expect(String(afterChange.records[0]?.text)).toContain('"Renamed"');
  });

  test("the publish publishes each mission once, as Ended, skips one unchanged, and publishes a changed record again", async () => {
    const folder = runnerFolder({
      [A]: inventedRecord(A),
      [B]: inventedRecord(B),
    });
    await importFolder(deployment, folder);

    // A batch of one: A first, in order of id; B left due.
    const one = await publish(1);
    expect(one).toMatchObject({
      outcome: "done",
      missions: [
        {
          missionId: A,
          outcome: "published",
          lifecycleState: "Ended",
          written: [
            "trajectoryFile",
            "missionFile",
            "statusFile",
            "missionList",
          ],
        },
      ],
      remaining: { due: 1, published: 1, refused: 0 },
    });
    const status = parseStatusFile(
      cloudflare.objects.get(`v1/missions/${A}/status.json`) ?? "",
    );
    expect(status.lifecycleState).toBe("Ended");
    const missionFile = JSON.parse(
      cloudflare.objects.get(`v1/missions/${A}/mission.json`) ?? "{}",
    ) as { reviewed?: boolean; generatedFromHistory?: boolean };
    expect(missionFile).toMatchObject({
      reviewed: false,
      generatedFromHistory: true,
    });
    expect(keysOf(B)).toEqual([]);

    const rest = await publish(20);
    expect(
      rest.missions.map(({ missionId, outcome }) => [missionId, outcome]),
    ).toEqual([[B, "published"]]);
    expect(rest.remaining).toEqual({ due: 0, published: 2, refused: 0 });
    const list = JSON.parse(
      cloudflare.objects.get("v1/missions.json") ?? "{}",
    ) as { missions: { missionId: string; lifecycleState: string }[] };
    expect(list.missions).toEqual([
      expect.objectContaining({ missionId: A, lifecycleState: "Ended" }),
      expect.objectContaining({ missionId: B, lifecycleState: "Ended" }),
    ]);

    // Once only: nothing due, so nothing is built or sent.
    const sent = cloudflare.requests.length;
    expect(await publish(20)).toEqual({
      outcome: "done",
      reason: null,
      missions: [],
      remaining: { due: 0, published: 2, refused: 0 },
    });
    expect(cloudflare.requests).toHaveLength(sent);

    // publishNow takes a history mission too, and finds it unchanged.
    const byHand = await deployment.action(internal.publisher.publishNow, {
      missionId: B,
    });
    expect(byHand).toMatchObject({ record: "history", outcome: "unchanged" });
    expect(cloudflare.requests).toHaveLength(sent);

    // A's record changed: A alone is published again, its mission file
    // at the next revision; B is not touched.
    writeFileSync(
      join(folder, "missions", `${A}.json`),
      `${JSON.stringify(inventedRecord(A, "Renamed"), null, 2)}\n`,
    );
    await importFolder(deployment, folder);
    const changed = await publish(20);
    expect(changed).toMatchObject({
      outcome: "done",
      missions: [
        {
          missionId: A,
          outcome: "published",
          lifecycleState: "Ended",
          revisions: { missionFile: 2 },
        },
      ],
      remaining: { due: 0, published: 2, refused: 0 },
    });
    expect(changed.missions[0]?.written).toContain("missionFile");
    expect(changed.missions[0]?.written).not.toContain("trajectoryFile");
    expect(
      cloudflare.requests
        .slice(sent)
        .filter(({ key }) => key.startsWith(`v1/missions/${B}/`)),
    ).toEqual([]);
  });

  test("the publish waits out a live window: nothing while one is open, and it publishes 31 minutes before one opens", async () => {
    await importFolder(deployment, runnerFolder({ [A]: inventedRecord(A) }));
    await deployment.insert("publisherSchedule", [
      scheduleWith(Date.now() - MINUTE),
    ]);
    const busy = await publish(20);
    expect(busy).toMatchObject({
      outcome: "busy",
      missions: [],
      remaining: { due: 1, published: 0, refused: 0 },
    });
    expect(busy.reason).toContain("invented-upcoming's live window is open");
    expect(cloudflare.requests).toEqual([]);
    expect(await deployment.all("publisherLease")).toEqual([]);

    const [doc] = await deployment.all("publisherSchedule");
    await deployment.patch("publisherSchedule", [String(doc?._id)], {
      missions: scheduleWith(Date.now() + 31 * MINUTE).missions,
    });
    expect(await publish(20)).toMatchObject({
      outcome: "done",
      missions: [{ missionId: A, outcome: "published" }],
      remaining: { due: 0, published: 1, refused: 0 },
    });
  });

  test("a mission not Ended is refused, skipped by the next batch, and published with retryRefused once it is Ended", async () => {
    // A's flight ends about 15 seconds from now: Active until then.
    const record = inventedRecord(A) as { tZero: Record<string, unknown> };
    const flightSeconds = flightsEndMissionClockSeconds(
      readMissionPlan(record, {
        eventCatalog: readEventCatalog(dataFile("event-names.json")),
        sites: readSites(dataFile("sites.json")),
      }),
    );
    const tZeroMs =
      Math.ceil((Date.now() + 15_000) / 1000 - flightSeconds) * 1000;
    const endsAtMs = tZeroMs + flightSeconds * 1000;
    record.tZero = {
      ...record.tZero,
      utc: new Date(tZeroMs).toISOString().replace(".000Z", "Z"),
    };
    await importFolder(deployment, runnerFolder({ [A]: record }));

    const refused = await publish(20);
    expect(refused).toMatchObject({
      outcome: "done",
      missions: [{ missionId: A, outcome: "refused", lifecycleState: null }],
      remaining: { due: 0, published: 0, refused: 1 },
    });
    expect(refused.missions[0]?.reason).toMatch(/is Active at .*, not Ended/);
    expect(keysOf(A)).toEqual([]);

    // Refused stays refused: the next batch takes nothing.
    expect(await publish(20)).toMatchObject({
      outcome: "done",
      missions: [],
      remaining: { due: 0, published: 0, refused: 1 },
    });

    await sleep(Math.max(0, endsAtMs - Date.now()) + 1_000);
    const retried = await publish(20, true);
    expect(retried).toMatchObject({
      outcome: "done",
      missions: [
        { missionId: A, outcome: "published", lifecycleState: "Ended" },
      ],
      remaining: { due: 0, published: 1, refused: 0 },
    });
    expect(
      parseStatusFile(
        cloudflare.objects.get(`v1/missions/${A}/status.json`) ?? "",
      ).lifecycleState,
    ).toBe("Ended");
  });

  test("the scheduled publisher's pass reads no history record and publishes no history mission", async () => {
    await importFolder(
      deployment,
      runnerFolder({ [A]: inventedRecord(A), [B]: inventedRecord(B) }),
    );
    expect((await publish(20)).remaining).toEqual({
      due: 0,
      published: 2,
      refused: 0,
    });
    const historyBefore = await deployment.all("historyMissions");
    const sent = cloudflare.requests.length;

    await deployment.mutation(internal.missionSettings.seedFromFile, {});
    await deployment.setEnv({ PUBLISHER_SCHEDULED: "on" });
    const cursor = await deployment.logCursor();
    const pass = await deployment.action(internal.publisherSchedule.tick, {});
    const completions = await deployment.completionsSince(cursor);

    // It published the six hand-written missions, and no other.
    expect(pass.outcome).toBe("checked");
    expect(pass.due?.toSorted()).toEqual([
      "artemis-i",
      "artemis-ii",
      "nrol97",
      "roman",
      "sl-10-42",
      "starship-flight-15",
    ]);
    const scheduled = await deployment.query(
      internal.publisherSchedule.status,
      {},
    );
    expect(
      scheduled.missions.map(({ missionId }) => missionId).toSorted(),
    ).toEqual(pass.due?.toSorted());
    // No function of the history records ran, and nothing of A's or B's
    // was sent; the list it wrote still lists both, Ended.
    expect(
      completions.filter(({ identifier }) =>
        identifier?.startsWith("historyRecords:"),
      ),
    ).toEqual([]);
    const sentByPass = cloudflare.requests.slice(sent);
    expect(sentByPass.length).toBeGreaterThan(0);
    expect(
      sentByPass.filter(
        ({ key }) =>
          key.startsWith(`v1/missions/${A}/`) ||
          key.startsWith(`v1/missions/${B}/`),
      ),
    ).toEqual([]);
    expect(await deployment.all("historyMissions")).toEqual(historyBefore);
    const list = JSON.parse(
      cloudflare.objects.get("v1/missions.json") ?? "{}",
    ) as { missions: { missionId: string; lifecycleState: string }[] };
    expect(
      list.missions.filter(
        ({ missionId }) => missionId === A || missionId === B,
      ),
    ).toEqual([
      expect.objectContaining({ missionId: A, lifecycleState: "Ended" }),
      expect.objectContaining({ missionId: B, lifecycleState: "Ended" }),
    ]);
  });
});
