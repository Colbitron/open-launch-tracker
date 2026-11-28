// Small flights for the tests of the vehicle models' rules, built with the
// flight-model library's types: flown from a pad at latitude 0, longitude
// 0, where up is +x and east is +y, with a constant acceleration in each
// phase, which the library's interpolation follows exactly.
import { WGS84_SEMI_MAJOR_AXIS_M as A } from "@open-launch-tracker/flight-model";
import type {
  Phase,
  PositionLabel,
  Trajectory,
  Vector3,
} from "@open-launch-tracker/flight-model";

const PREDICTED: PositionLabel = { kind: "Predicted", approximate: false };
export const UP: Vector3 = [1, 0, 0];
export const EAST: Vector3 = [0, 1, 0];
export const WEST: Vector3 = [0, -1, 0];
/** Gravity where these fly, near enough: what a coast falls by. */
export const FALL: readonly [number, number] = [-9.5, 0];

/** A state above the pad: how far up and east, and how fast. */
export interface State {
  readonly seconds: number;
  readonly at: readonly [upM: number, eastM: number];
  readonly moving: readonly [upMPerS: number, eastMPerS: number];
}

/**
 * A trajectory flown from a state through phases of constant acceleration,
 * each given as its name, how long it lasts and its acceleration up and
 * east, with a point every second.
 */
export function flown(
  start: State,
  legs: readonly (readonly [
    name: string,
    lastsSeconds: number,
    upAndEastMPerS2: readonly [number, number],
  ])[],
): Trajectory {
  let from = start;
  const phases = legs.map(([name, lasts, [up, east]]): Phase => {
    const stateAfter = (t: number): State => ({
      seconds: from.seconds + t,
      at: [
        from.at[0] + from.moving[0] * t + (up * t * t) / 2,
        from.at[1] + from.moving[1] * t + (east * t * t) / 2,
      ],
      moving: [from.moving[0] + up * t, from.moving[1] + east * t],
    });
    const points = Array.from({ length: lasts + 1 }, (_, t) => {
      const state = stateAfter(t);
      return {
        missionClockSeconds: state.seconds,
        positionM: [A + state.at[0], state.at[1], 0] as Vector3,
        velocityMPerS: [state.moving[0], state.moving[1], 0] as Vector3,
        label: PREDICTED,
      };
    });
    from = stateAfter(lasts);
    return { name, frame: "earth-fixed", points };
  });
  return { vehicleId: "vehicle", phases };
}

/** Standing on the pad at T-zero. */
export const ON_PAD: State = { seconds: 0, at: [0, 0], moving: [0, 0] };

/** The pad, and a place so far up and east of it, in the Earth-fixed frame. */
export const abovePad = (upM: number, eastM = 0): Vector3 => [
  A + upM,
  eastM,
  0,
];
