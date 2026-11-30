// What the arrow keys do to the camera, with Earth and with a vehicle as
// the center: CesiumJS's own camera for Earth, our offset for a vehicle.
import {
  Camera,
  Cartesian3,
  Ellipsoid,
  Event,
  GeographicProjection,
} from "cesium";
import type { Scene, Viewer } from "cesium";
import { sampleTrajectory } from "@open-launch-tracker/flight-model";
import type { Vector3 } from "@open-launch-tracker/flight-model";
import { BOOSTER, SHIP } from "#lib/mission/view-center-mission.js";
import { planVehiclePositions } from "#lib/mission/vehicle-position.js";
import { expect, test, vi } from "vitest";
import {
  centeredPose,
  facingOf,
  horizonFrameAt,
  STRAIGHT_AHEAD,
} from "#lib/3d-view/camera-pose.js";
import type { CameraPose } from "#lib/3d-view/camera-pose.js";
import type { FreeArea } from "#lib/3d-view/free-area.js";
import {
  keepCameraWithCenter,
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

/**
 * The camera module on CesiumJS's own camera, with a stand-in for the rest
 * of the viewer: no WebGL, and no frame is drawn, so the camera's frames
 * do not run; what the module says of hand moves is all that is asked.
 */
function cameraOnAStandIn() {
  vi.stubGlobal("window", {
    matchMedia: () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
  const scene = {
    canvas: { clientWidth: 800, clientHeight: 600 },
    drawingBufferWidth: 800,
    drawingBufferHeight: 600,
    mapProjection: new GeographicProjection(Ellipsoid.WGS84),
    mode: 3,
    preUpdate: new Event(),
    screenSpaceCameraController: {},
    requestRender: () => undefined,
    logarithmicDepthFarToNearRatio: 1e9,
  };
  const viewer = {
    scene,
    camera: new Camera(scene as unknown as Scene),
    canvas: new EventTarget(),
  } as unknown as Viewer;
  const freeArea: FreeArea = {
    viewport: () => ({
      width: 800,
      height: 600,
      free: { left: 0, top: 0, right: 800, bottom: 600 },
    }),
    onChange: () => () => undefined,
    destroy: () => undefined,
  };
  return { viewer, freeArea };
}

test("a hand move counts only since the globe went bare, a mission arrived or the center was set, and outlives a lost WebGL context as it was", () => {
  const { viewer, freeArea } = cameraOnAStandIn();
  const vehicles = [planVehiclePositions(BOOSTER), planVehiclePositions(SHIP)];
  const camera = keepCameraWithCenter(viewer, freeArea);
  camera.setMission(vehicles, "mission-a");
  camera.turn(1, 0);
  expect(camera.movedByHand()).toBe(true);
  // Mission A goes; the camera stays where the viewer left it, which is no
  // move made before the next mission arrives.
  camera.setMission(undefined, undefined);
  expect(camera.movedByHand()).toBe(false);
  // A move over the bare globe is.
  camera.turn(1, 0);
  expect(camera.movedByHand()).toBe(true);
  camera.setMission(vehicles, "mission-b");
  expect(camera.movedByHand()).toBe(false);
  // A center the page opens on, untouched, stays untouched in the viewer
  // made after a lost WebGL context; one moved stays moved.
  camera.setMissionClockSeconds(300);
  camera.setCenter({ kind: "vehicle", vehicleId: "ship" });
  // One frame: the camera goes to the ship, and no longer fits the Earth.
  viewer.scene.preUpdate.raiseEvent();
  expect(camera.state().fitting).toBe(false);
  const untouched = keepCameraWithCenter(viewer, freeArea, camera.state());
  expect(untouched.movedByHand()).toBe(false);
  camera.turn(0, 1);
  const moved = keepCameraWithCenter(viewer, freeArea, camera.state());
  expect(moved.movedByHand()).toBe(true);
  for (const each of [camera, untouched, moved]) each.destroy();
  vi.unstubAllGlobals();
});

test("on the bare globe, a viewer made after a lost WebGL context keeps a hand move as it was, and takes no carried-over pose for one", () => {
  const { viewer, freeArea } = cameraOnAStandIn();
  const frame = () => {
    viewer.scene.preUpdate.raiseEvent();
  };
  const elsewhere = () => {
    // A new CesiumJS viewer's camera starts somewhere else.
    viewer.camera.setView({
      destination: Cartesian3.fromDegrees(-90, 20, 2e7),
    });
  };
  const camera = keepCameraWithCenter(viewer, freeArea);
  camera.setMission(undefined, undefined);
  frame();
  camera.zoom(4);
  frame();
  const movedThere = camera.state();
  expect(movedThere.movedByHand).toBe(true);
  camera.destroy();
  // A move by hand outlives the bare globe being drawn again.
  elsewhere();
  const again = keepCameraWithCenter(viewer, freeArea, movedThere);
  again.setMission(undefined, undefined);
  frame();
  frame();
  expect(again.movedByHand()).toBe(true);
  // A pose carried over with no move by hand is not one.
  const untouched = { ...again.state(), movedByHand: false };
  again.destroy();
  elsewhere();
  const third = keepCameraWithCenter(viewer, freeArea, untouched);
  third.setMission(undefined, undefined);
  frame();
  frame();
  expect(third.movedByHand()).toBe(false);
  third.destroy();
  vi.unstubAllGlobals();
});
