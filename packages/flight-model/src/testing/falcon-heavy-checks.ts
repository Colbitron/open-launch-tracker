// The checks of testing/falcon-heavy-bounds.ts that every Falcon Heavy
// mission's trajectories share, for the tests: each side booster's climb
// and return, the center core with the second stage, and the second
// stage's first burn, by name, each true where the trajectory meets it.
// The second stage's later burns differ with the mission, and each test
// adds its own.

import type { PoweredStretchReport } from "../builder/powered-flight-report";
import { poweredFlightReport } from "../builder/powered-flight-report";
import { buildPlannedTrajectory } from "../builder/build-trajectory";
import type { TrajectoryPlan } from "../plan/mission-plan";
import type { VehicleProfile } from "../plan/vehicle-profile";
import type { ThrustRange } from "./falcon-9";
import {
  G_MPER_S2,
  MVAC_LEAST_THROTTLE,
  MVAC_THRUST_N,
  thrustRange,
} from "./falcon-9";
import { FALCON_HEAVY_BOUNDS } from "./falcon-heavy-bounds";

/** Whether a powered stretch's thrust stays within a range throughout. */
export function withinRange(
  stretch: PoweredStretchReport | undefined,
  range: ThrustRange,
): boolean {
  return (
    stretch !== undefined &&
    stretch.smallestThrustMPerS2 >= range.minMPerS2 &&
    stretch.largestThrustMPerS2 <= range.maxMPerS2
  );
}

/**
 * The profile's own thrust law for the second stage, beside the bounds,
 * which span every published mass: the mass it leaves after the first
 * burn, the mass at ignition it implies less the share it burns (about
 * 42.0 t), and the Merlin Vacuum from its least throttle to full thrust on
 * it (about 1.52 to 2.38 g), as the profile and the README state.
 */
export function secondStageOwnLaw(profile: VehicleProfile): {
  readonly afterFirstBurnKg: number;
  readonly burnedInFirstBurnKg: number;
  readonly range: ThrustRange;
} {
  const law = profile.afterSeparation
    .get("upper-stage")
    ?.stretches.find(({ kind }) => kind === "powered-ascent");
  if (law?.kind !== "powered-ascent") {
    throw new Error("The second stage has no powered ascent.");
  }
  const atIgnitionKg =
    MVAC_THRUST_N / (G_MPER_S2 * law.thrust.thrustToWeightAtStart);
  const afterFirstBurnKg =
    atIgnitionKg * (1 - law.thrust.propellantFractionBurned);
  return {
    afterFirstBurnKg,
    burnedInFirstBurnKg: atIgnitionKg * law.thrust.propellantFractionBurned,
    range: thrustRange(MVAC_LEAST_THROTTLE * MVAC_THRUST_N, MVAC_THRUST_N, {
      min: afterFirstBurnKg,
      max: afterFirstBurnKg,
    }),
  };
}

/**
 * Each shared check, by name, and whether the plan's trajectories meet it,
 * with the second stage's report for the mission's own checks of its later
 * burns, whose stretches follow its first burn.
 */
export function falconHeavyChecks(
  plan: TrajectoryPlan,
  profile: VehicleProfile,
): {
  readonly results: Map<string, boolean>;
  readonly firstBurn: PoweredStretchReport | undefined;
  readonly laterBurns: readonly PoweredStretchReport[];
} {
  const results = sideBoosterChecks(plan, profile);
  const bounds = FALCON_HEAVY_BOUNDS;
  const within = (
    name: string,
    stretch: PoweredStretchReport | undefined,
    range: ThrustRange,
  ) => results.set(name, withinRange(stretch, range));
  const stage = poweredFlightReport(
    plan,
    profile,
    buildPlannedTrajectory(plan, profile, "upper-stage"),
  );
  const [, , , withCenterCore, firstBurn, ...laterBurns] =
    stage.poweredStretches;
  within(
    "the center core and second stage to its cutoff",
    withCenterCore,
    bounds.centerCoreAfterSeparation,
  );
  const ignition = firstBurn?.thrustAtStartMPerS2 ?? Number.NaN;
  results.set(
    "first burn's start",
    ignition >= bounds.secondStageFirstBurnStart.minMPerS2 &&
      ignition <= bounds.secondStageFirstBurnStart.maxMPerS2,
  );
  const ceiling = firstBurn?.largestThrustMPerS2 ?? Number.NaN;
  results.set(
    "first burn's ceiling",
    ceiling >= bounds.secondStageAfterFirstBurn.minMPerS2 &&
      ceiling <= bounds.secondStageAfterFirstBurn.maxMPerS2,
  );
  const ownLaw = secondStageOwnLaw(profile).range;
  results.set(
    "first burn's ceiling, within the profile's own thrust law",
    ceiling >= ownLaw.minMPerS2 && ceiling <= ownLaw.maxMPerS2,
  );
  return { results, firstBurn, laterBurns };
}

/**
 * The checks every Falcon Heavy mission's side boosters share, by name,
 * each true where both side boosters' trajectories meet it: their climb,
 * their return and their landing.
 */
export function sideBoosterChecks(
  plan: TrajectoryPlan,
  profile: VehicleProfile,
): Map<string, boolean> {
  const results = new Map<string, boolean>();
  const bounds = FALCON_HEAVY_BOUNDS;
  const within = (
    name: string,
    stretch: PoweredStretchReport | undefined,
    range: ThrustRange,
  ) => results.set(name, withinRange(stretch, range));
  for (const id of ["side-booster-1", "side-booster-2"]) {
    const check = (name: string, met: boolean) =>
      results.set(`${id}: ${name}`, met);
    const booster = poweredFlightReport(
      plan,
      profile,
      buildPlannedTrajectory(plan, profile, id),
    );
    const [toMaxQ, toCutoff, toSeparation, boostback, entryBurn, landing] =
      booster.poweredStretches;
    check(
      "its stretches",
      booster.poweredStretches.map(({ phaseName }) => phaseName).join() ===
        "ascent,ascent,ascent,boostback,entry burn,landing",
    );
    const liftoff = toMaxQ?.thrustAtStartMPerS2 ?? Number.NaN;
    check(
      "liftoff",
      liftoff >= bounds.liftoff.minMPerS2 &&
        liftoff <= bounds.liftoff.maxMPerS2,
    );
    within(`${id}: climb to Max Q`, toMaxQ, bounds.climb);
    within(`${id}: climb to the side boosters' cutoff`, toCutoff, bounds.climb);
    within(
      `${id}: the side boosters' cutoff to their separation`,
      toSeparation,
      bounds.sideBoostersCutoffToSeparation,
    );
    within(`${id}: boostback`, boostback, bounds.boostback);
    within(`${id}: entry burn`, entryBurn, bounds.entryBurn);
    within(`${id}: landing burn`, landing, bounds.landingBurn);
    const landed = landing?.thrustAtEndMPerS2 ?? Number.NaN;
    check(
      "landing burn's last thrust",
      landed >= bounds.landingBurnEnd.minMPerS2 &&
        landed <= bounds.landingBurnEnd.maxMPerS2,
    );
    check(
      "landing burn's lean",
      (landing?.largestTiltRad ?? Number.NaN) <= bounds.largestLandingTiltRad,
    );
    check(
      "final descent's dip",
      booster.finalDescentDipM <= bounds.dipBelowEndM,
    );
    const { finalApproach } = booster;
    check(
      "final approach",
      finalApproach.largestOffsetM <= bounds.landingApproach.largestOffsetM &&
        finalApproach.largestSidewaysSpeedMPerS <=
          bounds.landingApproach.largestSidewaysSpeedMPerS &&
        finalApproach.largestTiltRad <= bounds.landingApproach.largestTiltRad,
    );
  }
  return results;
}
