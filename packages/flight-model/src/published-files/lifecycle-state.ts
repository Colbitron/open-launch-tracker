/**
 * A mission's lifecycle state (product.md, "Mission lifecycle"): Upcoming
 * before liftoff, Active from T-zero until we stop refreshing it, and Ended
 * after. A closed set: a later version of a file may add a state, and raises
 * its version to do so.
 */
export const LIFECYCLE_STATES = ["Upcoming", "Active", "Ended"] as const;

export type LifecycleState = (typeof LIFECYCLE_STATES)[number];
