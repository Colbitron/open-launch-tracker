// The home page's view of Earth: one camera, fixed for good, that the
// prepared pictures of Earth were made from (make-earth-pictures.ts)
// and that the live globe takes when it replaces them
// (src/lib/3d-view/home-globe.ts), so that the one becomes the other with
// no jump. Where the Sun is overhead picks the picture for a moment, and a
// place on Earth, such as a launch site, is found in the picture from its
// latitude and longitude.
//
// Nothing here needs CesiumJS, and nothing here may change without the
// pictures being made again: see the pictures' note,
// static/imagery/earth-pictures-2/README.md.

/** WGS 84's equatorial and polar radii, in meters. */
const EQUATORIAL_RADIUS_M = 6_378_137;
const POLAR_RADIUS_M = 6_356_752.314_245;

/**
 * How far the camera is from Earth's center, in Earth's equatorial radii:
 * what the site's whole-Earth view comes to in a desktop window.
 */
export const CAMERA_DISTANCE_RADII = 3.8;

/**
 * Where the camera looks from, in degrees: over the Americas, with the
 * launch sites of Florida, Texas and California in view.
 */
export const LOOK_FROM = { latitudeDeg: 22, longitudeDeg: -80 } as const;

/**
 * The side of a picture, or of the live globe's canvas, over the diameter
 * of Earth's disc in it: room for the atmosphere's glow around the disc.
 */
export const BOX_OVER_DISC = 1.25;

/** The angle Earth's radius fills, seen from the camera, in radians. */
const EARTH_ANGLE = Math.asin(1 / CAMERA_DISTANCE_RADII);

/**
 * The camera's field of view, in radians, across a square canvas whose
 * side is BOX_OVER_DISC times the disc's diameter.
 */
export const FIELD_OF_VIEW =
  2 * Math.atan(BOX_OVER_DISC * Math.tan(EARTH_ANGLE));

type Vector = readonly [number, number, number];

const DEGREE = Math.PI / 180;

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vector): Vector => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};

/** The camera, Earth-fixed: where it is, in meters, and which ways it faces. */
export interface CameraPose {
  readonly positionM: Vector;
  readonly direction: Vector;
  readonly up: Vector;
  readonly right: Vector;
}

/**
 * The camera: at CAMERA_DISTANCE_RADII from Earth's center, over
 * LOOK_FROM, looking at the center, with north up.
 */
export function cameraPose(): CameraPose {
  const latitude = LOOK_FROM.latitudeDeg * DEGREE;
  const longitude = LOOK_FROM.longitudeDeg * DEGREE;
  const outward: Vector = [
    Math.cos(latitude) * Math.cos(longitude),
    Math.cos(latitude) * Math.sin(longitude),
    Math.sin(latitude),
  ];
  const distanceM = CAMERA_DISTANCE_RADII * EQUATORIAL_RADIUS_M;
  const direction: Vector = [-outward[0], -outward[1], -outward[2]];
  const along = dot([0, 0, 1], direction);
  const up = unit([
    -along * direction[0],
    -along * direction[1],
    1 - along * direction[2],
  ]);
  return {
    positionM: [
      outward[0] * distanceM,
      outward[1] * distanceM,
      outward[2] * distanceM,
    ],
    direction,
    up,
    right: cross(direction, up),
  };
}

/**
 * Where a place on Earth's surface is in a picture, or on the live
 * globe's canvas before it is turned: across from the picture's left edge
 * and down from its top, each as a share of the side, from 0 to 1. A
 * picture of Earth is not mirrored right to left, so these are the
 * picture's own sides. Undefined for a place on the far side of Earth.
 */
export function placeInPicture(
  latitudeDeg: number,
  longitudeDeg: number,
): { readonly across: number; readonly down: number } | undefined {
  const latitude = latitudeDeg * DEGREE;
  const longitude = longitudeDeg * DEGREE;
  // On the WGS 84 ellipsoid, at no height.
  const flattening = 1 - POLAR_RADIUS_M / EQUATORIAL_RADIUS_M;
  const eccentricitySquared = flattening * (2 - flattening);
  const primeVertical =
    EQUATORIAL_RADIUS_M /
    Math.sqrt(1 - eccentricitySquared * Math.sin(latitude) ** 2);
  const place: Vector = [
    primeVertical * Math.cos(latitude) * Math.cos(longitude),
    primeVertical * Math.cos(latitude) * Math.sin(longitude),
    primeVertical * (1 - eccentricitySquared) * Math.sin(latitude),
  ];
  const upThere: Vector = [
    Math.cos(latitude) * Math.cos(longitude),
    Math.cos(latitude) * Math.sin(longitude),
    Math.sin(latitude),
  ];
  const camera = cameraPose();
  const fromCamera: Vector = [
    place[0] - camera.positionM[0],
    place[1] - camera.positionM[1],
    place[2] - camera.positionM[2],
  ];
  // Seen only where the camera looks at the ground from above.
  if (dot(fromCamera, upThere) >= 0) return undefined;
  const ahead = dot(fromCamera, camera.direction);
  const halfSide = Math.tan(FIELD_OF_VIEW / 2);
  return {
    across: 0.5 + dot(fromCamera, camera.right) / ahead / halfSide / 2,
    down: 0.5 - dot(fromCamera, camera.up) / ahead / halfSide / 2,
  };
}

/**
 * Where the Sun is overhead at a moment, in degrees: the Astronomical
 * Almanac's low-precision formulas, good to about a hundredth of a degree,
 * far finer than the pictures' steps.
 */
export function sunOverhead(instantMs: number): {
  readonly latitudeDeg: number;
  readonly longitudeDeg: number;
} {
  const days = instantMs / 86_400_000 - 10_957.5;
  const meanLongitude = 280.46 + 0.985_647_4 * days;
  const meanAnomaly = (357.528 + 0.985_600_3 * days) * DEGREE;
  const eclipticLongitude =
    (meanLongitude +
      1.915 * Math.sin(meanAnomaly) +
      0.02 * Math.sin(2 * meanAnomaly)) *
    DEGREE;
  const obliquity = (23.439 - 0.000_000_4 * days) * DEGREE;
  const rightAscension = Math.atan2(
    Math.cos(obliquity) * Math.sin(eclipticLongitude),
    Math.cos(eclipticLongitude),
  );
  const declination = Math.asin(
    Math.sin(obliquity) * Math.sin(eclipticLongitude),
  );
  const siderealDeg = 280.460_618_37 + 360.985_647_366_29 * days;
  return {
    latitudeDeg: declination / DEGREE,
    longitudeDeg: towardZero(rightAscension / DEGREE - siderealDeg),
  };
}

/** An angle in degrees, brought into -180 (excluded) to 180. */
function towardZero(degrees: number): number {
  const turned = ((((degrees + 180) % 360) + 360) % 360) - 180;
  return turned === -180 ? 180 : turned;
}

/**
 * The latitudes of the Sun the pictures are made for, in degrees: every
 * second degree from 23 south to 23 north, 24 in all, so that the Sun is
 * never more than a degree from one of them (it never goes beyond 23.44).
 */
export const PICTURE_SUN_LATITUDES: readonly number[] = Array.from(
  { length: 24 },
  (_, index) => -23 + 2 * index,
);

/**
 * The longitudes of the Sun the pictures are made for, in degrees: every
 * 15 degrees, an hour of Earth's turning, from 165 west to 180, 24 in all.
 */
export const PICTURE_SUN_LONGITUDES: readonly number[] = Array.from(
  { length: 24 },
  (_, index) => -165 + 15 * index,
);

/** The picture for the Sun overhead at a latitude and longitude of the set. */
export function pictureName(
  sunLatitudeDeg: number,
  sunLongitudeDeg: number,
): string {
  const latitude = `${sunLatitudeDeg < 0 ? "s" : "n"}${String(Math.abs(sunLatitudeDeg)).padStart(2, "0")}`;
  const longitude = `${sunLongitudeDeg < 0 ? "w" : "e"}${String(Math.abs(sunLongitudeDeg)).padStart(3, "0")}`;
  return `sun-${latitude}-${longitude}.avif`;
}

/** The picture of the set nearest to how Earth is lit at a moment. */
export function pictureFor(instantMs: number): {
  readonly sunLatitudeDeg: number;
  readonly sunLongitudeDeg: number;
  readonly name: string;
} {
  const sun = sunOverhead(instantMs);
  const nearest = (
    steps: readonly number[],
    value: number,
    gap: (a: number, b: number) => number,
  ) =>
    steps.reduce((best, step) =>
      gap(step, value) < gap(best, value) ? step : best,
    );
  const sunLatitudeDeg = nearest(
    PICTURE_SUN_LATITUDES,
    sun.latitudeDeg,
    (a, b) => Math.abs(a - b),
  );
  const sunLongitudeDeg = nearest(
    PICTURE_SUN_LONGITUDES,
    sun.longitudeDeg,
    (a, b) => Math.abs(towardZero(a - b)),
  );
  return {
    sunLatitudeDeg,
    sunLongitudeDeg,
    name: pictureName(sunLatitudeDeg, sunLongitudeDeg),
  };
}
