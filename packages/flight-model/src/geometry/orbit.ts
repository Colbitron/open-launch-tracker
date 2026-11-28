import type { CartesianState } from "./vector";
import { cross, dot, length, scale, subtract } from "./vector";
import { WGS84_GM_M3_PER_S2, WGS84_J2, WGS84_SEMI_MAJOR_AXIS_M } from "./wgs84";
import { acos, atan2, hypot } from "../math/math";

/**
 * The size, shape and tilt of a closed orbit around Earth. Perigee and
 * apogee altitudes are the closest and farthest distances from Earth's
 * center less the WGS 84 equatorial radius, the convention behind published
 * figures such as "265 by 279 km". Inclination is measured from Earth's
 * equator, in [0, π].
 */
export interface Orbit {
  readonly perigeeAltitudeM: number;
  readonly apogeeAltitudeM: number;
  readonly inclinationRad: number;
}

/**
 * The two-body orbit a vehicle would follow from an inertial state, with no
 * thrust and no drag. Osculating values differ from the mean values in
 * published element sets by up to some tens of kilometers in low orbit,
 * mostly because of Earth's oblateness. Undefined when the state is not on a
 * closed orbit.
 */
export function osculatingOrbit({
  positionM,
  velocityMPerS,
}: CartesianState): Orbit | undefined {
  const mu = WGS84_GM_M3_PER_S2;
  const radiusM = length(positionM);
  const speedMPerS = length(velocityMPerS);
  const specificEnergy = (speedMPerS * speedMPerS) / 2 - mu / radiusM;
  const angularMomentum = cross(positionM, velocityMPerS);
  const angularMomentumSize = length(angularMomentum);
  if (specificEnergy >= 0 || angularMomentumSize === 0) return undefined;

  const semiMajorAxisM = -mu / (2 * specificEnergy);
  const eccentricityVector = scale(
    subtract(
      scale(positionM, speedMPerS * speedMPerS - mu / radiusM),
      scale(velocityMPerS, dot(positionM, velocityMPerS)),
    ),
    1 / mu,
  );
  const eccentricity = length(eccentricityVector);

  return {
    perigeeAltitudeM:
      semiMajorAxisM * (1 - eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
    apogeeAltitudeM:
      semiMajorAxisM * (1 + eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
    inclinationRad: acos(angularMomentum[2] / angularMomentumSize),
  };
}

/**
 * The longitude of the ascending node of the two-body orbit through an
 * inertial state: the angle in the equatorial plane, eastward from the
 * inertial frame's x axis, to where the orbit crosses the equator going
 * north, in (−π, π]. This library's inertial frame has its x axis at
 * longitude 0 at T-zero, so the value is tied to T-zero, not to the equinox
 * that published element sets use. Undefined for an equatorial orbit, which
 * has no node.
 */
export function ascendingNodeLongitudeRad({
  positionM,
  velocityMPerS,
}: CartesianState): number | undefined {
  const angularMomentum = cross(positionM, velocityMPerS);
  // The node line is z × h; it vanishes when h lies along z.
  const nodeSize = hypot(angularMomentum[0], angularMomentum[1]);
  if (!(nodeSize > 1e-12 * length(angularMomentum))) return undefined;
  const longitudeRad = atan2(angularMomentum[0], -angularMomentum[1]);
  return longitudeRad === -Math.PI ? Math.PI : longitudeRad;
}

/**
 * The orbit a stage leaves Earth on, toward a destination far beyond any
 * closed orbit's apogee that matters, such as the Sun-Earth L2 point: its
 * characteristic energy, C3, counted with Earth's oblateness, and its
 * perigee and inclination. Its apogee is no target: a million kilometers
 * out the Sun's pull rules, and the two-body apogee of so eccentric an
 * orbit moves by thousands of kilometers for a hundredth of a meter per
 * second at perigee. C3 is twice the specific energy, v² − 2μ/r plus the
 * J2 term (`characteristicEnergyWithOblatenessM2PerS2`): negative for an
 * orbit still bound to Earth, positive for an escape. The perigee altitude
 * is measured from the WGS 84 equatorial radius, as `Orbit`'s is, and the
 * inclination from Earth's equator.
 */
export interface DepartureOrbit {
  readonly c3WithOblatenessM2PerS2: number;
  readonly perigeeAltitudeM: number;
  readonly inclinationRad: number;
  /**
   * Where its plane crosses the equator going north, as the longitude of
   * its ascending node in this library's inertial frame, whose x axis is
   * at longitude 0 at T-zero (`ascendingNodeLongitudeRad`), so tied to
   * T-zero, and how far the end may be from it, as a target orbit's
   * (`TargetOrbit.ascendingNode`): where the record gives one, the builder
   * solves the parking orbit's inclination so that the departure burn ends
   * on it, and the acceptance bar holds the end to it within the
   * tolerance. Absent where the plane is left to the launch direction.
   */
  readonly ascendingNode?: {
    readonly longitudeRad: number;
    readonly toleranceRad: number;
  };
  /**
   * A state on the orbit at a moment of the mission clock, in this
   * library's inertial frame: where a measured trajectory of the payload
   * begins, as Orion's does at its deployment from SLS's upper stage.
   * Where the record gives one, the builder steers the burn onto the orbit
   * so that the vehicle is at this state then (`solveAimedDepartureBurn`),
   * and the acceptance bar holds the trajectory to it within its
   * tolerances for where phases meet. It fixes the whole orbit, its node
   * too, so a record gives it or an ascending node, not both.
   */
  readonly passesThrough?: {
    readonly missionClockSeconds: number;
    readonly inertial: CartesianState;
  };
}

/**
 * Twice the specific energy of an inertial state in Earth's gravity with
 * its oblateness, the field the builder coasts in: v² − 2μ/r + 2μJ₂R²P₂(sin φ)/r³,
 * with P₂(s) = (3s² − 1)/2 and φ the geocentric latitude. The field is
 * fixed in the inertial frame, so this is constant along a coast, where
 * the two-body C3, v² − 2μ/r, swings by up to about 0.06 km²/s² near a low
 * perigee as the J2 term changes. Far from Earth the two agree.
 */
export function characteristicEnergyWithOblatenessM2PerS2({
  positionM,
  velocityMPerS,
}: CartesianState): number {
  const mu = WGS84_GM_M3_PER_S2;
  const radiusM = length(positionM);
  const sinLatitude = positionM[2] / radiusM;
  const p2 = (3 * sinLatitude * sinLatitude - 1) / 2;
  return (
    dot(velocityMPerS, velocityMPerS) -
    (2 * mu) / radiusM +
    (2 *
      mu *
      WGS84_J2 *
      WGS84_SEMI_MAJOR_AXIS_M *
      WGS84_SEMI_MAJOR_AXIS_M *
      p2) /
      (radiusM * radiusM * radiusM)
  );
}

/**
 * The departure orbit (`DepartureOrbit`) through an inertial state: its C3
 * counted with Earth's oblateness, and its osculating two-body perigee and
 * inclination, which hold for a closed orbit and an escape alike.
 * Undefined for a state with no angular momentum.
 */
export function departureOrbitOf(
  state: CartesianState,
): DepartureOrbit | undefined {
  const mu = WGS84_GM_M3_PER_S2;
  const { positionM, velocityMPerS } = state;
  const radiusM = length(positionM);
  const speedSquared = dot(velocityMPerS, velocityMPerS);
  const angularMomentum = cross(positionM, velocityMPerS);
  const angularMomentumSize = length(angularMomentum);
  if (angularMomentumSize === 0) return undefined;
  const eccentricity = length(
    scale(
      subtract(
        scale(positionM, speedSquared - mu / radiusM),
        scale(velocityMPerS, dot(positionM, velocityMPerS)),
      ),
      1 / mu,
    ),
  );
  const perigeeRadiusM =
    (angularMomentumSize * angularMomentumSize) / mu / (1 + eccentricity);
  return {
    c3WithOblatenessM2PerS2: characteristicEnergyWithOblatenessM2PerS2(state),
    perigeeAltitudeM: perigeeRadiusM - WGS84_SEMI_MAJOR_AXIS_M,
    inclinationRad: acos(angularMomentum[2] / angularMomentumSize),
  };
}
