// The climb before separation: the launch plane, or that plane yawed
// towards the mission's droneship (`climbOf`). The yaw is used only where
// every vehicle can be flown with it and passes the acceptance bar, so it
// never stops a mission that built in the launch plane from building; a
// mission with no droneship, or one whose droneship is not ahead of the
// pad, climbs in the launch plane.

import { describe, expect, test } from "vitest";
import missionRecordJson from "../../../../data/missions/sl-10-42.json";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { geodesicDestination } from "../geometry/geodesic";
import { trajectoryPlan } from "../plan/mission-plan";
import {
  PLAN as FLIGHT_15_PLAN,
  PROFILE as FLIGHT_15_PROFILE,
  readPlan,
} from "../testing/flight-15";
import { PLAN, PROFILE, profileBurning } from "../testing/sl-10-42";
import {
  buildPlannedTrajectory,
  climbOf,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import type { LaunchPlane } from "./launch-plane";
import { launchPlaneTowards } from "./launch-plane";

const DEG = Math.PI / 180;

/** sl-10-42 with its droneship moved to a heading from the pad, as far out. */
function withDroneshipAt(headingDeg: number) {
  const at = geodesicDestination(
    PLAN.launchSite.position,
    headingDeg * DEG,
    633_450,
  );
  const record = JSON.parse(
    JSON.stringify(missionRecordJson),
  ) as typeof missionRecordJson;
  const position = record.vehicles[0]?.plannedEndPoint?.typicalPosition;
  if (position === undefined) throw new Error("No droneship.");
  position.latitudeDeg = Number((at.latitudeRad / DEG).toFixed(6));
  position.longitudeDeg = Number((at.longitudeRad / DEG).toFixed(6));
  return trajectoryPlan(readPlan(record));
}

describe("the climb before separation", () => {
  test("a mission with no droneship climbs in the launch plane", () => {
    expect(climbOf(FLIGHT_15_PLAN, FLIGHT_15_PROFILE)).toEqual({
      yawed: false,
      plane: {
        launchPad: FLIGHT_15_PLAN.launchSite.position,
        azimuthRad: FLIGHT_15_PLAN.launchDirection.azimuthGroundRelativeRad,
      },
      why: { kind: "no-droneship" },
    });
  });

  test("has a yawed plane only towards a place ahead of the pad", () => {
    const pad = PLAN.launchSite.position;
    const plane: LaunchPlane = {
      launchPad: pad,
      azimuthRad: PLAN.launchDirection.azimuthGroundRelativeRad,
    };
    const from = (degreesOff: number) =>
      launchPlaneTowards(plane, {
        ...geodesicDestination(pad, plane.azimuthRad + degreesOff * DEG, 600e3),
        altitudeM: 0,
      });
    expect(from(60)?.azimuthRad).toBeDefined();
    // Past abeam, behind, at the pad and at its antipode, there is none.
    expect(from(100)).toBeUndefined();
    expect(from(-120)).toBeUndefined();
    expect(launchPlaneTowards(plane, pad)).toBeUndefined();
    expect(
      launchPlaneTowards(plane, {
        latitudeRad: -pad.latitudeRad,
        longitudeRad: pad.longitudeRad + Math.PI,
        altitudeM: 0,
      }),
    ).toBeUndefined();
    const behind = climbOf(withDroneshipAt(220.5), PROFILE);
    expect(behind.yawed ? "yawed" : behind.why.kind).toBe(
      "droneship-not-ahead",
    );
  });

  test("falls back to the launch plane where the yawed climb cannot be flown, so the mission builds as before the yaw", () => {
    // 7.4° from the launch direction, more than the second stage can turn
    // back from when its first burn burns 82 % of its mass, as the profile's
    // did before 2026-11-18; in the launch plane both vehicles build. At the
    // profile's 86 % the stage turns back from up to about 20°, and beyond
    // that the booster cannot reach the droneship from the launch plane, so
    // the profile itself gives no such case on sl-10-42's timeline.
    const profile = profileBurning(0.82);
    const plan = withDroneshipAt(48);
    const climb = climbOf(plan, profile);
    if (climb.yawed || climb.why.kind !== "yawed-climb-refused") {
      throw new Error("The yawed climb was not refused.");
    }
    expect(climb.plane.azimuthRad).toBe(
      plan.launchDirection.azimuthGroundRelativeRad,
    );
    expect(climb.why.refusal).toMatch(
      /yawed 7\.\d\d° from the launch direction, 40\.50°, to 47\.\d\d°/,
    );
    for (const id of ["booster", "upper-stage"]) {
      expect(
        plannedTrajectoryViolations(
          buildPlannedTrajectory(plan, profile, id),
          plannedTrajectoryFacts(plan, profile, id),
        ),
      ).toEqual([]);
    }
  });
});
