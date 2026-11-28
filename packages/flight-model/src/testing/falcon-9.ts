// What a Falcon 9 can do, for the tests of its trajectories: the figures
// SpaceX's Falcon User's Guide and Wikipedia publish, and the bounds on
// thrust that follow from them, each with its reasoning. They are set from
// the rocket, not from any trajectory the builder makes, and they hold the
// trajectories built from the Falcon 9 vehicle profile to what a Falcon 9
// could fly.
//
// SpaceX's guide (Falcon User's Guide, version 8, March 2025,
// https://www.spacex.com/assets/media/falcon-users-guide-2025-05-09.pdf,
// read for this project on 2026-11-14 from a copy kept outside the
// repository) gives thrust and throttle, but no mass. The masses are
// Wikipedia's, from two of its pages that disagree, so every mass is a
// range spanning both; each page is one source.

/** Standard gravity, for bounds given in g. */
export const G_MPER_S2 = 9.806_65;

/**
 * One first-stage Merlin's thrust at sea level, at full throttle: "up to
 * 845 kN (190,000 lbf) thrust per engine at sea level" (the guide, §2.3,
 * printed p. 8).
 */
export const MERLIN_SEA_LEVEL_N = 845e3;

/**
 * The share of full thrust a first-stage Merlin can throttle down to: "190,000 lbf to
 * 108,300 lbf sea level" (the guide, Table 2-1, p. 9), 57 %. The table
 * does not say it is per engine; 190,000 lbf is the guide's figure for one
 * engine elsewhere, so it is read as one engine's range.
 */
export const MERLIN_LEAST_THROTTLE = 108_300 / 190_000;

/**
 * The first stage's thrust at liftoff: "for a total thrust of 7,605 kN
 * (1,710,000 lbf) at liftoff" (the guide, §2.3, p. 8). Its Table 2-1 gives
 * 7,686 kN against the same 1,710,000 lbf, which does not fit it; the text's
 * figure, nine times 845 kN, is used.
 */
export const LIFTOFF_THRUST_N = 7_605e3;

/**
 * The first stage's thrust in vacuum, "8,227 kN" (Wikipedia's Falcon 9
 * page, its specifications table, https://en.wikipedia.org/wiki/Falcon_9,
 * read 2026-11-15). The guide gives none. One engine's is a ninth of it.
 */
export const FIRST_STAGE_VACUUM_THRUST_N = 8_227e3;

/**
 * The second stage's Merlin Vacuum, at full thrust: "981 kN (Vacuum)
 * (220,500 lbf)" (the guide, Table 2-1, p. 9).
 */
export const MVAC_THRUST_N = 981e3;

/**
 * The share of full thrust the Merlin Vacuum can throttle down to: "220,500 lbf to
 * 140,679 lbf" (the guide, Table 2-1, p. 9), 64 %.
 */
export const MVAC_LEAST_THROTTLE = 140_679 / 220_500;

/**
 * The most axial acceleration the guide allows a payload of more than
 * 1,800 kg: 6 g (the guide, Table 5-3, "Falcon 9 and Falcon Heavy Flight
 * Limit Load Factors", p. 33, read from the extracted text; the pairing of
 * its columns was not checked against the page's image). The vehicle
 * throttles to keep within it: "Both the first and second stage engines may
 * be throttled to help maintain launch vehicle and payload steady state
 * acceleration limits." (§5.3.2, p. 32).
 */
export const PAYLOAD_AXIAL_LIMIT_MPER_S2 = 6 * G_MPER_S2;

/** A mass known only within a range, in kilograms. */
export interface MassRange {
  readonly min: number;
  readonly max: number;
}

/**
 * The booster's empty mass: 22,200 kg on Wikipedia's Falcon 9 Block 5 page
 * (https://en.wikipedia.org/wiki/Falcon_9_Block_5, citing Espace &
 * Exploration), 25,600 kg on its Falcon 9 page. Read 2026-11-15.
 */
export const BOOSTER_EMPTY_KG: MassRange = { min: 22_200, max: 25_600 };

/**
 * What the booster may still carry when it lands: an estimate, since no
 * source gives it. At most 5 t, more than a third of a minute of one
 * engine's full-thrust burn (about 300 kg/s, 845 kN at the 283 s specific
 * impulse Wikipedia's Falcon 9 page gives at sea level): a reserve kept
 * for the landing, not a fuel load. With 10 t instead, the bound on the
 * landing burn's last thrust below falls from 1.60 g to 1.38 g.
 */
export const BOOSTER_LEFT_AT_LANDING_KG = 5_000;

/**
 * The booster on the droneship's deck: empty, plus what it still carries.
 */
export const BOOSTER_LANDED_KG: MassRange = {
  min: BOOSTER_EMPTY_KG.min,
  max: BOOSTER_EMPTY_KG.max + BOOSTER_LEFT_AT_LANDING_KG,
};

/**
 * The most the landing burn can burn: one engine at full thrust, about
 * 300 kg/s, for 30 s, an estimate above sl-10-42's 23 s.
 */
export const LANDING_BURN_PROPELLANT_KG = 30 * 300;

/**
 * The most the booster weighs when its entry burn starts: empty plus the propellant for
 * its two burns home. An estimate: nine engines at full thrust burn about
 * 2.74 t/s (7,605 kN at 283 s), so the 146 s to main engine cutoff use
 * about 400 t of the 395.7 to 410.9 t the two Wikipedia pages give; a
 * throttle-down to two thirds for 40 s around Max Q saves about 37 t. So
 * at most about 50 t is left for the way home. The bound is loose on
 * purpose.
 */
export const BOOSTER_AT_ENTRY_BURN_MAX_KG = BOOSTER_EMPTY_KG.max + 50_000;

/**
 * The second stage's empty mass: 4,000 kg (Falcon 9 Block 5 page) or
 * 3,900 kg (Falcon 9 page); and its propellant: 107,500 kg (Block 5 page,
 * 75,200 kg of liquid oxygen and 32,300 kg of kerosene) or 92,670 kg
 * (Falcon 9 page). Read 2026-11-15.
 */
export const SECOND_STAGE_EMPTY_KG: MassRange = { min: 3_900, max: 4_000 };
export const SECOND_STAGE_PROPELLANT_KG: MassRange = {
  min: 92_670,
  max: 107_500,
};

/**
 * The fairing, "approximately 1900 kg" (Wikipedia's Falcon 9 page, citing a
 * source not read for this project). It leaves early in the second stage's
 * first burn; the bounds count it until then.
 */
export const FAIRING_KG = 1_900;

/**
 * A Starlink batch of 29 satellites, sl-10-42's (its mission detail:
 * "launched 29 Starlink satellites"): a V2 Mini of "up to 800 kg"
 * (Wikipedia's Starlink page, as a page-fetch helper summarized it on
 * 2026-11-15, not confirmed verbatim), so at most 23.2 t. The least, 500 kg
 * each, is an estimate: no source read gives a lower mass, and a batch
 * lighter than 14.5 t would leave a Falcon 9 able to carry more satellites
 * than it does.
 */
export const PAYLOAD_KG: MassRange = { min: 29 * 500, max: 29 * 800 };

/**
 * What the second stage may still carry after its first burn: the second
 * burn's propellant and a reserve to bring itself down after its
 * deployment. An estimate, from 0 to 3 t: a second burn of a second or two
 * at full thrust burns under 0.6 t (981 kN at the 348 s specific impulse
 * Wikipedia's Falcon 9 page gives), and lowering a 27 t stage's perigee by
 * 100 m/s about 0.8 t.
 */
export const SECOND_STAGE_LEFT_AFTER_FIRST_BURN_KG: MassRange = {
  min: 0,
  max: 3_000,
};

/** The whole rocket at liftoff. */
export const LIFTOFF_KG: MassRange = {
  min:
    BOOSTER_EMPTY_KG.min +
    395_700 +
    SECOND_STAGE_EMPTY_KG.min +
    SECOND_STAGE_PROPELLANT_KG.min +
    FAIRING_KG +
    PAYLOAD_KG.min,
  max:
    BOOSTER_EMPTY_KG.max +
    410_900 +
    SECOND_STAGE_EMPTY_KG.max +
    SECOND_STAGE_PROPELLANT_KG.max +
    FAIRING_KG +
    PAYLOAD_KG.max,
};

/** The second stage when its first burn starts, fairing and payload aboard. */
export const SECOND_STAGE_AT_IGNITION_KG: MassRange = {
  min:
    SECOND_STAGE_EMPTY_KG.min +
    SECOND_STAGE_PROPELLANT_KG.min +
    FAIRING_KG +
    PAYLOAD_KG.min,
  max:
    SECOND_STAGE_EMPTY_KG.max +
    SECOND_STAGE_PROPELLANT_KG.max +
    FAIRING_KG +
    PAYLOAD_KG.max,
};

/** The second stage after its first burn, with its payload. */
export const SECOND_STAGE_AFTER_FIRST_BURN_KG: MassRange = {
  min:
    SECOND_STAGE_EMPTY_KG.min +
    PAYLOAD_KG.min +
    SECOND_STAGE_LEFT_AFTER_FIRST_BURN_KG.min,
  max:
    SECOND_STAGE_EMPTY_KG.max +
    PAYLOAD_KG.max +
    SECOND_STAGE_LEFT_AFTER_FIRST_BURN_KG.max,
};

/** A range of thrust acceleration. */
export interface ThrustRange {
  readonly minMPerS2: number;
  readonly maxMPerS2: number;
}

/**
 * The thrust acceleration engines can give a vehicle whose mass is in a
 * range: from the least, throttled down on the heaviest, to the most, at
 * full thrust on the lightest.
 */
export function thrustRange(
  leastN: number,
  mostN: number,
  mass: MassRange,
): ThrustRange {
  return { minMPerS2: leastN / mass.max, maxMPerS2: mostN / mass.min };
}

/**
 * Bounds on the booster, each from the figures above. They catch a profile
 * edit that would ask the booster for what its engines cannot give; a
 * flight that is merely unusual but flyable passes.
 */
export const BOOSTER_BOUNDS = {
  /**
   * The thrust at liftoff: the guide's 7,605 kN on the whole rocket,
   * heaviest to lightest (about 1.35 to 1.46 g).
   */
  liftoff: thrustRange(LIFTOFF_THRUST_N, LIFTOFF_THRUST_N, LIFTOFF_KG),
  /**
   * The ascent to main engine cutoff, from nine engines throttled down on
   * the heaviest rocket at liftoff (0.77 g) to the guide's 6 g for the
   * payload, which the engines throttle to keep within; nine engines at full
   * thrust in vacuum on the lightest rocket at cutoff could give more.
   */
  ascent: {
    minMPerS2:
      (9 * MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N) / LIFTOFF_KG.max,
    maxMPerS2: PAYLOAD_AXIAL_LIMIT_MPER_S2,
  },
  /**
   * The entry burn, on three engines: "only 3 engines for
   * boostback/reentry/landing burns" (Wikipedia's Falcon 9 Block 5 page,
   * its specifications table), as three of nine were relit for the first
   * entry burn tested, in 2013 (Wikipedia's Falcon 9 first-stage landing
   * tests page). From three throttled down on the heaviest booster
   * (1.95 g) to 6 g, an estimate: three at full thrust in vacuum on the
   * lightest could give more, and no figure for what the booster's
   * structure is built for is published; 6 g is above the 4.9 g the
   * engines give the whole rocket at main engine cutoff (8,227 kN on about
   * 172 t at the least).
   */
  entryBurn: {
    minMPerS2:
      (3 * MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N) /
      BOOSTER_AT_ENTRY_BURN_MAX_KG,
    maxMPerS2: 6 * G_MPER_S2,
  },
  /**
   * The landing burn throughout: from one engine throttled down on the
   * heaviest booster at ignition (1.24 g) to the entry burn's 6 g, since up
   * to three engines may light (the Block 5 page, as above).
   */
  landingBurn: {
    minMPerS2:
      (MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N) /
      (BOOSTER_LANDED_KG.max + LANDING_BURN_PROPELLANT_KG),
    maxMPerS2: 6 * G_MPER_S2,
  },
  /**
   * The landing burn's last thrust, at touchdown, on one engine: a Falcon
   * 9 booster cannot hover, since one engine at its least throttle pushes
   * the heaviest landed booster at 1.60 g, more than its weight. So the
   * burn ends at rest exactly at the deck, still braking, between 1.60 g
   * and one engine at full thrust on the lightest, 3.88 g.
   */
  landingBurnEnd: thrustRange(
    MERLIN_LEAST_THROTTLE * MERLIN_SEA_LEVEL_N,
    MERLIN_SEA_LEVEL_N,
    BOOSTER_LANDED_KG,
  ),
  /**
   * How far the landing burn's thrust may lean from vertical: 20°, as
   * Super Heavy's. The booster steers its landing by gimbaling its engines
   * and leaning, by a modest angle; no figure for a Merlin's gimbal is
   * published to a source read here, so this is an estimate.
   */
  largestLandingTiltRad: (20 * Math.PI) / 180,
  /** How far the final descent may sink below the deck: a meter. */
  dipBelowEndM: 1,
} as const;

/**
 * How the landing's final approach, below 100 m above the deck, must look:
 * the legs come down on the deck, nearly upright and hardly moving sideways.
 * The deck is "Beam 170 ft (52 m)" wide (Wikipedia's Autonomous spaceport
 * drone ship page) and the legs span "60 ft (18 m)" (the same page, for
 * Falcon 9 v1.1), so the booster's center must stay within 17 m of the
 * deck's middle line for its legs to land on the deck. The sideways speed
 * and tilt are a catch's (Flight 15's tests), since legs take little of
 * either; an estimate.
 */
export const LANDING_APPROACH = {
  largestOffsetM: (52 - 18) / 2,
  largestSidewaysSpeedMPerS: 2,
  largestTiltRad: (5 * Math.PI) / 180,
} as const;

/**
 * Bounds on the second stage, each from the figures above.
 */
export const SECOND_STAGE_BOUNDS = {
  /**
   * The thrust when its first burn starts, on the fully loaded stage: the
   * Merlin Vacuum from its least throttle on the heaviest stage (0.47 g) to
   * full thrust on the lightest (0.89 g).
   */
  firstBurnStart: thrustRange(
    MVAC_LEAST_THROTTLE * MVAC_THRUST_N,
    MVAC_THRUST_N,
    SECOND_STAGE_AT_IGNITION_KG,
  ),
  /**
   * Its thrust after the first burn, which the end of the first burn and
   * the second burn both have, near empty: from the Merlin Vacuum at its
   * least throttle on the heaviest stage (2.11 g), which it cannot go
   * below, to full thrust on the lightest (5.44 g), under the guide's 6 g
   * for the payload.
   */
  afterFirstBurn: thrustRange(
    MVAC_LEAST_THROTTLE * MVAC_THRUST_N,
    MVAC_THRUST_N,
    SECOND_STAGE_AFTER_FIRST_BURN_KG,
  ),
  /**
   * How far the second burn may turn the orbit's plane, as a share of its
   * change of velocity: the first burn ends on the target's inclination,
   * so the second only raises the orbit, as the ship's insertion burn.
   */
  secondBurnAcrossPlaneShare: 0.05,
} as const;
