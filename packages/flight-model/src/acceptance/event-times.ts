import { wholeMilliseconds } from "../trajectory/limits";
import type { MissionEvent, Trajectory } from "../trajectory/trajectory";
import type { AcceptanceTolerances } from "./tolerances";
import type { Violation } from "./violation";
import { exceeds, seconds } from "./violation";

/**
 * Every event falls at its published mission-clock time.
 *
 * A trajectory carries an event at a phase boundary: a phase that begins or
 * ends with the event names it as its `startEvent` or `endEvent`, and that
 * boundary must lie at the event's published time. A phase boundary is the
 * only carrier. An event with no change of motion, such as maximum dynamic
 * pressure, is carried by splitting the phase in force at the event's time:
 * the first part ends with the event and the second begins with it, sharing
 * the point at that time, often under the same phase name.
 *
 * So the trajectory must carry every event it is given that concerns its
 * vehicle, and must name no event that is not given for its vehicle. The
 * builder gives only the events a trajectory carries (`carriedEvents`),
 * which start at liftoff; events that only mark the mission clock, such as
 * propellant loading, are left out. At least one given event must concern
 * the vehicle, or nothing places its trajectory on the mission clock.
 */
export function eventTimeViolations(
  trajectory: Trajectory,
  publishedEvents: readonly MissionEvent[],
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const { vehicleId } = trajectory;
  // A vehicle's events have distinct names, so a map by name holds them all.
  const published = new Map<string, MissionEvent>();
  for (const event of publishedEvents) {
    if (event.vehicleIds.includes(vehicleId)) published.set(event.name, event);
  }
  if (published.size === 0) {
    return [
      {
        condition: "events",
        kind: "no-events",
        message: `No published event concerns vehicle "${vehicleId}", so nothing places its trajectory on the mission clock.`,
      },
    ];
  }

  const violations: Violation[] = [];
  const carried = new Set<string>();
  for (const phase of trajectory.phases) {
    const boundaries = [
      { eventName: phase.startEvent, point: phase.points[0], edge: "begins" },
      { eventName: phase.endEvent, point: phase.points.at(-1), edge: "ends" },
    ];
    for (const { eventName, point, edge } of boundaries) {
      if (eventName === undefined || point === undefined) continue;
      const event = published.get(eventName);
      if (event === undefined) {
        violations.push({
          condition: "events",
          kind: "unpublished-event",
          message: `Phase "${phase.name}" ${edge} with "${eventName}", which is not a published event of vehicle "${vehicleId}".`,
        });
        continue;
      }
      carried.add(eventName);
      // Judged with both times rounded to the millisecond, as the file writes
      // them, so a trajectory accepted before a round trip through the file
      // is accepted after it; half a millisecond of slack absorbs
      // floating-point noise in the tolerance, as for point spacing.
      const offsetMs =
        wholeMilliseconds(point.missionClockSeconds) -
        wholeMilliseconds(event.missionClockSeconds);
      if (
        exceeds(Math.abs(offsetMs), tolerances.eventTimeSeconds * 1000 + 0.5)
      ) {
        violations.push({
          condition: "events",
          kind: "event-time",
          message: `Phase "${phase.name}" ${edge} at ${seconds(point.missionClockSeconds)}, but "${eventName}" is published at ${seconds(event.missionClockSeconds)}.`,
        });
      }
    }
  }
  for (const event of published.values()) {
    if (!carried.has(event.name)) {
      violations.push({
        condition: "events",
        kind: "event-not-carried",
        message: `"${event.name}", published for vehicle "${vehicleId}" at ${seconds(event.missionClockSeconds)}, is carried by no phase boundary.`,
      });
    }
  }
  return violations;
}
