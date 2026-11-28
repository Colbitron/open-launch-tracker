import { hypot3 } from "../math/math";

/**
 * A Cartesian vector. Its unit is given by the name it travels under, such
 * as `positionM` (meters) or `velocityMPerS` (meters per second).
 */
export type Vector3 = readonly [x: number, y: number, z: number];

/** A position and a velocity in the same reference frame. */
export interface CartesianState {
  readonly positionM: Vector3;
  readonly velocityMPerS: Vector3;
}

export function add(a: Vector3, b: Vector3): Vector3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function subtract(a: Vector3, b: Vector3): Vector3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale(v: Vector3, factor: number): Vector3 {
  return [v[0] * factor, v[1] * factor, v[2] * factor];
}

export function dot(a: Vector3, b: Vector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vector3, b: Vector3): Vector3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function length(v: Vector3): number {
  return hypot3(v[0], v[1], v[2]);
}

export function distance(a: Vector3, b: Vector3): number {
  return length(subtract(a, b));
}
