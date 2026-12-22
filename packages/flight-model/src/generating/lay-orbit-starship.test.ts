// Rule 1 for a Starship, on SpaceX's real timelines: an Upcoming flight
// takes the orbit of the previous Starship flight from the same pad only
// where the two agree in Starlink group, return site, events after liftoff
// and deorbit burn; otherwise rule 3 draws it to hot staging.

import { describe, expect, test } from "vitest";
import { STARSHIP_DEORBIT_BURN_TOLERANCE_S } from "../plan/similar-launch";
import { FIRST_REVISIONS, publishMission } from "../publishing/publish-mission";
import {
  FLIGHTS,
  launchWithOrbit,
  REFERENCES,
  STARSHIP_PROFILE,
  upcomingFlight,
} from "../testing/starship-flights";
import { drawAscentToStaging } from "./ascent-to-staging";
import { layLaunchDirectionAndOrbit } from "./lay-orbit";

describe.each([
  {
    pair: "Flight 13 to Flight 14",
    earlier: 13,
    mission: 14,
    laid: false,
    why: "last events are landing-burn-end and landing, not both a catch",
  },
  {
    pair: "Flight 14 to Flight 15",
    earlier: 14,
    mission: 15,
    laid: false,
    why: 'SpaceX\'s return site for it is "Expended", not "Mechazilla"; its events after liftoff differ',
  },
  {
    pair: "Flight 15 to Flight 16",
    earlier: 15,
    mission: 16,
    laid: true,
    why: undefined,
  },
  {
    pair: "Flight 15 to Flight 16, Flight 15's deorbit burn moved 601 s from Flight 16's",
    earlier: 15,
    mission: 16,
    burnMovedS: -(STARSHIP_DEORBIT_BURN_TOLERANCE_S + 31),
    laid: false,
    why: "its deorbit burn starts 601 s from this mission's",
  },
  {
    pair: "Flight 15 to Flight 16, Flight 15's deorbit burn not in its timeline",
    earlier: 15,
    mission: 16,
    noBurn: true,
    laid: false,
    why: "its timeline gives no deorbit burn, which this mission's does",
  },
] as const)("$pair", (row) => {
  const { earlier, mission, laid, why } = row;
  const upcoming = upcomingFlight(mission);
  const { returnSite, starlinkGroup } = FLIGHTS[mission];
  const found = launchWithOrbit(earlier);
  const burnMovedS = "burnMovedS" in row ? row.burnMovedS : 0;
  const burn = found.starship?.deorbitBurnStartSeconds ?? 0;
  const result = layLaunchDirectionAndOrbit(
    upcoming,
    {
      launchesWithMeasuredOrbits: [
        found.starship === undefined
          ? found
          : "noBurn" in row
            ? {
                ...found,
                starship: {
                  starlinkGroup: found.starship.starlinkGroup,
                  returnSite: found.starship.returnSite,
                  eventsAfterLiftoff: found.starship.eventsAfterLiftoff,
                },
              }
            : {
                ...found,
                starship: {
                  ...found.starship,
                  deorbitBurnStartSeconds: burn + burnMovedS,
                },
              },
      ],
      starship: { returnSite, starlinkGroup },
    },
    REFERENCES,
  );
  if (result.refused) throw new Error("Refused.");

  test(
    laid
      ? "is matched, both stages caught at the pad"
      : "is not matched, and rule 3 draws it to hot staging",
    () => {
      expect(result.laid).toBe(laid);
      if (!laid) {
        expect(result.reports.map(({ code }) => code)).toEqual([
          "similar-launch-not-used",
        ]);
        expect(result.reports[0]?.message).toContain(why);
        const staged = drawAscentToStaging(result, {}, REFERENCES);
        expect(!staged.refused && staged.drawn).toBe(true);
        return;
      }
      expect(result.reports.map(({ code }) => code)).toEqual([
        "orbit-laid-from-similar-launch",
      ]);
      expect(result.similarLaunch).toMatchObject({
        name: "Starship Flight 15",
        tZeroUtc: FLIGHTS[15].tZeroUtc,
      });
      expect(result.record).toMatchObject({
        launchDirection: { direction: "southeast" },
      });
      expect(
        result.plan.vehicles.map(({ id, plannedEnd }) => [
          id,
          plannedEnd?.kind,
          plannedEnd?.event,
        ]),
      ).toEqual([
        ["booster", "fixed-site", "catch"],
        ["ship", "fixed-site", "catch"],
        ["payload-batch", undefined, undefined],
      ]);
      // The page names the flight the orbit came from, as for a Falcon 9,
      // and the credit names SpaceX's figures.
      expect(result.display?.orbitTakenFrom?.name).toBe("Starship Flight 15");
      expect(JSON.stringify(result.record)).toContain(
        "SpaceX's figures via CelesTrak",
      );
      const display = result.display;
      if (display === undefined) throw new Error("No display.");
      const published = publishMission(
        {
          missionId: display.missionId,
          plan: result.plan,
          display,
          profile: STARSHIP_PROFILE,
        },
        {
          publishedAtMs: result.plan.tZeroMs - 3_600_000,
          revisions: FIRST_REVISIONS,
        },
      );
      expect(published.unfinished).toEqual([]);
      expect(published.withoutTrajectory).toEqual([]);
    },
  );
});
