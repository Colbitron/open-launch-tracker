// Which vehicles Launch Library 2 reports did not get to their planned end,
// from the stored launch matched to a mission: a landing attempted and not
// successful, or a launch whose status is a failure. Pure. The publisher
// then draws each such vehicle only as far as staging, and the mission
// file says what was reported and by whom (live-mode.md, "Holds, scrubs
// and failures"). Nothing more is read into the report: an unsuccessful
// landing does not say whether the vehicle was destroyed or came down
// intact elsewhere, so no loss, time or place is published from it.

import type { MissionPlan } from "../plan/mission-plan";
import type { ReportedNotSuccessful } from "../published-files/mission-file/mission-description";

/**
 * What the rule reads of a Launch Library 2 launch, as the Convex job
 * stores it (`LaunchLibrary2Launch`): its status's id, and each stage's
 * list and landing.
 */
export interface LaunchLibrary2LaunchReport {
  readonly status: { readonly id: number };
  readonly stages: readonly {
    readonly stageKind: "launcherStage" | "spacecraftStage";
    readonly landing: {
      readonly attempted: boolean;
      readonly succeeded: boolean | null;
    } | null;
  }[];
}

// Launch Library 2's "Launch Failure". A partial failure is not acted on:
// it names nothing that failed, and no saved answer shows its id.
const FAILURE = 4;

/**
 * The vehicle each of Launch Library 2's stage lists is, by rocket, where
 * the launch has exactly one stage in that list. Falcon Heavy's launcher
 * stages are three, and nothing says which is which, so none is matched.
 */
const STAGE_VEHICLES: ReadonlyMap<
  string,
  Partial<Record<"launcherStage" | "spacecraftStage", string>>
> = new Map([
  ["Falcon 9", { launcherStage: "booster" }],
  ["Starship", { launcherStage: "booster", spacecraftStage: "ship" }],
]);

/** The rocket's own vehicles, which have a course to their planned end. */
const ROCKET_KINDS: ReadonlySet<string> = new Set([
  "booster",
  "upper-stage",
  "ship",
]);

/**
 * The vehicles of `plan` that `launch` reports did not get to their
 * planned end, in the order of the plan's vehicles:
 *
 * - a vehicle whose matched stage's landing was attempted and is
 *   `success: false`, as `landing-not-successful`;
 * - with the launch's status "Launch Failure", every other
 *   booster, upper stage or ship with a planned end, unless its matched
 *   landing is reported successful, as `launch-failure`.
 *
 * A landing whose success is `null` is no report, and nothing is done for
 * it. A vehicle with a hand correction, or one the record says reached its
 * planned end, is left out: a record's hand facts win. Vehicles already
 * drawn only to staging, or with no planned end, are left out too, since
 * nothing of their course is drawn past staging.
 */
export function reportedNotSuccessful(
  plan: MissionPlan,
  launch: LaunchLibrary2LaunchReport,
  heldByHand: ReadonlySet<string>,
): readonly ReportedNotSuccessful[] {
  const matched = new Map<string, boolean | null>();
  const ofRocket = STAGE_VEHICLES.get(plan.rocket) ?? {};
  for (const stageKind of ["launcherStage", "spacecraftStage"] as const) {
    const vehicleId = ofRocket[stageKind];
    const stages = launch.stages.filter((s) => s.stageKind === stageKind);
    const [only] = stages;
    if (vehicleId === undefined || only === undefined || stages.length > 1) {
      continue;
    }
    matched.set(
      vehicleId,
      only.landing?.attempted === true ? only.landing.succeeded : null,
    );
  }
  const launchFailed = launch.status.id === FAILURE;
  return plan.vehicles.flatMap((vehicle): ReportedNotSuccessful[] => {
    const { id, kind, plannedEnd } = vehicle;
    if (
      !ROCKET_KINDS.has(kind) ||
      plannedEnd === undefined ||
      plannedEnd.kind === "drawn-to-separation" ||
      heldByHand.has(id)
    ) {
      return [];
    }
    const landing = matched.get(id);
    if (landing === false) {
      return [
        {
          vehicleId: id,
          reported: "landing-not-successful",
          reportedBy: "launch-library-2",
        },
      ];
    }
    if (launchFailed && landing !== true) {
      return [
        {
          vehicleId: id,
          reported: "launch-failure",
          reportedBy: "launch-library-2",
        },
      ];
    }
    return [];
  });
}
