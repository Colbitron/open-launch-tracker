// Where the 3D view's camera is and which way it looks, for each view
// center, decided without the 3D engine (docs/adr/0005-cesiumjs-for-the-3d-view.md).
// view-center-camera.ts hands the result to CesiumJS, which only takes it.
//
// Everything is in the flight-model library's Earth-fixed frame, in meters,
// and every frame of reference is built from the library's own geodesy.
//
// What the camera holds fixed. With a vehicle as the center, the camera
// keeps its place in the vehicle's local horizon frame: east, north and up
// at the vehicle's position, where up is the normal of the WGS 84
// ellipsoid. That is the spec's Earth-fixed view. The viewer's dragging and
// zooming set a bearing, an elevation and a distance in that frame (a
// ViewOffset), and the camera keeps them as the vehicle moves. The frame
// depends on where the vehicle is and on nothing else: not on its velocity,
// which reverses in a boostback and passes through nothing at an apogee,
// and not on the phase's own frame, so nothing changes where an Earth-fixed
// phase meets an inertial one. On screen, up is the local vertical: the
// horizon is level and below the vehicle in an ascent, a landing and an
// orbit alike.
import {
  earthFixedVelocityFromEastNorthUp,
  eastNorthUpFromEarthFixedVelocity,
  geodeticFromEarthFixed,
  WGS84_SEMI_MAJOR_AXIS_M,
  WGS84_SEMI_MINOR_AXIS_M,
} from "@open-launch-tracker/flight-model";
import type {
  TrajectorySample,
  Vector3,
} from "@open-launch-tracker/flight-model";
import { vehiclePositionAt } from "#lib/mission/vehicle-position.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";

// Vectors. The library keeps its own to itself.

const ZERO: Vector3 = [0, 0, 0];
const X_AXIS: Vector3 = [1, 0, 0];
const Y_AXIS: Vector3 = [0, 1, 0];
const Z_AXIS: Vector3 = [0, 0, 1];

function add(a: Vector3, b: Vector3): Vector3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function subtract(a: Vector3, b: Vector3): Vector3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale(v: Vector3, factor: number): Vector3 {
  return [v[0] * factor, v[1] * factor, v[2] * factor];
}

function dot(a: Vector3, b: Vector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vector3, b: Vector3): Vector3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function length(v: Vector3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

/** The unit vector along a vector, or the fallback for one with no length. */
function unit(v: Vector3, fallback: Vector3 = X_AXIS): Vector3 {
  const size = length(v);
  return size > 1e-12 ? scale(v, 1 / size) : fallback;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/** A unit vector at right angles to a unit vector. */
function anyPerpendicular(v: Vector3): Vector3 {
  const other = Math.abs(v[2]) < 0.9 ? Z_AXIS : X_AXIS;
  return unit(cross(v, other));
}

/** A vector turned about a unit axis by an angle, by the right-hand rule. */
function turnedAbout(v: Vector3, axis: Vector3, angleRad: number): Vector3 {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return add(
    add(scale(v, cos), scale(cross(axis, v), sin)),
    scale(axis, dot(axis, v) * (1 - cos)),
  );
}

/**
 * The unit vector a share of the way along the shorter great arc from one
 * unit vector to another. For two that point opposite ways any arc is the
 * shorter one, and one is chosen.
 */
function alongArc(from: Vector3, to: Vector3, share: number): Vector3 {
  const cos = clamp(dot(from, to), -1, 1);
  const angle = Math.acos(cos);
  if (angle < 1e-9) return from;
  const axis =
    Math.PI - angle < 1e-6 ? anyPerpendicular(from) : unit(cross(from, to));
  return turnedAbout(from, axis, angle * share);
}

// Frames of reference.

/**
 * The frame a view center gives the camera: where its origin is, and which
 * way its three axes point, in the Earth-fixed frame. The camera's target
 * is the origin, and its up is the frame's third axis. A further kind of
 * center, such as the Moon in its frame that does not rotate, is another
 * such frame.
 */
export interface CenterFrame {
  readonly originM: Vector3;
  readonly axes: readonly [x: Vector3, y: Vector3, z: Vector3];
}

/** Earth as the center: the Earth-fixed frame itself, with north up. */
export const EARTH_FRAME: CenterFrame = {
  originM: ZERO,
  axes: [X_AXIS, Y_AXIS, Z_AXIS],
};

/**
 * The local horizon frame at an Earth-fixed position: east, north and up,
 * where up is the normal of the WGS 84 ellipsoid there. This is the frame
 * the camera keeps its place in while a vehicle is the center.
 *
 * East and north have no direction at a pole, so a vehicle that flies over
 * one turns the view about the vertical as it passes; the horizon stays
 * level. No frame that depends on the position alone is free of such a
 * point somewhere on Earth.
 */
export function horizonFrameAt(positionM: Vector3): CenterFrame {
  const place = geodeticFromEarthFixed(positionM);
  const axis = (east: number, north: number, up: number) =>
    earthFixedVelocityFromEastNorthUp([east, north, up], place);
  return {
    originM: positionM,
    axes: [axis(1, 0, 0), axis(0, 1, 0), axis(0, 0, 1)],
  };
}

function fromFrame(frame: CenterFrame, local: Vector3): Vector3 {
  const [x, y, z] = frame.axes;
  return add(
    frame.originM,
    add(add(scale(x, local[0]), scale(y, local[1])), scale(z, local[2])),
  );
}

// The viewer's distance and angle.

/**
 * Where the camera is from its center, in the center's frame: the compass
 * bearing from the center to the camera, clockwise from the frame's y axis
 * (north) towards its x axis (east); the camera's elevation above the plane
 * of those two axes, as seen from the center; and its distance. Dragging
 * and zooming change these, and nothing else does.
 */
export interface ViewOffset {
  readonly bearingRad: number;
  readonly elevationRad: number;
  readonly distanceM: number;
}

/** The camera's position in its center's frame. */
export function offsetPosition({
  bearingRad,
  elevationRad,
  distanceM,
}: ViewOffset): Vector3 {
  const level = Math.cos(elevationRad) * distanceM;
  return [
    level * Math.sin(bearingRad),
    level * Math.cos(bearingRad),
    Math.sin(elevationRad) * distanceM,
  ];
}

/** The offset of a camera at a position in its center's frame. */
export function offsetOfPosition(local: Vector3): ViewOffset {
  const distanceM = length(local);
  return {
    bearingRad: Math.atan2(local[0], local[1]),
    elevationRad:
      distanceM > 0 ? Math.asin(clamp(local[2] / distanceM, -1, 1)) : 0,
    distanceM,
  };
}

/**
 * The limits a center sets on the camera, which CesiumJS keeps for the
 * whole view and so must be set again whenever the center changes
 * (docs/spec/3d-view.md, "View centers").
 */
export interface CenterLimits {
  /** The nearest the camera comes to the center, or to Earth's surface. */
  readonly nearestM: number;
  /** The farthest the camera goes from the center, or from Earth's surface. */
  readonly farthestM: number;
  /** How far the camera sees: the far plane. */
  readonly farPlaneM: number;
}

/**
 * How far the camera sees with Earth or a vehicle near it as the center:
 * 500 000 km, which is CesiumJS's own, and beyond the far side of Earth
 * from the farthest either lets the camera go.
 */
const NEAR_EARTH_FAR_PLANE_M = 5e8;

/**
 * Earth as the center. The camera comes down to the surface, as it always
 * could, and goes no farther than 80 000 km above it, where Earth is still
 * a ball a tenth of the view across and not a dot.
 */
export const EARTH_LIMITS: CenterLimits = {
  nearestM: 1,
  farthestM: 8e7,
  farPlaneM: NEAR_EARTH_FAR_PLANE_M,
};

/**
 * A vehicle as the center. A vehicle is drawn as a marker of a fixed size,
 * so nothing more is seen of it from nearer than 500 m; and from 60 000 km
 * Earth, beside a vehicle near it, is still a seventh of the view across.
 */
export const VEHICLE_LIMITS: CenterLimits = {
  nearestM: 500,
  farthestM: 6e7,
  farPlaneM: NEAR_EARTH_FAR_PLANE_M,
};

/**
 * Beyond this distance from Earth's center a vehicle is far from Earth:
 * 100,000 km, past every orbit a launch near Earth puts a vehicle in,
 * geostationary ones among them; Roman is past it six hours after its
 * deployment. Nearer, a vehicle center's limits are `VEHICLE_LIMITS`;
 * beyond, `vehicleLimits` lets the camera go out far enough to see Earth
 * beside it, and the far plane reaches Earth. Its path's points that far
 * out are drawn in a frame that does not turn with Earth (frame-center.ts,
 * `planFarPath`).
 */
export const FAR_FROM_EARTH_M = 1e8;

/**
 * The limits with a vehicle as the center, for where it is: `VEHICLE_LIMITS`
 * near Earth; far from it, the camera may go out to twice the vehicle's
 * distance from Earth's center, and the far plane is beyond Earth's far
 * side from there, so that Earth is drawn behind a vehicle at L2.
 */
export function vehicleLimits(sample: TrajectorySample): CenterLimits {
  const fromEarthM = length(sample.earthFixed.positionM);
  if (fromEarthM <= FAR_FROM_EARTH_M) return VEHICLE_LIMITS;
  return {
    nearestM: VEHICLE_LIMITS.nearestM,
    farthestM: Math.max(VEHICLE_LIMITS.farthestM, 2 * fromEarthM),
    farPlaneM: Math.max(NEAR_EARTH_FAR_PLANE_M, 4 * fromEarthM),
  };
}

/**
 * The Sun-Earth L2 point as the center (frame-center.ts). The camera comes
 * no nearer than 20,000 km, from where Roman's line and marker are what is
 * seen, and goes no farther than 20 million km, thirteen times Earth's
 * distance from the point; the far plane is beyond everything drawn from
 * there. CesiumJS draws with a logarithmic depth buffer, so a far plane
 * this far needs no more frustums for the near things (the test build's
 * `item4` drew L2 with a far plane of 10¹² m).
 */
export const L2_LIMITS: CenterLimits = {
  nearestM: 2e7,
  farthestM: 2e10,
  farPlaneM: 1e11,
};

/**
 * Where the camera arrives when the L2 point becomes the center: 50° above
 * the ecliptic, at a bearing of 150°, on the side of the Sun-Earth line
 * that Earth goes round the Sun away from and a little beyond L2, so the
 * line from the Sun through Earth to L2 runs across the view from left to
 * right, seen from well above, map-like, with L2 clear of Roman's path
 * (chosen over 25°, which is less map-like). At least 4 million km
 * from L2, and farther where the free part needs it (`l2Arrival`).
 */
export const L2_ARRIVAL: ViewOffset = {
  bearingRad: (150 * Math.PI) / 180,
  elevationRad: (50 * Math.PI) / 180,
  distanceM: 4e9,
};

/**
 * The Moon as the center (frame-center.ts). The camera comes no nearer than
 * 5,000 km from the Moon's center, 3,263 km above its near side: from
 * there, in a window 1440 CSS pixels wide with CesiumJS's 60° field of
 * view, a CSS pixel in the middle of the disc spans 2.6 km of the Moon's
 * surface, the size of one of the map's pixels at the equator (4096 of
 * them round 10,917 km, 2.67 km each), so that the map is never drawn
 * larger than it is (static/imagery/moon-svs-4720/README.md). Nearer, it
 * would turn to blur: at Artemis I's closest approach, 130 km up, it would
 * be enlarged 18 to 35 times. On a phone 390 pixels wide, where the field
 * of view spans the window's height, the map is smaller still. The
 * camera goes no farther than 1.1 million km, from where Earth, the Moon
 * and Orion's path between them, out to its farthest point, 432,000 km
 * from Earth, fill the free part of a window 1440 wide, seen from any side:
 * Earth, 384,000 km from the Moon, is drawn at most 435 CSS pixels from it,
 * within 79% of the free part's half width. The design asked
 * for about 800,000 km, from where Earth is out of the free part when the
 * line from Earth to the Moon runs straight across the view; it went to
 * 1.5 million km before, from where they took a third of it. On a phone
 * no distance under 1.7 million km keeps Earth in view from every side.
 * The far plane is beyond everything drawn from there.
 */
export const MOON_LIMITS: CenterLimits = {
  nearestM: 5e6,
  farthestM: 1.1e9,
  farPlaneM: 1e10,
};

/**
 * Where the camera arrives when the Moon becomes the center: 30° above the
 * plane of its orbit, at least 25,000 km from it, at a bearing chosen by
 * the Sun (`moonArrivalBearingRad`) so that the Moon is seen lit, and
 * farther where Orion needs it to be in view (`moonArrival`). The flybys,
 * within 10,000 km of the Moon, are then in view about it. The Moon's
 * disc is about 190 CSS pixels across at 25,000 km in a window 1440 wide.
 * The project's proposal, after L2's, changed by the design:
 * the bearing was 150° whatever the Sun did, and at the first approach
 * the Moon arrived dark.
 */
export const MOON_ARRIVAL: ViewOffset = {
  bearingRad: (150 * Math.PI) / 180,
  elevationRad: (30 * Math.PI) / 180,
  distanceM: 2.5e7,
};

/**
 * How far round from the Sun's bearing the camera arrives at the Moon: 40°,
 * so that the Moon is seen mostly lit, with its shading and the edge of its
 * night side showing its roundness.
 */
const MOON_FROM_SUN_RAD = (40 * Math.PI) / 180;

/** The difference between two bearings, from 0 to π. */
function bearingApartRad(a: number, b: number): number {
  const turn = 2 * Math.PI;
  const apart = (((a - b) % turn) + turn) % turn;
  return Math.min(apart, turn - apart);
}

/**
 * The bearing the camera arrives at the Moon from: the Sun's bearing in
 * the Moon's frame, plus or minus 40°, whichever is nearer `MOON_ARRIVAL`'s
 * 150°, so that the line from Earth through the Moon still runs across the
 * view as nearly as the light allows. `sunInFrame` is the Sun's place in
 * the Moon's frame; its bearing is taken as `offsetOfPosition` takes one.
 */
export function moonArrivalBearingRad(sunInFrame: Vector3): number {
  const sunRad = Math.atan2(sunInFrame[0], sunInFrame[1]);
  const plus = sunRad + MOON_FROM_SUN_RAD;
  const minus = sunRad - MOON_FROM_SUN_RAD;
  const chosen =
    bearingApartRad(plus, MOON_ARRIVAL.bearingRad) <=
    bearingApartRad(minus, MOON_ARRIVAL.bearingRad)
      ? plus
      : minus;
  return Math.atan2(Math.sin(chosen), Math.cos(chosen));
}

/** The farthest the camera arrives at the Moon from to bring Orion in view. */
const MOON_ARRIVAL_FARTHEST_M = 1e8;

/**
 * The share of the free part's half width, and half height, from its
 * middle, where the center is, within which a vehicle is drawn on arrival.
 */
const ARRIVAL_SHARE = 0.85;

/**
 * Whether a place in a center's frame is drawn within `ARRIVAL_SHARE` of
 * the free part's half width and half height of its middle, seen from an
 * offset, with room left beside it in CSS pixels.
 */
function fitsOnArrival(
  viewport: Viewport,
  fieldOfViewRad: number,
  offset: ViewOffset,
  place: Vector3,
  roomPx = 0,
): boolean {
  const local: CenterFrame = { originM: ZERO, axes: [X_AXIS, Y_AXIS, Z_AXIS] };
  const seenAt = middleOfFreePart(viewport, fieldOfViewRad);
  const focal = focalLengthPx(viewport, fieldOfViewRad);
  const middle = {
    x: (viewport.free.left + viewport.free.right) / 2,
    y: (viewport.free.top + viewport.free.bottom) / 2,
  };
  const halfWidth = (viewport.free.right - viewport.free.left) / 2;
  const half = {
    x: Math.min(ARRIVAL_SHARE * halfWidth, halfWidth - roomPx),
    y: ARRIVAL_SHARE * ((viewport.free.bottom - viewport.free.top) / 2),
  };
  const pose = centeredPose(local, offset, seenAt);
  const [right, up, forward] = seenBy(pose, place);
  if (forward <= 0) return false;
  const x = viewport.width / 2 + (focal * right) / forward;
  const y = viewport.height / 2 - (focal * up) / forward;
  return Math.abs(x - middle.x) <= half.x && Math.abs(y - middle.y) <= half.y;
}

/**
 * Where the camera arrives at the Moon in a given view, from a bearing
 * (`moonArrivalBearingRad`): as `MOON_ARRIVAL`, but as much farther, by
 * steps of 2%, as Orion's place in the Moon's frame needs to be drawn
 * within 85% of the free part's half width and half height of its middle,
 * as `l2Arrival` fits Earth. No farther than 100,000 km, from where the
 * Moon is still a disc about 45 CSS pixels across at 1440 × 900: if Orion
 * does not fit by then, or has no place, the camera arrives at 25,000 km
 * and the out-of-view notice says where Orion is.
 */
export function moonArrival(
  viewport: Viewport,
  fieldOfViewRad: number,
  orionInFrame: Vector3 | undefined,
  bearingRad: number = MOON_ARRIVAL.bearingRad,
): ViewOffset {
  const nearest: ViewOffset = { ...MOON_ARRIVAL, bearingRad };
  if (orionInFrame === undefined) return nearest;
  let distanceM = nearest.distanceM;
  while (distanceM <= MOON_ARRIVAL_FARTHEST_M) {
    const offset = { ...nearest, distanceM };
    if (fitsOnArrival(viewport, fieldOfViewRad, offset, orionInFrame)) {
      return offset;
    }
    distanceM *= 1.02;
  }
  return nearest;
}

/** Earth's distance from the L2 point, near enough for fitting the view. */
const EARTH_FROM_L2_M = 1.5e9;
/**
 * The room the arrow toward the Sun takes beyond Earth's mark, in CSS
 * pixels: its 15-pixel gap from Earth and 44-pixel length, and a little.
 */
const SUN_ARROW_ROOM_PX = 64;

/**
 * Where the camera arrives at L2 in a given view: as `L2_ARRIVAL`, but as
 * much farther as Earth, 1.5 million km away in the rotating frame, needs
 * to be drawn within 85% of the free part's half width and half height of
 * its middle, with room beside it for the arrow toward the Sun: 4 million km at 1440 × 900, about 5.6 million at 1024 × 768,
 * more on a phone. Worked out in the frame's own terms, where L2 is the
 * origin and Earth lies along the negative x axis.
 */
export function l2Arrival(
  viewport: Viewport,
  fieldOfViewRad: number,
): ViewOffset {
  const earth: Vector3 = [-EARTH_FROM_L2_M, 0, 0];
  // Room too for the arrow toward the Sun beyond Earth's mark, 59 CSS
  // pixels long with its gap (frame-center-layer.ts), as on a phone.
  const fits = (distanceM: number) =>
    fitsOnArrival(
      viewport,
      fieldOfViewRad,
      { ...L2_ARRIVAL, distanceM },
      earth,
      SUN_ARROW_ROOM_PX,
    );
  let distanceM = L2_ARRIVAL.distanceM;
  while (!fits(distanceM) && distanceM < L2_LIMITS.farthestM) {
    distanceM *= 1.02;
  }
  return {
    ...L2_ARRIVAL,
    distanceM: Math.min(distanceM, L2_LIMITS.farthestM),
  };
}

/**
 * The highest the camera goes above its center's horizon: almost straight
 * above it. Straight above, a level view has no heading of its own, and a
 * center seen off the middle of the view cannot be held there.
 */
const HIGHEST_ELEVATION_RAD = (80 * Math.PI) / 180;

/**
 * How far above the ellipsoid the camera stays, for its distance from the
 * center: 20 m from close by, and a fiftieth of the distance from far off,
 * which is more than the ellipsoid departs from the sphere this module
 * reasons with over that distance.
 */
function cameraFloorM(distanceM: number): number {
  return Math.max(20, 0.02 * distanceM);
}

/**
 * The lowest elevation a camera can have at a distance from a center near
 * Earth, so that it is never under the ground and never has the ground
 * between it and the center. Earth is taken as a sphere through the ground
 * beneath the center.
 *
 * A camera straight below a ship in orbit is fine while it is nearer the
 * ship than the ground is; from farther off it can go no lower than the
 * line from the ship that just clears Earth's edge. For a vehicle on its
 * pad, the camera stays above the pad's own horizon.
 */
export function lowestElevationRad(
  center: { readonly radiusM: number; readonly altitudeM: number },
  distanceM: number,
): number {
  const { radiusM } = center;
  const groundM = radiusM - center.altitudeM;
  const floorM = groundM + cameraFloorM(distanceM);
  // Above the floor: the camera's distance from Earth's center grows with
  // its elevation, so there is one elevation below which it is too low.
  const aboveFloor = Math.asin(
    clamp(
      (floorM ** 2 - radiusM ** 2 - distanceM ** 2) / (2 * radiusM * distanceM),
      -1,
      1,
    ),
  );
  // In sight: a line that leaves the center below its horizon dips nearest
  // Earth's center a distance radius · sin(dip) along it. A camera beyond
  // that point sees the center only if the line clears the ground there.
  const dipToEdge = Math.acos(Math.min(1, groundM / radiusM));
  const toEdgeM = radiusM * Math.sin(dipToEdge);
  const inSight = distanceM >= toEdgeM ? -dipToEdge : -Math.PI / 2;
  return Math.min(Math.max(aboveFloor, inSight), HIGHEST_ELEVATION_RAD);
}

/**
 * An offset brought within what its center allows: the distance within the
 * center's limits, and the elevation between the lowest the ground allows
 * at that distance and the highest. The bearing is the viewer's own.
 */
export function withinLimits(
  offset: ViewOffset,
  center: { readonly radiusM: number; readonly altitudeM: number } | undefined,
  limits: CenterLimits,
): ViewOffset {
  const distanceM = clamp(offset.distanceM, limits.nearestM, limits.farthestM);
  return {
    bearingRad: offset.bearingRad,
    elevationRad: clamp(
      offset.elevationRad,
      // A center far from any ground, as the L2 point is, has none below
      // it: the camera goes as far below its plane as above it.
      center === undefined
        ? -HIGHEST_ELEVATION_RAD
        : lowestElevationRad(center, distanceM),
      HIGHEST_ELEVATION_RAD,
    ),
    distanceM,
  };
}

// Arriving at a vehicle.

/** The nearest the camera arrives to a vehicle: on the ground, 25 km. */
const ARRIVAL_NEAREST_M = 25_000;
/**
 * The farthest the camera arrives from a vehicle: 60,000 km, from where
 * Earth beside a vehicle near it is still a seventh of the view across.
 * Far out, four times the altitude would put the camera millions of
 * kilometers away, past Earth: Roman centered at L2 arrives 60,000 km from
 * it, with the stretch of its path nearby in view.
 */
const ARRIVAL_FARTHEST_M = 6e7;
/**
 * How many times a vehicle's altitude away the camera arrives. From four
 * times as far, the ground straight beneath the vehicle is 14° below it in
 * the view, so the view shows where the vehicle is as well as the vehicle.
 */
const ARRIVAL_ALTITUDES = 4;
/**
 * The elevation the camera arrives at: a little above the vehicle, so that
 * the horizon lies across the view behind it.
 */
const ARRIVAL_ELEVATION_RAD = (12 * Math.PI) / 180;
/** Below this speed over the ground a vehicle is not said to be going anywhere. */
const TRAVELING_M_PER_S = 5;
/** How far ahead to look for where a standing vehicle will go, in seconds. */
const LOOK_AHEAD_SECONDS = [30, 120, 480] as const;
/** A vehicle that will be less than this far away has not gone anywhere. */
const GONE_SOMEWHERE_M = 500;

/**
 * The compass bearing a vehicle travels on over the ground at a time: from
 * its velocity, or for one standing still, as on its pad, or climbing
 * straight up, from where its trajectory takes it in the next minutes.
 * Undefined for a vehicle that goes nowhere.
 */
export function bearingOfTravelRad(
  positions: VehiclePositions,
  sample: TrajectorySample,
): number | undefined {
  const { positionM, velocityMPerS } = sample.earthFixed;
  const place = geodeticFromEarthFixed(positionM);
  const [east, north] = eastNorthUpFromEarthFixedVelocity(velocityMPerS, place);
  if (Math.hypot(east, north) >= TRAVELING_M_PER_S) {
    return Math.atan2(east, north);
  }
  for (const ahead of LOOK_AHEAD_SECONDS) {
    const later = vehiclePositionAt(
      // Where the trajectory goes, whether or not the vehicle got there.
      { ...positions, loss: undefined },
      Math.min(
        sample.missionClockSeconds + ahead,
        positions.span.endMissionClockSeconds,
      ),
    );
    if (
      later.state === "past-end" ||
      later.state === "lost" ||
      later.state === "before-start"
    ) {
      continue;
    }
    const [aheadEast, aheadNorth] = eastNorthUpFromEarthFixedVelocity(
      subtract(later.sample.earthFixed.positionM, positionM),
      place,
    );
    if (Math.hypot(aheadEast, aheadNorth) >= GONE_SOMEWHERE_M) {
      return Math.atan2(aheadEast, aheadNorth);
    }
  }
  return undefined;
}

/**
 * Where the camera arrives when a vehicle becomes the center.
 *
 * - Its distance is four times the vehicle's altitude, and never less than
 *   25 km nor more than 60,000 km: close enough to see the vehicle move
 *   against the ground and along its trajectory, and far enough to see
 *   where it is.
 * - It is a little above the vehicle, so the horizon lies behind it.
 * - It looks square across the vehicle's direction of travel, from the side
 *   nearer the south, so an eastward ascent runs from left to right with
 *   north beyond it, as on a map; from the west for a vehicle traveling
 *   due north or south; and from the south for one going nowhere.
 */
export function arrivalOffset(
  sample: TrajectorySample,
  travelBearingRad: number | undefined,
  limits: CenterLimits = VEHICLE_LIMITS,
): ViewOffset {
  let bearingRad = Math.PI;
  if (travelBearingRad !== undefined) {
    const oneSide = travelBearingRad + Math.PI / 2;
    const northOfIt = Math.cos(oneSide);
    bearingRad =
      Math.abs(northOfIt) < 1e-6
        ? (3 * Math.PI) / 2
        : northOfIt < 0
          ? oneSide
          : travelBearingRad - Math.PI / 2;
  }
  return withinLimits(
    {
      bearingRad,
      elevationRad: ARRIVAL_ELEVATION_RAD,
      distanceM: clamp(
        ARRIVAL_ALTITUDES * sample.altitudeM,
        ARRIVAL_NEAREST_M,
        ARRIVAL_FARTHEST_M,
      ),
    },
    centerNearEarth(sample),
    limits,
  );
}

/** What the ground's limits on the camera need to know of a vehicle. */
export function centerNearEarth(sample: TrajectorySample): {
  readonly radiusM: number;
  readonly altitudeM: number;
} {
  return {
    radiusM: length(sample.earthFixed.positionM),
    altitudeM: sample.altitudeM,
  };
}

// The view, and what of it the interface leaves free.

/** The canvas, and the part of it the interface does not cover, in CSS pixels. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
  /** The free part, measured from the canvas's left and top edges. */
  readonly free: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  /**
   * Where the whole Earth's disc is put, which the page's layout says. In
   * the middle of the free part: on a wide screen, where the panel and the
   * replay controls lie over the canvas's edges and the disc is to be in
   * the middle of what they leave, and on a narrow one with the sheet,
   * which covers so much of the canvas's block end that its middle may lie
   * under it. Or in the middle of the canvas, kept clear of what is
   * covered, which is what a layout gets that says nothing: a narrow
   * screen with no sheet, where next to nothing covers the canvas. The
   * canvas's middle if omitted.
   */
  readonly earthIn?: "canvas" | "free-part";
}

/**
 * A direction as the camera sees it: how far to its right, up and forward,
 * as a unit vector. Straight ahead, which is the middle of the canvas, is
 * [0, 0, 1].
 */
export type InCamera = readonly [right: number, up: number, forward: number];

export const STRAIGHT_AHEAD: InCamera = [0, 0, 1];

/** How far the canvas is from the camera, in CSS pixels, for its field of view. */
function focalLengthPx(viewport: Viewport, fieldOfViewRad: number): number {
  // CesiumJS's field of view spans the canvas's longer side.
  return (
    Math.max(viewport.width, viewport.height) / 2 / Math.tan(fieldOfViewRad / 2)
  );
}

/**
 * Where a vehicle that is the center is put in the view: the middle of the
 * part of the canvas the interface leaves free, not the middle of the
 * canvas, half of which may lie under the page's panel and the replay
 * controls.
 */
export function middleOfFreePart(
  viewport: Viewport,
  fieldOfViewRad: number,
): InCamera {
  const { free } = viewport;
  return unit([
    (free.left + free.right) / 2 - viewport.width / 2,
    // Canvas positions are measured down from the top.
    viewport.height / 2 - (free.top + free.bottom) / 2,
    focalLengthPx(viewport, fieldOfViewRad),
  ]);
}

/** The share of the free part's shorter side that Earth's disc spans. */
const EARTH_SHARE = 0.76;

/**
 * How far from Earth's center the camera is for the whole Earth to fit the
 * view: its disc in the middle of the canvas, spanning most of the canvas's
 * shorter side, and clear of what the interface covers. Undefined for a
 * canvas with no room for it.
 */
export function wholeEarthRangeM(
  viewport: Viewport,
  fieldOfViewRad: number,
): number | undefined {
  const { width, height, free } = viewport;
  // The disc is centered, so staying in the free part limits its radius to
  // the nearest edge of that part.
  const discRadiusPx = Math.min(
    (EARTH_SHARE * Math.min(width, height)) / 2,
    width / 2 - free.left,
    free.right - width / 2,
    height / 2 - free.top,
    free.bottom - height / 2,
  );
  if (!(discRadiusPx > 0)) return undefined;
  // From the radius the disc should have on screen comes the angle it must
  // fill, and from that angle the camera's distance from Earth's center.
  const angle = Math.atan(
    discRadiusPx / focalLengthPx(viewport, fieldOfViewRad),
  );
  return WGS84_SEMI_MAJOR_AXIS_M / Math.sin(angle);
}

/** The whole Earth, fitted to a view. */
export interface WholeEarthFit {
  /** How far from Earth's center the camera is. */
  readonly rangeM: number;
  /** Where in the view Earth's center is seen. */
  readonly seenAt: InCamera;
}

/**
 * How the whole Earth fits a view: the camera's distance from Earth's
 * center, and where in the view that center is seen. Undefined for a view
 * with no room for it.
 *
 * Where the layout puts the disc in the middle of the canvas, that is
 * `wholeEarthRangeM`, straight ahead. Where it puts the disc in the middle
 * of the free part (`Viewport.earthIn`), the disc is drawn around that
 * middle and its longest span is the same share of the free part's shorter
 * side. A sphere seen off the middle of the canvas is drawn a little
 * longer along the line from that middle than across it, and its center is
 * not seen in the middle of what is drawn. So the fit starts from the two
 * ends of the disc on that line, which are to be as far from the free
 * part's middle as each other: the directions to them give the direction
 * to Earth's center, halfway between, and the angle Earth must fill.
 */
export function wholeEarthFit(
  viewport: Viewport,
  fieldOfViewRad: number,
): WholeEarthFit | undefined {
  if (viewport.earthIn !== "free-part") {
    const rangeM = wholeEarthRangeM(viewport, fieldOfViewRad);
    return rangeM === undefined
      ? undefined
      : { rangeM, seenAt: STRAIGHT_AHEAD };
  }
  const { free } = viewport;
  const discRadiusPx =
    (EARTH_SHARE * Math.min(free.right - free.left, free.bottom - free.top)) /
    2;
  if (!(discRadiusPx > 0)) return undefined;
  // The free part's middle, from the canvas's: to the right, and up.
  const right = (free.left + free.right) / 2 - viewport.width / 2;
  const up = viewport.height / 2 - (free.top + free.bottom) / 2;
  const offPx = Math.hypot(right, up);
  const focalPx = focalLengthPx(viewport, fieldOfViewRad);
  const nearEnd = Math.atan((offPx - discRadiusPx) / focalPx);
  const farEnd = Math.atan((offPx + discRadiusPx) / focalPx);
  const toCenter = (nearEnd + farEnd) / 2;
  return {
    rangeM: WGS84_SEMI_MAJOR_AXIS_M / Math.sin((farEnd - nearEnd) / 2),
    seenAt:
      offPx > 0
        ? [
            (Math.sin(toCenter) * right) / offPx,
            (Math.sin(toCenter) * up) / offPx,
            Math.cos(toCenter),
          ]
        : STRAIGHT_AHEAD,
  };
}

/**
 * Which side of Earth the whole-Earth view shows: the direction from
 * Earth's center to the camera, as a unit vector.
 */
export type Facing = Vector3;

/** With no mission on show: over the Gulf of Mexico. */
export const DEFAULT_FACING: Facing = earthFixedVelocityFromEastNorthUp(
  [0, 0, 1],
  {
    latitudeRad: (20 * Math.PI) / 180,
    longitudeRad: (-90 * Math.PI) / 180,
    altitudeM: 0,
  },
);

/**
 * The side of Earth that faces the camera when a mission arrives: the one
 * its vehicles are on at the moment on show, so that none of them begins
 * behind Earth. Undefined when no vehicle has a position, and for vehicles
 * on opposite sides, which no one side shows.
 */
export function facingOf(positionsM: readonly Vector3[]): Facing | undefined {
  const sum = positionsM.reduce<Vector3>(
    (total, positionM) => add(total, unit(positionM, ZERO)),
    ZERO,
  );
  return length(sum) > 0.1 ? unit(sum) : undefined;
}

// Where the camera is and which way it looks.

/** A camera, in the Earth-fixed frame: where it is and which way it looks. */
export interface CameraPose {
  readonly positionM: Vector3;
  /** The way it looks, as a unit vector. */
  readonly direction: Vector3;
  /** The way the top of the view points, as a unit vector square to that. */
  readonly up: Vector3;
}

/**
 * Looking down, or up, more steeply than this, a level view holds its
 * target less far to one side; see `levelLook`.
 */
const STEEP_LOOK_RAD = (60 * Math.PI) / 180;

/**
 * How level the line to a target must be before it alone says which way
 * round a camera looking along it faces: the sines of about a degree, below
 * which the heading is mostly `otherwise`, and of about six, from which it
 * is the line's own.
 */
const NEARLY_STRAIGHT_DOWN = 0.02;
const OFF_THE_VERTICAL = 0.1;

/**
 * Which way a camera looks so that a target is seen in a given place in
 * the view with the horizon level: the camera's right is square to the
 * zenith, whatever the target's place in the view.
 *
 * `towards` is the unit vector from the camera to the target, `zenith` the
 * unit vector that is up, and `seenAt` where in the view the target is to
 * be. Looking straight up or down the zenith has no heading of its own, and
 * takes the heading of `otherwise`.
 *
 * A level camera puts its target to one side by heading off the line to
 * it. Looking steeply down, that takes a wide turn for a small shift, and
 * straight down no turn does it: the view would swing round as the camera
 * came over its target. So from 60° of steepness on, the target is held
 * less far to the side, in proportion, and straight above or below it is
 * in the middle. The heading is then never more than a little off the line
 * to the target, and the view does not turn as the camera passes overhead.
 */
export function levelLook(
  towards: Vector3,
  zenith: Vector3,
  seenAt: InCamera,
  otherwise: Vector3,
): Pick<CameraPose, "direction" | "up"> {
  const rise = clamp(dot(towards, zenith), -1, 1);
  const flat = (v: Vector3) => subtract(v, scale(zenith, dot(v, zenith)));
  const level = flat(towards);
  const levelSize = length(level);
  // The heading of the line to the target, and the heading to its right.
  // Almost straight above or below the target that line has next to no
  // heading, and what it has turns right round as the target moves a few
  // meters; so there the heading leans towards `otherwise`: wholly, when
  // straight above, and not at all once the line is 6° off the vertical.
  const lean =
    NEARLY_STRAIGHT_DOWN * Math.max(0, 1 - levelSize / OFF_THE_VERTICAL);
  const ahead = unit(
    add(level, scale(unit(flat(otherwise), ZERO), lean)),
    anyPerpendicular(zenith),
  );
  const aside = cross(ahead, zenith);

  // Within a few degrees of straight above or below, where the heading is
  // `otherwise`'s, the target goes the rest of the way to the middle
  // faster, so that the view is the same however the camera comes over it.
  const held =
    Math.min(1, levelSize / Math.cos(STEEP_LOOK_RAD)) *
    Math.min(1, levelSize / OFF_THE_VERTICAL);
  const [right, up, forward] = unit([seenAt[0] * held, seenAt[1], seenAt[2]]);

  // The camera's pitch: with its right level, the target's height in the
  // view and the camera's pitch between them give the target's rise.
  const inPlane = Math.hypot(up, forward);
  const above = Math.atan2(up, forward);
  const reach = inPlane > 1e-9 ? Math.asin(clamp(rise / inPlane, -1, 1)) : 0;
  // Of the two pitches that do it, the one that leaves the camera upright.
  const wrapped = (angle: number) =>
    Math.atan2(Math.sin(angle), Math.cos(angle));
  const one = wrapped(reach - above);
  const other = wrapped(Math.PI - reach - above);
  // Straight above or below they are the same, but for rounding.
  const upright = Math.abs(one) <= Math.abs(other) + 1e-12;
  const pitch = upright ? one : other;

  // The camera's heading: off the line to the target by as much as the
  // target is to be off the middle of the view. How far the target is
  // ahead of the camera's right, which is inPlane · cos(pitch + above),
  // follows from the line's level part, exactly even where both are next
  // to nothing, straight above or below it.
  const along =
    (upright ? 1 : -1) * Math.sqrt(Math.max(0, levelSize ** 2 - right ** 2));
  const offLine = Math.atan2(right, along);
  const heading = add(
    scale(ahead, Math.cos(offLine)),
    scale(aside, -Math.sin(offLine)),
  );
  return {
    direction: add(
      scale(heading, Math.cos(pitch)),
      scale(zenith, Math.sin(pitch)),
    ),
    up: add(scale(heading, -Math.sin(pitch)), scale(zenith, Math.cos(pitch))),
  };
}

/** Where a point is seen by a camera. */
export function seenBy(pose: CameraPose, pointM: Vector3): InCamera {
  const towards = unit(subtract(pointM, pose.positionM), pose.direction);
  return [
    dot(towards, cross(pose.direction, pose.up)),
    dot(towards, pose.up),
    dot(towards, pose.direction),
  ];
}

/**
 * The camera with a center: at the viewer's distance and angle in the
 * center's frame, the center seen at a given place in the view, and the
 * frame's third axis up.
 */
export function centeredPose(
  frame: CenterFrame,
  offset: ViewOffset,
  seenAt: InCamera,
): CameraPose {
  const positionM = fromFrame(frame, offsetPosition(offset));
  return {
    positionM,
    ...levelLook(
      unit(subtract(frame.originM, positionM)),
      frame.axes[2],
      seenAt,
      // Straight above the center: the bearing still says which way is on.
      subtract(
        frame.originM,
        fromFrame(frame, offsetPosition({ ...offset, elevationRad: 0 })),
      ),
    ),
  };
}

/**
 * The camera showing the whole Earth: one side of it, with north up, and
 * Earth's center seen at a given place in the view, the middle of the
 * canvas if omitted.
 */
export function wholeEarthPose(
  facing: Facing,
  rangeM: number,
  seenAt: InCamera = STRAIGHT_AHEAD,
): CameraPose {
  return {
    positionM: scale(facing, rangeM),
    ...levelLook(scale(facing, -1), Z_AXIS, seenAt, Z_AXIS),
  };
}

// The move from one center to another.

/** Where the camera is going, as of now: the center moves while it travels. */
export interface MoveEnd {
  /** The camera as it will be with the new center. */
  readonly pose: CameraPose;
  /** The new center: what the camera turns to and keeps in view. */
  readonly targetM: Vector3;
  /** The new center's up. */
  readonly zenith: Vector3;
  /** Where in the view the new center is to be. */
  readonly seenAt: InCamera;
}

/**
 * A move of the camera from where it is to a new center.
 *
 * CesiumJS's own camera flight turns the camera on its way and shows empty
 * sky between two centers (docs/spec/3d-view.md). This move keeps the new
 * center in view instead, and turns the view smoothly, a few degrees a
 * frame at most:
 *
 * - The camera turns from the way it looked to the way it will look at the
 *   new center, the center in its place and the horizon level, in two
 *   parts that come out together: a swing, which carries the place the
 *   center is seen at along a straight line across the view, from where it
 *   was first seen towards its place, and a twist about the line to the
 *   center, which takes out any tilt of the horizon. A straight line
 *   between two points of the view stays in the view, so a center that is
 *   in view when the move begins is in view at every moment of it. One
 *   that begins behind the camera comes round from behind by a way chosen
 *   as the move begins, which does not change as the camera travels.
 * - The turn leads the journey: it is made in the first half of the move,
 *   or, for a turn too large to make there a few degrees a frame, over more
 *   of it; and the camera sets off a fifth of the way through. A camera
 *   that climbed first would look out over a horizon that had dropped away.
 * - The camera travels round Earth, never through it: the point of Earth
 *   beneath it goes along the great circle to the point beneath where it
 *   is going, and its height goes steadily from one to the other, by equal
 *   ratios in equal times, and rises between them by half the distance
 *   over the ground. So the camera comes over the horizon of a center that
 *   began behind Earth, and until then it looks at Earth, towards where
 *   the center is.
 * - From a third of the way through, or once it has come over the new
 *   center's horizon, the camera comes round to its place as seen from
 *   the center: round the center's vertical, the way decided as the move
 *   began, from the elevation it had to the one it arrives at, so never
 *   over the top, and nearer by equal ratios in equal times. The line to
 *   the center, along which the camera looks, then turns steadily to the
 *   end. A camera that flew straight to its place near a vehicle would
 *   swing the view round in its last few frames, as it came in close.
 * - Straight above or below the new center a level view has no heading of
 *   its own, and there the camera faces the way it will go off that
 *   vertical, so that a camera beginning there, over a vehicle whose side
 *   of Earth is shown whole or on the far side of Earth from it, does not
 *   turn round about the vertical as it leaves. One that passes within a
 *   degree or so of straight above or below the center on its way still
 *   turns round quickly as it passes.
 */
export interface CameraMove {
  readonly from: CameraPose;
  /** Where the new center was seen when the move began. */
  readonly seenAtStart: InCamera;
  /** The turn from the way the camera will look to the way it began. */
  readonly startTurn: StartTurn;
  /** The share of the move's time in which the camera turns to the new center. */
  readonly turningShare: number;
  /**
   * Which way round the new center's vertical, and how far, the camera
   * comes as it comes round to its place, as decided when the move began.
   */
  readonly comingRoundRad: number;
  /** Which way the camera faces while straight above or below the new center. */
  readonly otherwise: Vector3;
  readonly durationSeconds: number;
}

/**
 * The turn that takes the camera from the way it will look at the new
 * center to the way it looked as the move began, in the camera's own
 * terms: first a twist about the place the center is seen at, then a swing
 * that carries that place to where the center was first seen.
 */
interface StartTurn {
  /**
   * The swing's axis, for a center that began behind the camera, chosen
   * once; undefined for a center in front, whose swing is always along the
   * shorter arc from where it is to be seen to where it was.
   */
  readonly swingAxis: InCamera | undefined;
  readonly swingRad: number;
  /** Where the center is seen once the camera has turned, as the move began. */
  readonly seenTurned: InCamera;
  /** The twist about that place, by the right-hand rule. */
  readonly twistRad: number;
}

/**
 * The radius of the WGS 84 ellipsoid along a direction from its center:
 * the ground beneath a camera in that direction.
 */
function groundRadiusM(direction: Vector3): number {
  const a = WGS84_SEMI_MAJOR_AXIS_M;
  const b = WGS84_SEMI_MINOR_AXIS_M;
  return (
    1 /
    Math.sqrt(
      (direction[0] ** 2 + direction[1] ** 2) / a ** 2 +
        direction[2] ** 2 / b ** 2,
    )
  );
}

/** The share of the distance over the ground by which a move rises on its way. */
const RISE_SHARE = 0.5;
/** The camera's height is never taken as less than this, for its ratios. */
const LEAST_HEIGHT_M = 10;

function heightM(positionM: Vector3): number {
  return Math.max(
    LEAST_HEIGHT_M,
    length(positionM) - groundRadiusM(unit(positionM)),
  );
}

/** Slow at both ends: a share of a time as a share of a way. */
function eased(share: number): number {
  const t = clamp(share, 0, 1);
  return t * t * (3 - 2 * t);
}

/** The steepest `eased` goes, as a multiple of its mean. */
const EASED_STEEPEST = 1.5;

/**
 * The share of a move's time in which the camera turns to the new center,
 * at least, and the share that passes before it sets off. The turn leads:
 * a camera that climbed before it had turned towards a center below its
 * horizon would look out at empty sky.
 */
const TURNING_SHARE = 0.45;
const SETTING_OFF_SHARE = 0.2;
/**
 * How fast the camera turns to the new center at most, in radians a
 * second: a little over three degrees a frame at sixty frames a second. A
 * larger turn takes more of the move.
 */
const FASTEST_TURN_RAD_PER_S = (200 * Math.PI) / 180;

/** How much of the turn to the new center is made, from 0 to 1. */
function turnMade(move: CameraMove, timeShare: number): number {
  return eased(timeShare / move.turningShare);
}

/**
 * Whether the camera has turned to the new center, a share of the way
 * through a move's time. From then on a move only travels, so one whose
 * camera the viewer has taken over is finished.
 */
export function hasTurned(move: CameraMove, timeShare: number): boolean {
  return timeShare >= move.turningShare;
}

/** How much of the way to the new center is traveled, from 0 to 1. */
function wayMade(timeShare: number): number {
  return eased((timeShare - SETTING_OFF_SHARE) / (1 - SETTING_OFF_SHARE));
}

/**
 * Beyond this angle between where the new center is first seen and where
 * it is to be, the center began behind the camera, and the shorter arc
 * between the two is no way in particular: as the camera travels it can
 * go round one side and then the other.
 */
const BEHIND_RAD = (120 * Math.PI) / 180;

/** A direction given in a camera's own terms, in the Earth-fixed frame. */
function fromCamera(
  { direction, up }: Pick<CameraPose, "direction" | "up">,
  [right, upward, forward]: InCamera,
): Vector3 {
  return add(
    add(scale(cross(direction, up), right), scale(up, upward)),
    scale(direction, forward),
  );
}

/** A direction in the Earth-fixed frame, in a camera's own terms. */
function inCamera(
  { direction, up }: Pick<CameraPose, "direction" | "up">,
  v: Vector3,
): InCamera {
  return [dot(v, cross(direction, up)), dot(v, up), dot(v, direction)];
}

/** An angle taken into the half turn either side of another. */
function nearestTo(angleRad: number, toRad: number): number {
  const difference = angleRad - toRad;
  return toRad + Math.atan2(Math.sin(difference), Math.cos(difference));
}

function angleRad(a: Vector3, b: Vector3): number {
  return Math.acos(clamp(dot(a, b), -1, 1));
}

/** Plans a move from where the camera is to a new center. */
export function planMove(from: CameraPose, end: MoveEnd): CameraMove {
  // Longer for a greater change of height and a longer way round Earth.
  const ratio = Math.abs(
    Math.log10(heightM(end.pose.positionM) / heightM(from.positionM)),
  );
  const round =
    angleRad(unit(from.positionM), unit(end.pose.positionM)) / Math.PI;
  const durationSeconds = Math.min(3, 1.2 + 0.4 * ratio + round);

  // Which way round the new center the camera comes, and which way it
  // faces while straight above or below it, both decided now.
  const comingRoundRad = roundTheCenterRad(
    length(end.targetM) === 0
      ? ZERO
      : comingRoundFrom(from, end, nearEarth(end.targetM)).seen.level,
    seenFromCenter(end.pose.positionM, end).level,
    end.zenith,
  );
  const otherwise = facingOffTheVertical(
    {
      from,
      seenAtStart: STRAIGHT_AHEAD,
      startTurn: {
        swingAxis: undefined,
        swingRad: 0,
        seenTurned: STRAIGHT_AHEAD,
        twistRad: 0,
      },
      turningShare: TURNING_SHARE,
      comingRoundRad,
      otherwise: end.pose.direction,
      durationSeconds,
    },
    end,
  );

  // The turn from the way the camera would look from here, turned to the
  // new center, to the way it does look.
  const turned = settledLook(from.positionM, end, otherwise);
  const seenAtStart = seenBy(from, end.targetM);
  const seenTurned = seenBy(
    { positionM: from.positionM, ...turned },
    end.targetM,
  );
  const swingRad = angleRad(seenTurned, seenAtStart);
  const swingAxis = unit(
    cross(seenTurned, seenAtStart),
    anyPerpendicular(seenTurned),
  );
  // What is left once the swing is undone is a twist about the place the
  // center is seen at: how it turns a direction square to that place.
  const square = anyPerpendicular(seenTurned);
  const twisted = turnedAbout(
    inCamera(from, fromCamera(turned, square)),
    swingAxis,
    -swingRad,
  );
  const twistRad = Math.atan2(
    dot(cross(square, twisted), seenTurned),
    dot(square, twisted),
  );
  const turningShare = clamp(
    (EASED_STEEPEST * (swingRad + Math.abs(twistRad))) /
      (FASTEST_TURN_RAD_PER_S * durationSeconds),
    TURNING_SHARE,
    1,
  );
  return {
    from,
    seenAtStart,
    comingRoundRad,
    otherwise,
    startTurn: {
      swingAxis: swingRad > BEHIND_RAD ? swingAxis : undefined,
      swingRad,
      seenTurned,
      twistRad,
    },
    turningShare,
    durationSeconds,
  };
}

/**
 * The share of a move's time from which, as seen from the new center, the
 * camera comes round to the line it will look along, at the earliest; see
 * `CameraMove`. A camera still below the center's horizon then begins once
 * it has come over it.
 */
const COMING_ROUND_FROM = 0.35;

/**
 * The camera's place as seen from a center: its direction from the center,
 * as the part level with the center's horizon and the elevation above it,
 * and its distance.
 */
interface SeenFromCenter {
  readonly level: Vector3;
  readonly elevationRad: number;
  readonly distanceM: number;
}

function seenFromCenter(positionM: Vector3, end: MoveEnd): SeenFromCenter {
  const offset = subtract(positionM, end.targetM);
  const distanceM = length(offset);
  const rise = dot(offset, end.zenith);
  return {
    level: subtract(offset, scale(end.zenith, rise)),
    elevationRad: Math.asin(clamp(rise / Math.max(distanceM, 1e-9), -1, 1)),
    distanceM,
  };
}

/** How far round the center's vertical, by the right-hand rule, one level part is from another. */
function roundTheCenterRad(
  from: Vector3,
  to: Vector3,
  zenith: Vector3,
): number {
  return Math.atan2(dot(cross(from, to), zenith), dot(from, to));
}

/** What the ground's limits on the camera need to know of a center near Earth. */
function nearEarth(targetM: Vector3): {
  readonly radiusM: number;
  readonly altitudeM: number;
} {
  return {
    radiusM: length(targetM),
    altitudeM: geodeticFromEarthFixed(targetM).altitudeM,
  };
}

/** Whether a camera sees a center near Earth over the ground, by the ground's limits. */
function overTheGround(
  seen: SeenFromCenter,
  center: ReturnType<typeof nearEarth>,
): boolean {
  return seen.elevationRad >= lowestElevationRad(center, seen.distanceM);
}

/**
 * When the camera begins to come round to its place, as a share of the
 * move's time, and where its journey round Earth has taken it by then: at
 * `COMING_ROUND_FROM`, or once it has come over the center's horizon.
 */
function comingRoundFrom(
  from: CameraPose,
  end: MoveEnd,
  center: ReturnType<typeof nearEarth>,
): { readonly timeShare: number; readonly seen: SeenFromCenter } {
  const seenAt = (timeShare: number) =>
    seenFromCenter(
      roundEarth(from.positionM, end.pose.positionM, wayMade(timeShare)),
      end,
    );
  let early = COMING_ROUND_FROM;
  const seen = seenAt(early);
  if (overTheGround(seen, center)) return { timeShare: early, seen };
  // Halving the time between one still under the horizon and the end,
  // where the camera is over it.
  let late = 1;
  for (let step = 0; step < 32; step += 1) {
    const middle = (early + late) / 2;
    if (overTheGround(seenAt(middle), center)) late = middle;
    else early = middle;
  }
  return { timeShare: late, seen: seenAt(late) };
}

/** Along the great circle round Earth, rising on the way: see `CameraMove`. */
function roundEarth(from: Vector3, to: Vector3, share: number): Vector3 {
  const fromDirection = unit(from);
  const toDirection = unit(to);
  const direction = alongArc(fromDirection, toDirection, share);
  const overGroundM =
    angleRad(fromDirection, toDirection) * WGS84_SEMI_MAJOR_AXIS_M;
  const height =
    Math.exp(
      (1 - share) * Math.log(heightM(from)) + share * Math.log(heightM(to)),
    ) +
    4 * share * (1 - share) * RISE_SHARE * overGroundM;
  return scale(direction, groundRadiusM(direction) + height);
}

/** Where the camera is a share of the way through a move's time. */
export function positionAlongMove(
  move: CameraMove,
  timeShare: number,
  end: MoveEnd,
): Vector3 {
  const share = wayMade(timeShare);
  // Exactly where it began and where it is going, at the two ends.
  if (share <= 0) return move.from.positionM;
  if (share >= 1) return end.pose.positionM;
  // Earth's own center is never near the camera, and nothing turns the
  // view as the camera comes to it.
  if (timeShare <= COMING_ROUND_FROM || length(end.targetM) === 0) {
    return roundEarth(move.from.positionM, end.pose.positionM, share);
  }
  const center = nearEarth(end.targetM);
  const start = comingRoundFrom(move.from, end, center);
  if (timeShare <= start.timeShare) {
    return roundEarth(move.from.positionM, end.pose.positionM, share);
  }
  // As seen from the new center: round its vertical the way the move
  // decided, from the elevation the camera had to the one it arrives at,
  // never over the top, and nearer by equal ratios in equal times.
  const coming = eased((timeShare - start.timeShare) / (1 - start.timeShare));
  const { seen: from } = start;
  const to = seenFromCenter(end.pose.positionM, end);
  const round = nearestTo(
    roundTheCenterRad(from.level, to.level, end.zenith),
    move.comingRoundRad,
  );
  // Level with the center's horizon to the last digit: straight above it,
  // the level part of the camera's place is all rounding.
  const levelFrom = unit(
    from.level,
    unit(to.level, anyPerpendicular(end.zenith)),
  );
  const level = turnedAbout(
    unit(
      subtract(levelFrom, scale(end.zenith, dot(levelFrom, end.zenith))),
      anyPerpendicular(end.zenith),
    ),
    end.zenith,
    round * coming,
  );
  const distanceM = from.distanceM * (to.distanceM / from.distanceM) ** coming;
  // Over the ground all the way, as at both ends.
  const elevationRad = Math.max(
    from.elevationRad + (to.elevationRad - from.elevationRad) * coming,
    lowestElevationRad(center, distanceM),
  );
  return add(
    end.targetM,
    scale(
      add(
        scale(level, Math.cos(elevationRad)),
        scale(end.zenith, Math.sin(elevationRad)),
      ),
      distanceM,
    ),
  );
}

/**
 * The way the camera looks from a position once it has turned to a center.
 * Straight above or below the center, where a level view has no heading of
 * its own, it takes the heading of `otherwise`.
 */
function settledLook(
  positionM: Vector3,
  end: MoveEnd,
  otherwise: Vector3,
): Pick<CameraPose, "direction" | "up"> {
  return levelLook(
    unit(subtract(end.targetM, positionM), end.pose.direction),
    end.zenith,
    end.seenAt,
    otherwise,
  );
}

/**
 * How far off the vertical through a center the camera must be, as the
 * sine of the angle, for the line to the center to say which way it faces.
 */
const OFF_THE_CENTER_VERTICAL = 0.2;

/**
 * Which way the camera faces while it is straight above or below the new
 * center: the way it faces once it first leaves that vertical, on the way
 * it goes; or, for a camera that stays near it, the way it will face. A
 * camera that begins straight above or below the center, as over a vehicle
 * whose side of Earth is shown whole, or on the far side of Earth from it,
 * then turns the way it is going, and not round about the vertical.
 */
function facingOffTheVertical(move: CameraMove, end: MoveEnd): Vector3 {
  for (let step = 0; step <= 64; step += 1) {
    const positionM = positionAlongMove(move, step / 64, end);
    const towards = subtract(end.targetM, positionM);
    const level = subtract(
      towards,
      scale(end.zenith, dot(towards, end.zenith)),
    );
    if (length(level) >= OFF_THE_CENTER_VERTICAL * length(towards)) {
      return unit(level);
    }
  }
  return end.pose.direction;
}

const UPWARD: InCamera = [0, 1, 0];

/**
 * Which way the camera looks a share of the way through a move's time,
 * from wherever it is by then: on its way, or where the viewer, who can
 * take the camera over at any moment, has put it.
 */
export function lookAlongMove(
  move: CameraMove,
  timeShare: number,
  positionM: Vector3,
  end: MoveEnd,
): Pick<CameraPose, "direction" | "up"> {
  // The way it will look, from here: level, the center in its place.
  const turned = settledLook(positionM, end, move.otherwise);
  const left = 1 - turnMade(move, timeShare);
  if (left <= 0) return turned;
  // What is left of the turn from that to the way it began.
  const { startTurn } = move;
  let { swingAxis, swingRad } = startTurn;
  let twistAxis = startTurn.seenTurned;
  if (swingAxis === undefined) {
    // In front: along the shorter arc from where the center is to be seen
    // now to where it was first seen, so that it goes along a straight line.
    const seen = seenBy({ positionM, ...turned }, end.targetM);
    swingAxis = unit(cross(seen, move.seenAtStart), anyPerpendicular(seen));
    swingRad = angleRad(seen, move.seenAtStart);
    twistAxis = seen;
  }
  const undo = (v: InCamera): InCamera =>
    turnedAbout(
      turnedAbout(v, swingAxis, -swingRad * left),
      twistAxis,
      -startTurn.twistRad * left,
    );
  return {
    direction: unit(fromCamera(turned, undo(STRAIGHT_AHEAD))),
    up: unit(fromCamera(turned, undo(UPWARD))),
  };
}

/** The camera a share of the way through a move's time. */
export function poseAlongMove(
  move: CameraMove,
  timeShare: number,
  end: MoveEnd,
): CameraPose {
  if (timeShare >= 1) return end.pose;
  const positionM = positionAlongMove(move, timeShare, end);
  return { positionM, ...lookAlongMove(move, timeShare, positionM, end) };
}
