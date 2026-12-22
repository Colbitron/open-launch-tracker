// The in-flight upgrade's rules: when a flying Starship's post-deployment
// figures are asked for, how the index page names their file, and which
// sets are taken as the mission's. Every page and set here is invented.

import { starlinkGroupOfLaunchName } from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import { sitesOfDataFolder } from "../publisher/data-folder";
import type { SupplementalElementSet } from "./orbit-data";
import {
  batchLabelOfLaunchName,
  POST_DEPLOYMENT_ASK_INTERVAL_MS,
  postDeploymentAsk,
  postDeploymentFileFromIndex,
  postDeploymentOrbit,
} from "./post-deployment";

const T_ZERO_MS = Date.parse("2026-12-21T21:13:56Z");
const DEPLOYING_MS = T_ZERO_MS + 2087_000;
const DEPLOYED_MS = T_ZERO_MS + 4510_000;
const HOUR_MS = 3_600_000;
const PAD = sitesOfDataFolder().sites.get("starbase-pad-2");
if (PAD === undefined) throw new Error("No Starbase Pad 2.");
/** Flight 16's deployment as its timeline plans it, and the pad. */
const FLIGHT = {
  batchLabel: "G31-3",
  pad: PAD,
  tZeroMs: T_ZERO_MS,
  deploymentStartMs: DEPLOYING_MS,
  deploymentEndMs: DEPLOYED_MS,
  nowMs: T_ZERO_MS + 3 * HOUR_MS,
};

const INDEX = `<table>
<tr><td>Starlink G31-2 (Post-Deployment)</td><td><a href="sup-gp.php?FILE=starlink-g31-2&amp;FORMAT=csv">CSV</a></td></tr>
<tr><td>Starlink G31-3 (Pre-Launch)</td><td><a href="sup-gp.php?FILE=starlink-g31-3-pre&amp;FORMAT=csv">CSV</a></td></tr>
<tr><td>Starlink G31-3 (Post-Deployment)</td><td><a href="sup-gp.php?FILE=starlink-g31-3&amp;FORMAT=csv">CSV</a></td></tr>
</table>`;

/** An invented set for the batch, about 262 by 276 km at 30.6°, its plane over the pad at T-zero unless moved. */
function set(
  name: string,
  epochMs: number,
  nodeMovedDegrees = 0,
): SupplementalElementSet {
  return {
    kind: "supplemental",
    name,
    internationalDesignator: "2026-999B",
    catalogNumber: 999_001,
    epochMs,
    meanMotionRevPerDay: 16.018,
    eccentricity: 0.0011,
    inclinationDegrees: 30.6,
    ascendingNodeRightAscensionDegrees: 188.9 + nodeMovedDegrees,
    dataSource: "INVENTED-SV",
  } as SupplementalElementSet;
}

test.each([
  {
    rule: "nothing before the planned deployment ends",
    got: postDeploymentAsk(
      {
        tZeroMs: T_ZERO_MS,
        deploymentEndMs: DEPLOYED_MS,
        lastAskedAt: null,
        found: false,
        pendingFile: null,
      },
      DEPLOYED_MS - 1,
    ).ask,
    want: "nothing",
  },
  {
    rule: "the index once it has ended",
    got: postDeploymentAsk(
      {
        tZeroMs: T_ZERO_MS,
        deploymentEndMs: DEPLOYED_MS,
        lastAskedAt: null,
        found: false,
        pendingFile: null,
      },
      DEPLOYED_MS,
    ).ask,
    want: "index",
  },
  {
    rule: "nothing within 2 hours 10 minutes of the last ask",
    got: postDeploymentAsk(
      {
        tZeroMs: T_ZERO_MS,
        deploymentEndMs: DEPLOYED_MS,
        lastAskedAt: DEPLOYED_MS,
        found: false,
        pendingFile: null,
      },
      DEPLOYED_MS + POST_DEPLOYMENT_ASK_INTERVAL_MS - 1,
    ).ask,
    want: "nothing",
  },
  {
    rule: "the file the index named, at the next run",
    got: postDeploymentAsk(
      {
        tZeroMs: T_ZERO_MS,
        deploymentEndMs: DEPLOYED_MS,
        lastAskedAt: DEPLOYED_MS,
        found: false,
        pendingFile: "starlink-g31-3",
      },
      DEPLOYED_MS + 900_000,
    ).ask,
    want: "file",
  },
  {
    rule: "nothing once found",
    got: postDeploymentAsk(
      {
        tZeroMs: T_ZERO_MS,
        deploymentEndMs: DEPLOYED_MS,
        lastAskedAt: null,
        found: true,
        pendingFile: null,
      },
      DEPLOYED_MS + 10 * HOUR_MS,
    ).ask,
    want: "nothing",
  },
  {
    rule: "the index up to 48 hours after T-zero, Active or Ended",
    got: postDeploymentAsk(
      {
        tZeroMs: T_ZERO_MS,
        deploymentEndMs: DEPLOYED_MS,
        lastAskedAt: null,
        found: false,
        pendingFile: null,
      },
      T_ZERO_MS + 48 * HOUR_MS - 1,
    ).ask,
    want: "index",
  },
  {
    rule: "nothing from 48 hours after T-zero",
    got: postDeploymentAsk(
      {
        tZeroMs: T_ZERO_MS,
        deploymentEndMs: DEPLOYED_MS,
        lastAskedAt: null,
        found: false,
        pendingFile: null,
      },
      T_ZERO_MS + 48 * HOUR_MS,
    ).ask,
    want: "nothing",
  },
  {
    rule: "the batch label from Launch Library 2's name",
    got: batchLabelOfLaunchName("Starlink Group 31-3 (Starship Flight 16)"),
    want: "G31-3",
  },
  {
    rule: "the index's post-deployment file for the batch, never the pre-launch one",
    got: postDeploymentFileFromIndex(INDEX, "G31-3"),
    want: { file: "starlink-g31-3" },
  },
  {
    rule: "no file for a batch the index does not list yet",
    got: "none" in postDeploymentFileFromIndex(INDEX, "G31-4"),
    want: true,
  },
  {
    rule: "no batch and no group from a name with two batches",
    got: [
      batchLabelOfLaunchName("Starlink Group 31-3 and Starlink Group 15-21"),
      batchLabelOfLaunchName("Starlink Group 31-3 and 15-21"),
      starlinkGroupOfLaunchName("Starlink Groups 31-3 and 15-21"),
    ],
    want: [undefined, undefined, undefined],
  },
  {
    rule: "of several files in the batch's row, the one named for it alone",
    got: postDeploymentFileFromIndex(
      INDEX.replace(
        '<a href="sup-gp.php?FILE=starlink-g31-3&amp;FORMAT=csv">',
        '<a href="sup-gp.php?FILE=starlink-g31-3b1&amp;FORMAT=csv">B1</a> $&',
      ),
      "G31-3",
    ),
    want: { file: "starlink-g31-3" },
  },
  {
    rule: "the batch's sets within the deployment give the orbit",
    got:
      "measured" in
      postDeploymentOrbit(
        [
          set("STARLINK-G31-3 SINGLE", T_ZERO_MS + HOUR_MS),
          set("STARLINK-G31-2 SINGLE", T_ZERO_MS + HOUR_MS),
        ],
        FLIGHT,
      ),
    want: true,
  },
  {
    rule: "a set from before T-zero is taken as pre-launch, and nothing is kept",
    got:
      "none" in
      postDeploymentOrbit(
        [set("STARLINK-G31-3 SINGLE", T_ZERO_MS - HOUR_MS)],
        FLIGHT,
      ),
    want: true,
  },
  {
    rule: "a set from before the deployment starts is not kept",
    got:
      "none" in
      postDeploymentOrbit(
        [set("STARLINK-G31-3 SINGLE", T_ZERO_MS + 20 * 60_000)],
        FLIGHT,
      ),
    want: true,
  },
  {
    rule: "a set from more than 3 hours after the deployment ends is not kept",
    got:
      "none" in
      postDeploymentOrbit(
        [set("STARLINK-G31-3 SINGLE", DEPLOYED_MS + 3 * HOUR_MS + 1000)],
        { ...FLIGHT, nowMs: T_ZERO_MS + 24 * HOUR_MS },
      ),
    want: true,
  },
  {
    rule: "a set whose plane is 5° from the pad's pass at T-zero, another launch's, is not kept",
    got:
      "none" in
      postDeploymentOrbit(
        [set("STARLINK-G31-3 SINGLE", T_ZERO_MS + HOUR_MS, 5)],
        FLIGHT,
      ),
    want: true,
  },
])("$rule", ({ got, want }) => {
  expect(got).toEqual(want);
});
