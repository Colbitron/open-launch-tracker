// The readers of the data folder's files refuse malformed or inconsistent
// input, saying what is wrong and where.

import { describe, expect, test } from "vitest";
import sitesJson from "../../../../data/sites.json";
import {
  edited,
  MISSION_RECORD,
  PROFILE_RECORD,
  readPlan,
  readProfile,
} from "../testing/flight-15";
import { expectRefusal } from "../testing/expect-refusal";
import { MISSION_RECORD as NROL_97_RECORD } from "../testing/nrol-97";
import { MISSION_RECORD as ROMAN_RECORD } from "../testing/roman";
import { targetOrbitOf, trajectoryPlan } from "./mission-plan";
import { readSites } from "./sites";
import {
  readSyntheticPlan,
  syntheticRecord,
} from "../testing/synthetic-rocket";

describe("reading a mission record", () => {
  test.each([
    {
      what: "an event whose name is not canonical",
      path: "events[12].name",
      change: () => "max-queue",
      problem: /"max-queue" is not a canonical event name/,
    },
    {
      what: "an event concerning a vehicle the record does not list",
      path: "events[12].vehicleIds[1]",
      change: () => "lander",
      problem: /no vehicle "lander"/,
    },
    {
      what: "a launch site that does not resolve",
      path: "launchSiteId",
      change: () => "starbase-pad-9",
      problem: /no site "starbase-pad-9"/,
    },
    {
      what: "a carried event before liftoff",
      path: "events[12].missionClockSeconds",
      change: () => -5,
      problem: /carried by trajectories.*falls before it, at -5 s/,
      at: "events[12]",
    },
    {
      what: "a value of the wrong type",
      path: "tZero.utc",
      change: () => 1_794_610_056,
      problem: /expected a string, got 1794610056/,
    },
    {
      what: "a T-zero on a day that does not exist",
      path: "tZero.utc",
      change: () => "2026-02-30T00:00:00Z",
      problem: /expected a real UTC date-time/,
    },
    {
      what: "a T-zero at hour 24",
      path: "tZero.utc",
      change: () => "2026-11-13T24:00:00Z",
      problem: /expected a real UTC date-time/,
    },
    {
      what: "a T-zero of a precision it does not know",
      path: "tZero.precision",
      change: () => "hour",
      problem: /expected "second" or "minute", got "hour"/,
    },
    {
      what: "two carried events of one vehicle less than a millisecond apart",
      path: "events[14].missionClockSeconds",
      change: () => 139.0004,
      problem:
        /"hot-staging" at 139.0004 s falls in the same whole millisecond as "main-engine-cutoff" at 139 s/,
      at: "events[14]",
    },
    {
      what: "a correction that does not list its planned end's event as not flown",
      path: "flown.handCorrections[0].eventsNotFlownAsPlanned",
      change: () => [],
      problem: /must list "catch"/,
    },
    {
      what: "a correction that lists its replaced end's event as flown",
      path: "flown.handCorrections[0].eventsNotFlownAsPlanned[2].flown",
      change: () => true,
      problem: /must be false: "catch" is the event of the planned end point/,
    },
    {
      what: "a burn ending early at a cut-off solved by an unknown rule",
      path: "flown.handCorrections[0].departsFromPlan.burnEndsEarly.cutOffSolvedFor",
      change: () => "by-eye",
      problem: /expected "end-point-downrange-distance", got "by-eye"/,
    },
    {
      what: "a burn ending early whose published end is not shown as flown differently",
      path: "flown.handCorrections[0].eventsNotFlownAsPlanned[0].flown",
      change: () => false,
      problem:
        /must list "boostback-burn-end", the published end of the burn that ended early, with "flown": true/,
      at: "flown.handCorrections[0].eventsNotFlownAsPlanned",
    },
    {
      what: "a hand-corrected end point not marked approximate",
      path: "flown.handCorrections[0].endPoint.approximate",
      change: () => false,
      problem: /always approximate/,
    },
  ])("refuses $what", ({ path, change, problem, at }) => {
    expectRefusal(
      () => readPlan(edited(MISSION_RECORD, path, change)),
      `missionRecord.${at ?? path}`,
      problem,
    );
  });

  test("refuses a T-zero with no precision", () => {
    // As a file would be read, with the key gone rather than undefined.
    const record: unknown = JSON.parse(
      JSON.stringify(
        edited(MISSION_RECORD, "tZero.precision", () => undefined),
      ),
    );
    expectRefusal(
      () => readPlan(record),
      "missionRecord.tZero",
      /is missing "precision"/,
    );
  });
});

describe("reading the landing zones in a pad's area", () => {
  test("reads SLC-4E's one landing zone, LZ-4", () => {
    expect(readSites(sitesJson).get("slc-4e")?.landingZoneIds).toEqual([
      "lz-4",
    ]);
  });
  test.each([
    {
      what: "a landing zone the sites do not have",
      path: "sites[4].landingZones.siteIds[0]",
      change: () => "lz-9",
      problem: /no site "lz-9" in the sites file/,
    },
    {
      what: "no landing zone",
      path: "sites[4].landingZones.siteIds",
      change: () => [],
      problem: /must name at least one landing zone/,
    },
  ])("refuses $what", ({ path, change, problem }) => {
    expectRefusal(
      () =>
        readSites(JSON.parse(JSON.stringify(edited(sitesJson, path, change)))),
      `sites.${path}`,
      problem,
    );
  });
});

describe("a record's launch direction and target orbit", () => {
  // Flight 15's record as a generated one is before its rocket has a
  // profile: nothing known as flown, and no planned end point, or one.
  const noFlown = edited(MISSION_RECORD, "flown", () => undefined);
  const withEnds = (keep: readonly string[]) =>
    edited(noFlown, "vehicles", (vehicles) =>
      (vehicles as { readonly id: string }[]).map((vehicle) =>
        keep.includes(vehicle.id)
          ? vehicle
          : { ...vehicle, plannedEndPoint: undefined },
      ),
    );
  // Through JSON, as a record file is read, so that a key left out is absent.
  const without = (record: unknown, keys: readonly string[]): unknown =>
    JSON.parse(
      JSON.stringify(
        keys.reduce((json, key) => edited(json, key, () => undefined), record),
      ),
    );

  test("may be left out where no vehicle has a planned end point, and the plan then has neither, which the builder refuses", () => {
    const plan = readPlan(
      without(withEnds([]), ["launchDirection", "targetOrbit"]),
    );
    expect(plan).not.toHaveProperty("launchDirection");
    expect(plan).not.toHaveProperty("targetOrbit");
    expect(plan.events).toHaveLength(37);
    expectRefusal(
      () => trajectoryPlan(plan),
      "missionRecord",
      /is missing "launchDirection", which building a trajectory needs/,
    );
  });

  test("may be given one without the other where no vehicle has a planned end point; the builder refuses a plan without its launch direction, and a flight to orbit without its target orbit", () => {
    const noOrbit = readPlan(without(withEnds([]), ["targetOrbit"]));
    expect(noOrbit).not.toHaveProperty("targetOrbit");
    expect(trajectoryPlan(noOrbit)).not.toHaveProperty("targetOrbit");
    expectRefusal(
      () => targetOrbitOf(noOrbit, 'the powered ascent of "ship"'),
      "missionRecord",
      /is missing "targetOrbit", which the powered ascent of "ship" needs/,
    );
    const noDirection = readPlan(without(withEnds([]), ["launchDirection"]));
    expect(noDirection).toHaveProperty("targetOrbit");
    expectRefusal(
      () => trajectoryPlan(noDirection),
      "missionRecord",
      /is missing "launchDirection", which building a trajectory needs/,
    );
  });

  test("may leave out the target orbit where only boosters have planned end points, as NROL-97's record does", () => {
    const plan = readPlan(without(withEnds(["booster"]), ["targetOrbit"]));
    expect(plan).not.toHaveProperty("targetOrbit");
    expect(plan.launchDirection).toBeDefined();
  });

  test.each([
    {
      what: "a booster ending on an orbit without the target orbit",
      path: "vehicles[2].plannedEndPoint",
      change: () => ({ kind: "orbit", event: "stage-separation" }),
      at: "missionRecord",
      problem: /^missionRecord: is missing "targetOrbit"$/,
    },
    {
      what: "an estimate range on a heading that is not an estimate",
      path: "launchDirection.source",
      change: () => "https://example.org/",
      at: "missionRecord.launchDirection.estimateRange",
      problem: /the heading's "source" is not "estimate"/,
    },
    {
      what: "a heading outside its estimate range",
      path: "launchDirection.estimateRange.toDeg",
      change: () => 40,
      at: "missionRecord.launchDirection.azimuthGroundRelativeDeg",
      problem: /lies outside its estimateRange/,
    },
  ])("refuses, in NROL-97's record, $what", ({ path, change, at, problem }) => {
    expectRefusal(
      () => readPlan(edited(NROL_97_RECORD, path, change)),
      at,
      problem,
    );
  });

  test.each(["launchDirection", "targetOrbit"])(
    "are required, as before, once one vehicle has a planned end point: %s",
    (key) => {
      expectRefusal(
        () => readPlan(without(withEnds(["ship"]), [key])),
        "missionRecord",
        new RegExp(`^missionRecord: is missing "${key}"$`),
      );
    },
  );
});

describe("a record's departure orbit", () => {
  // Roman's record, whose second stage ends on its departure orbit.
  test("is refused where no vehicle ends on it, and required where one does", () => {
    expectRefusal(
      () =>
        readPlan(
          edited(
            ROMAN_RECORD,
            "vehicles[3].plannedEndPoint.kind",
            () => "orbit",
          ),
        ),
      "missionRecord.departureOrbit",
      /no vehicle has a "departure-orbit" end, so it would not be used/,
    );
    expectRefusal(
      () => readPlan(edited(ROMAN_RECORD, "departureOrbit", () => undefined)),
      "missionRecord.vehicles[3].plannedEndPoint",
      /is a "departure-orbit" end, but the record has no "departureOrbit"/,
    );
  });
});

describe("reading a droneship end's uncertainty", () => {
  const position = "vehicles[0].plannedEndPoint.typicalPosition";

  function droneshipEnd(record: unknown = syntheticRecord()) {
    const end = readSyntheticPlan(record).vehicles[0]?.plannedEnd;
    if (end?.kind !== "droneship") throw new Error("No droneship end.");
    return end;
  }

  test("carries a radius or an unknown uncertainty, and the basis, into the plan", () => {
    expect(droneshipEnd()).toMatchObject({
      uncertainty: { kind: "radius", radiusM: 40_000 },
      basis: "published",
    });
    const inferred = edited(syntheticRecord(), position, (value) => ({
      ...(value as Record<string, unknown>),
      uncertainty: { kind: "unknown" },
      basis: "inferred",
    }));
    expect(droneshipEnd(inferred)).toMatchObject({
      uncertainty: { kind: "unknown" },
      basis: "inferred",
    });
  });

  test.each([
    {
      what: "a typical position with no uncertainty",
      path: position,
      change: (value: unknown) => {
        const rest = { ...(value as Record<string, unknown>) };
        delete rest.uncertainty;
        return rest;
      },
      problem: /is missing "uncertainty"/,
    },
    {
      what: "a radius with no figure",
      path: `${position}.uncertainty`,
      change: () => ({ kind: "radius" }),
      problem: /is missing "radiusM"/,
    },
    {
      what: "a negative radius",
      path: `${position}.uncertainty.radiusM`,
      change: () => -40_000,
      problem: /must be from 0 to/,
    },
    {
      what: "an uncertainty of an unknown kind",
      path: `${position}.uncertainty.kind`,
      change: () => "about 40 km",
      problem: /expected "radius" or "unknown"/,
    },
    {
      what: "a basis that is neither published nor inferred",
      path: `${position}.basis`,
      change: () => "guessed",
      problem: /expected "published" or "inferred"/,
    },
  ])("refuses $what", ({ path, change, problem }) => {
    expectRefusal(
      () => readSyntheticPlan(edited(syntheticRecord(), path, change)),
      `missionRecord.${path}`,
      problem,
    );
  });
});

describe("reading a vehicle profile", () => {
  test("refuses a ballistic coefficient outside a physical range", () => {
    expectRefusal(
      () =>
        readProfile(
          edited(
            PROFILE_RECORD,
            "afterSeparation.booster.events[0].phaseBefore.ballisticCoefficientKgPerM2",
            () => 20,
          ),
        ),
      "profile.afterSeparation.booster.events[0].phaseBefore.ballisticCoefficientKgPerM2",
      /must be from 100 to 1000000, got 20/,
    );
  });

  test("refuses a state that does not fit the motion before it", () => {
    expectRefusal(
      () =>
        readProfile(
          edited(
            PROFILE_RECORD,
            "afterSeparation.booster.events[0].state",
            () => ({
              kind: "given",
              altitudeM: 67_000,
              downrangeDistanceM: 58_000,
              groundRelativeSpeedMPerS: 1_450,
              flightPathAngleDeg: 33,
            }),
          ),
        ),
      "profile.afterSeparation.booster.events[0].state.kind",
      /after an unpowered phase the state must be "follows-from-flight"/,
    );
  });
});
