import type { Phase } from "../trajectory/trajectory";
import type { PhaseDraft } from "./flight";

/**
 * How far a draft's end may be from an event's published time and still be
 * at it: the drafts are flown to the plan's times exactly, so this only
 * absorbs arithmetic, far inside the file's millisecond.
 */
const SAME_TIME_SECONDS = 1e-6;

/**
 * Turns phase drafts into one vehicle's phases. A draft keeps the events at
 * its ends only where the vehicle's trajectory carries them, at that time;
 * two drafts meeting at no carried event, with the same name and frame,
 * become one phase. So vehicles flying together share the same points,
 * while each phase boundary carries only its own vehicle's events: the
 * ship flies through the booster's main engine cutoff in one ascent phase,
 * and Falcon Heavy's center core through its side boosters' main engine
 * cutoff, though its own has the same name.
 */
export function phasesOf(
  drafts: readonly PhaseDraft[],
  carried: ReadonlyMap<string, number>,
): readonly Phase[] {
  const carriedAt = (
    event: string | undefined,
    point: { readonly missionClockSeconds: number } | undefined,
  ): string | undefined => {
    if (event === undefined || point === undefined) return undefined;
    const time = carried.get(event);
    return time !== undefined &&
      Math.abs(time - point.missionClockSeconds) <= SAME_TIME_SECONDS
      ? event
      : undefined;
  };
  const phases: Phase[] = [];
  for (const draft of drafts) {
    const startEvent = carriedAt(draft.startEvent, draft.points[0]);
    const endEvent = carriedAt(draft.endEvent, draft.points.at(-1));
    const previous = phases.at(-1);
    if (
      previous !== undefined &&
      previous.endEvent === undefined &&
      startEvent === undefined &&
      previous.name === draft.name &&
      previous.frame === draft.frame
    ) {
      phases[phases.length - 1] = {
        ...previous,
        ...(endEvent === undefined ? {} : { endEvent }),
        points: [...previous.points, ...draft.points.slice(1)],
      };
      continue;
    }
    phases.push({
      name: draft.name,
      frame: draft.frame,
      ...(startEvent === undefined ? {} : { startEvent }),
      ...(endEvent === undefined ? {} : { endEvent }),
      points: draft.points,
    });
  }
  return phases;
}
