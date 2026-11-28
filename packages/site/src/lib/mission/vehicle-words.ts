// What is said of a vehicle, in words: one place for the text view and the
// announcements, so both say the same of it in every way of viewing.
//
// In a preview a vehicle that the plan takes to the end of its trajectory
// ahead of live (`endAheadOfLive`, text-view.ts) is said to be there in
// the plan, by this moment: plainly, "At rest at the end of its
// trajectory" would read as a landing that happened. A vehicle already at
// or past its end at the live moment is said as it always is, and so is
// one reported lost, which is a report of what happened.
import type { Formatters, UnitSystem } from "#lib/format.js";
import { nameFromMessages } from "#lib/i18n.js";
import type { Translator } from "#lib/i18n.js";
import { missionClockText } from "#lib/mission-clock-text.js";
import {
  lossTimedByTrajectory,
  reporterWords,
} from "#lib/mission/loss-words.js";
import { positionMessage } from "#lib/mission/position-words.js";
import { readingsKind } from "#lib/mission/text-view.js";
import type { VehicleStatus } from "#lib/mission/text-view.js";

/** A vehicle with a position: at its start, flying, or at rest. */
type Placed = Extract<
  VehicleStatus,
  { readonly state: "at-start" | "flying" | "at-rest" }
>;

/**
 * A distance said roughly, in whole kilometers or miles, such as "75 km"
 * or "47 mi": how far from where it is shown a vehicle on a droneship may
 * be, a figure known only roughly.
 */
export function roughDistance(
  formats: Formatters,
  units: UnitSystem,
): (meters: number) => string {
  const unitM = units === "metric" ? 1000 : 1609.344;
  return (meters) =>
    formats.distance(Math.max(1, Math.round(meters / unitM)) * unitM, units);
}

/**
 * What stands in the place of a vehicle's phase: the phase in force, or
 * where it stands outside its trajectory. On a droneship whose position is
 * given within a distance, `distance` says it (`roughDistance`); without
 * one the distance is left out.
 */
export function phaseWords(
  t: Translator,
  status: Placed,
  distance?: (meters: number) => string,
): string {
  if (status.state === "at-start") return t("textView.atStart");
  if (status.state === "at-rest") {
    if (status.onDroneship === true) {
      if (status.withinM !== undefined && distance !== undefined) {
        const within = distance(status.withinM);
        return status.endAheadOfLive
          ? t("textView.atRestOnDroneshipWithinInPlan", { within })
          : t("textView.atRestOnDroneshipWithin", { within });
      }
      return status.endAheadOfLive
        ? t("textView.atRestOnDroneshipInPlan")
        : t("textView.atRestOnDroneship");
    }
    return status.endAheadOfLive
      ? t("textView.atRestInPlan")
      : t("textView.atRest");
  }
  const name = status.phaseName ?? "";
  return nameFromMessages(t, "phase", name, name);
}

/** What is said of a vehicle past the end of a trajectory that does not end at rest. */
export function pastEndWords(
  t: Translator,
  status: Extract<VehicleStatus, { readonly state: "past-end" }>,
): string {
  return status.endAheadOfLive
    ? t("textView.pastEndInPlan")
    : t("textView.pastEnd");
}

/**
 * One announced line of vehicles of which the same is now said. `planned`
 * marks a line of a preview (announcements.ts): what is said of a moment
 * that has not happened is said as the plan, or, for a Tracked position,
 * as projected from its last measurement (`readingsKind`). `units`, the
 * viewer's, say a distance where one is said (`phaseWords`).
 */
export function vehiclesLineWords(
  t: Translator,
  formats: Formatters,
  line: {
    readonly vehicles: readonly string[];
    readonly status: Exclude<VehicleStatus, { readonly state: "unknown" }>;
    readonly planned?: true | undefined;
    readonly units?: UnitSystem | undefined;
  },
): string {
  const { status } = line;
  const vehicles = [...line.vehicles];
  if (status.state === "before-start") {
    return t("announce.vehiclesBeforeStart", { vehicles });
  }
  if (status.state === "past-end") {
    return status.endAheadOfLive
      ? t("announce.vehiclesPastEndInPlan", { vehicles })
      : t("announce.vehiclesPastEnd", { vehicles });
  }
  if (status.state === "lost") {
    // Vehicles share a line only for the same loss: the same time and the
    // same source. A hand correction's time is said as where the trajectory
    // ends, not as the reporter's (`lossTimedByTrajectory`).
    return t(
      lossTimedByTrajectory(status.loss)
        ? "announce.vehiclesLostByCorrection"
        : "announce.vehiclesLost",
      {
        vehicles,
        reporter: reporterWords(t, status.loss.reportedBy),
        clock: missionClockText(t, formats, status.loss.missionClockSeconds),
      },
    );
  }
  const position = t(positionMessage(status.label));
  if (status.state === "at-rest" && status.endAheadOfLive) {
    return t("announce.vehiclesAtRestInPlan", { vehicles, position });
  }
  const message = {
    "as-known": "announce.vehiclePhase",
    planned: "announce.vehiclePhasePlanned",
    projected: "announce.vehiclePhaseProjected",
  } as const;
  return t(message[readingsKind(line.planned === true, status.label)], {
    vehicles,
    phase: phaseWords(
      t,
      status,
      line.units === undefined ? undefined : roughDistance(formats, line.units),
    ),
    position,
  });
}
