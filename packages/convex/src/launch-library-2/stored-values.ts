/**
 * Convex validators for what the Launch Library 2 job stores. The schema and
 * the functions' arguments share them. The type checks at the end keep each
 * validator in step with the type it stores.
 */
import { v, type Infer } from "convex/values";
import type { LaunchLibrary2Launch } from "./launches";
import type { LaunchLibrary2Query } from "./requests";

const nullableNumber = v.union(v.number(), v.null());

export const launchLibrary2QueryValidator = v.union(
  v.literal("upcoming"),
  v.literal("previous"),
);

const term = { id: v.number(), name: v.string() };
const abbreviatedTerm = v.object({ ...term, abbrev: v.string() });

export const launchLibrary2LaunchValidator = v.object({
  id: v.string(),
  name: v.string(),
  status: v.object(term),
  lastUpdatedMs: v.number(),
  scheduledTZeroMs: v.number(),
  scheduledTZeroPrecision: v.union(v.object(term), v.null()),
  launchWindow: v.object({ openMs: v.number(), closeMs: v.number() }),
  pad: v.union(
    v.object({
      id: v.number(),
      name: v.string(),
      latitudeDegrees: v.number(),
      longitudeDegrees: v.number(),
    }),
    v.null(),
  ),
  rocketName: v.union(v.string(), v.null()),
  mission: v.union(
    v.object({
      name: v.string(),
      orbit: v.union(abbreviatedTerm, v.null()),
      /** Optional: launches stored before it was read lack it. */
      type: v.optional(v.union(v.string(), v.null())),
    }),
    v.null(),
  ),
  spaceXInfoUrls: v.array(v.string()),
  spaceXUpdateUrls: v.array(v.string()),
  failReason: v.union(v.string(), v.null()),
  stages: v.array(
    v.object({
      stageKind: v.union(
        v.literal("launcherStage"),
        v.literal("spacecraftStage"),
      ),
      serialNumber: v.union(v.string(), v.null()),
      landing: v.union(
        v.object({
          attempted: v.boolean(),
          succeeded: v.union(v.boolean(), v.null()),
          description: v.string(),
          location: v.union(
            v.object({
              id: v.number(),
              name: v.string(),
              abbrev: v.string(),
              latitudeDegrees: nullableNumber,
              longitudeDegrees: nullableNumber,
            }),
            v.null(),
          ),
          type: v.union(abbreviatedTerm, v.null()),
          downrangeDistanceKm: nullableNumber,
        }),
        v.null(),
      ),
    }),
  ),
  /** Optional: launches stored before it was read lack it. */
  launchDesignator: v.optional(v.union(v.string(), v.null())),
});

// Each validator must accept exactly the type it stores: this type fails to
// compile when one drifts from its type.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type StoredValueChecks = [
  Assert<Same<Infer<typeof launchLibrary2QueryValidator>, LaunchLibrary2Query>>,
  Assert<
    Same<Infer<typeof launchLibrary2LaunchValidator>, LaunchLibrary2Launch>
  >,
];
