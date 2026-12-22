// Flight 16 replayed as a generated mission: drawn only to staging before
// launch, or with Flight 15's orbit borrowed by rule 1, and, while it flies,
// after its payloads' deployment, given a full course from its own
// payloads' orbit, SpaceX's figures as CelesTrak republishes them, laid in
// at publish time with the stored record left as it was.

import { describe, expect, test } from "vitest";
import { parseMissionFile } from "../published-files/mission-file/parse";
import { parseStatusFile } from "../published-files/status-file/parse";
import { FIRST_REVISIONS, publishMission } from "../publishing/publish-mission";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import {
  FLIGHT_15_ORBIT,
  FLIGHTS,
  launchWithOrbit,
  measuredSoutheast,
  REFERENCES,
  STARSHIP_PROFILE,
  upcomingFlight,
} from "../testing/starship-flights";
import { drawAscentToStaging } from "./ascent-to-staging";
import {
  layLaunchDirectionAndOrbit,
  layOwnPostDeploymentOrbit,
} from "./lay-orbit";

const T_ZERO_MS = Date.parse(FLIGHTS[16].tZeroUtc);
/** Two hours after liftoff: the payloads deployed (T+1:15:10), the ship still flying. */
const PUBLISHED_AT_MS = T_ZERO_MS + 2 * 3_600_000;

/**
 * Flight 16's payloads' orbit after deployment, as SpaceX's figures give
 * it, rounded as Flight 15's record rounds them: the same 264 by 277 km at
 * 30.5°, the node on the pad's southeast pass. Derived values only.
 */
const OWN = measuredSoutheast(16, FLIGHT_15_ORBIT, "2026-291");

/** Flight 16 as the generation job stored it before launch, with no Starship to match or with Flight 15. */
function storedBeforeLaunch(borrowed: boolean) {
  const laid = layLaunchDirectionAndOrbit(
    upcomingFlight(16),
    {
      launchesWithMeasuredOrbits: borrowed ? [launchWithOrbit(15)] : [],
      starship: { returnSite: "Mechazilla", starlinkGroup: 31 },
    },
    REFERENCES,
  );
  if (laid.refused) throw new Error("Refused.");
  const staged = drawAscentToStaging(laid, {}, REFERENCES);
  if (staged.refused) throw new Error("Refused.");
  return staged;
}

describe.each([
  {
    before: "drawn only to staging",
    borrowed: false,
    file: "starlink-g31-3",
    figuresBy: "spacex",
  },
  {
    before: "with Flight 15's orbit borrowed",
    borrowed: true,
    file: "starlink-g31-3",
    figuresBy: "spacex",
  },
  {
    before:
      "drawn only to staging, once official first sets replace SpaceX's figures",
    borrowed: false,
    file: null,
    figuresBy: undefined,
  },
] as const)("Flight 16 $before", ({ borrowed, file, figuresBy }) => {
  const stored = storedBeforeLaunch(borrowed);
  const storedText = JSON.stringify(stored.record);
  const upgraded = layOwnPostDeploymentOrbit(
    { record: stored.record as never, plan: stored.plan },
    {
      measured: OWN,
      file,
      returnSite: "Mechazilla",
      publishedAtMs: PUBLISHED_AT_MS,
    },
    REFERENCES,
  );

  test("gets a full Predicted course while Active, named as from SpaceX's figures, the stored record unchanged", () => {
    expect(stored.plan.vehicles[0]?.plannedEnd?.kind).toBe(
      borrowed ? "fixed-site" : "drawn-to-separation",
    );
    if (upgraded.refused || !upgraded.laid || upgraded.display === undefined) {
      throw new Error(`Not laid: ${JSON.stringify(upgraded.reports)}`);
    }
    expect(JSON.stringify(stored.record)).toBe(storedText);
    expect(upgraded.reports.map(({ code }) => code)).toEqual([
      "orbit-corrected-from-measurement",
    ]);
    expect(upgraded.display.orbitTakenFrom).toBeUndefined();
    const published = publishMission(
      {
        missionId: upgraded.display.missionId,
        plan: upgraded.plan,
        display: upgraded.display,
        profile: STARSHIP_PROFILE,
      },
      { publishedAtMs: PUBLISHED_AT_MS, revisions: FIRST_REVISIONS },
    );
    expect(published.unfinished).toEqual([]);
    const [trajectoryText, missionText, statusText] = published.files;
    const mission = parseMissionFile(missionText.text);
    expect(mission.orbitFromMeasurement?.by).toBe("celestrak");
    expect(mission.orbitFromMeasurement?.figuresBy).toBe(figuresBy);
    expect(mission.drawnOnlyToStaging).toBeUndefined();
    expect(parseStatusFile(statusText.text).lifecycleState).toBe("Active");
    const trajectories = parseTrajectoryFile(trajectoryText.text).trajectories;
    expect(trajectories.map(({ vehicleId }) => vehicleId)).toEqual([
      "booster",
      "ship",
    ]);
    const kinds = new Set(
      trajectories.flatMap(({ phases }) =>
        phases.flatMap(({ points }) => points.map(({ label }) => label.kind)),
      ),
    );
    expect([...kinds]).toEqual(["Predicted"]);
    if (borrowed) {
      expect(upgraded.record).toMatchObject({
        targetOrbit: {
          correctedFrom: { similarLaunch: { name: "Starship Flight 15" } },
        },
      });
    }
  });
});

test.each([
  {
    figures: "from before T-zero, a pre-launch set,",
    measured: { ...OWN, epochMs: T_ZERO_MS - 60_000 },
  },
  {
    figures:
      "whose node lies 5° from the pad's pass at T-zero, another launch's,",
    measured: {
      ...OWN,
      ascendingNodeRightAscensionRad:
        OWN.ascendingNodeRightAscensionRad + (5 * Math.PI) / 180,
    },
  },
])(
  "figures $figures are not laid in and what is published is kept",
  ({ measured }) => {
    const stored = storedBeforeLaunch(false);
    const upgraded = layOwnPostDeploymentOrbit(
      { record: stored.record as never, plan: stored.plan },
      {
        measured,
        file: "starlink-g31-3",
        returnSite: "Mechazilla",
        publishedAtMs: PUBLISHED_AT_MS,
      },
      REFERENCES,
    );
    expect(upgraded.refused || upgraded.laid).toBe(false);
    expect(upgraded.reports.map(({ code }) => code)).toEqual([
      "orbit-not-corrected",
    ]);
  },
);
