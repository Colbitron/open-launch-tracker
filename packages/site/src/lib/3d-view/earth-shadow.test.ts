// Earth's shadow on a vehicle: in full sunlight on the day side, wholly
// hidden behind Earth, and through the penumbra at the shadow's edge.
import { expect, test } from "vitest";
import { sunlitShare } from "#lib/3d-view/earth-shadow.js";

const SUN_ALONG_X: [number, number, number] = [1, 0, 0];
const ORBIT_M = 6_378_137 + 400_000;

test("a vehicle on the day side sees the whole Sun, one straight behind Earth none, and one at the shadow's edge part of it", () => {
  expect(sunlitShare([ORBIT_M, 0, 0], SUN_ALONG_X)).toBe(1);
  expect(sunlitShare([-ORBIT_M, 0, 0], SUN_ALONG_X)).toBe(0);
  // Behind Earth, but out to the side of its shadow, a cylinder about as
  // wide as Earth: in sunlight.
  expect(sunlitShare([-ORBIT_M, 7_000_000, 0], SUN_ALONG_X)).toBe(1);
  // Behind Earth, level with its edge, so that the line to the Sun's
  // center grazes it: part of the Sun is seen.
  const share = sunlitShare([-1_000_000, 6_378_137, 0], SUN_ALONG_X);
  expect(share).toBeGreaterThan(0);
  expect(share).toBeLessThan(1);
  // Far out on the Sun-Earth line, beyond Earth, its disc is smaller than
  // the Sun's: at 1.5 million km it hides (asin(6378 / 1.5e6) / 0.2666°)²
  // of the Sun, about 83%, so about 17% is seen.
  const far = sunlitShare([-1.5e9, 0, 0], SUN_ALONG_X);
  const earthRad = Math.asin(6_378_137 / 1.5e9);
  const sunRad = (0.2666 * Math.PI) / 180;
  expect(far).toBeCloseTo(1 - (earthRad / sunRad) ** 2, 3);
  // On the ground, the Sun just set is hidden; just risen is seen.
  expect(sunlitShare([6_378_137, 0, 0], [-0.1, 1, 0])).toBe(0);
  expect(sunlitShare([6_378_137, 0, 0], [0.1, 1, 0])).toBe(1);
});
