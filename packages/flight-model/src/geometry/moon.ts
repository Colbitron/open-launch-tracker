import type { CartesianState, Vector3 } from "./vector";
import { cross, length, scale } from "./vector";

/**
 * The Moon's mean radius, 1,737.4 km, as CesiumJS 1.147 gives it
 * (`CesiumMath.LUNAR_RADIUS`, from the IAU/IAG working group's report of
 * 2000 on cartographic coordinates and rotational elements, as its source
 * says): the sphere of its `Ellipsoid.MOON`, which the 3D view draws the
 * Moon as.
 * Heights above the Moon's surface are measured from a sphere of this
 * radius, so that the text view and the drawing agree; the Moon's real
 * surface departs from it by kilometers.
 */
export const MOON_MEAN_RADIUS_M = 1_737_400;

/**
 * The Earth-Moon rotating frame at an instant, in the
 * `earth-centered-inertial` frame: its origin the Moon's center, x from
 * Earth's center directly away through the Moon, z along the Moon's orbital
 * angular momentum about Earth, the pole of its orbit as it stands then,
 * and y = z × x, the way the Moon goes round Earth, so the axes are
 * right-handed. It is the frame the view centered on the Moon is drawn in
 * (docs/spec/3d-view.md, "View centers"), as `sunEarthL2Frame` is L2's.
 */
export interface EarthMoonFrame {
  readonly originM: Vector3;
  readonly xAxis: Vector3;
  readonly yAxis: Vector3;
  readonly zAxis: Vector3;
}

function unit(v: Vector3): Vector3 {
  return scale(v, 1 / length(v));
}

/**
 * The Earth-Moon rotating frame for the Moon's state from Earth's center,
 * in the inertial frame, as a body's path gives it (`sampleBody`). The
 * orbit's pole is the state's own, r × v, which the Sun's pull swings by
 * a fraction of a degree over a month; the frame turns with it, and the
 * Moon's orbit keeps its plane in it.
 */
export function earthMoonFrame(moon: CartesianState): EarthMoonFrame {
  const xAxis = unit(moon.positionM);
  const zAxis = unit(cross(moon.positionM, moon.velocityMPerS));
  return {
    originM: moon.positionM,
    xAxis,
    yAxis: cross(zAxis, xAxis),
    zAxis,
  };
}
