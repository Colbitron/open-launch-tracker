// The flight model's tests for SLS on Artemis I and Artemis II
// (data/missions/artemis-i.json and artemis-ii.json), the first missions
// that are not SpaceX's: every vehicle meets the acceptance bar
// (docs/spec/flight-model.md), as built and after a round trip through the
// trajectory file; the vehicles that fly together coincide until they
// separate; the upper stage, which carries Orion, is at Orion's first
// measured state at Orion's deployment, where Orion's own trajectory is to
// begin; and the thrust the paths imply is held to SLS's published thrust
// and masses, the core stage's long burn at steady thrust among them. What
// the record format and the readers were given for them is held too. All
// are lasting tests.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { coincidenceViolations } from "../acceptance/coincidence";
import {
  earthFixedFromInertial,
  inertialFromEarthFixed,
} from "../geometry/frames";
import {
  eastNorthUpFromEarthFixedVelocity,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import { departureOrbitOf } from "../geometry/orbit";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { distance, length, subtract } from "../geometry/vector";
import {
  ARTEMIS_I_MOON_FROM_LONGITUDE_0_LATITUDE_0,
  ARTEMIS_I_MOON_FROM_LONGITUDE_90_LATITUDE_0,
  ARTEMIS_I_MOON_FROM_NORTH_POLE,
  ARTEMIS_I_MOON_GEOCENTRIC,
  ARTEMIS_II_MOON_FROM_LONGITUDE_0_LATITUDE_0,
  ARTEMIS_II_MOON_FROM_LONGITUDE_90_LATITUDE_0,
  ARTEMIS_II_MOON_FROM_NORTH_POLE,
  ARTEMIS_II_MOON_GEOCENTRIC,
} from "../horizons/fixtures/moon-at-artemis-t-zero";
import {
  earthOrientationFromMoonVectors,
  inertialFromIcrf,
} from "../horizons/icrf";
import { parseHorizonsVectors } from "../horizons/parse-vectors";
import { carriedEvents, trajectoryPlan } from "../plan/mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import { readMissionDisplay } from "../publishing/mission-display";
import type { ArtemisMission } from "../testing/artemis";
import { ARTEMIS_I, ARTEMIS_II } from "../testing/artemis";
import { expectRefusal } from "../testing/expect-refusal";
import { edited, EVENT_CATALOG, readPlan } from "../testing/flight-15";
import type { Trajectory } from "../trajectory/trajectory";
import {
  sampleTrajectory,
  trajectorySpan,
} from "../trajectory/sample-trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildPlannedTrajectory,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import { poweredFlightReport } from "./powered-flight-report";

const STANDARD_GRAVITY_M_PER_S2 = 9.806_65;
const DEGREE = Math.PI / 180;

/**
 * The vehicles with trajectories: Orion's begins at its deployment
 * (packages/flight-model/README.md, "SLS and Artemis I and II").
 */
const VEHICLES = [
  "solid-rocket-booster-1",
  "solid-rocket-booster-2",
  "core-stage",
  "upper-stage",
] as const;

const MISSIONS = [ARTEMIS_I, ARTEMIS_II];

/**
 * SLS's published figures (data/vehicle-profiles/sls-block-1-*.json,
 * `publishedFigures`): what the paths' implied thrust is held to. Never
 * taken from a built trajectory.
 */
const SLS = {
  /** 39.1 MN on 2,608 t. */
  liftoffG: 39.1e6 / 2_608_000 / STANDARD_GRAVITY_M_PER_S2,
  /**
   * The RS-25s' 9.115 MN in vacuum on the about 893 t left after the
   * boosters: 2,608 t less the two boosters, 726 t each, and the 263 t of
   * its 987 t that the core stage burns in 128 s of its 480 s.
   */
  afterBoostersG: 9.115e6 / 893_000 / STANDARD_GRAVITY_M_PER_S2,
  /**
   * The core stage's four RS-25 in vacuum: 9.115 MN at 452 s of specific
   * impulse, burning the stage's 987 t of propellant, 1,085 t loaded less
   * 97.9 t empty, in 480 s; and the about 893 t the boosters leave.
   */
  coreStage: {
    thrustN: 9.115e6,
    specificImpulseS: 452,
    propellantKg: 987_000,
    burnSeconds: 480,
    afterBoostersKg: 893_000,
  },
  /** The upper stage's RL10: its thrust in newtons and its specific impulse. */
  rl10ThrustN: 110_100,
  rl10SpecificImpulseS: 465.5,
  /**
   * The RL10's thrust on the upper stage with Orion on it: from 50 t, a
   * stage that has burned 6 t of its 32.1 t under Artemis I's 24 t Orion,
   * to 63 t, the whole stage under Artemis II's 27 t Orion and 4 t more.
   */
  upperStageG: [
    110_100 / 63_000 / STANDARD_GRAVITY_M_PER_S2,
    110_100 / 50_000 / STANDARD_GRAVITY_M_PER_S2,
  ],
  /**
   * The upper stage loaded, 32,066 kg, with Orion's "mass to the Moon" on
   * it, 24,000 kg on Artemis I and about 27,000 kg on Artemis II.
   */
  stackKg: { "artemis-i": 32_066 + 24_000, "artemis-ii": 32_066 + 27_000 },
} as const;

/**
 * NASA/JPL Horizons' four reads of the Moon at each T-zero, as saved
 * (`horizons/fixtures/moon-at-artemis-t-zero.ts`), which the records'
 * `earthOrientationAtTZero` holds the positions of.
 */
const MOON_AT_T_ZERO = {
  "artemis-i": {
    geocentric: parseHorizonsVectors(ARTEMIS_I_MOON_GEOCENTRIC),
    fromLongitude0Latitude0: parseHorizonsVectors(
      ARTEMIS_I_MOON_FROM_LONGITUDE_0_LATITUDE_0,
    ),
    fromLongitude90Latitude0: parseHorizonsVectors(
      ARTEMIS_I_MOON_FROM_LONGITUDE_90_LATITUDE_0,
    ),
    fromNorthPole: parseHorizonsVectors(ARTEMIS_I_MOON_FROM_NORTH_POLE),
  },
  "artemis-ii": {
    geocentric: parseHorizonsVectors(ARTEMIS_II_MOON_GEOCENTRIC),
    fromLongitude0Latitude0: parseHorizonsVectors(
      ARTEMIS_II_MOON_FROM_LONGITUDE_0_LATITUDE_0,
    ),
    fromLongitude90Latitude0: parseHorizonsVectors(
      ARTEMIS_II_MOON_FROM_LONGITUDE_90_LATITUDE_0,
    ),
    fromNorthPole: parseHorizonsVectors(ARTEMIS_II_MOON_FROM_NORTH_POLE),
  },
} as const;

type MissionId = keyof typeof MOON_AT_T_ZERO;

function eventSeconds({ plan }: ArtemisMission, name: string): number {
  const event = plan.events.find((candidate) => candidate.name === name);
  if (event === undefined) throw new Error(`No "${name}" in the plan.`);
  return event.missionClockSeconds;
}

const built = ({ plan, profile }: ArtemisMission) =>
  new Map<string, Trajectory>(
    VEHICLES.map((id) => [id, buildPlannedTrajectory(plan, profile, id)]),
  );

function vehicle(
  trajectories: ReadonlyMap<string, Trajectory>,
  id: string,
): Trajectory {
  const found = trajectories.get(id);
  if (found === undefined) throw new Error(`No trajectory for "${id}".`);
  return found;
}

function readBack(
  { plan }: ArtemisMission,
  trajectories: ReadonlyMap<string, Trajectory>,
): ReadonlyMap<string, Trajectory> {
  const file = parseTrajectoryFile(
    serializeTrajectoryFile({
      events: carriedEvents(plan),
      trajectories: [...trajectories.values()],
    }),
  );
  return new Map(file.trajectories.map((one) => [one.vehicleId, one]));
}

/** What the record's `departureOrbit.passesThrough` holds, as written. */
interface MeasuredStateJson {
  readonly positionKm: Vector3;
  readonly velocityKmPerS: Vector3;
}

interface RecordJson {
  readonly departureOrbit: {
    readonly c3WithOblatenessM2PerS2: number;
    readonly perigeeAltitudeM: number;
    readonly inclinationDeg: number;
    readonly passesThrough: MeasuredStateJson & { readonly utc: string };
  };
  readonly earthOrientationAtTZero: {
    readonly moonPositionsKm: Record<string, Vector3>;
  };
}

/**
 * Orion's first measured state in the inertial frame, by a way that does
 * not pass through the plan's reader: the record's state as NASA's file
 * gives it, turned by Earth's orientation from the saved Horizons reads.
 */
function firstMeasuredState(mission: ArtemisMission): CartesianState {
  const { positionKm, velocityKmPerS } = (mission.record as RecordJson)
    .departureOrbit.passesThrough;
  const meters = (v: Vector3): Vector3 => [
    v[0] * 1000,
    v[1] * 1000,
    v[2] * 1000,
  ];
  return inertialFromIcrf(
    {
      positionM: meters(positionKm),
      velocityMPerS: meters(velocityKmPerS),
    },
    earthOrientationFromMoonVectors(MOON_AT_T_ZERO[mission.id as MissionId]),
  );
}

describe.each(MISSIONS)("$id's trajectories", (mission) => {
  const { plan, profile } = mission;
  const trajectories = built(mission);
  const fromFile = readBack(mission, trajectories);

  test("meet the acceptance bar for every vehicle, also read back from their file", () => {
    for (const id of VEHICLES) {
      const facts = plannedTrajectoryFacts(plan, profile, id);
      expect(
        plannedTrajectoryViolations(vehicle(trajectories, id), facts),
        id,
      ).toEqual([]);
      expect(
        plannedTrajectoryViolations(vehicle(fromFile, id), facts),
        id,
      ).toEqual([]);
    }
  });

  test("coincide while the vehicles fly together: all four to the boosters' separation, the core stage and the upper stage to stage separation", () => {
    const together: readonly (readonly [string, readonly string[]])[] = [
      ["side-booster-separation", VEHICLES],
      ["stage-separation", ["core-stage", "upper-stage"]],
    ];
    for (const from of [trajectories, fromFile]) {
      for (const [separation, ids] of together) {
        const [first, ...others] = ids;
        for (const other of others) {
          expect(
            coincidenceViolations(
              vehicle(from, first ?? ""),
              vehicle(from, other),
              eventSeconds(mission, separation),
            ),
            `${first ?? ""} and ${other} until ${separation}`,
          ).toEqual([]);
        }
      }
    }
  });

  test("end the boosters and the core stage at their separations, and the upper stage at its disposal burn; Orion has no trajectory before its deployment", () => {
    const endOf = (id: string) =>
      trajectorySpan(vehicle(trajectories, id)).endMissionClockSeconds;
    const boosters = eventSeconds(mission, "side-booster-separation");
    expect(endOf("solid-rocket-booster-1")).toBe(boosters);
    expect(endOf("solid-rocket-booster-2")).toBe(boosters);
    expect(endOf("core-stage")).toBe(eventSeconds(mission, "stage-separation"));
    expect(endOf("upper-stage")).toBe(
      eventSeconds(mission, "second-engine-start-3"),
    );
    expect(() => buildPlannedTrajectory(plan, profile, "orion")).toThrow(
      RangeError,
    );
  });

  test("put the upper stage, carrying Orion, at Orion's first measured state at the deployment, within the bar's tolerances for where phases meet", () => {
    const measured = firstMeasuredState(mission);
    const deployment = eventSeconds(mission, "deployment");
    // The plan's reader turns the record's state the same way.
    const through = plan.departureOrbit?.passesThrough;
    expect(through?.missionClockSeconds).toBe(deployment);
    expect(
      distance(through?.inertial.positionM ?? [0, 0, 0], measured.positionM),
    ).toBe(0);
    for (const from of [trajectories, fromFile]) {
      const sample = sampleTrajectory(vehicle(from, "upper-stage"), deployment);
      if (sample === undefined) throw new Error("No sample at the deployment.");
      const there = inertialFromEarthFixed(sample.earthFixed, deployment);
      // The bar's 10 m and 1 m/s; as built it is under a centimeter.
      expect(distance(there.positionM, measured.positionM)).toBeLessThan(
        from === trajectories ? 0.01 : 10,
      );
      expect(
        length(subtract(there.velocityMPerS, measured.velocityMPerS)),
      ).toBeLessThan(from === trajectories ? 0.001 : 1);
    }
  });

  test("mark the upper stage approximate after the event its record names, and nothing else", () => {
    const after = {
      "artemis-i": "second-engine-start-1",
      "artemis-ii": "deployment",
    }[mission.id as MissionId];
    const afterSeconds = eventSeconds(mission, after);
    for (const from of [trajectories, fromFile]) {
      for (const id of VEHICLES) {
        for (const phase of vehicle(from, id).phases) {
          for (const point of phase.points) {
            expect(
              point.label.approximate,
              `${id} at ${String(point.missionClockSeconds)} s`,
            ).toBe(
              id === "upper-stage" && point.missionClockSeconds > afterSeconds,
            );
          }
        }
      }
    }
  });

  test("put Orion's first measured state over the longitude Greenwich sidereal time puts it, within the precession since J2000", () => {
    // The one check of the frame's direction that does not pass through
    // the repository's conversion: the state's right ascension in NASA's
    // EME2000, less Greenwich mean sidereal time at its instant, by the
    // IAU 1982 formula as the U.S. Naval Observatory gives it,
    // GMST = 18.697374558 h + 24.06570982441908 h × D, D the days from
    // 2000-01-01 12:00 UT (https://aa.usno.navy.mil/faq/GAST; Aoki et al.,
    // Astronomy and Astrophysics 105, 359, 1982), with UTC for UT1, under
    // a second apart. Sidereal time counts from the equinox of the date,
    // which has moved some 0.3° to 0.4° from J2000's in the 22 to 26 years
    // since, and the conversion turns the state by Earth's orientation of
    // the date, so the two may differ by that much: 0.5° is allowed.
    const { utc, positionKm } = (mission.record as RecordJson).departureOrbit
      .passesThrough;
    const days = Date.parse(utc) / 86_400_000 + 2_440_587.5 - 2_451_545;
    const gmstDeg =
      ((18.697_374_558 + 24.065_709_824_419_08 * days) * 15) % 360;
    const independentDeg =
      (Math.atan2(positionKm[1], positionKm[0]) / DEGREE - gmstDeg) % 360;
    const through = plan.departureOrbit?.passesThrough;
    if (through === undefined) throw new Error("No measured state.");
    const [x, y] = earthFixedFromInertial(
      through.inertial,
      through.missionClockSeconds,
    ).positionM;
    const readerDeg = Math.atan2(y, x) / DEGREE;
    const apartDeg = Math.abs(
      ((((readerDeg - independentDeg) % 360) + 540) % 360) - 180,
    );
    expect(apartDeg).toBeLessThan(0.5);
  });

  test("the record's Moon positions are the saved Horizons reads', and its departure orbit is the first measured state's", () => {
    const record = mission.record as RecordJson;
    const tables = MOON_AT_T_ZERO[mission.id as MissionId];
    const km = (table: (typeof tables)["geocentric"]) =>
      table.states[0]?.positionM.map((meters) => meters / 1000);
    const { moonPositionsKm } = record.earthOrientationAtTZero;
    const close = (a: Vector3 | undefined, b: readonly number[] | undefined) =>
      a?.every(
        (value, index) =>
          // Sixteen digits of some 400,000 km.
          Math.abs(value - (b?.[index] ?? Number.NaN)) < 1e-9,
      ) ?? false;
    expect(close(moonPositionsKm.fromEarthCenter, km(tables.geocentric))).toBe(
      true,
    );
    expect(
      close(
        moonPositionsKm.fromLongitude0Latitude0,
        km(tables.fromLongitude0Latitude0),
      ),
    ).toBe(true);
    expect(
      close(
        moonPositionsKm.fromLongitude90Latitude0,
        km(tables.fromLongitude90Latitude0),
      ),
    ).toBe(true);
    expect(close(moonPositionsKm.fromNorthPole, km(tables.fromNorthPole))).toBe(
      true,
    );
    expect(tables.geocentric.states[0]?.instantMs).toBe(plan.tZeroMs);
    // The record's figures for the orbit are the state's own, rounded to a
    // square meter per second squared, a meter and 0.0001°.
    const orbit = departureOrbitOf(firstMeasuredState(mission));
    const entered = record.departureOrbit;
    expect(
      Math.abs(
        (orbit?.c3WithOblatenessM2PerS2 ?? Number.NaN) -
          entered.c3WithOblatenessM2PerS2,
      ),
    ).toBeLessThan(1);
    expect(
      Math.abs(
        (orbit?.perigeeAltitudeM ?? Number.NaN) - entered.perigeeAltitudeM,
      ),
    ).toBeLessThan(1);
    expect(
      Math.abs(
        (orbit?.inclinationRad ?? Number.NaN) / DEGREE - entered.inclinationDeg,
      ),
    ).toBeLessThan(0.0001);
  });

  test("imply the thrust SLS's published figures give, at liftoff, after the boosters leave and in the upper stage's burns, the second at the RL10's thrust and specific impulse", () => {
    const stretches = poweredFlightReport(
      plan,
      profile,
      vehicle(trajectories, "upper-stage"),
    ).poweredStretches;
    const inG = (mPerS2: number) => mPerS2 / STANDARD_GRAVITY_M_PER_S2;
    const from = (event: string) => {
      const seconds = eventSeconds(mission, event);
      const stretch = stretches.find(
        ({ startMissionClockSeconds }) => startMissionClockSeconds === seconds,
      );
      if (stretch === undefined) {
        throw new Error(`No powered stretch from "${event}".`);
      }
      return stretch;
    };
    // To the abort system's jettison the path is a cubic between given
    // states, not a simulation of engines, so it is held to the published
    // thrust within 5% at liftoff and, after the boosters leave, from it to
    // 40% above it, the start of a path fitted to a state 70 s later.
    const liftoff = inG(from("liftoff").thrustAtStartMPerS2);
    expect(liftoff).toBeGreaterThan(0.95 * SLS.liftoffG);
    expect(liftoff).toBeLessThan(1.05 * SLS.liftoffG);
    const afterBoosters = from("side-booster-separation");
    expect(inG(afterBoosters.smallestThrustMPerS2)).toBeGreaterThan(
      SLS.afterBoostersG,
    );
    expect(inG(afterBoosters.largestThrustMPerS2)).toBeLessThan(
      1.4 * SLS.afterBoostersG,
    );
    // The first burn is solved for the parking orbit at the plan's times:
    // it must come out at what one RL10 gives the stage with Orion on it.
    const [least, most] = SLS.upperStageG;
    const first = from("second-engine-start-1");
    expect(inG(first.smallestThrustMPerS2)).toBeGreaterThan(least);
    expect(inG(first.largestThrustMPerS2)).toBeLessThan(most);
    // The second burn is aimed at Orion's first measured state, and the
    // record's times for it are the whole seconds at which the aimed burn
    // comes nearest the RL10's thrust, on the stack's published mass less
    // what the first burn used, and its specific impulse. As solved, the
    // two are within 0.25% of the engine's; a second of either time moves
    // the specific impulse by up to 1.2%. The report reads the thrust back
    // from the path, to about 0.1%, which the share nearly triples, so
    // both are held within 1%.
    const second = from("second-engine-start-2");
    const stackKg =
      SLS.stackKg[mission.id as MissionId] *
      Math.exp(
        -first.velocityChangeMPerS /
          (SLS.rl10SpecificImpulseS * STANDARD_GRAVITY_M_PER_S2),
      );
    const thrustN = second.thrustAtStartMPerS2 * stackKg;
    expect(Math.abs(thrustN / SLS.rl10ThrustN - 1)).toBeLessThan(0.01);
    // Thrust that grows from a₀ to a₁ has burned the share 1 − a₀/a₁ of
    // the mass, and a₀T/(share·g₀) is the specific impulse that takes.
    const share = 1 - second.thrustAtStartMPerS2 / second.thrustAtEndMPerS2;
    const specificImpulseS =
      (second.thrustAtStartMPerS2 *
        (second.endMissionClockSeconds - second.startMissionClockSeconds)) /
      (share * STANDARD_GRAVITY_M_PER_S2);
    expect(
      Math.abs(specificImpulseS / SLS.rl10SpecificImpulseS - 1),
    ).toBeLessThan(0.01);
    // And it burns no more than the stage holds: 28,576 kg of propellant,
    // less the first burn's.
    expect(share * stackKg).toBeLessThan(
      32_066 - 3_490 - (SLS.stackKg[mission.id as MissionId] - stackKg),
    );
  });

  test("fly the core stage from the abort system's jettison to its cutoff at steady thrust, at the RS-25s' published thrust, share of mass and specific impulse, its thrust above its path by no more than 25°", () => {
    const upperStage = vehicle(trajectories, "upper-stage");
    const jettison = eventSeconds(mission, "launch-abort-system-jettison");
    const cutoff = eventSeconds(mission, "main-engine-cutoff");
    const stretch = poweredFlightReport(
      plan,
      profile,
      upperStage,
    ).poweredStretches.find(
      ({ startMissionClockSeconds }) => startMissionClockSeconds === jettison,
    );
    if (stretch === undefined) throw new Error("No stretch from the jettison.");
    expect(stretch.endMissionClockSeconds).toBe(cutoff);
    // What the published figures give a stage that burns steadily: the
    // mass at the jettison is what the boosters leave, less what the core
    // stage has burned since at its 987 t in 480 s; the launch abort
    // system's own mass, which no figure of the profile gives, is not
    // taken off.
    const { coreStage } = SLS;
    const perSecondKg = coreStage.propellantKg / coreStage.burnSeconds;
    const atJettisonKg =
      coreStage.afterBoostersKg -
      perSecondKg *
        (jettison - eventSeconds(mission, "side-booster-separation"));
    const publishedG =
      coreStage.thrustN / atJettisonKg / STANDARD_GRAVITY_M_PER_S2;
    const publishedShare = (perSecondKg * (cutoff - jettison)) / atJettisonKg;
    // The burn's own figures, read back from the path as the second burn's
    // are above: thrust that grows from a₀ to a₁ has burned the share
    // 1 − a₀/a₁, and a₀T/(share·g₀) is the specific impulse that takes.
    const startG = stretch.thrustAtStartMPerS2 / STANDARD_GRAVITY_M_PER_S2;
    const share = 1 - stretch.thrustAtStartMPerS2 / stretch.thrustAtEndMPerS2;
    const specificImpulseS =
      (stretch.thrustAtStartMPerS2 * (cutoff - jettison)) /
      (share * STANDARD_GRAVITY_M_PER_S2);
    // Nothing of the burn is entered: it is solved through the profile's
    // two given states, whose distances downrange are hand estimates. As
    // built the thrust is 1.170 g and 1.185 g against the published 1.221
    // and 1.241, the share 0.755 and 0.763 against 0.775 and 0.791, and the
    // specific impulse 445 s and 447 s against 452 s. Ten kilometers more
    // or less in the about 1,170 km the stretch flies, under 1% of an
    // estimate, moves the thrust by 2.7%, the share by 0.017 and the
    // specific impulse by 5%: tolerances tighter than these would hold the
    // estimate, not the burn.
    expect(Math.abs(startG / publishedG - 1)).toBeLessThan(0.1);
    expect(Math.abs(share - publishedShare)).toBeLessThan(0.05);
    expect(
      Math.abs(specificImpulseS / coreStage.specificImpulseS - 1),
    ).toBeLessThan(0.05);
    // The thrust holds the stage up while it gathers speed, so it points
    // above the path all the way, and not far above: 6.6° to 17.1° on
    // Artemis I and 6.1° to 20.3° on Artemis II, where the path whose
    // acceleration changes steadily had it 34° and 41° above at the
    // jettison. Each sample's tilt is from the vertical, and the path's
    // climb is its velocity's over the ground.
    const aboveDeg = stretch.samples.map(({ missionClockSeconds, tiltRad }) => {
      const state = sampleTrajectory(upperStage, missionClockSeconds);
      if (state === undefined) throw new Error("No sample in the stretch.");
      const [east, north, up] = eastNorthUpFromEarthFixedVelocity(
        state.earthFixed.velocityMPerS,
        geodeticFromEarthFixed(state.earthFixed.positionM),
      );
      return 90 - (tiltRad + Math.atan2(up, Math.hypot(east, north))) / DEGREE;
    });
    expect(Math.min(...aboveDeg)).toBeGreaterThan(0);
    expect(Math.max(...aboveDeg)).toBeLessThan(25);
  });
});

describe("a powered stretch flown at steady thrust", () => {
  const meco = "beforeSeparation.stillTogether[0].events[1].phaseBefore";

  test("is asked for by a powered phase alone, as steady, with the engine's specific impulse", () => {
    const { profileJson } = ARTEMIS_I;
    const read = (json: unknown) => readVehicleProfile(json, EVENT_CATALOG);
    expectRefusal(
      () => read(edited(profileJson, `${meco}.thrust`, () => "cubic")),
      `profile.${meco}.thrust`,
      /expected "steady", got "cubic"/,
    );
    expectRefusal(
      () =>
        read(
          JSON.parse(
            JSON.stringify(
              edited(profileJson, `${meco}.specificImpulseS`, () => undefined),
            ),
          ),
        ),
      `profile.${meco}`,
      /is missing "specificImpulseS"/,
    );
    const unpowered = "beforeSeparation.stillTogether[0].events[2].phaseBefore";
    expectRefusal(
      () => read(edited(profileJson, `${unpowered}.thrust`, () => "steady")),
      `profile.${unpowered}.thrust`,
      /only a "powered" phase, between two given states, can ask for its thrust, not an "unpowered" one/,
    );
  });

  test("is refused where the air would slow it, as from the pad", () => {
    const { plan, profileJson } = ARTEMIS_I;
    const climb = "beforeSeparation.events[1].phaseBefore";
    const steadyFromThePad = edited(profileJson, climb, (phase) => ({
      ...(phase as object),
      thrust: "steady",
      specificImpulseS: 300,
    }));
    expectRefusal(
      () =>
        buildPlannedTrajectory(
          plan,
          readVehicleProfile(steadyFromThePad, EVENT_CATALOG),
          "core-stage",
        ),
      "profile.beforeSeparation",
      /from "liftoff" at 0 s to "side-booster-separation" at 132 s cannot be flown: it is flown without air, and the air would slow it by more than 0\.1 m\/s² on the way/,
    );
  });
});

describe("what the record format was given for Artemis", () => {
  test("a record names its mission by its own id where SpaceX has no link for it, and by one of the two only", () => {
    const { record, plan } = ARTEMIS_II;
    expect(readMissionDisplay(record, plan).missionId).toBe("artemis-ii");
    expectRefusal(
      () =>
        readMissionDisplay(
          edited(record, "mission.spacexLink", () => "artemis-ii"),
          plan,
        ),
      "missionRecord.mission",
      /gives both "spacexLink" and "id"/,
    );
    expectRefusal(
      () =>
        readMissionDisplay(
          JSON.parse(
            JSON.stringify(edited(record, "mission.id", () => undefined)),
          ),
          plan,
        ),
      "missionRecord.mission",
      /gives neither "spacexLink" nor "id"/,
    );
  });

  test("a state the departure orbit passes through must be at its event's time, in a frame the record can turn, and the only thing that fixes the plane", () => {
    const { record } = ARTEMIS_II;
    const through = "departureOrbit.passesThrough";
    const without = (json: unknown): unknown =>
      JSON.parse(JSON.stringify(json));
    expectRefusal(
      () =>
        readPlan(
          edited(record, `${through}.utc`, () => "2026-04-02T01:58:22Z"),
        ),
      `missionRecord.${through}.utc`,
      /the state must be at its event's time, to the millisecond/,
    );
    expectRefusal(
      () =>
        readPlan(
          edited(record, `${through}.event`, () => "main-engine-cutoff"),
        ),
      `missionRecord.${through}.event`,
      /is not an event "upper-stage", which ends on the departure orbit, carries/,
    );
    expectRefusal(
      () => readPlan(edited(record, `${through}.frame`, () => "TEME")),
      `missionRecord.${through}.frame`,
      /expected "ICRF" or "EME2000", got "TEME"/,
    );
    expectRefusal(
      () =>
        readPlan(
          without(edited(record, "earthOrientationAtTZero", () => undefined)),
        ),
      `missionRecord.${through}`,
      /must give "earthOrientationAtTZero"/,
    );
    expectRefusal(
      () =>
        readPlan(
          edited(record, "departureOrbit.ascendingNode", () => ({
            longitudeDeg: -169.29,
            toleranceDeg: 0.001,
          })),
        ),
      `missionRecord.${through}`,
      /must not also give "ascendingNode"/,
    );
    // A state at an event before the burn's end is the reader's to accept
    // and the builder's to refuse: the burn cannot be aimed back in time.
    const early = edited(
      edited(record, `${through}.event`, () => "second-engine-start-1"),
      `${through}.utc`,
      () => "2026-04-01T23:24:12Z",
    );
    expectRefusal(
      () =>
        buildPlannedTrajectory(
          trajectoryPlan(readPlan(early)),
          ARTEMIS_II.profile,
          "upper-stage",
        ),
      `missionRecord.${through}`,
      /which is not on the coast of "upper-stage" after its burn onto the departure orbit/,
    );
    // A stretch marked approximate starts at an event the vehicle
    // carries, before its end.
    const marked = "vehicles.3.approximateAfter.event";
    const markedPath = "missionRecord.vehicles[3].approximateAfter.event";
    expectRefusal(
      () => readPlan(edited(record, marked, () => "liftof")),
      markedPath,
      /no carried event "liftof" concerns vehicle "upper-stage"/,
    );
    expectRefusal(
      () => readPlan(edited(record, marked, () => "second-engine-start-3")),
      markedPath,
      /is not before the vehicle's end/,
    );
    // A position of the Moon from another place gives no orientation.
    expectRefusal(
      () =>
        readPlan(
          edited(
            record,
            "earthOrientationAtTZero.moonPositionsKm.fromNorthPole",
            () =>
              (record as RecordJson).earthOrientationAtTZero.moonPositionsKm
                .fromLongitude0Latitude0,
          ),
        ),
      "missionRecord.earthOrientationAtTZero.moonPositionsKm",
      /do not give Earth three axes of length one at right angles/,
    );
  });
});
