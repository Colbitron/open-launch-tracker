import { WGS84_FLATTENING, WGS84_SEMI_MINOR_AXIS_M } from "./wgs84";
import { atan, atan2, cos, hypot, sin, tan } from "../math/math";

const F = WGS84_FLATTENING;
const B = WGS84_SEMI_MINOR_AXIS_M;
/** The second eccentricity squared, (a² − b²) / b². */
const E2_PRIME = (F * (2 - F)) / ((1 - F) * (1 - F));

/** A latitude and longitude on the WGS 84 ellipsoid, in radians. */
export interface SurfacePoint {
  readonly latitudeRad: number;
  readonly longitudeRad: number;
}

/**
 * The point a distance from another along the geodesic that leaves it at
 * an azimuth, clockwise from north: the direct geodesic problem on the WGS
 * 84 ellipsoid, solved by Vincenty's method (Survey Review 23, 176, 1975),
 * which holds to well under a millimeter on the Earth. The longitude
 * returned is in (−π, π]. `distanceM` must be from 0 to about half the way
 * round the Earth; beyond that the geodesic is no longer the shortest path.
 */
export function geodesicDestination(
  from: SurfacePoint,
  azimuthRad: number,
  distanceM: number,
): SurfacePoint {
  const sinAzimuth = sin(azimuthRad);
  const cosAzimuth = cos(azimuthRad);
  // The reduced latitude, written with atan2 so that a pole is no problem.
  const u1 = atan2((1 - F) * sin(from.latitudeRad), cos(from.latitudeRad));
  const sinU1 = sin(u1);
  const cosU1 = cos(u1);
  // The arc from the equator crossing to the start, on the auxiliary sphere.
  const sigma1 = atan2(sinU1, cosU1 * cosAzimuth);
  const sinAlpha = cosU1 * sinAzimuth;
  const cos2Alpha = 1 - sinAlpha * sinAlpha;
  const u2 = cos2Alpha * E2_PRIME;
  const a = 1 + (u2 / 16384) * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const b = (u2 / 1024) * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));

  const arc = distanceM / (B * a);
  /** The arc on the auxiliary sphere's correction, for a trial arc. */
  const deltaSigma = (sigma: number): number => {
    const cos2SigmaM = cos(2 * sigma1 + sigma);
    const sinSigma = sin(sigma);
    return (
      b *
      sinSigma *
      (cos2SigmaM +
        (b / 4) *
          (cos(sigma) * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
            (b / 6) *
              cos2SigmaM *
              (-3 + 4 * sinSigma * sinSigma) *
              (-3 + 4 * cos2SigmaM * cos2SigmaM)))
    );
  };
  let sigma = arc;
  // Converges in a few rounds for any distance on the Earth; the bound only
  // keeps a fault from looping.
  for (let round = 0; round < 100; round += 1) {
    const next = arc + deltaSigma(sigma);
    const done = Math.abs(next - sigma) < 1e-12;
    sigma = next;
    if (done) break;
  }
  const cos2SigmaM = cos(2 * sigma1 + sigma);
  const sinSigma = sin(sigma);
  const cosSigma = cos(sigma);

  const x = sinU1 * sinSigma - cosU1 * cosSigma * cosAzimuth;
  const latitudeRad = atan2(
    sinU1 * cosSigma + cosU1 * sinSigma * cosAzimuth,
    (1 - F) * Math.sqrt(sinAlpha * sinAlpha + x * x),
  );
  const lambda = atan2(
    sinSigma * sinAzimuth,
    cosU1 * cosSigma - sinU1 * sinSigma * cosAzimuth,
  );
  const c = (F / 16) * cos2Alpha * (4 + F * (4 - 3 * cos2Alpha));
  const l =
    lambda -
    (1 - c) *
      F *
      sinAlpha *
      (sigma +
        c *
          sinSigma *
          (cos2SigmaM + c * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
  return {
    latitudeRad,
    longitudeRad: wrappedLongitudeRad(from.longitudeRad + l),
  };
}

/** The geodesic between two points: its length and its azimuth at the start. */
export interface Geodesic {
  readonly distanceM: number;
  /** Clockwise from north, in (−π, π]. */
  readonly initialAzimuthRad: number;
}

/**
 * The geodesic from one point to another on the WGS 84 ellipsoid: the
 * inverse geodesic problem, solved by Vincenty's method (Survey Review 23,
 * 176, 1975), which holds to well under a millimeter on the Earth. Throws a
 * `RangeError` for points nearly opposite each other, where the method
 * does not converge; no droneship lies anywhere near that far from its pad.
 */
export function geodesicInverse(
  from: SurfacePoint,
  to: SurfacePoint,
): Geodesic {
  const u1 = atan((1 - F) * tan(from.latitudeRad));
  const u2 = atan((1 - F) * tan(to.latitudeRad));
  const sinU1 = sin(u1);
  const cosU1 = cos(u1);
  const sinU2 = sin(u2);
  const cosU2 = cos(u2);
  const l = wrappedLongitudeRad(to.longitudeRad - from.longitudeRad);
  let lambda = l;
  for (let round = 0; round < 200; round += 1) {
    const sinLambda = sin(lambda);
    const cosLambda = cos(lambda);
    const sinSigma = hypot(
      cosU2 * sinLambda,
      cosU1 * sinU2 - sinU1 * cosU2 * cosLambda,
    );
    if (sinSigma === 0) return { distanceM: 0, initialAzimuthRad: 0 };
    const cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    const sigma = atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    const cos2Alpha = 1 - sinAlpha * sinAlpha;
    // On the equator cos²α is 0, and so is the term it divides.
    const cos2SigmaM =
      cos2Alpha === 0 ? 0 : cosSigma - (2 * sinU1 * sinU2) / cos2Alpha;
    const c = (F / 16) * cos2Alpha * (4 + F * (4 - 3 * cos2Alpha));
    const next =
      l +
      (1 - c) *
        F *
        sinAlpha *
        (sigma +
          c *
            sinSigma *
            (cos2SigmaM + c * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    const done = Math.abs(next - lambda) < 1e-12;
    lambda = next;
    if (!done) continue;
    const uSquared = cos2Alpha * E2_PRIME;
    const a =
      1 +
      (uSquared / 16384) *
        (4096 + uSquared * (-768 + uSquared * (320 - 175 * uSquared)));
    const b =
      (uSquared / 1024) *
      (256 + uSquared * (-128 + uSquared * (74 - 47 * uSquared)));
    const deltaSigma =
      b *
      sinSigma *
      (cos2SigmaM +
        (b / 4) *
          (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
            (b / 6) *
              cos2SigmaM *
              (-3 + 4 * sinSigma * sinSigma) *
              (-3 + 4 * cos2SigmaM * cos2SigmaM)));
    return {
      distanceM: B * a * (sigma - deltaSigma),
      initialAzimuthRad: atan2(
        cosU2 * sin(lambda),
        cosU1 * sinU2 - sinU1 * cosU2 * cos(lambda),
      ),
    };
  }
  throw new RangeError(
    "the inverse geodesic did not converge: the points are nearly opposite each other",
  );
}

/** A longitude brought into (−π, π]. */
function wrappedLongitudeRad(longitudeRad: number): number {
  const turn = 2 * Math.PI;
  return longitudeRad - turn * Math.ceil((longitudeRad - Math.PI) / turn);
}
