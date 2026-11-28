import {
  earthFixedFromGeodetic,
  FIRST_REVISIONS,
  greenwichMeanSiderealAngleRad,
  nodeRegressionRateRadPerS,
  publishMission,
} from "@open-launch-tracker/flight-model";
import type { StoredMeasuredOrbit } from "../celestrak/measured-orbit";
import { describe, expect, test } from "vitest";
import type { LaunchLibrary2Launch } from "../launch-library-2";
import {
  fromGeneratedRecord,
  generationReferences,
} from "../publisher/data-folder";
import type {
  CountdownEntry,
  MissionDetail,
  MissionListEntry,
} from "../spacex";
import {
  countdownEntry,
  FUTURE_T_ZERO_MS,
  launchNaming,
  listEntry,
  PRESENT_MS,
  sl1042MissionDetail,
  withUnmappedEntry,
} from "./test-rows";
import { storedResult } from "./stored-values";
import {
  generateUpcoming,
  type GenerationInputs,
  type KeptMatch,
  type KeptReport,
} from "./upcoming";

// The generation job's rules over hand-made stored rows, the one mission
// detail being sl-10-42's committed snapshot under invented links. The
// sequence through the real functions, alerts raised once across runs
// among it, is in test/real-backend/generation.real.ts.

const references = generationReferences();
const sha256 = (text: string) => Promise.resolve(`digest of ${text}`);

function inputs({
  missions,
  countdown = [],
  launches = [],
  details = {},
  readInFull = true,
  heldMatches = null,
  measuredOrbits,
}: {
  missions: MissionListEntry[];
  countdown?: CountdownEntry[];
  launches?: LaunchLibrary2Launch[];
  details?: Record<string, MissionDetail>;
  readInFull?: boolean;
  heldMatches?: { runId: string; matches: KeptMatch[] } | null;
  measuredOrbits?: StoredMeasuredOrbit[];
}): GenerationInputs {
  return {
    presentMs: PRESENT_MS,
    missionList: {
      version: 1,
      readInFull,
      fetchedAt: 6,
      entries: missions.map((entry) => ({
        link: entry.link,
        occurrence: 0,
        listed: true,
        entry,
      })),
    },
    countdown: { version: 2, fetchedAt: 7, entries: countdown },
    launches: launches.map((launch) => ({
      launchId: launch.id,
      changedAt: 3,
      launch,
    })),
    details: new Map(
      Object.entries(details).map(([link, detail]) => [
        link,
        { version: 4, changedAt: 5, detail },
      ]),
    ),
    heldMatches,
    ...(measuredOrbits === undefined ? {} : { measuredOrbits }),
  };
}

/**
 * An invented measured orbit document of a launch from SLC-40 at 53.16°,
 * as the CelesTrak job keeps one, its first sets two days after its T-zero
 * putting the pad on the northern pass, so that rule 1 finds it flown
 * northeast.
 */
function measuredOrbitFrom(
  launchId: string,
  spacexLink: string,
  tZeroMs: number,
): StoredMeasuredOrbit {
  const pad = references.sites.get("slc-40");
  if (pad === undefined) throw new Error("No site slc-40.");
  const orbit = {
    perigeeAltitudeM: 279_000,
    apogeeAltitudeM: 279_000,
    inclinationRad: (53.16 * Math.PI) / 180,
  };
  const epochMs = tZeroMs + 2 * 86_400_000;
  const [x, y, z] = earthFixedFromGeodetic(pad.position);
  const delta = Math.asin(
    Math.tan(Math.atan2(z, Math.hypot(x, y))) / Math.tan(orbit.inclinationRad),
  );
  const node =
    pad.position.longitudeRad -
    delta +
    greenwichMeanSiderealAngleRad(tZeroMs) +
    (nodeRegressionRateRadPerS(orbit) * (epochMs - tZeroMs)) / 1000;
  return {
    designator: "2029-350",
    launchId,
    query: "first",
    tZeroMs,
    spacexLink,
    name: `Starlink Group ${spacexLink.slice(3)}`,
    padSiteId: "slc-40",
    measured: {
      launchDesignator: "2029-350",
      ...orbit,
      ascendingNodeRightAscensionRad:
        ((node % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI),
      epochMs,
      elementSetCount: 27,
    },
    notUsable: null,
  };
}

const run = (given: GenerationInputs) =>
  generateUpcoming(given, references, sha256);

describe("the generation job's rules", () => {
  test("generates a mission with a stored detail from the stored rows, T-zero from the countdown file", async () => {
    const result = await run(
      inputs({
        missions: [listEntry("sl-10-99")],
        countdown: [countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS)],
        launches: [
          launchNaming("launch-a", ["sl-10-99"], FUTURE_T_ZERO_MS + 60_000),
        ],
        details: { "sl-10-99": sl1042MissionDetail() },
      }),
    );
    const [mission] = result.missions;
    expect(mission?.outcome).toBe("generated");
    expect(mission?.timing).toMatchObject({
      source: "countdown",
      tZeroUtc: "2030-01-02T03:04:05Z",
      precision: "second",
    });
    expect(mission?.inputs.launch?.launchId).toBe("launch-a");
    const record = JSON.parse(mission?.recordText ?? "null") as {
      generated: { fromHistory: boolean; eventTimes: string };
      mission: { title: string };
      tZero: { utc: string; precision: string; source: string };
      events: { name: string }[];
    };
    expect(record.generated).toMatchObject({
      fromHistory: false,
      eventTimes: "published",
    });
    expect(record.mission.title).toBe("Starlink Group 10-99");
    expect(record.tZero.source).toBe(
      "https://content.spacex.com/cms-assets/future_missions.json",
    );
    expect(record.events.map(({ name }) => name)).toContain("liftoff");
    // Built into published files as the publisher would, it is Upcoming.
    const published = publishMission(
      fromGeneratedRecord("sl-10-99", record).input,
      { publishedAtMs: PRESENT_MS, revisions: FIRST_REVISIONS },
    );
    expect(published.status.lifecycleState).toBe("Upcoming");
    // Generated, so its page notes that it has not been reviewed.
    expect(published.mission).toMatchObject({
      generatedFromHistory: false,
      reviewed: false,
    });
    expect(result.alerts).toEqual([]);
  });

  test("a mission without a stored detail gets no record, with Launch Library 2's T-zero to the minute", async () => {
    const result = await run(
      inputs({
        missions: [listEntry("sl-10-98")],
        launches: [launchNaming("launch-b", ["sl-10-98"], FUTURE_T_ZERO_MS)],
      }),
    );
    expect(result.missions).toMatchObject([
      {
        link: "sl-10-98",
        outcome: "awaitingDetail",
        recordText: null,
        timing: { source: "launchLibrary2", precision: "minute" },
        reports: [{ code: "no-mission-detail" }],
      },
    ]);
  });

  test("leaves a mission with a hand-written record to it, and a refused mission stops no other", async () => {
    const result = await run(
      inputs({
        missions: [
          listEntry("sl-10-42"),
          listEntry("sl-10-97", { launchSite: "Somewhere, Nowhere" }),
          listEntry("sl-10-99"),
        ],
        countdown: [
          countdownEntry("CORRELATION-sl-10-97", FUTURE_T_ZERO_MS),
          countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS),
        ],
        details: {
          "sl-10-42": sl1042MissionDetail(),
          "sl-10-97": sl1042MissionDetail(),
          "sl-10-99": sl1042MissionDetail(),
        },
      }),
    );
    expect(
      result.missions.map(({ link, outcome, recordText }) => ({
        link,
        outcome,
        hasRecord: recordText !== null,
      })),
    ).toEqual([
      { link: "sl-10-42", outcome: "handWritten", hasRecord: false },
      { link: "sl-10-97", outcome: "refused", hasRecord: false },
      { link: "sl-10-99", outcome: "generated", hasRecord: true },
    ]);
    expect(
      result.missions[1]?.reports
        .filter(({ severity }) => severity === "refused")
        .map(({ code }) => code),
    ).toEqual(["unknown-launch-site"]);
  });

  test("an Upcoming Falcon 9 with no known orbit is drawn as far as staging, and one the table of known orbits has a row for takes its row", async () => {
    const result = await run(
      inputs({
        missions: [
          listEntry("sl-10-98", { launchSite: "SLC-4E, California" }),
          listEntry("sl-10-99"),
        ],
        countdown: [
          countdownEntry("CORRELATION-sl-10-98", FUTURE_T_ZERO_MS),
          countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS),
        ],
        details: {
          "sl-10-98": sl1042MissionDetail(),
          "sl-10-99": sl1042MissionDetail(),
        },
      }),
    );
    const [vandenberg, cape] = result.missions;
    const record = JSON.parse(vandenberg?.recordText ?? "null") as {
      launchDirection: { source: string; estimateRange: object };
      vehicles: { id: string; plannedEndPoint?: { kind: string } }[];
    };
    expect(record.launchDirection).toMatchObject({
      source: "estimate",
      estimateRange: { fromDeg: 90, toDeg: 270 },
    });
    expect(
      record.vehicles.map(({ id, plannedEndPoint }) => [
        id,
        plannedEndPoint?.kind,
      ]),
    ).toEqual([
      ["booster", "drawn-to-separation"],
      ["upper-stage", "drawn-to-separation"],
      ["payload-batch", undefined],
    ]);
    expect(vandenberg?.reports.map(({ code }) => code)).toContain(
      "ascent-drawn-to-staging",
    );
    // Starlink Group 10 from SLC-40 has a row, which rule 2 lays in, and
    // rule 3 then leaves alone.
    expect(cape?.outcome).toBe("generated");
    expect(cape?.recordText).not.toContain("drawn-to-separation");
    expect(cape?.reports.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "orbit-laid-from-known-orbit",
        "ascent-not-drawn-plan-given",
      ]),
    );
    const laid = JSON.parse(cape?.recordText ?? "null") as {
      launchDirection: { direction: string };
      targetOrbit: { knownOrbitRowId: string; inclinationDeg: number };
      vehicles: { id: string; plannedEndPoint?: { kind: string } }[];
    };
    expect(laid.launchDirection.direction).toBe("northeast");
    expect(laid.targetOrbit).toMatchObject({
      knownOrbitRowId: "slc-40-starlink-group-10-droneship-northeast",
      inclinationDeg: 53.16,
    });
    expect(
      laid.vehicles.map(({ plannedEndPoint }) => plannedEndPoint?.kind),
    ).toEqual(["droneship", "orbit", undefined]);
    expect(cape?.inputs.measuredOrbits).toBeUndefined();
  });

  test("an Upcoming Starlink mission takes the orbit of the newest similar launch its matching pairs with a measured orbit", async () => {
    const flownMs = FUTURE_T_ZERO_MS - 20 * 86_400_000;
    const result = await run(
      inputs({
        missions: [
          listEntry("sl-10-97", { missionStatus: "completed" }),
          listEntry("sl-10-99"),
        ],
        countdown: [countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS)],
        launches: [launchNaming("launch-97", ["sl-10-97"], flownMs)],
        details: { "sl-10-99": sl1042MissionDetail() },
        measuredOrbits: [
          measuredOrbitFrom("launch-97", "sl-10-97", flownMs),
          // Newer, but its launch is not the one the matching pairs with
          // the link, so it is not used.
          measuredOrbitFrom(
            "launch-not-matched",
            "sl-10-97",
            flownMs + 86_400_000,
          ),
        ],
      }),
    );
    const [mission] = result.missions;
    expect(mission?.outcome).toBe("generated");
    expect(mission?.reports.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "orbit-laid-from-similar-launch",
        "ascent-not-drawn-plan-given",
      ]),
    );
    const record = JSON.parse(mission?.recordText ?? "null") as {
      launchDirection: { direction: string };
      targetOrbit: { similarLaunch: object; orbitKind: string };
    };
    expect(record.launchDirection.direction).toBe("northeast");
    expect(record.targetOrbit).toMatchObject({
      orbitKind: "insertion",
      similarLaunch: {
        name: "Starlink Group 10-97",
        spacexLink: "sl-10-97",
        launchDesignator: "2029-350",
        tZeroUtc: new Date(flownMs).toISOString().replace(".000Z", "Z"),
      },
    });
    expect(
      mission?.inputs.measuredOrbits?.map(({ launchId }) => launchId),
    ).toEqual(["launch-97"]);
    // Published as the publisher would, the mission file names the launch.
    const published = publishMission(
      fromGeneratedRecord("sl-10-99", record).input,
      { publishedAtMs: PRESENT_MS, revisions: FIRST_REVISIONS },
    );
    expect(published.withoutTrajectory).toEqual([]);
    const missionFile = published.files.find(({ path }) =>
      path.endsWith("/mission.json"),
    );
    expect(JSON.parse(missionFile?.text ?? "null")).toMatchObject({
      orbitTakenFrom: {
        name: "Starlink Group 10-97",
        tZero: new Date(flownMs).toISOString(),
      },
    });
  });

  test("an unmapped description is left out, does not break its mission, and alerts once for all missions", async () => {
    const detail = withUnmappedEntry(sl1042MissionDetail());
    const result = await run(
      inputs({
        missions: [listEntry("sl-10-98"), listEntry("sl-10-99")],
        countdown: [
          countdownEntry("CORRELATION-sl-10-98", FUTURE_T_ZERO_MS),
          countdownEntry("CORRELATION-sl-10-99", FUTURE_T_ZERO_MS),
        ],
        details: { "sl-10-98": detail, "sl-10-99": detail },
      }),
    );
    expect(result.missions.map(({ outcome }) => outcome)).toEqual([
      "generated",
      "generated",
    ]);
    expect(
      result.missions[0]?.reports.find(
        ({ code }) => code === "unmapped-wording",
      ),
    ).toMatchObject({ severity: "left-out" });
    expect(result.alerts).toEqual([
      expect.objectContaining({
        kind: "unmappedWording",
        key: "unmappedWording:digest of A wording no mission has used",
      }),
    ]);
  });

  test("a mission list read only partly holds the last full run's matches and alerts nothing of the matching", async () => {
    // Fresh, the launch would name two missions and match neither.
    const launch = launchNaming(
      "launch-c",
      ["sl-10-99", "sl-10-98"],
      FUTURE_T_ZERO_MS,
    );
    const given = {
      missions: [listEntry("sl-10-98"), listEntry("sl-10-99")],
      launches: [launch],
    };
    const fresh = await run(inputs(given));
    expect(fresh.matching.matches).toEqual([]);
    expect(fresh.alerts.map(({ kind }) => kind)).toEqual(["matchNeedsAPerson"]);

    const held = await run(
      inputs({
        ...given,
        readInFull: false,
        heldMatches: {
          runId: "an earlier run",
          matches: [{ link: "sl-10-99", launchId: "launch-c" }],
        },
      }),
    );
    expect(held.matching).toEqual({
      held: true,
      heldFrom: "an earlier run",
      matches: [{ link: "sl-10-99", launchId: "launch-c" }],
    });
    expect(held.alerts).toEqual([]);
    const sl1099 = held.missions.find(({ link }) => link === "sl-10-99");
    expect(sl1099?.timing.source).toBe("launchLibrary2");
    expect(sl1099?.reports.map(({ code }) => code)).toContain("matches-held");
  });

  const MINUTE = 60_000;
  const C = "CORRELATION-sl-10-99";
  const named = (
    netMs: number,
    options?: Parameters<typeof launchNaming>[3],
  ) => [launchNaming("launch-t", ["sl-10-99"], netMs, options)];
  test.each([
    {
      case: "a stale countdown entry gives way to Launch Library 2",
      countdown: [countdownEntry(C, FUTURE_T_ZERO_MS, { stale: true })],
      launches: named(FUTURE_T_ZERO_MS + MINUTE),
      expected: {
        source: "launchLibrary2",
        precision: "minute",
        tZeroUtc: "2030-01-02T03:05:05Z",
        pastStatedTZero: false,
      },
    },
    {
      case: "Launch Library 2 to the second",
      launches: named(FUTURE_T_ZERO_MS, {
        precision: { id: 0, name: "Second" },
      }),
      expected: {
        source: "launchLibrary2",
        precision: "second",
        tZeroUtc: "2030-01-02T03:04:05Z",
        pastStatedTZero: false,
      },
    },
    {
      case: "Launch Library 2 to the month gives no T-zero, and the assembly refuses",
      launches: named(FUTURE_T_ZERO_MS, {
        precision: { id: 7, name: "Month" },
      }),
      expected: {
        source: "none",
        precision: null,
        tZeroUtc: null,
        pastStatedTZero: false,
      },
      outcome: "refused",
    },
    {
      case: "a countdown T-zero's milliseconds are dropped",
      countdown: [countdownEntry(C, FUTURE_T_ZERO_MS + 250)],
      expected: {
        source: "countdown",
        precision: "second",
        tZeroUtc: "2030-01-02T03:04:05Z",
        pastStatedTZero: false,
      },
    },
    {
      case: "a paused countdown T-zero five minutes past keeps the mission, past its stated T-zero",
      countdown: [countdownEntry(C, PRESENT_MS - 5 * MINUTE, { paused: true })],
      expected: {
        source: "countdown",
        precision: "second",
        pastStatedTZero: true,
      },
    },
    {
      case: "Launch Library 2's net an hour past, the countdown entry without a T-zero, keeps the mission",
      countdown: [countdownEntry(C, null)],
      launches: named(PRESENT_MS - 60 * MINUTE),
      expected: {
        source: "launchLibrary2",
        precision: "minute",
        pastStatedTZero: true,
      },
    },
    {
      case: "a countdown T-zero past, not paused, in a file fetched a minute after it, is a liftoff: the mission leaves the run",
      countdown: [countdownEntry(C, PRESENT_MS - 2 * MINUTE)],
      countdownFetchedAt: PRESENT_MS - MINUTE,
      outcome: "liftedOff",
    },
    {
      case: "a countdown T-zero past, not paused, in a file fetched less than a minute after it, keeps the mission",
      countdown: [countdownEntry(C, PRESENT_MS - 2 * MINUTE)],
      countdownFetchedAt: PRESENT_MS - MINUTE - 1,
      expected: { source: "countdown", pastStatedTZero: true },
    },
    {
      case: "a link on two listed entries is refused",
      twice: true,
      countdown: [countdownEntry(C, FUTURE_T_ZERO_MS)],
      expected: { source: "countdown", pastStatedTZero: false },
      outcome: "refused",
      refusedFor: ["list-entry-not-one"],
    },
  ] as {
    case: string;
    countdown?: CountdownEntry[];
    countdownFetchedAt?: number;
    launches?: LaunchLibrary2Launch[];
    twice?: boolean;
    expected?: Record<string, unknown>;
    outcome?: string;
    refusedFor?: string[];
  }[])(
    "T-zero and Upcoming: $case",
    async ({
      countdown = [],
      countdownFetchedAt,
      launches = [],
      twice = false,
      expected,
      outcome = "generated",
      refusedFor,
    }) => {
      const given = inputs({
        missions: [listEntry("sl-10-99")],
        countdown,
        launches,
        details: { "sl-10-99": sl1042MissionDetail() },
      });
      if (countdownFetchedAt !== undefined && given.countdown !== null) {
        given.countdown.fetchedAt = countdownFetchedAt;
      }
      const result = await run(
        twice
          ? {
              ...given,
              missionList: {
                ...given.missionList,
                entries: [0, 1].map((occurrence) => ({
                  link: "sl-10-99",
                  occurrence,
                  listed: true,
                  entry: listEntry("sl-10-99"),
                })),
              },
            }
          : given,
      );
      if (outcome === "liftedOff") {
        expect(result.missions).toEqual([]);
        expect(result.notConsidered).toMatchObject([
          { link: "sl-10-99", reason: "liftedOff" },
        ]);
        return;
      }
      const [mission] = result.missions;
      expect(mission?.outcome).toBe(outcome);
      expect(mission?.timing).toMatchObject(expected ?? {});
      if (expected?.pastStatedTZero === true) {
        expect(mission?.reports.map(({ code }) => code)).toContain(
          "past-stated-t-zero",
        );
      }
      if (refusedFor !== undefined) {
        expect(result.refused).toMatchObject([
          { link: "sl-10-99", reasons: refusedFor.map((code) => ({ code })) },
        ]);
      }
    },
  );

  test("a launch naming a link SpaceX does not list alerts only once it is firm, known to a day, or past", async () => {
    const tbdMonth = {
      status: { id: 2, name: "To Be Determined" },
      precision: { id: 7, name: "Month" },
    };
    const result = await run(
      inputs({
        missions: [listEntry("sl-10-99")],
        launches: [
          launchNaming("routine", ["sl-15-21"], FUTURE_T_ZERO_MS, tbdMonth),
          launchNaming("firm", ["sl-15-22"], FUTURE_T_ZERO_MS),
          launchNaming("past", ["sl-15-23"], PRESENT_MS - 60_000, tbdMonth),
        ],
      }),
    );
    expect(result.matchingNotAlerted).toMatchObject([
      { launchId: "routine", reason: "noMissionWithLink: sl-15-21" },
    ]);
    expect(result.alerts.map(({ key }) => key.split(":")[1])).toEqual([
      "firm",
      "past",
    ]);
  });

  test("the reports kept put a refusal before every note, whatever the cap cuts", async () => {
    const note: KeptReport = {
      code: "a-note",
      severity: "note",
      message: "",
      entries: [],
      vehicleIds: [],
    };
    const [mission] = (await run(inputs({ missions: [listEntry("sl-10-98")] })))
      .missions;
    if (mission === undefined) throw new Error("no mission");
    const stored = await storedResult(
      {
        ...mission,
        outcome: "refused",
        reports: [
          ...Array.from({ length: 150 }, () => note),
          { ...note, code: "a-refusal", severity: "refused" },
        ],
      },
      await run(inputs({ missions: [] })),
      {},
      sha256,
    );
    expect(stored.reports[0]?.code).toBe("a-refusal");
    expect(stored.reports).toHaveLength(100);
    expect(stored.reportsLeftOut).toBe(51);
  });
});
