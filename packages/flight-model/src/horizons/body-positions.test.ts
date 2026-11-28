// A permanent test of a body's positions in publishing (packages/
// flight-model/README.md, "The Moon's positions"): the Moon is refused when
// it is turned by other axes than Orion's, which would put them apart.

import { expect, test } from "vitest";
import moonArtemisIJson from "../../../../data/body-positions/artemis-i.json";
import trackedArtemisIJson from "../../../../data/tracked-positions/artemis-i.json";
import { readMissionDisplay } from "../publishing/mission-display";
import {
  FIRST_REVISIONS,
  publishMission,
  PublishingError,
} from "../publishing/publish-mission";
import { ARTEMIS_I } from "../testing/artemis";
import { readPlan } from "../testing/flight-15";
import { readBodyPositions } from "./body-positions";
import type { BodyPositions } from "./body-positions";
import { readTrackedPositions } from "./tracked-positions";

test("the Moon turned by other axes than the record's and Orion's is refused", () => {
  const plan = readPlan(ARTEMIS_I.record);
  const moon = readBodyPositions(moonArtemisIJson);
  const publish = (bodyPositions: BodyPositions) => () =>
    publishMission(
      {
        missionId: ARTEMIS_I.id,
        plan,
        display: readMissionDisplay(ARTEMIS_I.record, plan),
        profile: ARTEMIS_I.profile,
        trackedPositions: readTrackedPositions(trackedArtemisIJson),
        bodyPositions,
      },
      { publishedAtMs: Date.UTC(2026, 10, 18), revisions: FIRST_REVISIONS },
    );
  const [x, y, z] = moon.orientationAtTZero.xAxis;
  // The last digit of one component, as a file written from other reads of
  // the Moon would differ.
  const nudged: BodyPositions = {
    ...moon,
    orientationAtTZero: {
      ...moon.orientationAtTZero,
      xAxis: [x, y, z + Number.EPSILON],
    },
  };
  expect(publish(nudged)).toThrow(PublishingError);
  expect(publish(nudged)).toThrow(/other axes than the record's own/);
});
