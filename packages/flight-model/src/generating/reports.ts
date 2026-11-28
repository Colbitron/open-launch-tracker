import type { TimelineEntryReference } from "./timelines";

/**
 * What a report means for the mission:
 *
 * - `left-out`: the entry is not made an event; the rest of the mission is
 *   generated as usual.
 * - `refused`: the mission is held for the maintainer, for a rule the plan
 *   reader enforces, a rule of the trajectory builder's that the events
 *   already break, a fault in the timeline that the generator holds by
 *   its own rule, or, when its record is assembled, a fact the record
 *   needs that the inputs do not give, or, when hand facts are laid over
 *   it, an overlay item that no longer fits it, or, when its outcomes are
 *   added, a record the readers then refuse (the README of this package
 *   says which code is which).
 *   Nothing is repaired.
 * - `note`: for the maintainer to know; nothing is left out.
 */
export type ReportSeverity = "left-out" | "refused" | "note";

/** Every code `generateEvents` reports, with its severity, which never varies. */
export const REPORT_SEVERITIES = {
  // An entry left out, and why.
  "unmapped-wording": "left-out",
  "unmapped-launch-library-2-type": "left-out",
  "time-not-in-a-listed-form": "left-out",
  "carried-event-before-liftoff": "left-out",
  "no-vehicle-of-its-kind": "left-out",
  "unnumbered-engine-start-out-of-place": "left-out",
  "ship-landing-burn-start-out-of-place": "left-out",
  "single-time-burn-has-an-end": "left-out",
  "landing-flip-before-landing-burn": "left-out",
  // The mission held.
  "unknown-rocket": "refused",
  "event-not-in-the-catalog": "refused",
  "wording-repeated": "refused",
  "same-event-twice-for-a-vehicle": "refused",
  "carried-events-in-one-millisecond": "refused",
  "times-out-of-order": "refused",
  "not-one-separation": "refused",
  "no-liftoff": "refused",
  "engine-start-without-cutoff": "refused",
  "engine-cutoff-without-start": "refused",
  "engine-cutoff-before-start": "refused",
  // For the maintainer to know.
  "timeline-missing": "note",
  "matched-by-pattern": "note",
  "timeline-ends-at-engine-start": "note",
  "liftoff-added-at-t-zero": "note",
  "events-from-launch-library-2": "note",
  "launch-library-2-timeline-not-used": "note",
} as const satisfies Readonly<Record<string, ReportSeverity>>;

/**
 * The codes `assembleMissionRecord` adds to `generateEvents`'s, when it
 * assembles a mission's record, with their severities, which never vary.
 */
export const ASSEMBLY_REPORT_SEVERITIES = {
  // The mission held: the record needs a fact the inputs do not give, or a
  // reader refuses the record.
  "unknown-launch-site": "refused",
  "no-t-zero": "refused",
  "no-mission-name": "refused",
  "no-event-to-show-the-batch-at": "refused",
  "refused-by-a-reader": "refused",
  // For the maintainer to know.
  "spacex-status-not-final": "note",
  "spacex-title-repeated": "note",
  // No planned return from SpaceX's return site, and why.
  "return-site-not-read": "note",
  "landing-zone-not-named": "note",
  "return-site-disagrees-with-the-timeline": "note",
} as const satisfies Readonly<Record<string, ReportSeverity>>;

/**
 * The codes `applyOverlay` reports when it lays a mission's hand facts over
 * its generated record, with their severities, which never vary. Each holds
 * the mission back: an overlay item is never dropped or applied in part.
 */
export const OVERLAY_REPORT_SEVERITIES = {
  "overlay-for-another-mission": "refused",
  "overlay-orphaned": "refused",
  "overlay-item-ambiguous": "refused",
  "overlay-refused-by-a-reader": "refused",
} as const satisfies Readonly<Record<string, ReportSeverity>>;

/**
 * The codes `addLaunchLibrary2Outcomes` reports when it gives a mission's
 * outcomes from its Launch Library 2 launch, with their severities, which
 * never vary. Each note is an outcome not given, or given only for people,
 * and why; nothing is guessed, and the rest of the record stands. Only a
 * record the readers refuse holds the mission back.
 */
export const OUTCOME_REPORT_SEVERITIES = {
  // The mission held.
  "outcomes-refused-by-a-reader": "refused",
  // An outcome not given, and why.
  "launch-not-read": "note",
  "launch-not-final": "note",
  "launch-failure-names-no-vehicle": "note",
  "landing-succeeded-in-a-failed-launch": "note",
  "stage-not-matched": "note",
  "landing-success-not-given": "note",
  "no-planned-end-point": "note",
  "landing-place-not-matched": "note",
  "landing-place-needs-a-judgment": "note",
  "planned-landing-not-attempted": "note",
  "landing-not-planned": "note",
  "planned-return-not-read": "note",
  "outcome-held-by-hand": "note",
  // An outcome given for people that the published files do not carry.
  "outcome-needs-a-hand-correction": "note",
} as const satisfies Readonly<Record<string, ReportSeverity>>;

/**
 * The codes `drawAscentToStaging` reports when it applies rule 3, the
 * ascent only as far as staging, to a generated record, with their
 * severities, which never vary. Each note says whether the ascent was
 * drawn, and if not why; the mission then keeps its events alone. Only a
 * record the readers refuse holds the mission back.
 */
export const ASCENT_REPORT_SEVERITIES = {
  // The mission held.
  "ascent-refused-by-a-reader": "refused",
  // The ascent drawn.
  "ascent-drawn-to-staging": "note",
  // The ascent not drawn, and why.
  "ascent-not-drawn-plan-given": "note",
  "ascent-not-drawn-no-staging": "note",
  "ascent-not-drawn-no-heading": "note",
  "ascent-not-drawn-not-buildable": "note",
} as const satisfies Readonly<Record<string, ReportSeverity>>;

/**
 * The codes `layLaunchDirectionAndOrbit` reports when it applies rules 1
 * and 2, a similar launch's measured orbit and the table of known orbits,
 * to a generated record, with their severities, which never vary. Each
 * note says which rule was laid in, or why one found something and was not
 * applied; a record neither rule is laid into is left for rule 3. Only a
 * record the readers refuse holds the mission back.
 */
export const ORBIT_REPORT_SEVERITIES = {
  // The mission held.
  "orbit-refused-by-a-reader": "refused",
  // A rule laid in.
  "orbit-laid-from-similar-launch": "note",
  "orbit-laid-from-known-orbit": "note",
  // A rule not laid in, and why.
  "orbit-not-laid-plan-given": "note",
  "similar-launch-not-used": "note",
  "known-orbit-not-used": "note",
  "orbit-not-laid-not-buildable": "note",
} as const satisfies Readonly<Record<string, ReportSeverity>>;

/**
 * The codes `correctOrbitFromMeasurement` reports when it corrects a flown
 * mission's second stage's target orbit from its own payloads' measured
 * orbit, with their severities, which never vary. Neither holds the
 * mission back: a record not corrected is kept as it was.
 */
export const CORRECTION_REPORT_SEVERITIES = {
  "orbit-corrected-from-measurement": "note",
  "orbit-not-corrected": "note",
} as const satisfies Readonly<Record<string, ReportSeverity>>;

export type ReportCode =
  | keyof typeof REPORT_SEVERITIES
  | keyof typeof ASSEMBLY_REPORT_SEVERITIES
  | keyof typeof OVERLAY_REPORT_SEVERITIES
  | keyof typeof OUTCOME_REPORT_SEVERITIES
  | keyof typeof ASCENT_REPORT_SEVERITIES
  | keyof typeof ORBIT_REPORT_SEVERITIES
  | keyof typeof CORRECTION_REPORT_SEVERITIES;

const SEVERITIES: Readonly<Record<ReportCode, ReportSeverity>> = {
  ...REPORT_SEVERITIES,
  ...ASSEMBLY_REPORT_SEVERITIES,
  ...OVERLAY_REPORT_SEVERITIES,
  ...OUTCOME_REPORT_SEVERITIES,
  ...ASCENT_REPORT_SEVERITIES,
  ...ORBIT_REPORT_SEVERITIES,
  ...CORRECTION_REPORT_SEVERITIES,
};

/** One finding of the generator, for the maintainer. */
export interface GenerationReport {
  readonly code: ReportCode;
  readonly severity: ReportSeverity;
  /** The entries it concerns, in the order listed; none for the whole mission. */
  readonly entries: readonly TimelineEntryReference[];
  /** The vehicles it concerns, where it concerns some. */
  readonly vehicleIds: readonly string[];
  readonly message: string;
}

export function report(
  code: ReportCode,
  message: string,
  {
    entries = [],
    vehicleIds = [],
  }: {
    readonly entries?: readonly TimelineEntryReference[];
    readonly vehicleIds?: readonly string[];
  } = {},
): GenerationReport {
  return {
    code,
    severity: SEVERITIES[code],
    entries,
    vehicleIds,
    message,
  };
}
