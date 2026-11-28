// Rule 1's choice of the similar launch: same pad, same Starlink group,
// the newest within 90 days. Every launch here is invented.

import { expect, test } from "vitest";
import type { MeasuredOrbit } from "./measured-orbit";
import type { LaunchWithMeasuredOrbit } from "./similar-launch";
import { similarLaunchFor } from "./similar-launch";

const DAY_MS = 86_400_000;
const T_ZERO_MS = Date.parse("2026-12-01T12:00:00Z");

const measured: MeasuredOrbit = {
  launchDesignator: "2026-246",
  orbit: {
    perigeeAltitudeM: 261_000,
    apogeeAltitudeM: 266_000,
    inclinationRad: 1.22,
  },
  ascendingNodeRightAscensionRad: 1,
  epochMs: 0,
  elementSetCount: 27,
};

function launch(
  spacexLink: string,
  padSiteId: string,
  daysBefore: number,
): LaunchWithMeasuredOrbit {
  return {
    name: spacexLink,
    spacexLink,
    padSiteId,
    tZeroMs: T_ZERO_MS - daysBefore * DAY_MS,
    measured,
    query: "first",
  };
}

test("is the newest launch of the same Starlink group from the same pad, at most 90 days before", () => {
  const mission = {
    spacexLink: "sl-15-21",
    padSiteId: "slc-4e",
    tZeroMs: T_ZERO_MS,
  };
  const match = launch("sl-15-18", "slc-4e", 38);
  const older = launch("sl-15-12", "slc-4e", 60);
  const launches = [
    older,
    match,
    launch("sl-17-30", "slc-4e", 5), // another group
    launch("sl-15-19", "slc-40", 10), // another pad
    launch("sl-15", "slc-4e", 3), // a 2020 link that names no group
    launch("sl-15-22", "slc-4e", -2), // after the mission
    launch("sl-15-21", "slc-4e", 1), // the mission itself
  ];
  expect(similarLaunchFor(mission, launches)).toBe(match);
  expect(similarLaunchFor(mission, [older])).toBe(older);
  // 90 days is the limit, inclusive.
  const atLimit = launch("sl-15-10", "slc-4e", 90);
  expect(similarLaunchFor(mission, [atLimit])).toBe(atLimit);
  expect(
    similarLaunchFor(mission, [launch("sl-15-9", "slc-4e", 90.01)]),
  ).toBeUndefined();
  // A mission whose link names no Starlink group has none.
  expect(
    similarLaunchFor({ ...mission, spacexLink: "ussf-317" }, launches),
  ).toBeUndefined();
});
