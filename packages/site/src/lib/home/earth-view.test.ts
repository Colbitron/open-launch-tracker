import { expect, test } from "vitest";
import { LOOK_FROM, placeInPicture } from "#lib/home/earth-view.js";

test("finds a place in the picture from its latitude and longitude", () => {
  // The place the camera looks from is in the middle; one beyond the limb,
  // on the far side, is not in the picture at all.
  const middle = placeInPicture(LOOK_FROM.latitudeDeg, LOOK_FROM.longitudeDeg);
  expect(middle?.across).toBeCloseTo(0.5, 2);
  expect(middle?.down).toBeCloseTo(0.5, 2);
  expect(placeInPicture(0, 100)).toBeUndefined();
  // Cape Canaveral is north of the middle and a little west of it.
  const cape = placeInPicture(28.56, -80.58);
  expect(cape?.down).toBeLessThan(0.5);
  expect(cape?.across).toBeLessThan(0.5);
});
