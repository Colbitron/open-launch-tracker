// A launch's measured orbit, summarized from its payloads' official element
// sets, and the pass its pad was on at the launch's T-zero, as a direction
// word: what rule 1 of "Launch direction and target orbit"
// (docs/spec/flight-model.md) takes from the most recent similar mission
// that has measured orbit data. Pure, and built only from arithmetic every
// runtime does identically ("Same bytes in every runtime" in this
// package's README): every trigonometric function is the package's own.

import type { Orbit } from "../geometry/orbit";
import { earthFixedFromGeodetic } from "../geometry/geodesy";
import { greenwichMeanSiderealAngleRad } from "../geometry/sidereal-angle";
import {
  WGS84_GM_M3_PER_S2,
  WGS84_J2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "../geometry/wgs84";
import { asin, atan2, cos, exp, hypot, log, sin } from "../math/math";
import type { DirectionFlown } from "./droneship-positions";
import type { Site } from "./sites";

const TURN = 2 * Math.PI;
const RIGHT_ANGLE = Math.PI / 2;
const DEGREE = Math.PI / 180;
const SECONDS_PER_DAY = 86_400;
const MS_PER_DAY = SECONDS_PER_DAY * 1000;
const REVOLUTIONS_PER_DAY_PER_RAD_PER_S = SECONDS_PER_DAY / TURN;

/**
 * One official element set, with the fields of CelesTrak's GP answer the
 * summary needs, by the names the Convex package's CelesTrak reader gives
 * them (`ElementSetFields` in packages/convex/src/celestrak/orbit-data.ts),
 * so that its stored sets can be passed as they are.
 */
export interface OrbitElementSet {
  /** `OBJECT_NAME`, such as `STARLINK-37886`. */
  readonly name: string;
  /** `OBJECT_ID`, the international designator, such as `2026-157A`. */
  readonly internationalDesignator: string;
  /** `EPOCH`, as a UTC instant in milliseconds since the Unix epoch. */
  readonly epochMs: number;
  /** `MEAN_MOTION`, in revolutions a day. */
  readonly meanMotionRevPerDay: number;
  /** `ECCENTRICITY`. */
  readonly eccentricity: number;
  /** `INCLINATION`, in degrees. */
  readonly inclinationDegrees: number;
  /** `RA_OF_ASC_NODE`, the right ascension of the ascending node, in degrees. */
  readonly ascendingNodeRightAscensionDegrees: number;
}

/**
 * The fastest mean motion of an orbit above the surface, about 17.04
 * revolutions a day, as the Convex package's `MAX_MEAN_MOTION_REV_PER_DAY`
 * (packages/convex/src/celestrak/apsis-altitudes.ts) gives it, whose
 * comment derives it.
 */
const MAX_MEAN_MOTION_REV_PER_DAY =
  Math.sqrt(
    WGS84_GM_M3_PER_S2 /
      (WGS84_SEMI_MAJOR_AXIS_M *
        WGS84_SEMI_MAJOR_AXIS_M *
        WGS84_SEMI_MAJOR_AXIS_M),
  ) * REVOLUTIONS_PER_DAY_PER_RAD_PER_S;

/**
 * The cube root of a positive number: `exp(log(x) / 3)`, by the package's
 * own functions, refined by two Newton steps, y − (y³ − x) / 3y², which
 * bring it to within an ulp or two of the exact root.
 */
function cubeRoot(x: number): number {
  let y = exp(log(x) / 3);
  for (let step = 0; step < 2; step += 1) {
    y -= (y * y * y - x) / (3 * y * y);
  }
  return y;
}

/**
 * Perigee and apogee altitudes from an element set's mean motion and
 * eccentricity, by the two-body method and convention of the Convex
 * package's `twoBodyApsisAltitudesM`
 * (packages/convex/src/celestrak/apsis-altitudes.ts): the semi-major axis
 * by Kepler's third law, a = (GM / n²)^(1/3), with WGS 84's GM, and the
 * closest and farthest distances a(1 − e) and a(1 + e) less the WGS 84
 * equatorial radius, as published figures such as "265 by 279 km" and the
 * flight model's `osculatingOrbit` give them. Here the cube root is the
 * package's own, so the result can differ from that one, which uses the
 * runtime's `Math.cbrt`, in its last bit. Undefined for a mean motion that
 * is not above 0 or is beyond `MAX_MEAN_MOTION_REV_PER_DAY`, and for an
 * eccentricity outside 0 up to but not including 1.
 */
export function twoBodyApsisAltitudesM({
  meanMotionRevPerDay,
  eccentricity,
}: Pick<OrbitElementSet, "meanMotionRevPerDay" | "eccentricity">):
  | { readonly perigeeAltitudeM: number; readonly apogeeAltitudeM: number }
  | undefined {
  if (
    !(meanMotionRevPerDay > 0) ||
    !(meanMotionRevPerDay <= MAX_MEAN_MOTION_REV_PER_DAY) ||
    !(eccentricity >= 0) ||
    !(eccentricity < 1)
  ) {
    return undefined;
  }
  const meanMotionRadPerS =
    meanMotionRevPerDay / REVOLUTIONS_PER_DAY_PER_RAD_PER_S;
  const semiMajorAxisM = cubeRoot(
    WGS84_GM_M3_PER_S2 / (meanMotionRadPerS * meanMotionRadPerS),
  );
  return {
    perigeeAltitudeM:
      semiMajorAxisM * (1 - eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
    apogeeAltitudeM:
      semiMajorAxisM * (1 + eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
  };
}

/**
 * The first-order rate at which Earth's oblateness turns an orbit's
 * ascending node, in radians a second, westward (negative) for a prograde
 * orbit: dΩ/dt = −(3/2) n J2 (R / p)² cos i, with n the two-body mean
 * motion √(GM / a³), R WGS 84's equatorial radius, J2 its second zonal
 * harmonic and p = a(1 − e²), the rate `sunSynchronousInclinationRad`
 * takes for a circular orbit. About −2.9° a day at 265 km and 70°.
 */
export function nodeRegressionRateRadPerS(orbit: Orbit): number {
  const perigeeRadiusM = WGS84_SEMI_MAJOR_AXIS_M + orbit.perigeeAltitudeM;
  const apogeeRadiusM = WGS84_SEMI_MAJOR_AXIS_M + orbit.apogeeAltitudeM;
  const semiMajorAxisM = (perigeeRadiusM + apogeeRadiusM) / 2;
  const eccentricity =
    (apogeeRadiusM - perigeeRadiusM) / (apogeeRadiusM + perigeeRadiusM);
  const meanMotionRadPerS = Math.sqrt(
    WGS84_GM_M3_PER_S2 / (semiMajorAxisM * semiMajorAxisM * semiMajorAxisM),
  );
  const ratio =
    WGS84_SEMI_MAJOR_AXIS_M /
    (semiMajorAxisM * (1 - eccentricity * eccentricity));
  return (
    -1.5 *
    meanMotionRadPerS *
    WGS84_J2 *
    ratio *
    ratio *
    cos(orbit.inclinationRad)
  );
}

/** An angle wrapped into (−π, π]. */
function wrappedToHalfTurn(angleRad: number): number {
  let angle = angleRad % TURN;
  if (angle <= -Math.PI) angle += TURN;
  if (angle > Math.PI) angle -= TURN;
  return angle;
}

/** An angle wrapped into [0, 2π). */
function wrappedToTurn(angleRad: number): number {
  const angle = angleRad % TURN;
  const wrapped = angle < 0 ? angle + TURN : angle;
  return wrapped < TURN ? wrapped : 0;
}

/** The median of some numbers, the mean of the middle two for an even count. */
function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? Number.NaN;
  return sorted.length % 2 === 1
    ? upper
    : ((sorted[middle - 1] ?? Number.NaN) + upper) / 2;
}

/**
 * One launch's orbit, as its payloads' element sets give it: the median,
 * over the payload sets used, of each set's two-body perigee and apogee
 * altitudes and of its inclination, and of its ascending node, each set's
 * node carried to one epoch, the median of the sets' epochs, by its own
 * regression (`nodeRegressionRateRadPerS`). The altitudes are not a pair
 * from one set: each is the median of its own.
 */
export interface MeasuredOrbit {
  /** The launch's part of the sets' international designators, such as `2026-246`. */
  readonly launchDesignator: string;
  /** The perigee and apogee altitudes and the inclination, `Orbit`'s convention. */
  readonly orbit: Orbit;
  /**
   * The right ascension of the ascending node, from the vernal equinox, in
   * [0, 2π), at `epochMs`.
   */
  readonly ascendingNodeRightAscensionRad: number;
  /** The epoch the node is given at, the median of the sets' epochs. */
  readonly epochMs: number;
  /** How many element sets the summary is over. */
  readonly elementSetCount: number;
}

/**
 * A launch's measured orbit, or why its sets give none: none is a payload's
 * (`no-payload-sets`), or the payload sets are not all of one launch, by
 * the year and launch number of their designators (`not-one-launch`).
 */
export type MeasuredOrbitSummary =
  | { readonly kind: "measured"; readonly measured: MeasuredOrbit }
  | {
      readonly kind: "none";
      readonly reason: "no-payload-sets" | "not-one-launch";
    };

/** An international designator: the launch's year and number, then the piece. */
const DESIGNATOR = /^([0-9]{4}-[0-9]{3})[A-Z]{1,3}$/u;

/** A Starlink satellite's name in the catalog, such as `STARLINK-37886`. */
const STARLINK_NAME = /^STARLINK-[0-9]+$/u;

/** A rocket body's or a piece of debris's name in the catalog, such as `FALCON 9 R/B`. */
const NOT_A_PAYLOAD_NAME = /(?:^|\s)(?:R\/B|DEB)(?:\s|$)/u;

/**
 * Summarizes a launch's element sets into its measured orbit
 * (`MeasuredOrbit`). The payload sets are those named as Starlink
 * satellites for a Starlink launch (`starlink`), and otherwise those not
 * named as a rocket body or debris (`R/B`, `DEB`). A set whose mean motion
 * or eccentricity `twoBodyApsisAltitudesM` does not take, or whose perigee
 * would be below the surface, is not used. The sets are meant to be each
 * object's first, near insertion, as the CelesTrak job asks for them; this
 * function cannot tell, and summarizes whichever it is given.
 */
export function measuredOrbitFromElementSets(
  sets: readonly OrbitElementSet[],
  { starlink }: { readonly starlink: boolean },
): MeasuredOrbitSummary {
  const used = sets.flatMap((set) => {
    const isPayload = starlink
      ? STARLINK_NAME.test(set.name.trim())
      : !NOT_A_PAYLOAD_NAME.test(set.name.trim());
    const altitudes = twoBodyApsisAltitudesM(set);
    return isPayload &&
      altitudes !== undefined &&
      altitudes.perigeeAltitudeM > 0 &&
      Number.isFinite(set.epochMs) &&
      Number.isFinite(set.inclinationDegrees) &&
      Number.isFinite(set.ascendingNodeRightAscensionDegrees)
      ? [{ set, ...altitudes }]
      : [];
  });
  if (used.length === 0) return { kind: "none", reason: "no-payload-sets" };
  const launches = new Set(
    used.map(
      ({ set }) => DESIGNATOR.exec(set.internationalDesignator.trim())?.[1],
    ),
  );
  const [launchDesignator] = launches;
  if (launches.size !== 1 || launchDesignator === undefined) {
    return { kind: "none", reason: "not-one-launch" };
  }
  const epochMs = median(used.map(({ set }) => set.epochMs));
  const nodes = used.map(({ set, perigeeAltitudeM, apogeeAltitudeM }) => {
    const rate = nodeRegressionRateRadPerS({
      perigeeAltitudeM,
      apogeeAltitudeM,
      inclinationRad: set.inclinationDegrees * DEGREE,
    });
    return (
      set.ascendingNodeRightAscensionDegrees * DEGREE +
      (rate * (epochMs - set.epochMs)) / 1000
    );
  });
  // Unwrapped about the first set's node, so that nodes either side of the
  // equinox, such as 359.9° and 0.1°, are taken as 0.2° apart.
  const first = nodes[0] ?? 0;
  const node =
    first + median(nodes.map((value) => wrappedToHalfTurn(value - first)));
  return {
    kind: "measured",
    measured: {
      launchDesignator,
      orbit: {
        perigeeAltitudeM: median(
          used.map(({ perigeeAltitudeM }) => perigeeAltitudeM),
        ),
        apogeeAltitudeM: median(
          used.map(({ apogeeAltitudeM }) => apogeeAltitudeM),
        ),
        inclinationRad: median(
          used.map(({ set }) => set.inclinationDegrees * DEGREE),
        ),
      },
      ascendingNodeRightAscensionRad: wrappedToTurn(node),
      epochMs,
      elementSetCount: used.length,
    },
  };
}

/**
 * How far the measured node at T-zero may lie from the node a direct
 * ascent from the pad would give for the pass found, 10°. The two passes'
 * nodes lie π − 2Δ apart, Δ = asin(tan φ / tan i), which is about 151° for
 * 70° from SLC-4E, 132° for 53° from SLC-40, 109° for 43° from SLC-40 and
 * 170° (190° the other way round) for 97.4° from SLC-4E, so a node within
 * 10° of one lies at least 99° from the other in each. What moves a true node from the pad's: the first
 * sets' age, carried back at the first-order rate, which a raising of the
 * orbit before them would make wrong by a few degrees at most; a dogleg or
 * a yaw in the ascent (the builder's yaw towards sl-10-42's droneship moves
 * its node by 0.006°); T-zero to the minute, 0.25°; UTC for UT1, under
 * 0.004°. A node further off than 10° means something else is wrong, such
 * as the wrong launch, pad or T-zero, or sets from long after an orbit
 * raising, and the pass is not decided. The tolerance is the project's
 * choice.
 */
export const PASS_NODE_TOLERANCE_RAD = 10 * DEGREE;

/**
 * How far, at most, a flight's own payloads' node may lie from its pad's
 * pass at its T-zero for their orbit to be laid into its own course: 3°.
 * The figures are hours or days old, so the node carried back is good to
 * a fraction of a degree (Flight 16's SpaceX figures put it about 1° from
 * the pad's southern pass), while Earth turns 15° an hour under the
 * plane: another launch's sets, from another pad or more than about 12
 * minutes apart, lie further off. The project's choice.
 */
export const OWN_ORBIT_NODE_TOLERANCE_RAD = 3 * DEGREE;

/**
 * The longest time from a launch's T-zero to its measured orbit's epoch
 * that the pass is decided over, 30 days, the window in which the CelesTrak
 * job asks for a launch's sets (from 72 hours to 30 days after T-zero). A
 * payload batch raises its orbit within weeks, which the first-order rate,
 * at the measured altitudes, does not follow; the node tolerance catches
 * what this lets through. The limit is the project's choice.
 */
export const PASS_MAX_EPOCH_AGE_MS = 30 * MS_PER_DAY;

/**
 * The pass a launch's pad was on at its T-zero, as a direction word
 * (`launchDirectionFromOrbit`'s), or why none is decided: the orbit is
 * inclined too little to be reached directly from the pad
 * (`no-direct-ascent`); its epoch is before the T-zero or more than
 * `PASS_MAX_EPOCH_AGE_MS` after it (`epoch-out-of-range`); or its node at
 * T-zero is more than `PASS_NODE_TOLERANCE_RAD` from either pass's
 * (`node-off-the-pad`). `offRad` is how far the node lies from the pass
 * found, or from the nearer one.
 */
export type PassAtLaunch =
  | {
      readonly kind: "known";
      readonly pass: "north" | "south";
      readonly direction: DirectionFlown;
      readonly offRad: number;
    }
  | {
      readonly kind: "unknown";
      readonly reason:
        "no-direct-ascent" | "epoch-out-of-range" | "node-off-the-pad";
      readonly offRad?: number;
    };

/**
 * The pass a launch's pad was on at the launch's own T-zero, from its
 * measured orbit: whether the launch went north, onto the orbit's ascending
 * half, or south, onto its descending half, and so the direction word,
 * `northeast` or `southeast` for a prograde orbit (at most 90°),
 * `northwest` or `southwest` for a retrograde one, as the tables of known
 * orbits and droneship positions use them and `launchDirectionFromOrbit`
 * takes them. A sun-synchronous orbit from SLC-4E, at about 97°, flown
 * south, is `southwest`, the heading of about 190° the table of usual
 * launch directions gives for one.
 *
 * The method is the one for a target orbit's plane, both ways:
 * the measured node, carried back from its epoch to T-zero by its
 * regression (`nodeRegressionRateRadPerS`), less the Greenwich sidereal
 * angle at T-zero (`greenwichMeanSiderealAngleRad`), is a longitude on
 * Earth at T-zero; a direct ascent from the pad, at geocentric latitude φ
 * and longitude λ, into the measured inclination i puts it at λ − Δ heading
 * north and λ − π + Δ heading south, with Δ = asin(tan φ / tan i). The
 * pass is the one whose node is within `PASS_NODE_TOLERANCE_RAD`.
 *
 * The T-zero must be the launch's whose orbit was measured, not an
 * Upcoming mission's: each launch of a Starlink group goes to a plane of
 * its own, set by its T-zero, so an earlier launch's plane carried to a
 * later T-zero says nothing about the later launch's pass. Rule 1 takes the
 * earlier launch's direction word for the Upcoming mission instead.
 */
export function passAtLaunch(
  measured: MeasuredOrbit,
  launch: { readonly pad: Site; readonly tZeroMs: number },
): PassAtLaunch {
  const { orbit, ascendingNodeRightAscensionRad, epochMs } = measured;
  const ageMs = epochMs - launch.tZeroMs;
  if (!(ageMs >= 0) || !(ageMs <= PASS_MAX_EPOCH_AGE_MS)) {
    return { kind: "unknown", reason: "epoch-out-of-range" };
  }
  const [x, y, z] = earthFixedFromGeodetic(launch.pad.position);
  const geocentricLatitudeRad = atan2(z, hypot(x, y));
  const inclinationRad = orbit.inclinationRad;
  // tan φ / tan i, written so that a polar orbit gives 0.
  const sine =
    (sin(geocentricLatitudeRad) * cos(inclinationRad)) /
    (cos(geocentricLatitudeRad) * sin(inclinationRad));
  if (!(Math.abs(sine) <= 1)) {
    return { kind: "unknown", reason: "no-direct-ascent" };
  }
  const deltaRad = asin(sine);
  const padLongitudeRad = launch.pad.position.longitudeRad;
  const nodeAtTZeroRad =
    ascendingNodeRightAscensionRad -
    (nodeRegressionRateRadPerS(orbit) * ageMs) / 1000 -
    greenwichMeanSiderealAngleRad(launch.tZeroMs);
  const northOffRad = Math.abs(
    wrappedToHalfTurn(nodeAtTZeroRad - (padLongitudeRad - deltaRad)),
  );
  const southOffRad = Math.abs(
    wrappedToHalfTurn(nodeAtTZeroRad - (padLongitudeRad - Math.PI + deltaRad)),
  );
  const pass = northOffRad <= southOffRad ? "north" : "south";
  const offRad = Math.min(northOffRad, southOffRad);
  if (!(offRad <= PASS_NODE_TOLERANCE_RAD)) {
    return { kind: "unknown", reason: "node-off-the-pad", offRad };
  }
  const east = inclinationRad <= RIGHT_ANGLE;
  return {
    kind: "known",
    pass,
    direction:
      pass === "north"
        ? east
          ? "northeast"
          : "northwest"
        : east
          ? "southeast"
          : "southwest",
    offRad,
  };
}
