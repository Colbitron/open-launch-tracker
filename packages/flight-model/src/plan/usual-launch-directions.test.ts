// The heading an Upcoming mission is drawn on when no source gives one:
// each case the rule supports, from the real table, and what the table's
// reader refuses.

import { expect, test } from "vitest";
import usualJson from "../../../../data/usual-launch-directions.json";
import { expectRefusal } from "../testing/expect-refusal";
import { edited, SITES } from "../testing/flight-15";
import type { Site } from "./sites";
import {
  approximateLaunchDirection,
  readUsualLaunchDirections,
  sunSynchronousInclinationRad,
} from "./usual-launch-directions";

const TABLE = readUsualLaunchDirections(usualJson, SITES);
const DEG = Math.PI / 180;

function site(id: string): Site {
  const found = SITES.get(id);
  if (found === undefined) throw new Error(`No site "${id}".`);
  return found;
}

/** The estimate's headings over the ground and inertial, and its range, in degrees to 0.1°. */
function headings(id: string, orbitType?: string) {
  const estimate = approximateLaunchDirection(
    {
      launchSite: site(id),
      ...(orbitType === undefined ? {} : { orbitType }),
    },
    TABLE,
  );
  if (estimate === undefined) return undefined;
  const round = (rad: number) => Math.round((rad / DEG) * 10) / 10;
  const { launchDirection, from } = estimate;
  return {
    ground: round(launchDirection.azimuthGroundRelativeRad),
    inertial: round(launchDirection.azimuthInertialRad),
    range: [
      round(launchDirection.estimateRange.fromRad),
      round(launchDirection.estimateRange.toRad),
    ],
    half: launchDirection.estimateRange.wholeHalf,
    from: from.kind,
  };
}

test("each case of the rule: an orbit type that implies a heading from the pad, otherwise the middle of the pad's usual half, always within that half", () => {
  // Vandenberg, south, 90° to 270°.
  expect(headings("slc-4e", "SSO")).toEqual({
    ground: 192,
    inertial: 189,
    range: [90, 270],
    half: "south",
    from: "orbit-type",
  });
  expect(headings("slc-4e", "PO")).toEqual({
    ground: 183.1,
    inertial: 180,
    range: [90, 270],
    half: "south",
    from: "orbit-type",
  });
  const middle = {
    ground: 180,
    inertial: 180,
    range: [90, 270],
    half: "south",
    from: "middle-of-half",
  };
  expect(headings("slc-4e", "LEO")).toEqual(middle);
  expect(headings("slc-4e")).toEqual(middle);
  // The Cape, east, 0° to 180°: a sun-synchronous ascent heads south of
  // the half's edge, so the orbit type gives no heading there.
  expect(headings("slc-40", "SSO")).toEqual({
    ground: 90,
    inertial: 90,
    range: [0, 180],
    half: "east",
    from: "middle-of-half",
  });
  // A pad the table has no entry for gets no heading.
  expect(headings("starbase-pad-2", "LEO")).toBeUndefined();
  // The sun-synchronous inclination at the altitude the headings use.
  expect(sunSynchronousInclinationRad(500_000) / DEG).toBeCloseTo(97.4, 2);
});

test("the table's reader refuses a pad it does not know or gives twice, a half it cannot write as a range, and an entry with no source", () => {
  const pad = (changes: Readonly<Record<string, unknown>>) =>
    edited(usualJson, "pads", (pads) => {
      const [first, ...rest] = pads as readonly Record<string, unknown>[];
      return [{ ...first, ...changes }, ...rest];
    });
  expectRefusal(
    () => readUsualLaunchDirections(pad({ padSiteId: "slc-99" }), SITES),
    "usualLaunchDirections.pads[0].padSiteId",
    /not a site/,
  );
  expectRefusal(
    () => readUsualLaunchDirections(pad({ padSiteId: "slc-40" }), SITES),
    "usualLaunchDirections.pads[1].padSiteId",
    /given twice/,
  );
  expectRefusal(
    () => readUsualLaunchDirections(pad({ half: "north" }), SITES),
    "usualLaunchDirections.pads[0].half",
    /east|south|west/,
  );
  expectRefusal(
    () => readUsualLaunchDirections(pad({ source: " " }), SITES),
    "usualLaunchDirections.pads[0].source",
    /empty/,
  );
});
