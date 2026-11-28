// A mission's lifecycle state at an instant, by the rule in product.md
// ("Mission lifecycle"), worked out from what a mission record holds: the
// plan's event times and its hand corrections, with the maintainer's
// word from the settings file over it where there is one: a mission kept
// Active, or ended at a stated moment.

import type { MissionPlan } from "../plan/mission-plan";
import type { LifecycleOverride } from "../plan/settings";
import type { LifecycleState } from "../published-files/lifecycle-state";

/**
 * The kinds of vehicle that are a rocket's own, which are "always shown
 * until they land or re-enter" (product.md, "What is followed"): their
 * flights decide when a mission ends, and their last planned event ends
 * its live window (GLOSSARY.md, "Live window").
 */
export const ROCKET_VEHICLE_KINDS: ReadonlySet<string> = new Set([
  "booster",
  "upper-stage",
  "ship",
]);

/** The last planned event of any of the vehicles, on the mission clock. */
function lastPlannedEventSeconds(
  plan: MissionPlan,
  vehicleIds: ReadonlySet<string>,
): number | undefined {
  let last: number | undefined;
  for (const event of plan.events) {
    if (event.vehicleIds.some((id) => vehicleIds.has(id))) {
      last = Math.max(last ?? -Infinity, event.missionClockSeconds);
    }
  }
  return last;
}

/**
 * The mission-clock time at which the live window ends: the last planned
 * event of the mission's boosters, stages and ships, never before T-zero.
 * An event planned and not flown still counts: the window is set by the
 * plan. The mission page works out the same from the published files.
 */
export function liveWindowEndMissionClockSeconds(plan: MissionPlan): number {
  const rocket = new Set(
    plan.vehicles
      .filter(({ kind }) => ROCKET_VEHICLE_KINDS.has(kind))
      .map(({ id }) => id),
  );
  return Math.max(0, lastPlannedEventSeconds(plan, rocket) ?? 0);
}

/**
 * The mission-clock time by which nothing the mission shows is still
 * flying, as far as a mission record can tell. product.md: "every booster,
 * stage and ship has landed, re-entered or passed the last event planned
 * for it". A record holds no measurement, so each of those vehicles is
 * taken to fly until the last event planned for it, or, where a hand
 * correction ends its flight sooner, until the correction's end. The
 * mission-clock time of T-zero is the earliest it can be.
 *
 * Payload batches are shown once, at their deployment, and are never
 * followed, so they do not count; the vehicle that deployed one does, and
 * its deployment is among its own events. A payload of the `payload` kind
 * counts where its record gives its splashdown, as Artemis I's and II's
 * give Orion's: it flies until that event, product.md's "every followed
 * payload has landed", and a payload with a splashdown is published only
 * Followed (`publishMission` refuses it without Tracked positions). Any
 * other payload does not count, Followed or not: the rule reads the plan
 * alone, which holds no re-entry or destination for a payload, and
 * Roman's, its arrival at L2, is none of its record's events. So a
 * mission whose followed payload flies on with a Tracked trajectory and
 * no splashdown, as Roman does, is Ended by the rule at its rocket's last
 * planned event, and only its settings entry keeps it Active. An event
 * that concerns only payloads does not otherwise extend the mission.
 * Counting a Followed payload's re-entry or destination (product.md,
 * "Mission lifecycle") is not built.
 */
export function flightsEndMissionClockSeconds(plan: MissionPlan): number {
  let end = 0;
  for (const vehicle of plan.vehicles) {
    if (vehicle.splashdown !== undefined) {
      const { event } = vehicle.splashdown;
      const splashdown = plan.events.find(
        ({ name, vehicleIds }) =>
          name === event && vehicleIds.includes(vehicle.id),
      );
      end = Math.max(end, splashdown?.missionClockSeconds ?? 0);
      continue;
    }
    if (!ROCKET_VEHICLE_KINDS.has(vehicle.kind)) continue;
    const planned = lastPlannedEventSeconds(plan, new Set([vehicle.id]));
    const corrected = plan.handCorrections.find(
      ({ vehicleId }) => vehicleId === vehicle.id,
    )?.endMissionClockSeconds;
    const flies = Math.min(planned ?? 0, corrected ?? Infinity);
    end = Math.max(end, flies);
  }
  return end;
}

/**
 * A mission's lifecycle state at `atMs`, in UTC milliseconds since the Unix
 * epoch: Upcoming before T-zero; from T-zero, Active until it ends, and
 * Ended from then on. It ends:
 *
 * - with no override, `flightsEndMissionClockSeconds` after T-zero;
 * - kept Active by the settings file (`keep-active`), never, for as long
 *   as the entry stands;
 * - ended by the settings file (`end`), at its `endsAtMs`, before or
 *   after the moment the rule alone gives.
 *
 * Before T-zero a mission is Upcoming whatever the settings file says: an
 * override is of a mission that has lifted off.
 */
export function lifecycleStateAt(
  plan: MissionPlan,
  atMs: number,
  override?: LifecycleOverride,
): LifecycleState {
  if (atMs < plan.tZeroMs) return "Upcoming";
  if (override?.kind === "keep-active") return "Active";
  const endsAtMs =
    override?.kind === "end"
      ? override.endsAtMs
      : plan.tZeroMs + flightsEndMissionClockSeconds(plan) * 1000;
  return atMs >= endsAtMs ? "Ended" : "Active";
}
