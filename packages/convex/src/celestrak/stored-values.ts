/**
 * Convex validators for what the CelesTrak job stores. The schema and the
 * functions' arguments share them. The type checks at the end keep each
 * validator in step with the type it stores.
 */
import { v, type Infer } from "convex/values";
import type {
  StoredMeasuredOrbit,
  StoredStarshipOrbit,
} from "./measured-orbit";
import type { LaunchQueryState } from "./orbit-data-job";
import type { OfficialElementSet } from "./orbit-data";
import type { GpQuery } from "./requests";
import type { SkipReason } from "./skip-rule";

export const launchQueryStateValidator = v.union(
  v.literal("asking"),
  v.literal("haveData"),
  v.literal("noData"),
  v.literal("unreadable"),
  v.literal("gaveUp"),
  v.literal("skipped"),
);

/** Which GP query gave an answer: `first` (`gp-first.php`) or `latest` (`gp.php`). */
export const gpQueryValidator = v.union(
  v.literal("first"),
  v.literal("latest"),
);

/** Why the skip rule skipped a launch, and when the job recorded it. */
export const skipValidator = v.object({
  kind: v.union(v.literal("classified"), v.literal("suborbital")),
  reason: v.string(),
  at: v.number(),
});

/** An official element set as the reader gives it. */
export const officialElementSetValidator = v.object({
  kind: v.literal("official"),
  name: v.string(),
  internationalDesignator: v.string(),
  catalogNumber: v.number(),
  epochMs: v.number(),
  meanMotionRevPerDay: v.number(),
  eccentricity: v.number(),
  inclinationDegrees: v.number(),
  ascendingNodeRightAscensionDegrees: v.number(),
  argumentOfPericenterDegrees: v.number(),
  meanAnomalyDegrees: v.number(),
  bstarPerEarthRadius: v.number(),
});

/**
 * One launch's measured orbit (`StoredMeasuredOrbit` in measured-orbit.ts),
 * the fields of `celestrakMeasuredOrbits` but when it was made.
 */
export const measuredOrbitFields = {
  designator: v.string(),
  launchId: v.string(),
  query: v.literal("first"),
  tZeroMs: v.number(),
  spacexLink: v.union(v.string(), v.null()),
  name: v.union(v.string(), v.null()),
  padSiteId: v.union(v.string(), v.null()),
  measured: v.union(
    v.object({
      launchDesignator: v.string(),
      perigeeAltitudeM: v.number(),
      apogeeAltitudeM: v.number(),
      inclinationRad: v.number(),
      ascendingNodeRightAscensionRad: v.number(),
      epochMs: v.number(),
      elementSetCount: v.number(),
    }),
    v.null(),
  ),
  notUsable: v.union(v.string(), v.null()),
};

/**
 * The fields of `celestrakStarshipOrbits`, a Starship flight's orbit from
 * SpaceX's post-deployment figures, with what rule 1 compares a Starship
 * by, but when it was made (`StoredStarshipOrbit`).
 */
export const starshipOrbitFields = {
  designator: v.string(),
  launchId: v.string(),
  tZeroMs: v.number(),
  spacexLink: v.string(),
  name: v.string(),
  padSiteId: v.string(),
  supplementalFile: v.string(),
  measured: measuredOrbitFields.measured.members[0],
  starship: v.object({
    starlinkGroup: v.number(),
    returnSite: v.union(v.string(), v.null()),
    eventsAfterLiftoff: v.array(v.string()),
    deorbitBurnStartSeconds: v.optional(v.number()),
  }),
};

export const starshipOrbitValidator = v.object(starshipOrbitFields);

export const measuredOrbitValidator = v.object(measuredOrbitFields);

// Each validator must accept exactly the type it stores: this type fails to
// compile when one drifts from its type.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type StoredValueChecks = [
  Assert<Same<Infer<typeof launchQueryStateValidator>, LaunchQueryState>>,
  Assert<Same<Infer<typeof officialElementSetValidator>, OfficialElementSet>>,
  Assert<Same<Infer<typeof skipValidator>, SkipReason & { at: number }>>,
  Assert<Same<Infer<typeof gpQueryValidator>, GpQuery>>,
  Assert<Same<Infer<typeof measuredOrbitValidator>, StoredMeasuredOrbit>>,
  Assert<Same<Infer<typeof starshipOrbitValidator>, StoredStarshipOrbit>>,
];
