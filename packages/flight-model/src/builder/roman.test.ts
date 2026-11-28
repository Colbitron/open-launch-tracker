// The flight model's tests for Roman, SpaceX's Falcon Heavy
// launch of NASA's Roman Space Telescope (data/missions/roman.json), the
// first Falcon Heavy mission with trajectories: every vehicle meets the
// acceptance bar (docs/spec/flight-model.md), as built and after a round
// trip through the trajectory file, the second stage on the departure
// orbit it leaves Earth on; the vehicles that fly together coincide until
// they separate; and every trajectory meets Falcon Heavy's bounds
// (testing/falcon-heavy-bounds.ts). The known limits are asserted: the
// center core ends at stage separation, the second stage at the
// deployment, and Roman itself has no trajectory, since following it is
// not built; and the second stage reaches Roman's node by steering the
// model estimates, a parking orbit less inclined than its departure orbit.
// All are lasting tests but one: the parking orbit's inclination is a pin
// of an estimate, to be changed when a source gives Roman's ascent or the
// climb is flown in the inertial frame (its comment says so).

import { describe, expect, test } from "vitest";
import falconHeavyJson from "../../../../data/vehicle-profiles/falcon-heavy.json";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { coincidenceViolations } from "../acceptance/coincidence";
import { ACCEPTANCE_TOLERANCES } from "../acceptance/tolerances";
import { earthFixedStateOf } from "../acceptance/earth-fixed-state";
import { inertialFromEarthFixed } from "../geometry/frames";
import { ascendingNodeLongitudeRad, osculatingOrbit } from "../geometry/orbit";
import { carriedEvents } from "../plan/mission-plan";
import { SECOND_STAGE_PROPELLANT_KG } from "../testing/falcon-9";
import { FALCON_HEAVY_BOUNDS } from "../testing/falcon-heavy-bounds";
import {
  falconHeavyChecks,
  secondStageOwnLaw,
  withinRange,
} from "../testing/falcon-heavy-checks";
import { PLAN, PROFILE, PROFILE_JSON } from "../testing/roman";
import type { Trajectory } from "../trajectory/trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildPlannedTrajectory,
  plannedTrajectoryFacts,
} from "./build-trajectory";

const DEGREE_RAD = Math.PI / 180;

const VEHICLES = [
  "side-booster-1",
  "side-booster-2",
  "center-core",
  "upper-stage",
] as const;

function eventSeconds(name: string): number {
  const event = PLAN.events.find((candidate) => candidate.name === name);
  if (event === undefined) throw new Error(`No "${name}" in the plan.`);
  return event.missionClockSeconds;
}

const built = () =>
  VEHICLES.map((id) => buildPlannedTrajectory(PLAN, PROFILE, id));

function vehicle(trajectories: readonly Trajectory[], id: string): Trajectory {
  const found = trajectories.find(({ vehicleId }) => vehicleId === id);
  if (found === undefined) throw new Error(`No trajectory for "${id}".`);
  return found;
}

describe("Roman's trajectories", () => {
  test("meet the acceptance bar for every vehicle, also read back from their file", () => {
    const trajectories = built();
    const readBack = parseTrajectoryFile(
      serializeTrajectoryFile({ events: carriedEvents(PLAN), trajectories }),
    ).trajectories;
    for (const id of VEHICLES) {
      const facts = plannedTrajectoryFacts(PLAN, PROFILE, id);
      expect(
        plannedTrajectoryViolations(vehicle(trajectories, id), facts),
        id,
      ).toEqual([]);
      expect(
        plannedTrajectoryViolations(vehicle(readBack, id), facts),
        id,
      ).toEqual([]);
    }
  });

  test("hold the second stage to its departure orbit's C3 and node", () => {
    // Twice the tolerance off the record's C3, or off its node, fails, half
    // of it passes: the bar's conditions bite on the second stage's own
    // end. The node's tolerance is the record's own, as a target orbit's,
    // so it is also written out in degrees: the record's 0.001° refuses a
    // node 0.002° off and passes one 0.0005° off, and
    // a record loosened back towards 0.2° would fail here.
    const stage = vehicle(built(), "upper-stage");
    const facts = plannedTrajectoryFacts(PLAN, PROFILE, "upper-stage");
    if (facts.plannedEnd.kind !== "departure-orbit") {
      throw new Error("The second stage does not end on its departure orbit.");
    }
    const { orbit } = facts.plannedEnd;
    const { ascendingNode } = orbit;
    if (ascendingNode === undefined) {
      throw new Error("The record gives the departure orbit no node.");
    }
    const withOrbit = (changed: typeof orbit) => ({
      ...facts,
      plannedEnd: { kind: "departure-orbit" as const, orbit: changed },
    });
    const c3OffBy = (m2PerS2: number) =>
      withOrbit({
        ...orbit,
        c3WithOblatenessM2PerS2: orbit.c3WithOblatenessM2PerS2 + m2PerS2,
      });
    const nodeOffBy = (rad: number) =>
      withOrbit({
        ...orbit,
        ascendingNode: {
          ...ascendingNode,
          longitudeRad: ascendingNode.longitudeRad + rad,
        },
      });
    const kinds = (changed: ReturnType<typeof withOrbit>) =>
      plannedTrajectoryViolations(stage, changed).map(({ kind }) => kind);
    const c3 = ACCEPTANCE_TOLERANCES.departureC3M2PerS2;
    const node = ascendingNode.toleranceRad;
    expect(kinds(c3OffBy(c3 / 2))).toEqual([]);
    expect(kinds(c3OffBy(2 * c3))).toEqual(["end-orbit"]);
    expect(kinds(nodeOffBy(node / 2))).toEqual([]);
    expect(kinds(nodeOffBy(-2 * node))).toEqual(["end-orbit"]);
    expect(kinds(nodeOffBy(-0.002 * DEGREE_RAD))).toEqual(["end-orbit"]);
    expect(kinds(nodeOffBy(0.0005 * DEGREE_RAD))).toEqual([]);
  });

  test("fly the vehicles together until each separation", () => {
    const trajectories = built();
    const [sideBooster1, sideBooster2, centerCore, upperStage] = VEHICLES.map(
      (id) => vehicle(trajectories, id),
    );
    if (
      sideBooster1 === undefined ||
      sideBooster2 === undefined ||
      centerCore === undefined ||
      upperStage === undefined
    ) {
      throw new Error("A vehicle was not built.");
    }
    const sideSeparation = eventSeconds("side-booster-separation");
    const stageSeparation = eventSeconds("stage-separation");
    for (const [first, second, until] of [
      [sideBooster1, sideBooster2, sideSeparation],
      [sideBooster1, centerCore, sideSeparation],
      [sideBooster1, upperStage, sideSeparation],
      [centerCore, upperStage, stageSeparation],
    ] as const) {
      expect(
        coincidenceViolations(first, second, until),
        `${first.vehicleId} and ${second.vehicleId}`,
      ).toEqual([]);
    }
  });

  test("end where their sources stop following them, and give Roman none, a known limit", () => {
    const trajectories = built();
    const ends = VEHICLES.map((id) => {
      const last = vehicle(trajectories, id).phases.at(-1);
      return [last?.endEvent, last?.points.at(-1)?.missionClockSeconds];
    });
    expect(ends).toEqual([
      ["landing", eventSeconds("landing")],
      ["landing", eventSeconds("landing")],
      ["stage-separation", eventSeconds("stage-separation")],
      ["deployment", eventSeconds("deployment")],
    ]);
    // Followed, by its Tracked positions from NASA/JPL Horizons, not by a
    // planned trajectory: the record gives it none.
    expect(() =>
      buildPlannedTrajectory(PLAN, PROFILE, "roman-space-telescope"),
    ).toThrow(RangeError);
  });

  test("reach Roman's node from a parking orbit about 0.22° less inclined, the steering an estimate pinned until a source gives Roman's", () => {
    // The builder aims the second stage at the record's ascending node, from
    // NASA/JPL's ephemeris, by solving the parking orbit's inclination: the
    // climb keeps its launch plane and the first burn's end position stays
    // in it, but the first burn yaws onto the lower parking inclination,
    // tilting its plane about 1.1°, and the departure burn turns the plane
    // back up to the departure orbit's inclination, moving the node with it
    // (packages/flight-model/README.md, "Roman", "Aiming the plane at
    // NASA's"). That the node is reached is the aim's own tolerance, a
    // microradian, and lasting. The parking orbit's inclination is not a
    // lasting test but a pin of an estimate, not a bar: it is the model's
    // estimate of how Roman's plane came about, which no source gives, held
    // so that a change to the steering shows. Change it when a source gives
    // Roman's ascent, or when the climb's plane is flown in the inertial
    // frame.
    const stage = vehicle(built(), "upper-stage");
    const inertialAt = (event: string) => {
      const phase = stage.phases.find(({ endEvent }) => endEvent === event);
      const last = phase?.points.at(-1);
      if (phase === undefined || last === undefined) {
        throw new Error(`The second stage has no "${event}".`);
      }
      return inertialFromEarthFixed(
        earthFixedStateOf(last, phase),
        last.missionClockSeconds,
      );
    };
    const target = PLAN.departureOrbit;
    if (target?.ascendingNode === undefined) {
      throw new Error("The record gives the departure orbit no node.");
    }
    const nodeRad = ascendingNodeLongitudeRad(inertialAt("deployment"));
    expect(
      Math.abs((nodeRad ?? Number.NaN) - target.ascendingNode.longitudeRad),
    ).toBeLessThanOrEqual(1e-6);
    const parking = osculatingOrbit(inertialAt("second-engine-start-2"));
    const lowerDeg =
      ((target.inclinationRad - (parking?.inclinationRad ?? Number.NaN)) *
        180) /
      Math.PI;
    expect(lowerDeg).toBeGreaterThan(0.19);
    expect(lowerDeg).toBeLessThan(0.25);
  });
});

describe("what Roman's trajectories ask of the engines", () => {
  test("meet every Falcon Heavy bound", () => {
    const { results, firstBurn, laterBurns } = falconHeavyChecks(PLAN, PROFILE);
    const [departure, ...more] = laterBurns;
    results.set(
      "the second stage's stretches",
      more.length === 0 &&
        firstBurn?.phaseName === "ascent" &&
        departure?.phaseName === "departure burn",
    );
    const bounds = FALCON_HEAVY_BOUNDS;
    results.set(
      "departure burn",
      withinRange(departure, bounds.secondStageAfterFirstBurn),
    );
    // The burn's thrust is steady, so its acceleration grows as the stage
    // lightens: at ignition it is on the mass the profile's own thrust law
    // leaves after the first burn, about 42.0 t, and the ratio of its
    // accelerations at ignition and at cutoff is the ratio of the masses.
    const ownLaw = secondStageOwnLaw(PROFILE);
    const ignition = departure?.thrustAtStartMPerS2 ?? Number.NaN;
    results.set(
      "departure burn's ignition, within the profile's own thrust law",
      ignition >= ownLaw.range.minMPerS2 && ignition <= ownLaw.range.maxMPerS2,
    );
    const burnedKg =
      ownLaw.afterFirstBurnKg *
      (1 - ignition / (departure?.thrustAtEndMPerS2 ?? Number.NaN));
    results.set(
      "departure burn's propellant, within what the first burn leaves",
      burnedKg <= SECOND_STAGE_PROPELLANT_KG.max - ownLaw.burnedInFirstBurnKg,
    );
    results.set(
      "departure burn's share across the orbit's plane",
      (departure?.acrossPlaneVelocityChangeMPerS ?? Number.NaN) <=
        bounds.secondBurnAcrossPlaneShare *
          (departure?.velocityChangeMPerS ?? Number.NaN),
    );
    expect(
      [...results].filter(([, met]) => !met).map(([name]) => name),
    ).toEqual([]);
    expect(results.size).toBe(33);
  });
});

test("the departure profile is the Falcon Heavy profile but for the second stage after its first cutoff", () => {
  // So that the two cannot drift apart: the boosters, the center core, the
  // climb, the second stage's coast and first burn and its thrust law are
  // one profile's, and only the first burn's end and what follows it are
  // this one's (data/vehicle-profiles/falcon-heavy-earth-departure.json).
  interface Profile {
    readonly simulation: unknown;
    readonly roles: unknown;
    readonly beforeSeparation: unknown;
    readonly afterSeparation: Readonly<
      Record<
        string,
        {
          readonly events: readonly {
            readonly event: string;
            readonly phaseBefore?: unknown;
          }[];
        }
      >
    >;
  }
  const shared = (profile: Profile) => ({
    simulation: profile.simulation,
    roles: profile.roles,
    beforeSeparation: profile.beforeSeparation,
    sideBooster: profile.afterSeparation["side-booster"],
    centerCore: profile.afterSeparation["center-core"],
    upperStageFirstBurn: profile.afterSeparation["upper-stage"]?.events
      .slice(0, 3)
      .map(({ event, phaseBefore }) => ({ event, phaseBefore })),
  });
  expect(shared(PROFILE_JSON as Profile)).toEqual(
    shared(falconHeavyJson as Profile),
  );
});
