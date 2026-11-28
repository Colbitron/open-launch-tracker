// The generation job on Convex's local backend: generation:run and
// generation:dryRun through the real functions, over hand-made rows put in
// the tables the SpaceX and Launch Library 2 jobs store, the one mission
// detail being sl-10-42's committed snapshot under invented links. Nothing
// here requests anything: no source, no bucket. Run with
// `pnpm test:real-backend`; see the package README.
import { beforeEach, describe, expect, inject, test } from "vitest";
import { internal } from "../../convex/_generated/api";
import type { CountdownEntry } from "../../src/spacex";
import {
  countdownEntry,
  FUTURE_T_ZERO_MS,
  launchNaming,
  listEntry,
  PRESENT_MS,
  sl1042MissionDetail,
  withUnmappedEntry,
} from "../../src/generation/test-rows";
import {
  MAX_EXPECTED_STAMPS,
  stampKeyOf,
} from "../../convex/generationRecords";
import { Deployment } from "./deployment";
import { storeRows } from "./rows";

const { url, adminKey } = inject("backend");
const deployment = new Deployment(url, adminKey);

// A run that keeps what it finds judges Upcoming against the clock; the
// fixtures' T-zero, in 2030, is still to come. A past T-zero is made from
// the clock too.
const run = () => deployment.action(internal.generation.run, {});
const MINUTE = 60_000;

/** Replaces the stored countdown entry of `correlationId`. */
async function setCountdown(entry: CountdownEntry) {
  const doc = (await deployment.all("spacexCountdown")).find(
    ({ correlationId }) => correlationId === entry.correlationId,
  );
  await deployment.patch("spacexCountdown", [String(doc?._id)], { entry });
}

const rowOf = async (link: string) =>
  (await deployment.all("generatedMissions")).find(
    (row) => row.link === link,
  ) as
    | {
        latest: {
          runId: string;
          outcome: string;
          timing: { pastStatedTZero: boolean };
        };
        notConsidered: { runId: string; reason: string } | null;
      }
    | undefined;

const generationAlerts = async () =>
  (await deployment.all("alerts"))
    .filter(({ source }) => source === "generation")
    .map(({ kind, link, occurrences }) => ({ kind, link, occurrences }));

beforeEach(async () => {
  await deployment.settle();
  await deployment.cancelScheduled();
  await deployment.clearTables();
});

describe("the generation job", () => {
  test("keeps each Upcoming mission's result, raises each alert once across runs, and its dry run writes nothing", async () => {
    await storeRows(deployment, {
      missions: [
        listEntry("sl-10-42"),
        listEntry("sl-10-97", { launchSite: "Somewhere, Nowhere" }),
        listEntry("sl-10-98"),
        listEntry("sl-10-99"),
        listEntry("sl-9-1", { missionStatus: "final" }),
      ],
      countdown: [
        countdownEntry("CORRELATION-sl-10-97", FUTURE_T_ZERO_MS),
        countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS),
      ],
      launches: [
        launchNaming("launch-a", ["sl-10-98"], FUTURE_T_ZERO_MS),
        // Names a mission SpaceX does not list: a person should look.
        launchNaming("launch-x", ["sl-10-96"], FUTURE_T_ZERO_MS),
      ],
      details: {
        "sl-10-42": sl1042MissionDetail(),
        "sl-10-97": sl1042MissionDetail(),
        "sl-10-99": withUnmappedEntry(sl1042MissionDetail()),
      },
    });

    const first = await run();
    expect(first.outcome).toBe("ran");
    if (first.outcome !== "ran") return;
    expect(
      first.missions.map(({ link, outcome, timing }) => [
        link,
        outcome,
        timing.source,
      ]),
    ).toEqual([
      ["sl-10-42", "handWritten", "none"],
      ["sl-10-97", "refused", "countdown"],
      ["sl-10-98", "awaitingDetail", "launchLibrary2"],
      ["sl-10-99", "generated", "countdown"],
    ]);
    // The job's two, and one for the refused mission, under its link.
    const raised = [
      { kind: "matchNeedsAPerson", link: null, occurrences: 1 },
      { kind: "unmappedWording", link: null, occurrences: 1 },
      { kind: "missionRefused", link: "sl-10-97", occurrences: 1 },
    ];
    expect(first.alertsRaised).toBe(3);
    expect(await generationAlerts()).toEqual(raised);
    const kept = await deployment.all("generatedMissions");
    expect(kept.map(({ link }) => link).sort()).toEqual([
      "sl-10-42",
      "sl-10-97",
      "sl-10-98",
      "sl-10-99",
    ]);
    const before = kept.find(({ link }) => link === "sl-10-99")?.record as {
      sha256: string;
      firstMadeAt: number;
      lastMadeAt: number;
    };

    // The dry run builds the generated record's files and writes nothing.
    const dry = await deployment.action(internal.generation.dryRun, {
      link: "sl-10-99",
      publishedAtMs: PRESENT_MS,
    });
    expect(dry).toMatchObject({
      outcome: "built",
      lifecycleState: "Upcoming",
      inconsistencies: [],
      // Starlink Group 10 from SLC-40: the table of known orbits' row is
      // laid in (rule 2), so every vehicle drawn has its trajectory.
      withoutTrajectory: [],
    });
    if (dry.outcome !== "built") return;
    expect(
      dry.files?.map(({ path }) => path.replace(/-[0-9a-f]{14}\./, "-….")),
    ).toEqual([
      "missions/sl-10-99/trajectories-1-….json",
      "missions/sl-10-99/mission.json",
      "missions/sl-10-99/status.json",
    ]);
    expect(
      await deployment.action(internal.generation.dryRun, { link: "sl-10-98" }),
    ).toEqual({
      link: "sl-10-98",
      outcome: "noRecord",
      latestOutcome: "awaitingDetail",
    });
    expect(await deployment.all("publishedFiles")).toEqual([]);
    expect(await deployment.all("publishedMissions")).toEqual([]);

    // Again: the same record is kept, not replaced, and no alert is
    // raised twice, the identical refusal included.
    const second = await run();
    expect(second.outcome === "ran" && second.alertsRaised).toBe(0);
    expect(await generationAlerts()).toEqual(raised);
    const after = (await deployment.all("generatedMissions")).find(
      ({ link }) => link === "sl-10-99",
    )?.record as typeof before;
    expect(after.sha256).toBe(before.sha256);
    expect(after.firstMadeAt).toBe(before.firstMadeAt);
    expect(after.lastMadeAt).toBeGreaterThanOrEqual(before.lastMadeAt);
    expect((await deployment.all("generationRuns")).length).toBe(2);
  });

  test("a mission list read only partly holds the matches of the last run that read it in full", async () => {
    const missions = [listEntry("sl-10-98"), listEntry("sl-10-99")];
    await storeRows(deployment, {
      missions,
      countdown: [],
      launches: [launchNaming("launch-c", ["sl-10-99"], FUTURE_T_ZERO_MS)],
      details: {},
    });
    const full = await run();
    expect(full.outcome === "ran" && full.matching).toEqual({
      held: false,
      heldFrom: null,
      matches: 1,
    });

    // Now the list's last store read only partly, and the launch would,
    // matched afresh, name both missions and match neither.
    const [listState] = (await deployment.all("spacexFileStates")).filter(
      ({ file }) => file === "missionList",
    );
    await deployment.patch("spacexFileStates", [String(listState?._id)], {
      storedSha256: null,
    });
    const [launchDoc] = await deployment.all("launchLibrary2Launches");
    await deployment.patch("launchLibrary2Launches", [String(launchDoc?._id)], {
      launch: launchNaming(
        "launch-c",
        ["sl-10-99", "sl-10-98"],
        FUTURE_T_ZERO_MS,
      ),
    });
    const partly = await run();
    expect(partly.outcome).toBe("ran");
    if (partly.outcome !== "ran" || full.outcome !== "ran") return;
    expect(partly.matching).toEqual({
      held: true,
      heldFrom: full.runId,
      matches: 1,
    });
    expect(
      partly.missions.find(({ link }) => link === "sl-10-99")?.timing.source,
    ).toBe("launchLibrary2");
    expect(partly.alertsRaised).toBe(0);
    expect(await generationAlerts()).toEqual([]);
  });

  test("a mission a run does not consider has its row stamped with why, and the record's query says which run and when", async () => {
    await storeRows(deployment, {
      missions: [listEntry("sl-10-98"), listEntry("sl-10-99")],
      countdown: [countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS)],
      launches: [],
      details: { "sl-10-99": sl1042MissionDetail() },
    });
    const first = await run();
    if (first.outcome !== "ran") throw new Error(first.reason);

    // The countdown T-zero comes, not paused, in a file fetched a minute
    // after it, and SpaceX stops listing sl-10-98.
    await setCountdown(
      countdownEntry("CORRELATION-sl-10-99", Date.now() - 2 * MINUTE),
    );
    const [countdownState] = (await deployment.all("spacexFileStates")).filter(
      ({ file }) => file === "countdown",
    );
    await deployment.patch("spacexFileStates", [String(countdownState?._id)], {
      storedFetchedAt: Date.now(),
    });
    const [listed98] = (await deployment.all("spacexMissionList")).filter(
      ({ link }) => link === "sl-10-98",
    );
    await deployment.patch("spacexMissionList", [String(listed98?._id)], {
      listed: false,
    });
    const second = await run();
    if (second.outcome !== "ran") throw new Error(second.reason);
    expect(second.missions).toEqual([]);
    expect(second.pastTZero.map(({ link }) => link)).toEqual(["sl-10-99"]);
    expect(await rowOf("sl-10-99")).toMatchObject({
      latest: { runId: first.runId, outcome: "generated" },
      notConsidered: { runId: second.runId, reason: "liftedOff" },
    });
    expect(await rowOf("sl-10-98")).toMatchObject({
      latest: { runId: first.runId, outcome: "awaitingDetail" },
      notConsidered: { runId: second.runId, reason: "notListed" },
    });
    const kept = await deployment.query(internal.generationRecords.record, {
      link: "sl-10-99",
    });
    expect(kept).toMatchObject({
      latest: {
        runId: first.runId,
        outcome: "generated",
        presentMs: first.presentMs,
      },
      notConsidered: {
        runId: second.runId,
        reason: "liftedOff",
        presentMs: second.presentMs,
      },
      record: { runId: first.runId },
    });
    expect(typeof kept?.record?.lastMadeAt).toBe("number");
  });

  test("a paused T-zero, or Launch Library 2's, that has come keeps the mission in the run, its record still made", async () => {
    await storeRows(deployment, {
      missions: [listEntry("sl-10-98"), listEntry("sl-10-99")],
      countdown: [
        countdownEntry("CORRELATION-sl-10-98", null),
        countdownEntry("CORRELATION-sl-10-99", Date.now() - 5 * MINUTE, {
          paused: true,
        }),
      ],
      launches: [
        launchNaming("launch-d", ["sl-10-98"], Date.now() - 60 * MINUTE),
      ],
      details: {
        "sl-10-98": sl1042MissionDetail(),
        "sl-10-99": sl1042MissionDetail(),
      },
    });
    const result = await run();
    if (result.outcome !== "ran") throw new Error(result.reason);
    expect(result.pastTZero).toEqual([]);
    expect(
      result.missions.map(({ link, outcome, timing }) => [
        link,
        outcome,
        timing.source,
        timing.pastStatedTZero,
      ]),
    ).toEqual([
      ["sl-10-98", "generated", "launchLibrary2", true],
      ["sl-10-99", "generated", "countdown", true],
    ]);
    expect(await rowOf("sl-10-99")).toMatchObject({
      latest: { runId: result.runId, timing: { pastStatedTZero: true } },
      notConsidered: null,
    });
  });

  test("the store reads only the rows it can change, those past its bound of keys too, and gives a row stamped before the key its key", async () => {
    const summary = (runId: string) => ({
      runId,
      startedAt: Date.now(),
      presentMs: Date.now(),
      missionList: { version: 1, entries: 2_503, fetchedAt: 1 },
      listReadInFull: true,
      countdown: null,
      launches: 0,
      matching: { held: false, heldFrom: null, matches: [] },
      pastTZero: [],
      otherRockets: [],
      refused: [],
      matchingNotAlerted: [],
    });
    const result = (link: string) => ({
      link,
      outcome: "awaitingDetail" as const,
      timing: {
        source: "none" as const,
        tZeroUtc: null,
        precision: null,
        pastStatedTZero: false,
        why: [],
      },
      reports: [],
      reportsLeftOut: 0,
      inputs: {
        listEntry: { version: 1, sha256: `entry of ${link}` },
        detail: null,
        countdown: null,
        launch: null,
        overlay: null,
        data: [],
        matchesHeld: false,
        fetchedAt: { missionList: 1, countdown: null },
      },
      record: null,
    });
    const note = `SpaceX's mission list gives its status as "success"`;
    const flown = (link: string) => ({
      link,
      reason: "statusNotUpcoming" as const,
      note,
    });
    // A list of 2,503 links, more than three times today's, so that there
    // are more keys than the bound. Three missions long past have rows: of
    // their keys, old-c's is past the bound, so its row is read each run.
    const old = ["old-a", "old-b", "old-c"];
    const longPast = [
      ...Array.from({ length: 2_500 }, (_, i) =>
        flown(`past-${String(i).padStart(4, "0")}`),
      ),
      ...old.map(flown),
    ];
    const keys = await Promise.all(
      longPast.map(({ link }) => stampKeyOf(link, "statusNotUpcoming", note)),
    );
    const lastKept = keys.sort()[MAX_EXPECTED_STAMPS - 1] ?? "";
    const pastTheBound = [];
    for (const link of old) {
      if ((await stampKeyOf(link, "statusNotUpcoming", note)) > lastKept) {
        pastTheBound.push(link);
      }
    }
    expect(pastTheBound).toEqual(["old-c"]);

    const upcoming = [result("up-a"), result("up-b"), result("up-c")];
    const storeRun = async (runId: string, missions = upcoming) => {
      const cursor = await deployment.logCursor();
      await deployment.mutation(internal.generationRecords.store, {
        run: summary(runId),
        missions,
        notConsidered: longPast.filter(
          ({ link }) => !missions.some((mission) => mission.link === link),
        ),
        unlisted: [],
        alerts: [],
      });
      const [stored] = (await deployment.completionsSince(cursor)).filter(
        ({ identifier }) => identifier === "generationRecords:store",
      );
      return stored?.usageStats?.databaseReadDocuments;
    };
    await storeRun("run-1", [...upcoming, ...old.map(result)]);
    await storeRun("run-2");

    // old-a as a run before `stampKey` was added left it.
    const rows = await deployment.all("generatedMissions");
    await deployment.clearTables();
    await deployment.insert(
      "generatedMissions",
      rows.map((row) => {
        const copy = { ...row };
        delete copy._id;
        delete copy._creationTime;
        if (row.link === "old-a") delete copy.stampKey;
        return copy;
      }),
    );
    const keyOf = async (link: string) =>
      (await deployment.all("generatedMissions")).find(
        (row) => row.link === link,
      )?.stampKey;
    expect(await keyOf("old-a")).toBeUndefined();

    // The next run reads old-a, gives it its key and leaves its stamp; the
    // one after reads the three Upcoming missions' rows and old-c's only.
    await storeRun("run-3");
    expect(await keyOf("old-a")).toBe(
      await stampKeyOf("old-a", "statusNotUpcoming", note),
    );
    expect(await storeRun("run-4")).toBe(upcoming.length + 1);
    for (const link of old) {
      expect(
        await deployment.query(internal.generationRecords.record, { link }),
      ).toMatchObject({
        latest: { runId: "run-1" },
        notConsidered: { runId: "run-4", reason: "statusNotUpcoming", note },
      });
    }
  });

  test("a run given a present is a look: it keeps nothing and raises nothing, a refusal included", async () => {
    await storeRows(deployment, {
      missions: [
        listEntry("sl-10-97", { launchSite: "Somewhere, Nowhere" }),
        listEntry("sl-10-99"),
      ],
      countdown: [
        countdownEntry("CORRELATION-sl-10-97", FUTURE_T_ZERO_MS),
        countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS),
      ],
      launches: [],
      details: {
        "sl-10-97": sl1042MissionDetail(),
        "sl-10-99": withUnmappedEntry(sl1042MissionDetail()),
      },
    });
    const look = await deployment.action(internal.generation.run, {
      presentMs: PRESENT_MS,
    });
    expect(look).toMatchObject({
      outcome: "ran",
      stored: false,
      alertsRaised: null,
      alertsFound: 1,
    });
    expect(
      look.outcome === "ran" && look.refused.map(({ link }) => link),
    ).toEqual(["sl-10-97"]);
    expect(await deployment.all("generatedMissions")).toEqual([]);
    expect(await deployment.all("generationRuns")).toEqual([]);
    expect(await deployment.all("alerts")).toEqual([]);
  });
});

describe("the status composer", () => {
  test("statusComposer:compose returns a status for a kept record and stores nothing", async () => {
    await storeRows(deployment, {
      missions: [listEntry("sl-10-99")],
      countdown: [countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS)],
      launches: [],
      details: { "sl-10-99": sl1042MissionDetail() },
    });
    await deployment.insert("spacexCountdownSightings", [
      {
        triedAt: Date.now() - MINUTE,
        answeredAt: Date.now() - MINUTE,
        rawAnswerId: null,
        outcomeKind: "read",
        finalReadFor: null,
        stale: false,
      },
    ]);
    expect((await run()).outcome).toBe("ran");

    const tables = [
      "generatedMissions",
      "generationRuns",
      "alerts",
      "publishedFiles",
      "publishedMissions",
      "publisherLease",
      "missionSettingsChanges",
      "spacexCountdownSightings",
      "spacexFileStates",
    ];
    const before = await Promise.all(
      tables.map((table) => deployment.all(table)),
    );
    const answer = await deployment.action(internal.statusComposer.compose, {});
    expect(answer.missions).toMatchObject([
      {
        outcome: "composed",
        missionId: "sl-10-99",
        status: { lifecycleState: "Upcoming", outcomes: [] },
      },
    ]);
    const one = await deployment.action(internal.statusComposer.compose, {
      missionId: "sl-10-98",
    });
    expect(one.missions).toMatchObject([
      { outcome: "refused", code: "never-considered" },
    ]);
    expect(
      await Promise.all(tables.map((table) => deployment.all(table))),
    ).toEqual(before);
  });
});
