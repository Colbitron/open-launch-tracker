/**
 * The conditions of the acceptance bar, in the order the spec lists them,
 * and the glossary's rule that trajectories coincide before their vehicles
 * separate, which `coincidenceViolations` checks for a pair of trajectories.
 */
export type AcceptanceCondition =
  "events" | "start" | "end" | "plausibility" | "coincidence";

/** One way a trajectory falls short of the acceptance bar. */
export interface Violation {
  readonly condition: AcceptanceCondition;
  readonly kind:
    | "no-events"
    | "unpublished-event"
    | "event-time"
    | "event-not-carried"
    | "start-position"
    | "start-speed"
    | "end-position"
    | "end-speed"
    | "end-not-approximate"
    | "end-orbit"
    | "end-time"
    | "position-jump"
    | "speed-jump"
    | "point-spacing"
    | "acceleration"
    | "below-surface"
    | "not-coincident";
  /** What is wrong, where on the mission clock, and by how much. */
  readonly message: string;
}

/**
 * Whether a value is over its limit, written so that NaN counts as over:
 * every comparison in the acceptance bar goes through here, so that a number
 * that cannot be judged is reported rather than accepted.
 */
export function exceeds(value: number, limit: number): boolean {
  return !(value <= limit);
}

export function seconds(value: number): string {
  return `${value.toFixed(3)} s`;
}

export function meters(value: number): string {
  return `${value.toFixed(1)} m`;
}
