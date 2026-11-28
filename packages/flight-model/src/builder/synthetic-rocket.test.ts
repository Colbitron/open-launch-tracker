// What the builder can build beyond Starship Flight 15, shown on the
// invented two-stage rocket of `testing/synthetic-rocket.ts`: each
// trajectory meets the acceptance bar as built and after a round trip
// through the trajectory file, and the readers and the builder refuse what
// they cannot build, saying where.

import { describe, expect, test } from "vitest";
import {
  correctedTrajectoryViolations,
  plannedTrajectoryViolations,
} from "../acceptance/acceptance-bar";
import {
  earthFixedFromGeodetic,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import { distance } from "../geometry/vector";
import { poweredFlightReport } from "./powered-flight-report";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import type { MissionPlan } from "../plan/mission-plan";
import type { ProfileStretch, VehicleProfile } from "../plan/vehicle-profile";
import { carriedEvents } from "../plan/mission-plan";
import { readMissionDisplay } from "../publishing/mission-display";
import { FIRST_REVISIONS, publishMission } from "../publishing/publish-mission";
import { expectRefusal } from "../testing/expect-refusal";
import { edited } from "../testing/flight-15";
import {
  AZIMUTH_GROUND_RELATIVE_DEG,
  DRONESHIP,
  placeFrom,
  readSyntheticPlan,
  readSyntheticProfile,
  syntheticProfile,
  syntheticRecord,
} from "../testing/synthetic-rocket";
import type { Trajectory } from "../trajectory/trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import { SHORTEST_GAP_WITHIN_ASCENT_SECONDS } from "./vehicle-timeline";
import {
  buildCorrectedTrajectory,
  buildPlannedTrajectory,
  correctedTrajectoryFacts,
  plannedTrajectoryFacts,
} from "./build-trajectory";

const DEG = Math.PI / 180;

/** A trajectory as a page reads it back from the trajectory file. */
function throughTheFile(plan: MissionPlan, trajectory: Trajectory): Trajectory {
  const [read] = parseTrajectoryFile(
    serializeTrajectoryFile({
      events: carriedEvents(plan),
      trajectories: [trajectory],
    }),
  ).trajectories;
  if (read === undefined) throw new Error("No trajectory in the file.");
  return read;
}

/** The record with the droneship's typical position moved along the launch direction. */
function droneshipMoved(meters: number): unknown {
  return edited(
    syntheticRecord(),
    "vehicles[0].plannedEndPoint.typicalPosition",
    (position) => ({
      ...(position as Record<string, unknown>),
      ...placeFrom(DRONESHIP, AZIMUTH_GROUND_RELATIVE_DEG, meters),
    }),
  );
}

describe("a booster landing on a droneship", () => {
  const plan = readSyntheticPlan();
  const profile = readSyntheticProfile();
  const booster = buildPlannedTrajectory(plan, profile, "booster");
  const facts = plannedTrajectoryFacts(plan, profile, "booster");

  test("lands at the droneship's typical position from the record, approximate from the burn aimed at it, and meets the bar", () => {
    expect(facts.plannedEnd.kind).toBe("droneship");
    if (facts.plannedEnd.kind !== "droneship") return;
    // The position judged is the record's own, not the builder's end.
    const typical = earthFixedFromGeodetic({
      latitudeRad: DRONESHIP.latitudeDeg * DEG,
      longitudeRad: DRONESHIP.longitudeDeg * DEG,
      altitudeM: 0,
    });
    expect(
      distance(earthFixedFromGeodetic(facts.plannedEnd.position), typical),
    ).toBeLessThan(1e-6);

    // Exact until the entry burn, aimed above the droneship, starts, and
    // approximate after it.
    const aimed = plan.events.find(
      ({ name }) => name === "entry-burn-start",
    )?.missionClockSeconds;
    for (const phase of booster.phases) {
      for (const point of phase.points) {
        expect(point.label.approximate).toBe(
          point.missionClockSeconds > (aimed ?? Number.NaN),
        );
      }
    }

    expect(plannedTrajectoryViolations(booster, facts)).toEqual([]);
    expect(
      plannedTrajectoryViolations(throughTheFile(plan, booster), facts),
    ).toEqual([]);
  });

  test.each([
    { meters: 1_900, kinds: [] },
    { meters: 2_100, kinds: ["end-position"] },
  ])(
    "is held to within 2 km of the typical position: a landing $meters m from it gives $kinds",
    ({ meters, kinds }) => {
      // Built for a droneship that waited elsewhere, and judged against
      // the record's typical position.
      const elsewhere = readSyntheticPlan(droneshipMoved(meters));
      const landed = buildPlannedTrajectory(elsewhere, profile, "booster");
      const end = landed.phases.at(-1)?.points.at(-1)?.positionM;
      if (facts.plannedEnd.kind !== "droneship" || end === undefined) {
        throw new Error("No droneship end.");
      }
      expect(
        Math.abs(
          distance(end, earthFixedFromGeodetic(facts.plannedEnd.position)) -
            meters,
        ),
      ).toBeLessThan(10);
      for (const trajectory of [landed, throughTheFile(elsewhere, landed)]) {
        expect(
          plannedTrajectoryViolations(trajectory, facts).map(
            ({ kind }) => kind,
          ),
        ).toEqual(kinds);
      }
    },
  );
});

/** A copy of an object without one of its keys. */
function without(key: string): (value: unknown) => unknown {
  return (value) =>
    Object.fromEntries(
      Object.entries(value as Record<string, unknown>).filter(
        ([name]) => name !== key,
      ),
    );
}

/**
 * The profile with the upper stage's ascent, which no reader would accept
 * so, flown as a burn whose fall is aimed above the planned end: the
 * reader cannot be made to give it, so it is made here.
 */
function aimedInOrbit(profile: VehicleProfile): VehicleProfile {
  const upper = profile.afterSeparation.get("upper-stage");
  const [toIgnition, ascent, ...rest] = upper?.stretches ?? [];
  if (
    upper === undefined ||
    toIgnition === undefined ||
    ascent?.kind !== "powered-ascent"
  ) {
    throw new Error("No ascent to replace.");
  }
  const [fairing] = ascent.passes;
  if (fairing === undefined) throw new Error("No fairing separation.");
  const aimed: ProfileStretch = {
    kind: "powered-aiming",
    burn: {
      phaseName: "ascent",
      to: fairing,
      ballisticCoefficientKgPerM2: 4_000,
    },
    fall: {
      phaseName: "coast",
      to: ascent.to,
      ballisticCoefficientKgPerM2: 4_000,
      aim: {
        kind: "above-end",
        aboveEnd: { heightAboveSiteM: 0, downrangeOfSiteM: 0 },
      },
    },
  };
  return {
    ...profile,
    afterSeparation: new Map(profile.afterSeparation).set("upper-stage", {
      ...upper,
      stretches: [toIgnition, aimed, ...rest],
    }),
  };
}

const DRONESHIP_POSITION = "vehicles[0].plannedEndPoint.typicalPosition";
const UPPER_STAGE_EVENTS = "afterSeparation.upper-stage.events";

describe("a fall aimed above the planned end", () => {
  test("reaches a droneship off the launch plane, and meets the bar", () => {
    // The droneship 5 km to the side of the launch direction.
    const plan = readSyntheticPlan(
      edited(
        syntheticRecord(),
        "vehicles[0].plannedEndPoint.typicalPosition",
        (position) => ({
          ...(position as Record<string, unknown>),
          ...placeFrom(DRONESHIP, AZIMUTH_GROUND_RELATIVE_DEG + 90, 5_000),
        }),
      ),
    );
    const profile = readSyntheticProfile();
    const booster = buildPlannedTrajectory(plan, profile, "booster");
    const facts = plannedTrajectoryFacts(plan, profile, "booster");
    expect(plannedTrajectoryViolations(booster, facts)).toEqual([]);
    expect(
      plannedTrajectoryViolations(throughTheFile(plan, booster), facts),
    ).toEqual([]);

    // The fall ends where the profile aims it: 3.5 km above the droneship
    // and 800 m short of it along the launch direction.
    const ignition = booster.phases.find(
      ({ startEvent }) => startEvent === "landing-burn-start",
    )?.points[0]?.positionM;
    if (ignition === undefined || facts.plannedEnd.kind !== "droneship") {
      throw new Error("No landing burn to a droneship.");
    }
    const at = geodeticFromEarthFixed(ignition);
    expect(Math.abs(at.altitudeM - 3_500)).toBeLessThan(1);
    const below = earthFixedFromGeodetic({ ...at, altitudeM: 0 });
    expect(
      Math.abs(
        distance(below, earthFixedFromGeodetic(facts.plannedEnd.position)) -
          800,
      ),
    ).toBeLessThan(1);
  });
});

test("a hand correction departing at the aimed burn aims the fall above the corrected end", () => {
  // The booster came down 10 km beyond the droneship, by an invented
  // correction.
  const corrected = placeFrom(DRONESHIP, AZIMUTH_GROUND_RELATIVE_DEG, 10_000);
  const plan = readSyntheticPlan(
    edited(syntheticRecord(), "flown", () => ({
      handCorrections: [
        {
          vehicleId: "booster",
          departsFromPlan: { event: "entry-burn-start" },
          endTime: { missionClockSeconds: 495 },
          endPoint: {
            approximate: true,
            ...corrected,
            height: { heightAboveEllipsoidM: 0 },
          },
          eventsNotFlownAsPlanned: [
            {
              name: "landing",
              vehicleId: "booster",
              missionClockSeconds: 495,
              flown: false,
            },
          ],
        },
      ],
    })),
  );
  const booster = buildCorrectedTrajectory(
    plan,
    readSyntheticProfile(),
    "booster",
  );
  expect(
    correctedTrajectoryViolations(
      booster,
      correctedTrajectoryFacts(plan, "booster"),
    ),
  ).toEqual([]);
  const ignition = booster.phases.find(
    ({ startEvent }) => startEvent === "landing-burn-start",
  )?.points[0]?.positionM;
  const end = plan.handCorrections[0]?.endPoint;
  if (ignition === undefined || end === undefined) {
    throw new Error("No corrected landing burn.");
  }
  const at = geodeticFromEarthFixed(ignition);
  expect(Math.abs(at.altitudeM - 3_500)).toBeLessThan(1);
  expect(
    Math.abs(
      distance(
        earthFixedFromGeodetic({ ...at, altitudeM: 0 }),
        earthFixedFromGeodetic(end),
      ) - 800,
    ),
  ).toBeLessThan(1);
});

describe("an upper stage that stays in orbit", () => {
  const plan = readSyntheticPlan();
  const profile = readSyntheticProfile();
  const upperStage = buildPlannedTrajectory(plan, profile, "upper-stage");
  const facts = plannedTrajectoryFacts(plan, profile, "upper-stage");

  test("ends on the target orbit at its last event and meets the bar", () => {
    expect(facts.plannedEnd).toEqual({
      kind: "orbit",
      orbit: plan.targetOrbit,
    });
    expect(upperStage.phases.at(-1)?.endEvent).toBe("deployment");
    expect(plannedTrajectoryViolations(upperStage, facts)).toEqual([]);
    expect(
      plannedTrajectoryViolations(throughTheFile(plan, upperStage), facts),
    ).toEqual([]);
  });

  test("flies through its fairing separation, within its ascent, as it would without it", () => {
    const fairing = plan.events.find(
      ({ name }) => name === "fairing-separation",
    );
    const cut = upperStage.phases.findIndex(
      ({ endEvent }) => endEvent === "fairing-separation",
    );
    const [before, after] = upperStage.phases.slice(cut, cut + 2);
    expect([before?.name, after?.name]).toEqual(["ascent", "ascent"]);
    expect(before?.startEvent).toBe("second-engine-start-1");
    expect(after?.startEvent).toBe("fairing-separation");
    expect(after?.endEvent).toBe("second-engine-cutoff-1");
    expect(before?.points.at(-1)?.missionClockSeconds).toBe(
      fairing?.missionClockSeconds,
    );

    // The same mission with no fairing separation: the same flight, to
    // millimeters, and the same thrust, so the cut makes no jump.
    const withoutFairing = readSyntheticPlan(
      edited(syntheticRecord(), "events", (events) =>
        (events as readonly { name: string }[]).filter(
          ({ name }) => name !== "fairing-separation",
        ),
      ),
    );
    const flownThrough = buildPlannedTrajectory(
      withoutFairing,
      profile,
      "upper-stage",
    );
    for (const point of flownThrough.phases.flatMap(({ points }) => points)) {
      const time = point.missionClockSeconds;
      const cutAt = sampleTrajectory(upperStage, time)?.earthFixed;
      const through = sampleTrajectory(flownThrough, time)?.earthFixed;
      if (cutAt === undefined || through === undefined) {
        throw new Error(`No position at ${String(time)} s.`);
      }
      expect(distance(cutAt.positionM, through.positionM)).toBeLessThan(0.1);
      expect(distance(cutAt.velocityMPerS, through.velocityMPerS)).toBeLessThan(
        0.001,
      );
    }
    const thrust = (trajectory: Trajectory, of: MissionPlan) =>
      poweredFlightReport(of, profile, trajectory).poweredStretches.map(
        ({ smallestThrustMPerS2, largestThrustMPerS2 }) => [
          smallestThrustMPerS2,
          largestThrustMPerS2,
        ],
      );
    const throughThrust = thrust(flownThrough, withoutFairing).flat();
    thrust(upperStage, plan)
      .flat()
      .forEach((value, index) => {
        expect(
          Math.abs(value - (throughThrust[index] ?? Number.NaN)),
        ).toBeLessThan(0.05);
      });
  });

  test.each([
    { where: "after the ascent's start", at: 160, sign: 1 },
    { where: "before the ascent's end", at: 520, sign: -1 },
  ])(
    "keeps its fairing separation $where at least the shortest gap away, which passes after the file, and refuses one just closer",
    ({ at, sign }) => {
      const gap = SHORTEST_GAP_WITHIN_ASCENT_SECONDS;
      const fairingAt = (seconds: number) =>
        readSyntheticPlan(
          edited(syntheticRecord(), "events", (events) =>
            (events as readonly Record<string, unknown>[]).map((event) =>
              event.name === "fairing-separation"
                ? { ...event, missionClockSeconds: seconds }
                : event,
            ),
          ),
        );
      // Just closer than the gap, to the millisecond: refused.
      const closer = fairingAt(at + sign * (Math.floor(gap * 1000) / 1000));
      expectRefusal(
        () => buildPlannedTrajectory(closer, profile, "upper-stage"),
        "profile.afterSeparation.upper-stage.events",
        /within the powered ascent to "second-engine-cutoff-1"; an event within an ascent must be at least 0\.144 s from its start, its end and each other/,
      );
      // Just farther than the gap, to the millisecond: built, and
      // accepted as built and after the file.
      const farther = fairingAt(at + sign * (Math.ceil(gap * 1000) / 1000));
      const built = buildPlannedTrajectory(farther, profile, "upper-stage");
      const facts = plannedTrajectoryFacts(farther, profile, "upper-stage");
      expect(plannedTrajectoryViolations(built, facts)).toEqual([]);
      expect(
        plannedTrajectoryViolations(throughTheFile(farther, built), facts),
      ).toEqual([]);
    },
  );

  test("is published, with the booster, each whole", () => {
    const record = syntheticRecord();
    const published = publishMission(
      {
        missionId: "synthetic-mission",
        plan,
        display: readMissionDisplay(record, plan),
        profile,
      },
      { publishedAtMs: plan.tZeroMs, revisions: FIRST_REVISIONS },
    );
    expect(published.unfinished).toEqual([]);
    const [file] = published.files;
    const read = parseTrajectoryFile(file.text).trajectories;
    expect(read.map(({ vehicleId }) => vehicleId)).toEqual([
      "booster",
      "upper-stage",
    ]);
    expect(read[1]?.phases.at(-1)?.endEvent).toBe("deployment");
  });
});

describe("refusals", () => {
  test.each([
    {
      what: "a droneship's typical position not marked approximate",
      refused: () =>
        readSyntheticPlan(
          edited(
            syntheticRecord(),
            `${DRONESHIP_POSITION}.approximate`,
            () => false,
          ),
        ),
      path: `missionRecord.${DRONESHIP_POSITION}.approximate`,
      problem: /must be true: a droneship's position is only typical/,
    },
    {
      what: "a droneship's typical position with no source",
      refused: () =>
        readSyntheticPlan(
          edited(syntheticRecord(), DRONESHIP_POSITION, without("source")),
        ),
      path: `missionRecord.${DRONESHIP_POSITION}`,
      problem: /is missing "source"/,
    },
    {
      what: "a vehicle's profile that ends neither at its planned end nor on the target orbit",
      refused: () =>
        readSyntheticProfile(
          edited(syntheticProfile(), UPPER_STAGE_EVENTS, (events) =>
            (events as readonly unknown[]).slice(0, -1),
          ),
        ),
      path: `profile.${UPPER_STAGE_EVENTS}`,
      problem:
        /must end at a "planned-end" state, or in a "coasting" phase on the target orbit after a "powered-to-orbit" burn or on the departure orbit after a "powered-to-departure" burn, or be empty, for a vehicle whose trajectory ends at its last separation, or list what is missing in "notYetWritten"/,
    },
    {
      what: "a landing burn for a vehicle the plan has end on orbit",
      refused: () =>
        buildPlannedTrajectory(
          readSyntheticPlan(
            edited(syntheticRecord(), "vehicles[0].plannedEndPoint", () => ({
              kind: "orbit",
              event: "landing",
            })),
          ),
          readSyntheticProfile(),
          "booster",
        ),
      path: "profile.afterSeparation.booster.events",
      problem:
        /ends with a landing burn, but the plan has "booster" end on the target orbit/,
    },
    {
      what: "a coast on the target orbit for a vehicle the plan has land",
      refused: () =>
        buildPlannedTrajectory(
          readSyntheticPlan(
            edited(syntheticRecord(), "vehicles[1].plannedEndPoint", () => ({
              kind: "fixed-site",
              siteId: "synthetic-pad",
              event: "deployment",
            })),
          ),
          readSyntheticProfile(),
          "upper-stage",
        ),
      path: "profile.afterSeparation.upper-stage.events",
      problem:
        /ends in a coast on the target orbit, but the plan has "upper-stage" end at a fixed site/,
    },
    {
      what: "an event within an unpowered stretch, such as a booster's flip",
      refused: () =>
        readSyntheticProfile(
          edited(
            syntheticProfile(),
            "afterSeparation.booster.events",
            (events) => [
              {
                event: "flip",
                typicalMissionClockSeconds: 160,
                state: { kind: "within-phase" },
              },
              ...(events as readonly unknown[]),
            ],
          ),
        ),
      path: "profile.afterSeparation.booster.events[0]",
      problem:
        /an event can fall within a coasting, gliding, landing-burn or powered-ascent phase only, not an unpowered one/,
    },
    {
      what: "a fall aimed above the planned end of a vehicle the plan has end on orbit",
      refused: () =>
        buildPlannedTrajectory(
          readSyntheticPlan(),
          aimedInOrbit(readSyntheticProfile()),
          "upper-stage",
        ),
      path: "profile.afterSeparation.upper-stage.events",
      problem:
        /is flown to its planned end's place, but the plan has "upper-stage" end on the target orbit, which has none/,
    },
    {
      what: "a droneship end with a site",
      refused: () =>
        readSyntheticPlan(
          edited(syntheticRecord(), "vehicles[0].plannedEndPoint", (end) => ({
            ...(end as Record<string, unknown>),
            siteId: "synthetic-pad",
          })),
        ),
      path: "missionRecord.vehicles[0].plannedEndPoint.siteId",
      problem:
        /names a fixed site, as a "fixed-site" end does, but this is a "droneship" end/,
    },
    {
      what: "an orbit end with a typical position",
      refused: () =>
        readSyntheticPlan(
          edited(syntheticRecord(), "vehicles[1].plannedEndPoint", (end) => ({
            ...(end as Record<string, unknown>),
            typicalPosition: {
              approximate: true,
              latitudeDeg: 0,
              longitudeDeg: 0,
              height: { heightAboveEllipsoidM: 0 },
              source: "invented",
            },
          })),
        ),
      path: "missionRecord.vehicles[1].plannedEndPoint.typicalPosition",
      problem:
        /is a droneship's, as a "droneship" end gives it, but this is an "orbit" end/,
    },
    {
      what: "an orbit end with a site",
      refused: () =>
        readSyntheticPlan(
          edited(syntheticRecord(), "vehicles[1].plannedEndPoint", (end) => ({
            ...(end as Record<string, unknown>),
            siteId: "synthetic-pad",
          })),
        ),
      path: "missionRecord.vehicles[1].plannedEndPoint.siteId",
      problem:
        /names a fixed site, as a "fixed-site" end does, but this is an "orbit" end/,
    },
    {
      what: "an orbit end with an orbit of its own",
      refused: () =>
        readSyntheticPlan(
          edited(syntheticRecord(), "vehicles[1].plannedEndPoint", (end) => ({
            ...(end as Record<string, unknown>),
            orbit: {
              perigeeAltitudeM: 300_000,
              apogeeAltitudeM: 300_000,
              inclinationDeg: 40,
            },
          })),
        ),
      path: "missionRecord.vehicles[1].plannedEndPoint.orbit",
      problem:
        /is an orbit of the end's own, which no end has, but this is an "orbit" end/,
    },
    {
      what: "a fixed-site end with a typical position",
      refused: () =>
        readSyntheticPlan(
          edited(
            edited(syntheticRecord(), "vehicles[0].plannedEndPoint", () => ({
              kind: "fixed-site",
              siteId: "synthetic-pad",
              event: "landing",
            })),
            "vehicles[0].plannedEndPoint",
            (end) => ({
              ...(end as Record<string, unknown>),
              typicalPosition: { latitudeDeg: 0, longitudeDeg: 0 },
            }),
          ),
        ),
      path: "missionRecord.vehicles[0].plannedEndPoint.typicalPosition",
      problem:
        /is a droneship's, as a "droneship" end gives it, but this is a "fixed-site" end/,
    },
  ])("refuses $what", ({ refused, path, problem }) => {
    expectRefusal(refused, path, problem);
  });
});
