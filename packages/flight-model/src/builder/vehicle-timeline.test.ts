// The builder refuses a profile and a plan that disagree, saying where.

import { describe, test } from "vitest";
import { expectRefusal } from "../testing/expect-refusal";
import {
  edited,
  MISSION_RECORD,
  PLAN,
  PROFILE,
  PROFILE_RECORD,
  readPlan,
  readProfile,
} from "../testing/flight-15";
import {
  buildCorrectedTrajectory,
  buildPlannedTrajectory,
} from "./build-trajectory";

describe("matching a profile to a plan", () => {
  test("refuses a profile with no state for an event the plan carries", () => {
    const withoutMaxQ = readProfile(
      edited(PROFILE_RECORD, "beforeSeparation.events", (events) =>
        (events as readonly { event: string }[]).filter(
          ({ event }) => event !== "max-q",
        ),
      ),
    );
    expectRefusal(
      () => buildPlannedTrajectory(PLAN, withoutMaxQ, "booster"),
      "profile.beforeSeparation.events",
      /has no state for "max-q", which the plan carries for "booster" at 58 s/,
    );
  });

  test("says so when the profile has not yet been written for an event", () => {
    const unwritten = readProfile(
      edited(PROFILE_RECORD, "afterSeparation.ship", () => ({
        events: [],
        notYetWritten: { events: ["second-engine-cutoff-1"] },
      })),
    );
    expectRefusal(
      () => buildPlannedTrajectory(PLAN, unwritten, "ship"),
      "profile.afterSeparation.ship.notYetWritten",
      /does not cover "second-engine-cutoff-1" yet/,
    );
  });

  test("refuses a burn that event times make impossible, naming them", () => {
    // A boostback burn of 1 s instead of 36 s, its end moved in the hand
    // correction too, which lists it as flown differently.
    const plan = readPlan(
      edited(
        edited(MISSION_RECORD, "events[16].missionClockSeconds", () => 147),
        "flown.handCorrections[0].eventsNotFlownAsPlanned[0].missionClockSeconds",
        () => 147,
      ),
    );
    expectRefusal(
      () => buildPlannedTrajectory(plan, PROFILE, "booster"),
      "profile.afterSeparation.booster.events",
      /from "boostback-burn-start" at 146 s to "landing-burn-start" at 370 s cannot be flown: .*likely cause/,
    );
  });

  test("refuses a correction departing anywhere but the boostback or landing burn's start", () => {
    const plan = readPlan(
      edited(
        MISSION_RECORD,
        "flown.handCorrections[0].departsFromPlan",
        () => ({ event: "hot-staging" }),
      ),
    );
    expectRefusal(
      () => buildCorrectedTrajectory(plan, PROFILE, "booster"),
      "profile.afterSeparation.booster.events",
      /departs from the plan at "hot-staging", but a corrected trajectory can depart only at "boostback-burn-start" or "landing-burn-start"/,
    );
  });

  test("refuses a burn ending early that is not the boostback", () => {
    // The reader already refuses this record, since the catch after the
    // landing burn cannot be both not flown and flown differently; the
    // builder refuses such a plan however it is made.
    const [correction] = PLAN.handCorrections;
    if (correction === undefined) throw new Error("No hand correction.");
    const plan = {
      ...PLAN,
      handCorrections: [
        { ...correction, departsAtEvent: "landing-burn-start" },
      ],
    };
    expectRefusal(
      () => buildCorrectedTrajectory(plan, PROFILE, "booster"),
      "profile.afterSeparation.booster.events",
      /departs during a burn that ends early, starting at "landing-burn-start", but only an aimed burn can end early, at "boostback-burn-start"/,
    );
  });
});
