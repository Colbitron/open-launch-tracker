/**
 * What the scheduled publisher stores of its schedule, one document in
 * `publisherSchedule`, and the Convex validators for it. A type check at
 * the end keeps each validator in step with the type it stores.
 */
import { v, type Infer } from "convex/values";

/** A mission's live window, from one hour before T-zero to its last planned event. */
export interface LiveWindow {
  opensAt: number;
  closesAt: number;
}

/** What the composer last gave a generated mission, recorded at each check. */
export interface LastCompose {
  at: number;
  outcome: "composed" | "refused";
  /** The refusal's code, or `null` for a status composed. */
  code: string | null;
  /** The kinds of what the composer said to tell the maintainer of (`toAlert`), each once. */
  toAlert: string[];
  /** What the interpreter did not recognize, as `source: reason`, or `null`. */
  notRecognized: string | null;
}

/** One mission the scheduled publisher publishes. */
export interface MissionSchedule {
  missionId: string;
  /** A record of data/missions/, or one the generation job keeps. */
  kind: "handWritten" | "generated";
  /** Its live window by the T-zero last published or composed; `null` while none is known. */
  window: LiveWindow | null;
  /** When it is next checked outside its live window; `null` for at the next cron run. */
  nextCheckAt: number | null;
  lastCheckedAt: number | null;
  /** When a publish of it last ended `published` or `unchanged`. */
  lastSuccessAt: number | null;
  /** A generated mission's inputs, as last checked (`inputsStamp`); `null` for a hand-written one. */
  stamp: string | null;
  /** A generated mission whose confirmed status file says Ended: no longer refreshed. */
  ended: boolean;
  /**
   * A generated mission still Upcoming two days past its T-zero
   * (`upcomingTooLong`), no longer refreshed, with the SHA-256 of its record
   * then: checked again only when the generation job lists it again and its
   * record has changed, as with a later T-zero; `null` for none.
   */
  retired: { recordSha256: string | null } | null;
  lastCompose: LastCompose | null;
  /** A stall inside its live window: since when, and whether it was emailed. */
  stall: { since: number; emailed: boolean } | null;
  /**
   * A generated mission's last full publish outside its window: the
   * launch it was matched to, the generation run it was published as of,
   * and the interpreter's timing then (`timingDigest`), so that a check
   * whose inputs changed reads only the timing's inputs when the record
   * is the same (`cheapCheck` in convex/publisherSchedule.ts). `null` for
   * none, or a hand-written mission.
   */
  lastTiming: {
    launchId: string | null;
    runId: string | null;
    /** The record's SHA-256, so that a run that left it as it was needs no full check. */
    recordSha256: string | null;
    digest: string;
  } | null;
}

/** How many urgent stall emails the publisher has caused today, for the damping. */
export interface StallEmails {
  /** The UTC day, in days since 1970. */
  day: number;
  count: number;
  lastAt: number | null;
  /** Stalls opened since the last one emailed and not emailed. */
  heldSinceLast: number;
  /** The window, by when it opens, of the last stall emailed, and how many were emailed in it. */
  windowOpensAt: number | null;
  windowCount: number;
}

export interface ScheduleState {
  missions: MissionSchedule[];
  /** The link of the chain running, as its last heartbeat left it; `null` for none. */
  link: { runId: string; startedAt: number; heartbeatAt: number } | null;
  /** Until when a request of some path may still commit and differ: the chain runs until then. */
  guardedUntil: number | null;
  stallEmails: StallEmails;
  /** Links in a row that ended by an error, or lasted under `SHORT_LINK_MS`. */
  shortEnds: number;
}

const windowValidator = v.object({ opensAt: v.number(), closesAt: v.number() });

export const missionScheduleValidator = v.object({
  missionId: v.string(),
  kind: v.union(v.literal("handWritten"), v.literal("generated")),
  window: v.union(windowValidator, v.null()),
  nextCheckAt: v.union(v.number(), v.null()),
  lastCheckedAt: v.union(v.number(), v.null()),
  lastSuccessAt: v.union(v.number(), v.null()),
  stamp: v.union(v.string(), v.null()),
  ended: v.boolean(),
  lastCompose: v.union(
    v.object({
      at: v.number(),
      outcome: v.union(v.literal("composed"), v.literal("refused")),
      code: v.union(v.string(), v.null()),
      toAlert: v.array(v.string()),
      notRecognized: v.union(v.string(), v.null()),
    }),
    v.null(),
  ),
  stall: v.union(
    v.object({ since: v.number(), emailed: v.boolean() }),
    v.null(),
  ),
  retired: v.union(
    v.object({ recordSha256: v.union(v.string(), v.null()) }),
    v.null(),
  ),
  lastTiming: v.union(
    v.object({
      launchId: v.union(v.string(), v.null()),
      runId: v.union(v.string(), v.null()),
      recordSha256: v.union(v.string(), v.null()),
      digest: v.string(),
    }),
    v.null(),
  ),
});

const stallEmailsValidator = v.object({
  day: v.number(),
  count: v.number(),
  lastAt: v.union(v.number(), v.null()),
  heldSinceLast: v.number(),
  windowOpensAt: v.union(v.number(), v.null()),
  windowCount: v.number(),
});

export const publisherScheduleFields = {
  missions: v.array(missionScheduleValidator),
  link: v.union(
    v.object({
      runId: v.string(),
      startedAt: v.number(),
      heartbeatAt: v.number(),
    }),
    v.null(),
  ),
  guardedUntil: v.union(v.number(), v.null()),
  stallEmails: stallEmailsValidator,
  shortEnds: v.number(),
};

export const scheduleStateValidator = v.object(publisherScheduleFields);

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type ScheduleStoredValueChecks = [
  Assert<Same<Infer<typeof missionScheduleValidator>, MissionSchedule>>,
  Assert<Same<Infer<typeof scheduleStateValidator>, ScheduleState>>,
];
