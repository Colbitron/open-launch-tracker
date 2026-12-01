import { Camera, Cartesian3, Event } from "cesium";
import type { Scene } from "cesium";
import { expect, test } from "vitest";
import { holdCameraAgainstRounding } from "#lib/3d-view/camera-rounding.js";

// A scene as far as the hold needs one: a camera, and the event CesiumJS
// raises before it decides whether to draw.
function sceneWithCamera() {
  const camera = Object.create(Camera.prototype) as Camera;
  camera.position = new Cartesian3(2.4e7, 0, 0);
  camera.direction = new Cartesian3(-1, 0, 0);
  camera.up = new Cartesian3(0, 0, 1);
  camera.right = new Cartesian3(0, 1, 0);
  const preUpdate = new Event();
  return {
    camera,
    preUpdate,
    scene: { camera, preUpdate } as unknown as Scene,
  };
}

test("puts a camera moved by rounding back, and lets a real move through", () => {
  const { camera, preUpdate, scene } = sceneWithCamera();
  holdCameraAgainstRounding(scene);

  // The last digits of the direction, as CesiumJS's heading read leaves them.
  camera.direction.y = 1e-15;
  preUpdate.raiseEvent();
  expect(camera.direction).toEqual(new Cartesian3(-1, 0, 0));

  // A turn far smaller than any hand makes, but no rounding.
  camera.direction.y = 1e-9;
  preUpdate.raiseEvent();
  expect(camera.direction.y).toBe(1e-9);
  // And it is where the camera is held from then on.
  camera.direction.y = 1e-9 + 1e-15;
  preUpdate.raiseEvent();
  expect(camera.direction.y).toBe(1e-9);
});
