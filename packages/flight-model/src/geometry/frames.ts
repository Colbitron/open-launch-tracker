import type { CartesianState, Vector3 } from "./vector";
import { add, subtract } from "./vector";
import { WGS84_EARTH_ROTATION_RATE_RAD_PER_S } from "./wgs84";
import { cos, sin } from "../math/math";

/**
 * The reference frames a phase can be given in. Both are centered on Earth's
 * center of mass and share the z axis, Earth's rotation axis, positive north.
 *
 * - `earth-fixed`: WGS 84 Earth-centered, Earth-fixed axes, turning with
 *   Earth. x points to latitude 0, longitude 0; y to latitude 0, longitude
 *   90° east.
 * - `earth-centered-inertial`: axes that coincide with the Earth-fixed axes at
 *   T-zero and do not turn. Because the frame is tied to T-zero rather than
 *   to a calendar date, a trajectory given in it stays valid when T-zero
 *   moves.
 *
 * The conversion treats Earth's rotation as steady about a fixed axis. It
 * ignores precession, nutation, polar motion and changes in the length of
 * day, which move a point on the ground by well under a kilometer over a
 * year-long mission.
 */
export type ReferenceFrame = "earth-fixed" | "earth-centered-inertial";

/** The angle Earth has turned through, eastward, since T-zero. */
export function earthRotationAngleRad(missionClockSeconds: number): number {
  return WGS84_EARTH_ROTATION_RATE_RAD_PER_S * missionClockSeconds;
}

/** Rotates a vector counterclockwise about the z axis, seen from +z. */
function rotateAboutZ(v: Vector3, angleRad: number): Vector3 {
  const cosAngle = cos(angleRad);
  const sinAngle = sin(angleRad);
  return [
    cosAngle * v[0] - sinAngle * v[1],
    sinAngle * v[0] + cosAngle * v[1],
    v[2],
  ];
}

/**
 * The velocity a point fixed to Earth has in the inertial frame, ω × r, for a
 * position r given in either frame (ω lies along their shared z axis).
 */
function earthRotationVelocityMPerS(positionM: Vector3): Vector3 {
  const omega = WGS84_EARTH_ROTATION_RATE_RAD_PER_S;
  return [-omega * positionM[1], omega * positionM[0], 0];
}

/**
 * An inertial state expressed in the Earth-fixed frame at the same
 * mission-clock time. The velocity becomes velocity relative to the ground.
 */
export function earthFixedFromInertial(
  state: CartesianState,
  missionClockSeconds: number,
): CartesianState {
  const angleRad = -earthRotationAngleRad(missionClockSeconds);
  const positionM = rotateAboutZ(state.positionM, angleRad);
  return {
    positionM,
    velocityMPerS: subtract(
      rotateAboutZ(state.velocityMPerS, angleRad),
      earthRotationVelocityMPerS(positionM),
    ),
  };
}

/**
 * An Earth-fixed state expressed in the inertial frame at the same
 * mission-clock time. A point at rest on the ground gains Earth's eastward
 * rotation speed.
 */
export function inertialFromEarthFixed(
  state: CartesianState,
  missionClockSeconds: number,
): CartesianState {
  const angleRad = earthRotationAngleRad(missionClockSeconds);
  return {
    positionM: rotateAboutZ(state.positionM, angleRad),
    velocityMPerS: rotateAboutZ(
      add(state.velocityMPerS, earthRotationVelocityMPerS(state.positionM)),
      angleRad,
    ),
  };
}

/** A state given in one frame, expressed in another at the same time. */
export function convertState(
  state: CartesianState,
  {
    from,
    to,
    missionClockSeconds,
  }: {
    readonly from: ReferenceFrame;
    readonly to: ReferenceFrame;
    readonly missionClockSeconds: number;
  },
): CartesianState {
  if (from === to) return state;
  return to === "earth-fixed"
    ? earthFixedFromInertial(state, missionClockSeconds)
    : inertialFromEarthFixed(state, missionClockSeconds);
}

/**
 * A free vector given in the Earth-fixed frame, such as a thrust
 * acceleration, expressed in the inertial frame at a mission-clock time. A
 * free vector only turns; unlike a velocity, it gains nothing from Earth's
 * rotation.
 */
export function inertialVectorFromEarthFixed(
  vector: Vector3,
  missionClockSeconds: number,
): Vector3 {
  return rotateAboutZ(vector, earthRotationAngleRad(missionClockSeconds));
}
