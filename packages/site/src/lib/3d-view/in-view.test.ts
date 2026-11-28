import { describe, expect, it } from "vitest";
import {
  EDGE_BAND_PX,
  hiddenBySphere,
  markerInView,
} from "#lib/3d-view/in-view.js";

const free = { left: 0, top: 0, right: 400, bottom: 300 };

describe("whether a marker is in view", () => {
  it("is not, behind Earth, wherever it was", () => {
    expect(markerInView(true, undefined, free)).toBe(false);
    expect(markerInView(false, undefined, free)).toBe(false);
  });

  it("stays in view until its whole image has left the free part", () => {
    expect(markerInView(true, { x: 400 + EDGE_BAND_PX, y: 150 }, free)).toBe(
      true,
    );
    expect(
      markerInView(true, { x: 400 + EDGE_BAND_PX + 1, y: 150 }, free),
    ).toBe(false);
  });

  it("stays out of view until its whole image is back inside", () => {
    expect(
      markerInView(false, { x: 400 - EDGE_BAND_PX + 1, y: 150 }, free),
    ).toBe(false);
    expect(markerInView(false, { x: 400 - EDGE_BAND_PX, y: 150 }, free)).toBe(
      true,
    );
  });

  it("can come back into a free part smaller than the band", () => {
    const small = { left: 0, top: 0, right: 400, bottom: 20 };
    expect(markerInView(false, { x: 200, y: 10 }, small)).toBe(true);
  });
});

describe("whether the Moon hides a marker", () => {
  // The Moon at the origin, the camera 10,000 km off along x.
  const moon = { centerM: [0, 0, 0], radiusM: 1_737_400 } as const;
  const camera = [1e7, 0, 0] as const;

  it("hides one behind it, and not one before it or beside it", () => {
    expect(hiddenBySphere(camera, [-1e7, 0, 0], moon)).toBe(true);
    expect(hiddenBySphere(camera, [5e6, 0, 0], moon)).toBe(false);
    expect(hiddenBySphere(camera, [-1e7, 5e6, 0], moon)).toBe(false);
  });

  it("hides nothing from a camera inside it", () => {
    expect(hiddenBySphere([1e6, 0, 0], [-1e7, 0, 0], moon)).toBe(false);
  });
});
