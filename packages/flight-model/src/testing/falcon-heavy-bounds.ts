// What a Falcon Heavy can do, for the tests of its trajectories: the bounds
// on thrust that follow from its published thrusts and masses, each with
// its derivation, as testing/falcon-9.ts gives a Falcon 9's. They are set
// from the rocket, never from a trajectory the builder makes, and none is
// chosen to let a test plan pass. Falcon 9's figures and bounds are reused
// where they apply unchanged, and are not touched here.
//
// Sources: SpaceX's Falcon User's Guide (version 8, March 2025,
// https://www.spacex.com/assets/media/falcon-users-guide-2025-05-09.pdf,
// read for this project on 2026-11-14 from a copy kept outside the
// repository), as testing/falcon-9.ts reads it; Wikipedia's Falcon Heavy
// page (https://en.wikipedia.org/wiki/Falcon_Heavy) and Falcon 9 Full
// Thrust page (https://en.wikipedia.org/wiki/Falcon_9_Full_Thrust), as a
// page-fetch helper read their infoboxes and specifications on
// 2026-11-16; and the Falcon 9 pages testing/falcon-9.ts reads. The
// Falcon Heavy page gives no mass for one core, so each core's masses are
// a Falcon 9 first stage's, whose two Wikipedia pages disagree, and every
// mass is a range spanning them.
//
// Times: the bounds that depend on how long engines have burned use the
// published times of SpaceX's Falcon Heavy timeline for Roman (the
// profile's typical times, and the test plan's): the side boosters' cutoff
// at T+2:24, their separation at T+2:27, their boostback from T+2:43 to
// T+3:48, and the second stage's first burn from T+4:00 to T+8:28.

import type { MassRange, ThrustRange } from "./falcon-9";
import {
  BOOSTER_BOUNDS,
  BOOSTER_EMPTY_KG,
  FAIRING_KG as FALCON_9_PAGE_FAIRING_KG,
  G_MPER_S2,
  LANDING_APPROACH,
  MERLIN_LEAST_THROTTLE,
  MERLIN_SEA_LEVEL_N,
  MVAC_LEAST_THROTTLE,
  MVAC_THRUST_N,
  PAYLOAD_AXIAL_LIMIT_MPER_S2,
  SECOND_STAGE_BOUNDS as FALCON_9_SECOND_STAGE_BOUNDS,
  SECOND_STAGE_EMPTY_KG,
  SECOND_STAGE_PROPELLANT_KG,
  thrustRange,
} from "./falcon-9";

/**
 * Falcon Heavy's thrust at liftoff: "Each of the 27 first stage engines
 * produces 845 kN (190,000 lbf) of thrust at sea level, for a total of
 * 22,819 kN (5,130,000 lbf) of thrust at liftoff." (the guide, §2.2,
 * printed p. 7).
 */
export const FALCON_HEAVY_LIFTOFF_THRUST_N = 22_819e3;

/**
 * A Merlin's specific impulse at sea level, "SL: 282 s (2.77 km/s)"
 * (Wikipedia's Falcon Heavy page, its infobox), and the Merlin Vacuum's,
 * "348 s (3.41 km/s)" (the same infobox, Second stage).
 */
export const MERLIN_SEA_LEVEL_SPECIFIC_IMPULSE_S = 282;
export const MVAC_SPECIFIC_IMPULSE_S = 348;

/**
 * The least a Merlin burns, kg/s: at its least throttle, 57 % of 845 kN at
 * sea level (`MERLIN_LEAST_THROTTLE`), over its sea-level specific impulse,
 * about 174 kg/s. Every engine burns at least this while it runs, so it
 * bounds how much propellant must be gone by a time.
 */
export const MERLIN_LEAST_FLOW_KG_PER_S =
  (MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N) /
  (MERLIN_SEA_LEVEL_SPECIFIC_IMPULSE_S * G_MPER_S2);

/**
 * The least the Merlin Vacuum burns, kg/s: at its least throttle, 64 % of
 * 981 kN, over its specific impulse, about 183 kg/s.
 */
export const MVAC_LEAST_FLOW_KG_PER_S =
  (MVAC_LEAST_THROTTLE * MVAC_THRUST_N) / (MVAC_SPECIFIC_IMPULSE_S * G_MPER_S2);

/**
 * One core's propellant: 395,700 to 410,900 kg, the two Wikipedia pages
 * testing/falcon-9.ts reads for a Falcon 9 first stage (its `LIFTOFF_KG`);
 * the Full Thrust page's 433,100 kg loaded less 22,200 kg empty is the
 * larger. Its empty mass is `BOOSTER_EMPTY_KG`, 22,200 to 25,600 kg.
 */
export const CORE_PROPELLANT_KG: MassRange = { min: 395_700, max: 410_900 };

/**
 * The fairing: "1,700 kg (3,700 lb)" on Wikipedia's Falcon 9 Full Thrust
 * page, its specifications table, and "approximately 1900 kg" on its
 * Falcon 9 page (`FAIRING_KG` of testing/falcon-9.ts).
 */
export const FAIRING_KG: MassRange = {
  min: 1_700,
  max: FALCON_9_PAGE_FAIRING_KG,
};

/**
 * What the second stage carries, from none to the most Falcon Heavy can
 * lift: "63,800 kg (140,700 lb) when fully expended" to low Earth orbit
 * (Wikipedia's Falcon Heavy page, its infobox, Payload). No mission
 * carries more, so the bounds hold for any payload.
 */
export const PAYLOAD_KG: MassRange = { min: 0, max: 63_800 };

/** Roman's published times, in seconds after liftoff. */
const SIDE_BOOSTERS_CUTOFF_S = 144;
const SIDE_BOOSTERS_SEPARATE_S = 147;
const FIRST_BURN_S = 508 - 240;

/**
 * The whole rocket at liftoff: three cores, the second stage, the fairing
 * and the payload, lightest to heaviest: about 1,352 to 1,487 t. Wikipedia's
 * "1,420,000 kg" lies within it.
 */
export const LIFTOFF_KG: MassRange = {
  min:
    3 * (BOOSTER_EMPTY_KG.min + CORE_PROPELLANT_KG.min) +
    SECOND_STAGE_EMPTY_KG.min +
    SECOND_STAGE_PROPELLANT_KG.min +
    FAIRING_KG.min +
    PAYLOAD_KG.min,
  max:
    3 * (BOOSTER_EMPTY_KG.max + CORE_PROPELLANT_KG.max) +
    SECOND_STAGE_EMPTY_KG.max +
    SECOND_STAGE_PROPELLANT_KG.max +
    FAIRING_KG.max +
    PAYLOAD_KG.max,
};

/**
 * The most the stack can weigh at the side boosters' cutoff: the heaviest
 * at liftoff less what all 27 engines burn at the least in the 144 s to
 * it, about 677 t, so about 809 t.
 */
export const STACK_AT_SIDE_BOOSTERS_CUTOFF_MAX_KG =
  LIFTOFF_KG.max - 27 * MERLIN_LEAST_FLOW_KG_PER_S * SIDE_BOOSTERS_CUTOFF_S;

/**
 * The most a side booster can weigh when it separates, and so when its
 * boostback starts: the heaviest core, empty and loaded, less what its nine
 * engines burn at the least in the 144 s to its cutoff, about 226 t, so
 * about 211 t.
 */
export const SIDE_BOOSTER_AT_SEPARATION_MAX_KG =
  BOOSTER_EMPTY_KG.max +
  CORE_PROPELLANT_KG.max -
  9 * MERLIN_LEAST_FLOW_KG_PER_S * SIDE_BOOSTERS_CUTOFF_S;

/**
 * The most the center core and what it carries can weigh once the side
 * boosters have left: the heaviest core less what its nine engines burn at
 * the least in the 147 s to the separation, about 230 t, and the heaviest
 * second stage, fairing and payload: about 383 t.
 */
export const CENTER_CORE_STACK_AFTER_SEPARATION_MAX_KG =
  BOOSTER_EMPTY_KG.max +
  CORE_PROPELLANT_KG.max -
  9 * MERLIN_LEAST_FLOW_KG_PER_S * SIDE_BOOSTERS_SEPARATE_S +
  SECOND_STAGE_EMPTY_KG.max +
  SECOND_STAGE_PROPELLANT_KG.max +
  FAIRING_KG.max +
  PAYLOAD_KG.max;

/**
 * The second stage at its first ignition, with its fairing and payload:
 * about 98 to 177 t.
 */
export const SECOND_STAGE_AT_IGNITION_KG: MassRange = {
  min:
    SECOND_STAGE_EMPTY_KG.min +
    SECOND_STAGE_PROPELLANT_KG.min +
    FAIRING_KG.min +
    PAYLOAD_KG.min,
  max:
    SECOND_STAGE_EMPTY_KG.max +
    SECOND_STAGE_PROPELLANT_KG.max +
    FAIRING_KG.max +
    PAYLOAD_KG.max,
};

/**
 * The second stage after its first burn, the fairing gone: at the least
 * empty, with no payload and no propellant left, 3.9 t; at the most, empty
 * with the heaviest payload and all the propellant the Merlin Vacuum at
 * its least does not burn in the 268 s of the burn, about 49 t of the
 * heaviest load: about 126 t.
 */
export const SECOND_STAGE_AFTER_FIRST_BURN_KG: MassRange = {
  min: SECOND_STAGE_EMPTY_KG.min + PAYLOAD_KG.min,
  max:
    SECOND_STAGE_EMPTY_KG.max +
    PAYLOAD_KG.max +
    SECOND_STAGE_PROPELLANT_KG.max -
    MVAC_LEAST_FLOW_KG_PER_S * FIRST_BURN_S,
};

/** The engines' thrust between two extremes, at most the payload's limit. */
function underThePayloadLimit(range: ThrustRange): ThrustRange {
  return {
    minMPerS2: range.minMPerS2,
    maxMPerS2: Math.min(range.maxMPerS2, PAYLOAD_AXIAL_LIMIT_MPER_S2),
  };
}

/** Bounds on the vehicles' climb, the side boosters' return, and the second stage. */
export const FALCON_HEAVY_BOUNDS = {
  /**
   * The thrust at liftoff: the guide's 22,819 kN on the whole rocket,
   * heaviest to lightest (about 1.57 to 1.72 g).
   */
  liftoff: thrustRange(
    FALCON_HEAVY_LIFTOFF_THRUST_N,
    FALCON_HEAVY_LIFTOFF_THRUST_N,
    LIFTOFF_KG,
  ),
  /**
   * The climb to the side boosters' cutoff, all 27 engines burning: from
   * all of them at their least throttle on the heaviest rocket at liftoff
   * (about 0.89 g) to the guide's 6 g for the payload (Table 5-3, printed
   * p. 33), as testing/falcon-9.ts bounds a Falcon 9's.
   */
  climb: {
    minMPerS2:
      (27 * MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N) / LIFTOFF_KG.max,
    maxMPerS2: PAYLOAD_AXIAL_LIMIT_MPER_S2,
  },
  /**
   * From the side boosters' cutoff to their separation, the center core's
   * nine engines alone burning: from them at their least throttle on the
   * heaviest stack then (about 0.55 g) to 6 g.
   */
  sideBoostersCutoffToSeparation: {
    minMPerS2:
      (9 * MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N) /
      STACK_AT_SIDE_BOOSTERS_CUTOFF_MAX_KG,
    maxMPerS2: PAYLOAD_AXIAL_LIMIT_MPER_S2,
  },
  /**
   * The center core with the second stage, from the side boosters'
   * separation to its cutoff: from its nine engines at their least
   * throttle on the heaviest such stack (about 1.15 g) to 6 g.
   */
  centerCoreAfterSeparation: {
    minMPerS2:
      (9 * MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N) /
      CENTER_CORE_STACK_AFTER_SEPARATION_MAX_KG,
    maxMPerS2: PAYLOAD_AXIAL_LIMIT_MPER_S2,
  },
  /**
   * A side booster's boostback, on three engines ("only 3 engines for
   * boostback/reentry/landing burns", Wikipedia's Falcon 9 Full Thrust
   * page, its specifications table): from three at their least throttle on
   * the heaviest side booster at separation (about 0.70 g) to the 6 g the
   * Falcon 9 bounds allow an entry burn, an estimate for what the
   * booster's structure is built for (`BOOSTER_BOUNDS.entryBurn`).
   */
  boostback: {
    minMPerS2:
      (3 * MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N) /
      SIDE_BOOSTER_AT_SEPARATION_MAX_KG,
    maxMPerS2: BOOSTER_BOUNDS.entryBurn.maxMPerS2,
  },
  /**
   * A side booster's entry burn, landing burn, last thrust, lean and final
   * descent: a side booster is a Falcon 9 first stage on its way home, so
   * these are Falcon 9's, unchanged (testing/falcon-9.ts, `BOOSTER_BOUNDS`
   * and `LANDING_APPROACH`). Its entry burn's floor, three engines at their least throttle on
   * a booster of at most 75.6 t, rests on Falcon 9's estimate of what its
   * booster keeps for the way home. Published masses alone bound a side
   * booster at its entry burn only by the heaviest at separation less
   * what three engines at their least burn in its 65 s boostback, about
   * 177 t, which would put the floor at about 0.83 g; so Falcon 9's 1.95 g
   * is the higher floor, and holding a side booster to it is the stricter
   * test.
   */
  entryBurn: BOOSTER_BOUNDS.entryBurn,
  landingBurn: BOOSTER_BOUNDS.landingBurn,
  landingBurnEnd: BOOSTER_BOUNDS.landingBurnEnd,
  largestLandingTiltRad: BOOSTER_BOUNDS.largestLandingTiltRad,
  dipBelowEndM: BOOSTER_BOUNDS.dipBelowEndM,
  /**
   * The landing's last 100 m: Falcon 9's, set by a droneship's deck. No
   * landing zone's size is sourced here; a zone is a pad on land, and the
   * deck's figure is used as the stricter.
   */
  landingApproach: LANDING_APPROACH,
  /**
   * The second stage's first burn at its start: the Merlin Vacuum from its
   * least throttle on the heaviest stage at ignition (about 0.36 g) to
   * full thrust on the lightest (about 1.02 g).
   */
  secondStageFirstBurnStart: thrustRange(
    MVAC_LEAST_THROTTLE * MVAC_THRUST_N,
    MVAC_THRUST_N,
    SECOND_STAGE_AT_IGNITION_KG,
  ),
  /**
   * The second stage after its first burn, which the end of that burn, its
   * ceiling, and the second burn have: the Merlin Vacuum from its least
   * throttle on the heaviest stage then (about 0.51 g) to full thrust on
   * the lightest, which is more than 6 g, so to the guide's 6 g for the
   * payload.
   */
  secondStageAfterFirstBurn: underThePayloadLimit(
    thrustRange(
      MVAC_LEAST_THROTTLE * MVAC_THRUST_N,
      MVAC_THRUST_N,
      SECOND_STAGE_AFTER_FIRST_BURN_KG,
    ),
  ),
  /**
   * How much of the second burn's change of velocity may turn the orbit's
   * plane: Falcon 9's 5 %, unchanged, since the second burn should only
   * raise the orbit (`SECOND_STAGE_BOUNDS.secondBurnAcrossPlaneShare`).
   */
  secondBurnAcrossPlaneShare:
    FALCON_9_SECOND_STAGE_BOUNDS.secondBurnAcrossPlaneShare,
} as const;
