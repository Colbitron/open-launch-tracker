// What the arrow keys do to the camera, with Earth and with a vehicle as
// the center: CesiumJS's own camera for Earth, our offset for a vehicle.
import { Camera, Cartesian3, Ellipsoid, GeographicProjection } from "cesium";
import type { Scene } from "cesium";
import { sampleTrajectory } from "@open-launch-tracker/flight-model";
import type { Vector3 } from "@open-launch-tracker/flight-model";
import { BOOSTER, SHIP } from "#lib/mission/view-center-mission.js";
import { planVehiclePositions } from "#lib/mission/vehicle-position.js";
import { expect, test } from "vitest";
import {
  centeredPose,
  facingOf,
  horizonFrameAt,
  STRAIGHT_AHEAD,
} from "#lib/3d-view/camera-pose.js";
import type { CameraPose } from "#lib/3d-view/camera-pose.js";
import {
  turnedRoundVehicle,
  turnRoundEarth,
  firstFacing,
} from "#lib/3d-view/view-center-camera.js";

const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Vector3, b: Vector3): Vector3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** How far a camera went to its own right and up, as it was before. */
function went(before: CameraPose, after: CameraPose) {
  const moved = minus(after.positionM, before.positionM);
  return {
    right: dot(moved, cross(before.direction, before.up)),
    up: dot(moved, before.up),
  };
}

test("an arrow takes the camera round its center the way it points, with Earth or a vehicle", () => {
  // Earth: CesiumJS's camera, over the equator with north up.
  const projection = new GeographicProjection(Ellipsoid.WGS84);
  const scene = {
    canvas: { clientWidth: 800, clientHeight: 600 },
    drawingBufferWidth: 800,
    drawingBufferHeight: 600,
    mapProjection: projection,
    mode: 3,
  } as unknown as Scene;
  const earth = (stepsRight: number, stepsUp: number) => {
    const camera = new Camera(scene);
    camera.setView({ destination: Cartesian3.fromDegrees(0, 0, 2e7) });
    const pose = (): CameraPose => ({
      positionM: [
        camera.positionWC.x,
        camera.positionWC.y,
        camera.positionWC.z,
      ],
      direction: [
        camera.directionWC.x,
        camera.directionWC.y,
        camera.directionWC.z,
      ],
      up: [camera.upWC.x, camera.upWC.y, camera.upWC.z],
    });
    const before = pose();
    turnRoundEarth(camera, stepsRight, stepsUp);
    return went(before, pose());
  };
  // A vehicle: south of it and a little above, looking north.
  const frame = horizonFrameAt([6.4e6, 0, 0]);
  const offset = { bearingRad: Math.PI, elevationRad: 0.2, distanceM: 25_000 };
  const vehicle = (stepsRight: number, stepsUp: number) =>
    went(
      centeredPose(frame, offset, STRAIGHT_AHEAD),
      centeredPose(
        frame,
        turnedRoundVehicle(offset, stepsRight, stepsUp),
        STRAIGHT_AHEAD,
      ),
    );
  for (const round of [earth, vehicle]) {
    // Right and left; up and down; and little across, which is only the
    // way round.
    expect(round(1, 0).right).toBeGreaterThan(0);
    expect(round(-1, 0).right).toBeLessThan(0);
    expect(round(0, 1).up).toBeGreaterThan(0);
    expect(round(0, -1).up).toBeLessThan(0);
    expect(Math.abs(round(1, 0).up)).toBeLessThan(0.1 * round(1, 0).right);
    expect(Math.abs(round(0, 1).right)).toBeLessThan(0.1 * round(0, 1).up);
  }
});

test("a mission with no frame center faces as it always did; a vehicle drawn about one far out does not decide it", () => {
  const vehicles = [planVehiclePositions(BOOSTER), planVehiclePositions(SHIP)];
  // With no frame center: the vehicles placed at the moment on show, or,
  // with no moment, where every trajectory starts, as on main.
  const placed = (seconds: number) =>
    vehicles.flatMap((positions) => {
      const sample = sampleTrajectory(positions.trajectory, seconds);
      return sample === undefined ? [] : [sample.earthFixed.positionM];
    });
  expect(firstFacing(vehicles, 300)).toEqual(facingOf(placed(300)));
  expect(firstFacing(vehicles, undefined)).toEqual(
    facingOf(vehicles.map(({ atStart }) => atStart.earthFixed.positionM)),
  );
  // The ship drawn about a frame center is left out of the start, as a
  // payload's start in space is.
  expect(firstFacing(vehicles, undefined, ["ship"])).toEqual(
    facingOf([vehicles[0]?.atStart.earthFixed.positionM ?? [0, 0, 0]]),
  );
});
